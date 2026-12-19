'use strict';

const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  globalShortcut,
  screen,
  ipcMain,
  dialog,
  shell,
  clipboard,
  Notification,
  nativeImage,
  nativeTheme,
  systemPreferences,
  session,
  desktopCapturer,
} = require('electron');
const { spawn, execFile, execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL, fileURLToPath } = require('url');
const { inspectTerminalProcess } = require('./proc-inspector');
const { TerminalStatusTracker } = require('./status-engine');
const {
  inspectMainCliForShell,
  readFullSessionTranscript,
  resolveAuthorizedSessionFile,
  stageSessionAttachment,
  sniffBufferMediaFormat,
  convertBmpBufferToPng,
  readFleetItemDetail,
  listConversationsCatalog,
  readConversationForReader,
} = require('./cli-intelligence');
const { resolveSystemThemeState, watchDesktopSettings } = require('./system-theme');
const {
  HOURLY_QUOTA_PROBE_MS,
  getPaths: getQuotaPaths,
  ensureAntigravityStatuslineHook,
  computeAllowanceSnapshot,
  evaluateAndPersistQuotaAlerts,
  refreshAllServicesQuotaLive,
} = require('./quota-tracker');
const {
  pollExternalTerminals,
  acknowledgeExternalTerminal,
  focusExternalWindow,
  sendPlatformExternalInput,
  tileExternalWindowsOnScreen,
  releaseExternalForAdoption,
  closeExternalTerminal,
  spawnDedicatedOsTerminal,
  SAFE_X11_KEYS,
} = require('./external-ingestor');
const {
  lookupExternalSessionMeta,
  writeExternalSessionMeta,
} = require('./renderer/session-meta');
const {
  TailscaleRemoteServer,
  ScrollbackBuffer,
  DEFAULT_REMOTE_PORT,
} = require('./tailscale-remote');
const {
  listCliModels,
  warmAgyModelCatalog,
  resolveModelSwitchCommand,
  setOptimisticSessionModel,
} = require('./model-catalog');

app.setName('CLImates');

const IS_SMOKE_TEST = process.argv.includes('--smoke-test');

process.on('uncaughtException', (err) => {
  process.stderr.write(`[climates] uncaughtException: ${(err && err.stack) || err}\n`);
  if (IS_SMOKE_TEST) {
    app.exit(1);
  }
});

process.on('unhandledRejection', (reason) => {
  process.stderr.write(`[climates] unhandledRejection: ${(reason && reason.stack) || reason}\n`);
  if (IS_SMOKE_TEST) {
    app.exit(1);
  }
});
let smokeTempRoot = null;
if (IS_SMOKE_TEST) {
  smokeTempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'climates-smoke-'));
  process.env.CLIMATES_CONFIG_DIR = path.join(smokeTempRoot, 'config');
  app.setPath('userData', path.join(smokeTempRoot, 'userdata'));
}

const OSC_SECRET = crypto.randomBytes(16).toString('hex');
const RENDERER_INDEX_PATH = path.join(__dirname, 'renderer', 'index.html');
const TRUSTED_RENDERER_URL = pathToFileURL(RENDERER_INDEX_PATH).href;
const SYNC_WINDOW_INDEX_PATH = path.join(__dirname, 'renderer', 'sync-window.html');
const TRUSTED_SYNC_WINDOW_URL = pathToFileURL(SYNC_WINDOW_INDEX_PATH).href;

const CONFIG_DIR =
  process.env.CLIMATES_CONFIG_DIR || path.join(os.homedir(), '.config', 'climates');
const WORKSPACE_FILE = path.join(CONFIG_DIR, 'workspace.json');

function migrateLegacyTermdeckConfig() {
  if (IS_SMOKE_TEST || process.env.CLIMATES_CONFIG_DIR) return;
  try {
    if (fs.existsSync(WORKSPACE_FILE)) return;
    const legacyDir = path.join(os.homedir(), '.config', 'termdeck');
    if (!fs.existsSync(legacyDir)) return;
    fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
    const legacyWs = path.join(legacyDir, 'workspace.json');
    if (fs.existsSync(legacyWs)) {
      fs.copyFileSync(legacyWs, WORKSPACE_FILE);
      fs.chmodSync(WORKSPACE_FILE, 0o600);
    }
    const legacyTelemetry = path.join(legacyDir, 'telemetry');
    const targetTelemetry = path.join(CONFIG_DIR, 'telemetry');
    if (fs.existsSync(legacyTelemetry) && !fs.existsSync(targetTelemetry)) {
      fs.cpSync(legacyTelemetry, targetTelemetry, { recursive: true });
      fs.chmodSync(targetTelemetry, 0o700);
    }
  } catch {
    // ignore migration errors
  }
}

migrateLegacyTermdeckConfig();

const RAIL_WIDTH = 58;
const DEFAULT_DOCK_WIDTH = 410;
const MIN_DOCK_WIDTH = 250;
const MAX_DOCK_WIDTH = 720;

const DEFAULT_PRESETS = [
  {
    id: 'preset-agy',
    name: 'Antigravity',
    icon: '✦',
    command: 'agy',
    cwd: '',
    color: 'system',
    role: 'ai',
  },
  {
    id: 'preset-codex',
    name: 'Codex',
    icon: '◈',
    command: 'codex',
    cwd: '',
    color: 'system',
    role: 'ai',
  },
  {
    id: 'preset-claude',
    name: 'Claude Code',
    icon: '✳',
    command: 'claude',
    cwd: '',
    color: 'system',
    role: 'ai',
  },
  {
    id: 'preset-shell',
    name: 'Shell',
    icon: '›_',
    command: '',
    cwd: '',
    color: 'system',
    role: 'shell',
  },
  {
    id: 'preset-dev',
    name: 'Dev Server',
    icon: '⚡',
    command: 'npm run dev',
    cwd: '',
    color: 'system',
    role: 'server',
  },
];

let mainWindow = null;
let syncPopupWindow = null;
let tray = null;
let ptyWorker = null;
let x11Bridge = null;
let suppressBlurUntil = 0;
let procPollTimer = null;
let extPollTimer = null;
let extPollInFlight = false;
let extPollQueued = false;
let quotaPollTimer = null;
let quotaHourlyTimer = null;
let quotaAlertCheckTimer = null;
let quotaFsWatcher = null;
let quotaWatchDebounce = null;
let sessionsFsWatcher = null;
let sessionsWatchDebounce = null;
let agySettingsFsWatcher = null;
let agySettingsWatchDebounce = null;
let latestQuotaSnapshot = null;
let lastQuotaSig = '';
let currentThemeState = null;
let stopDesktopSettingsWatch = null;
let remoteServer = null;
let remoteTermSeq = 1;
let isQuitting = false;
let executeSessionModelSwitch = null;

function cleanupSmokeTemp() {
  if (smokeTempRoot) {
    try {
      fs.rmSync(smokeTempRoot, { recursive: true, force: true });
    } catch {
      // ignore
    }
    smokeTempRoot = null;
  }
}

// Native PTY terminals: id -> { id, title, pid, tracker, lastJson, notifiedAttention }
const terminals = new Map();
// Ingested external OS terminals: extId -> { id, summary, lastJson, notifiedAttention }
const externalTerminals = new Map();

let focusedTerminalId = null;

function resolveNodeBinary() {
  const candidates = [
    process.env.CLIMATES_NODE_BIN,
    path.join(os.homedir(), '.local', 'bin', 'node'),
    '/usr/local/bin/node',
    '/usr/bin/node',
  ].filter(Boolean);

  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return { bin: c, env: {} };
    } catch {
      // continue
    }
  }

  try {
    const found = execFileSync('which', ['node'], { encoding: 'utf8' }).trim();
    if (found && fs.existsSync(found)) {
      return { bin: found, env: {} };
    }
  } catch {
    // fallback to Electron as Node
  }

  return { bin: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } };
}

function loadWorkspaceConfig() {
  try {
    if (fs.existsSync(WORKSPACE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(WORKSPACE_FILE, 'utf8'));
      return {
        layoutMode: parsed.layoutMode || 'auto',
        themePreference: ['system', 'light', 'dark'].includes(parsed.themePreference)
          ? parsed.themePreference
          : 'system',
        windowMode: ['window', 'dock', 'rail'].includes(parsed.windowMode)
          ? parsed.windowMode
          : 'window',
        dockWidth: Math.min(
          MAX_DOCK_WIDTH,
          Math.max(MIN_DOCK_WIDTH, Number(parsed.dockWidth) || DEFAULT_DOCK_WIDTH)
        ),
        dockReserveSpace: parsed.dockReserveSpace !== false,
        dockAlwaysOnTop: parsed.dockAlwaysOnTop !== false,
        dockAutoCollapse: Boolean(parsed.dockAutoCollapse),
        dockSplitRatio: Number(parsed.dockSplitRatio) || 0.48,
        dockConsoleOpen: parsed.dockConsoleOpen !== false,
        windowBounds: parsed.windowBounds || { width: 1440, height: 900 },
        desktopNotifications: parsed.desktopNotifications !== false,
        soundAlerts: Boolean(parsed.soundAlerts),
        quotaNotifications: parsed.quotaNotifications !== false,
        userSettings:
          parsed.userSettings && typeof parsed.userSettings === 'object'
            ? parsed.userSettings
            : null,
        fleetPaneOpen: parsed.fleetPaneOpen !== false,
        fleetPaneWidth: Math.min(
          560,
          Math.max(250, Math.floor(Number(parsed.fleetPaneWidth) || 330))
        ),
        remoteEnabled: Boolean(parsed.remoteEnabled),
        remotePort: Math.max(
          1024,
          Math.min(65535, Math.floor(Number(parsed.remotePort) || DEFAULT_REMOTE_PORT))
        ),
        presets: (() => {
          const normalizePreset = (p) => {
            if (!p || typeof p !== 'object') return p;
            const isCustom = String(p.id || '').startsWith('custom-');
            return {
              ...p,
              color: p.colorPinned ? p.color : isCustom ? p.color || 'system' : 'system',
            };
          };
          if (!Array.isArray(parsed.presets) || parsed.presets.length === 0) {
            return DEFAULT_PRESETS;
          }
          const hasCodex = parsed.presets.some((p) => p.id === 'preset-codex' || p.command === 'codex');
          if (!hasCodex) {
            const customOnes = parsed.presets
              .filter((p) => String(p.id).startsWith('custom-'))
              .map(normalizePreset);
            return [...DEFAULT_PRESETS, ...customOnes];
          }
          return parsed.presets.map(normalizePreset);
        })(),
        savedTerminals: Array.isArray(parsed.savedTerminals)
          ? parsed.savedTerminals.map((t) => ({
              ...t,
              color: t && t.colorPinned ? t.color : 'system',
            }))
          : [],
        externalCustomMeta: (() => {
          if (!parsed.externalCustomMeta || typeof parsed.externalCustomMeta !== 'object') {
            return {};
          }
          const cleaned = {};
          for (const [cwdKey, metaVal] of Object.entries(parsed.externalCustomMeta)) {
            if (metaVal && typeof metaVal === 'object') {
              cleaned[cwdKey] = {
                ...metaVal,
                color: metaVal.colorPinned ? metaVal.color : 'system',
              };
            }
          }
          return cleaned;
        })(),
      };
    }
  } catch {
    // Return defaults on corrupt file
  }
  return {
    layoutMode: 'auto',
    themePreference: 'system',
    windowMode: 'window',
    dockWidth: DEFAULT_DOCK_WIDTH,
    dockReserveSpace: true,
    dockAlwaysOnTop: true,
    dockAutoCollapse: false,
    dockSplitRatio: 0.48,
    dockConsoleOpen: true,
    windowBounds: { width: 1440, height: 900 },
    desktopNotifications: true,
    soundAlerts: false,
    fleetPaneOpen: true,
    fleetPaneWidth: 330,
    remoteEnabled: false,
    remotePort: DEFAULT_REMOTE_PORT,
    presets: DEFAULT_PRESETS,
    savedTerminals: [],
    externalCustomMeta: {},
  };
}

function saveWorkspaceConfig(data) {
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
    const existing = loadWorkspaceConfig();
    const merged = {
      ...existing,
      ...data,
    };
    const tmpFile = `${WORKSPACE_FILE}.tmp.${process.pid}`;
    fs.writeFileSync(tmpFile, JSON.stringify(merged, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpFile, WORKSPACE_FILE);
    return true;
  } catch {
    return false;
  }
}

let workspaceConfig = loadWorkspaceConfig();
if (process.argv.includes('--dock') || process.argv.includes('--dock-left')) {
  workspaceConfig.windowMode = 'dock';
} else if (process.argv.includes('--rail')) {
  workspaceConfig.windowMode = 'rail';
} else if (process.argv.includes('--window')) {
  workspaceConfig.windowMode = 'window';
}
if (process.argv.includes('--remote') || process.argv.includes('--tailscale')) {
  workspaceConfig.remoteEnabled = true;
}

function createAppIcon(hasAlert = false, size = 64, themeState = currentThemeState) {
  const isDark = themeState ? Boolean(themeState.isDark) : nativeTheme.shouldUseDarkColors;
  const accent = (themeState && themeState.accent) || (isDark ? '#4f8ff7' : '#2563eb');
  const outerFill = isDark ? '#1e222a' : '#f8fafc';
  const outerStroke = isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.18)';
  const tileFill = isDark ? '#2a303c' : '#ffffff';
  const tileStroke = isDark ? '#64748b' : '#94a3b8';
  const glyphColor = isDark ? '#f1f5f9' : '#1e293b';
  const warnColor = isDark ? '#f59e0b' : '#d97706';

  const alertOverlay = hasAlert
    ? `<circle cx="52" cy="12" r="10" fill="${warnColor}" stroke="${outerFill}" stroke-width="3"/>`
    : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">
    <rect x="2" y="2" width="60" height="60" rx="14" fill="${outerFill}" stroke="${outerStroke}" stroke-width="2"/>
    <rect x="10" y="12" width="20" height="18" rx="4" fill="${tileFill}" stroke="${tileStroke}" stroke-width="2"/>
    <rect x="34" y="12" width="20" height="18" rx="4" fill="${tileFill}" stroke="${accent}" stroke-width="2.4"/>
    <rect x="10" y="34" width="20" height="18" rx="4" fill="${tileFill}" stroke="${tileStroke}" stroke-width="2"/>
    <rect x="34" y="34" width="20" height="18" rx="4" fill="${tileFill}" stroke="${tileStroke}" stroke-width="2"/>
    <path d="M14 19l4 3-4 3" fill="none" stroke="${glyphColor}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M38 19l4 3-4 3" fill="none" stroke="${accent}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M14 41l4 3-4 3" fill="none" stroke="${glyphColor}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
    ${alertOverlay}
  </svg>`;
  const img = nativeImage.createFromDataURL(
    `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
  );
  return size !== 64 ? img.resize({ width: size, height: size }) : img;
}

async function refreshSystemTheme({ forceProbe = false } = {}) {
  const pref = workspaceConfig.themePreference || 'system';
  if (nativeTheme.themeSource !== pref) {
    nativeTheme.themeSource = pref;
  }
  const next = await resolveSystemThemeState({
    nativeTheme,
    systemPreferences,
    themePreference: pref,
    forceProbe,
  });
  currentThemeState = next;
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.setBackgroundColor(next.bgApp);
      mainWindow.setIcon(createAppIcon(getActionCount() > 0, 64, next));
    } catch {
      // ignore platform window icon restrictions
    }
  }
  if (tray) {
    try {
      tray.setImage(createAppIcon(getActionCount() > 0, 22, next));
    } catch {
      // ignore
    }
  }
  sendToRenderer('theme:updated', next);
  return next;
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
  if (
    syncPopupWindow &&
    !syncPopupWindow.isDestroyed() &&
    (channel === 'remote:state' || channel === 'theme:updated')
  ) {
    syncPopupWindow.webContents.send(channel, payload);
  }
}

function getActionCount() {
  let count = 0;
  for (const entry of terminals.values()) {
    if (entry.tracker.needsAttention) count++;
  }
  for (const ext of externalTerminals.values()) {
    if (ext.summary && ext.summary.needsAttention) count++;
  }
  return count;
}

// ================= X11 LEFT-DOCK & STRUT MANAGEMENT =================

function getWindowXid() {
  if (!mainWindow || mainWindow.isDestroyed() || process.platform !== 'linux') return null;
  try {
    const buf = mainWindow.getNativeWindowHandle();
    if (buf && buf.length >= 4) {
      const xid = buf.readUInt32LE(0);
      return xid > 0 ? xid : null;
    }
  } catch {
    // Ignore on Wayland/non-X11
  }
  return null;
}

function getTargetDockDisplay() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    const b = mainWindow.getBounds();
    return screen.getDisplayMatching(b) || screen.getPrimaryDisplay();
  }
  return screen.getPrimaryDisplay();
}

function computeLeftDockGeometry(width) {
  const disp = getTargetDockDisplay();
  const x = disp.bounds.x;
  const y = disp.workArea.y;
  const height = disp.workArea.height;
  return { x, y, width, height, displayBounds: disp.bounds, workArea: disp.workArea };
}

function computeAvailableDesktopTileBounds() {
  const disp = getTargetDockDisplay();
  const isDocked = workspaceConfig.windowMode === 'dock' || workspaceConfig.windowMode === 'rail';
  const leftOffset = isDocked
    ? workspaceConfig.windowMode === 'rail'
      ? RAIL_WIDTH
      : workspaceConfig.dockWidth
    : 0;
  return {
    x: disp.bounds.x + leftOffset,
    y: disp.workArea.y,
    width: Math.max(400, disp.bounds.width - leftOffset),
    height: disp.workArea.height,
  };
}

function syncX11Strut() {
  const xid = getWindowXid();
  if (!xid) return;

  const isDocked =
    mainWindow &&
    !mainWindow.isDestroyed() &&
    mainWindow.isVisible() &&
    (workspaceConfig.windowMode === 'dock' || workspaceConfig.windowMode === 'rail');

  if (isDocked && workspaceConfig.dockReserveSpace) {
    const width =
      workspaceConfig.windowMode === 'rail' ? RAIL_WIDTH : workspaceConfig.dockWidth;
    const geom = computeLeftDockGeometry(width);
    const strutLeft = geom.x + width;
    const startY = geom.y;
    const endY = geom.y + geom.height - 1;

    execFile(
      'xprop',
      [
        '-id',
        String(xid),
        '-f',
        '_NET_WM_STRUT_PARTIAL',
        '32c',
        '-set',
        '_NET_WM_STRUT_PARTIAL',
        `${strutLeft}, 0, 0, 0, ${startY}, ${endY}, 0, 0, 0, 0, 0, 0`,
      ],
      () => {}
    );
    execFile(
      'xprop',
      [
        '-id',
        String(xid),
        '-f',
        '_NET_WM_STRUT',
        '32c',
        '-set',
        '_NET_WM_STRUT',
        `${strutLeft}, 0, 0, 0`,
      ],
      () => {}
    );
  } else {
    execFile('xprop', ['-id', String(xid), '-remove', '_NET_WM_STRUT_PARTIAL'], () => {});
    execFile('xprop', ['-id', String(xid), '-remove', '_NET_WM_STRUT'], () => {});
  }
}

function clearX11StrutSync() {
  const xid = getWindowXid();
  if (!xid) return;
  try {
    execFileSync('xprop', ['-id', String(xid), '-remove', '_NET_WM_STRUT_PARTIAL'], {
      stdio: 'ignore',
    });
    execFileSync('xprop', ['-id', String(xid), '-remove', '_NET_WM_STRUT'], {
      stdio: 'ignore',
    });
  } catch {
    // Ignore
  }
}

function getWindowStateSnapshot() {
  return {
    windowMode: workspaceConfig.windowMode,
    dockWidth: workspaceConfig.dockWidth,
    dockReserveSpace: workspaceConfig.dockReserveSpace,
    dockAlwaysOnTop: workspaceConfig.dockAlwaysOnTop,
    dockAutoCollapse: workspaceConfig.dockAutoCollapse,
    dockSplitRatio: workspaceConfig.dockSplitRatio,
    dockConsoleOpen: workspaceConfig.dockConsoleOpen,
    isMaximized: mainWindow && !mainWindow.isDestroyed() ? mainWindow.isMaximized() : false,
    isFocused: mainWindow && !mainWindow.isDestroyed() ? mainWindow.isFocused() : true,
  };
}

function broadcastWindowState() {
  sendToRenderer('window:state', getWindowStateSnapshot());
  refreshTrayMenu();
}

function applyWindowMode(nextMode, { persist = true } = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) return getWindowStateSnapshot();

  const prevMode = workspaceConfig.windowMode;

  if (prevMode === 'window' && nextMode !== 'window' && !mainWindow.isMaximized()) {
    const cur = mainWindow.getBounds();
    if (cur.width >= 650 && cur.height >= 420) {
      workspaceConfig.windowBounds = cur;
    }
  }

  workspaceConfig.windowMode = nextMode;

  if (nextMode === 'dock' || nextMode === 'rail') {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    }
    const targetWidth = nextMode === 'rail' ? RAIL_WIDTH : workspaceConfig.dockWidth;
    const geom = computeLeftDockGeometry(targetWidth);

    mainWindow.setMinimumSize(nextMode === 'rail' ? RAIL_WIDTH : MIN_DOCK_WIDTH, 320);
    mainWindow.setAlwaysOnTop(Boolean(workspaceConfig.dockAlwaysOnTop));
    try {
      mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
    } catch {
      mainWindow.setVisibleOnAllWorkspaces(true);
    }

    mainWindow.setBounds({
      x: geom.x,
      y: geom.y,
      width: targetWidth,
      height: geom.height,
    });

    setTimeout(syncX11Strut, 60);
  } else {
    syncX11Strut();
    mainWindow.setAlwaysOnTop(false);
    mainWindow.setVisibleOnAllWorkspaces(false);
    mainWindow.setMinimumSize(760, 480);

    const disp = getTargetDockDisplay();
    const saved = workspaceConfig.windowBounds || {};
    const w = Math.min(disp.workArea.width, Math.max(820, Number(saved.width) || 1420));
    const h = Math.min(disp.workArea.height, Math.max(520, Number(saved.height) || 880));
    const x =
      typeof saved.x === 'number' && saved.x > 40
        ? saved.x
        : Math.round(disp.workArea.x + (disp.workArea.width - w) / 2);
    const y =
      typeof saved.y === 'number'
        ? Math.max(disp.workArea.y, saved.y)
        : Math.round(disp.workArea.y + (disp.workArea.height - h) / 2);

    mainWindow.setBounds({ x, y, width: w, height: h });
  }

  if (persist) {
    saveWorkspaceConfig(workspaceConfig);
  }
  broadcastWindowState();
  return getWindowStateSnapshot();
}

// ================= TRAY & NOTIFICATIONS =================

let lastTrayAlertState = null;

function refreshTrayMenu() {
  if (!tray) return;
  const actionCount = getActionCount();
  const hasAlert = actionCount > 0;

  if (lastTrayAlertState !== hasAlert) {
    lastTrayAlertState = hasAlert;
    tray.setImage(createAppIcon(hasAlert, 22));
  }

  const q = latestQuotaSnapshot;
  const g5 = q && q.buckets ? q.buckets.gemini5h : null;
  const gw = q && q.buckets ? q.buckets.geminiWeekly : null;
  const quotaSummaryLine =
    g5 && gw
      ? `✦ ${q.planTier}: 5h ${g5.remainingPct}% · Wk ${gw.remainingPct}% left`
      : '✦ Plan Quota: Syncing...';

  tray.setToolTip(
    hasAlert
      ? `CLImates — ${actionCount} terminal${actionCount === 1 ? ' needs' : 's need'} action (${quotaSummaryLine})`
      : `CLImates — ${quotaSummaryLine}`
  );

  const menu = Menu.buildFromTemplate([
    {
      label: hasAlert ? `⚡ Jump to Needs Action (${actionCount})` : '✓ All Terminals Clear',
      enabled: hasAlert,
      click: () => {
        showAndFocusWindow();
        if (workspaceConfig.windowMode === 'rail') {
          applyWindowMode('dock');
        }
        sendToRenderer('terminals:jump-attention-request', {});
      },
    },
    { type: 'separator' },
    {
      label: quotaSummaryLine,
      click: () => {
        showAndFocusWindow();
        if (workspaceConfig.windowMode === 'rail') {
          applyWindowMode('dock');
        }
      },
    },
    {
      label: '↻ Refresh Plan Allowance',
      click: async () => {
        await runMultiServiceQuotaProbe();
      },
    },
    { type: 'separator' },
    {
      label: 'Full Desktop Window',
      type: 'radio',
      checked: workspaceConfig.windowMode === 'window',
      click: () => {
        showAndFocusWindow();
        applyWindowMode('window');
      },
    },
    {
      label: 'Left-Docked Widget',
      type: 'radio',
      checked: workspaceConfig.windowMode === 'dock',
      click: () => {
        showAndFocusWindow();
        applyWindowMode('dock');
      },
    },
    {
      label: 'Collapsed Left Edge Rail',
      type: 'radio',
      checked: workspaceConfig.windowMode === 'rail',
      click: () => {
        showAndFocusWindow();
        applyWindowMode('rail');
      },
    },
    { type: 'separator' },
    {
      label: 'Tile Open OS Terminal Windows',
      click: () => {
        const xids = Array.from(externalTerminals.values())
          .map((e) => e.summary.xid)
          .filter(Boolean);
        tileExternalWindowsOnScreen(xids, computeAvailableDesktopTileBounds());
      },
    },
    {
      label: 'Reserve Screen Space when Docked',
      type: 'checkbox',
      checked: Boolean(workspaceConfig.dockReserveSpace),
      click: (item) => {
        workspaceConfig.dockReserveSpace = item.checked;
        syncX11Strut();
        saveWorkspaceConfig(workspaceConfig);
        broadcastWindowState();
      },
    },
    {
      label:
        remoteServer && remoteServer.running
          ? `📡 Tailscale Remote (Live · ${remoteServer.wsClients.size} connected)`
          : '📡 Tailscale Remote Server',
      type: 'checkbox',
      checked: Boolean(remoteServer && remoteServer.running),
      click: async (item) => {
        await setRemoteServerEnabled(item.checked, workspaceConfig.remotePort);
      },
    },
    {
      label: '🗗 Open Sync Code & URL Window…',
      click: () => openOrFocusSyncPopupWindow(),
    },
    { type: 'separator' },
    {
      label: 'Show / Hide CLImates (Ctrl+Alt+Space)',
      click: () => toggleWindowVisibility(),
    },
    {
      label: 'Quit CLImates',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(menu);
}

function setupTray() {
  try {
    tray = new Tray(createAppIcon(false, 22));
    tray.on('click', () => {
      const actionCount = getActionCount();
      if (actionCount > 0) {
        showAndFocusWindow();
        if (workspaceConfig.windowMode === 'rail') applyWindowMode('dock');
        sendToRenderer('terminals:jump-attention-request', {});
      } else {
        toggleWindowVisibility();
      }
    });
    refreshTrayMenu();
  } catch {
    // Ignore if system has no status tray host
  }
}

function showAndFocusWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!mainWindow.isVisible()) {
    mainWindow.show();
    setTimeout(syncX11Strut, 60);
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
}

function toggleWindowVisibility() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isVisible() && mainWindow.isFocused()) {
    if (workspaceConfig.windowMode === 'dock') {
      applyWindowMode('rail');
    } else if (workspaceConfig.windowMode === 'rail') {
      applyWindowMode('dock');
      mainWindow.focus();
    } else {
      mainWindow.hide();
    }
  } else {
    showAndFocusWindow();
    if (workspaceConfig.windowMode === 'rail') {
      applyWindowMode('dock');
    }
  }
}

function updateWindowTitle() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const actionCount = getActionCount();
  if (actionCount > 0) {
    mainWindow.setTitle(`(${actionCount} Needs Action) — CLImates`);
  } else {
    mainWindow.setTitle('CLImates — Terminal Manager');
  }
  refreshTrayMenu();
}

function maybeNotifyDesktop(entry, summary, labelOverride = '') {
  if (!summary.needsAttention) {
    entry.notifiedAttention = false;
    return;
  }
  if (entry.notifiedAttention) return;
  entry.notifiedAttention = true;

  const winFocused = mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused();
  if (winFocused && focusedTerminalId === summary.id && workspaceConfig.windowMode !== 'rail') {
    return;
  }

  sendToRenderer('terminals:attention-alert', {
    id: summary.id,
    status: summary.status,
    reason: summary.statusReason,
    fgCommand: summary.fgCommand,
  });
  if (remoteServer && remoteServer.running) {
    remoteServer.broadcastAttentionAlert({
      id: summary.id,
      title: labelOverride || entry.customTitle || entry.title || path.basename(summary.cwd || '') || 'Terminal',
      status: summary.status,
      reason: summary.statusReason,
      lastLine: summary.lastLine,
    });
  }

  if (!winFocused && workspaceConfig.desktopNotifications && Notification.isSupported()) {
    try {
      const folderName = path.basename(summary.cwd || '') || 'Terminal';
      const notif = new Notification({
        title: `${labelOverride || entry.title || folderName} — ${summary.statusReason}`,
        body: summary.lastLine || summary.cwd || 'Click to jump to terminal',
        silent: true,
      });
      notif.on('click', () => {
        showAndFocusWindow();
        if (workspaceConfig.windowMode === 'rail') {
          applyWindowMode('dock');
        }
        sendToRenderer('terminals:focus-request', { id: summary.id });
      });
      notif.show();
    } catch {
      // Ignore notification subsystem errors
    }
  }
}

function serializeNativeEntryForRemote(entry) {
  const summary = entry.tracker.getSummary();
  return {
    id: entry.id,
    isExternal: false,
    title: entry.customTitle || entry.title || '',
    customTitle: entry.customTitle || '',
    color: entry.color || 'system',
    note: entry.note || '',
    roleOverride: entry.tracker.roleOverride || '',
    pid: entry.pid,
    summary,
  };
}

function getAllActiveExternalSummaries(extraSummary = null) {
  const list = Array.from(externalTerminals.values())
    .map((e) => e && e.summary)
    .filter(Boolean);
  if (extraSummary && extraSummary.id && !list.some((s) => s.id === extraSummary.id)) {
    list.push(extraSummary);
  }
  return list;
}

function enrichExternalForRemote(summary) {
  if (!summary) return summary;
  const metaMap = workspaceConfig.externalCustomMeta || {};
  const meta = lookupExternalSessionMeta(metaMap, summary, {
    allSummaries: getAllActiveExternalSummaries(summary),
    mutate: true,
  });
  return {
    ...summary,
    customTitle: meta.customTitle || '',
    color: meta.colorPinned ? meta.color || 'system' : 'system',
    colorPinned: Boolean(meta.colorPinned && meta.color && meta.color !== 'system'),
    note: meta.note || '',
    roleOverride: meta.roleOverride || '',
  };
}

function emitStatusIfChanged(entry, force = false) {
  const summary = entry.tracker.getSummary();
  maybeNotifyDesktop(entry, summary);
  const serialized = JSON.stringify(summary);
  if (force || serialized !== entry.lastJson) {
    entry.lastJson = serialized;
    sendToRenderer('terminals:status-batch', [summary]);
    if (remoteServer && remoteServer.running) {
      remoteServer.broadcastStatusBatch([serializeNativeEntryForRemote(entry)]);
    }
    updateWindowTitle();
  }
}

// ================= EXTERNAL OS TERMINAL POLLING =================

async function syncExternalTerminalsOnce({ silentInitialNotify = false } = {}) {
  if (extPollInFlight) {
    extPollQueued = true;
    return Array.from(externalTerminals.values()).map((e) => e.summary);
  }
  extPollInFlight = true;
  try {
    const excludePids = [process.pid, ptyWorker ? ptyWorker.pid : 0].filter(Boolean);
    const climatesViewingActive =
      Boolean(
        mainWindow &&
          !mainWindow.isDestroyed() &&
          mainWindow.isFocused() &&
          workspaceConfig.windowMode !== 'rail' &&
          (workspaceConfig.windowMode !== 'dock' || workspaceConfig.dockConsoleOpen !== false)
      );
    const list = await pollExternalTerminals({
      excludePids,
      focusedExtId: climatesViewingActive ? focusedTerminalId : null,
    });

    const seenIds = new Set();
    const changed = [];

    for (const item of list) {
      seenIds.add(item.id);
      let record = externalTerminals.get(item.id);
      const isFirstDiscovery = !record;
      if (!record) {
        record = {
          id: item.id,
          summary: item,
          lastJson: '',
          // Avoid blasting 5 OS desktop notification popups right on initial boot
          notifiedAttention: silentInitialNotify && item.needsAttention ? true : false,
        };
        externalTerminals.set(item.id, record);
      } else {
        record.summary = item;
      }

      if (!silentInitialNotify || !isFirstDiscovery) {
        maybeNotifyDesktop(record, item, path.basename(item.cwd || '') || item.pts);
      }

      const serialized = JSON.stringify(item);
      if (serialized !== record.lastJson) {
        record.lastJson = serialized;
        changed.push(item);
      }
    }

    const removedIds = [];
    for (const oldId of Array.from(externalTerminals.keys())) {
      if (!seenIds.has(oldId)) {
        externalTerminals.delete(oldId);
        removedIds.push(oldId);
      }
    }

    if (changed.length > 0 || removedIds.length > 0) {
      const enrichedChanged = changed.map(enrichExternalForRemote);
      sendToRenderer('external:sync', { changed: enrichedChanged, removedIds });
      if (remoteServer && remoteServer.running) {
        remoteServer.broadcastExternalSync({
          changed: enrichedChanged,
          removedIds,
        });
      }
      updateWindowTitle();
    }

    return list;
  } finally {
    extPollInFlight = false;
    if (extPollQueued && !isQuitting) {
      extPollQueued = false;
      setImmediate(() => {
        syncExternalTerminalsOnce({ silentInitialNotify: false });
      });
    }
  }
}

function hasActiveExternalWork() {
  for (const rec of externalTerminals.values()) {
    const s = rec && rec.summary;
    if (s && (s.isMidTurn || (s.status === 'running' && s.category !== 'server'))) {
      return true;
    }
  }
  return false;
}

function startExternalPolling() {
  if (extPollTimer) {
    clearTimeout(extPollTimer);
    extPollTimer = null;
  }
  const tick = async () => {
    if (isQuitting) return;
    await syncExternalTerminalsOnce({ silentInitialNotify: false });
    if (isQuitting) return;
    const delayMs = hasActiveExternalWork() ? 700 : 1400;
    extPollTimer = setTimeout(tick, delayMs);
  };
  extPollTimer = setTimeout(tick, 700);
}

// ================= PLAN QUOTA & TOKEN ALLOWANCE POLLING =================

function computeQuotaSignature(snap) {
  if (!snap || !snap.buckets) return '';
  const g5 = snap.buckets.gemini5h;
  const gw = snap.buckets.geminiWeekly;
  const p5 = snap.buckets.partner5h;
  const pw = snap.buckets.partnerWeekly;
  return JSON.stringify({
    hasLive: snap.hasLiveQuota,
    upd: snap.updatedAtMs,
    tier: snap.planTier,
    g5: [g5.remainingPct, Math.floor(g5.resetsInSec / 60), g5.usage.totalTokens],
    gw: [gw.remainingPct, Math.floor(gw.resetsInSec / 60), gw.usage.totalTokens],
    p5: [p5.remainingPct, p5.usage.totalTokens],
    pw: [pw.remainingPct, pw.usage.totalTokens],
    cx: snap.codex
      ? [snap.codex.remainingPct, Math.floor((snap.codex.resetsInSec || 0) / 60), snap.codex.creditsBalance]
      : null,
    cl: snap.claude ? [snap.claude.tokens7d, snap.claude.remainingPct] : null,
    hp: snap.hourlyProbe ? snap.hourlyProbe.lastProbeAtMs : 0,
    al: snap.recentAlerts ? snap.recentAlerts.length : 0,
  });
}

function dispatchQuotaAlerts(alerts, snap = latestQuotaSnapshot) {
  if (!Array.isArray(alerts) || alerts.length === 0) return;
  if (workspaceConfig.quotaNotifications === false) return;
  for (const alert of alerts) {
    if (!alert) continue;
    sendToRenderer('quota:alert', { alert, quota: snap });
    if (remoteServer && remoteServer.running) {
      remoteServer.broadcastQuotaAlert(alert, snap);
    }
    if (!IS_SMOKE_TEST && workspaceConfig.desktopNotifications !== false && Notification.isSupported()) {
      try {
        const notif = new Notification({
          title: alert.title || 'CLImates · Token Quota Alert',
          body: alert.body || '',
          silent: false,
        });
        notif.on('click', () => {
          showAndFocusWindow();
          if (workspaceConfig.windowMode === 'rail') {
            applyWindowMode('dock');
          }
          sendToRenderer('quota:alert', { alert, quota: snap, openPopover: true });
        });
        notif.show();
      } catch {
        // ignore notification errors on headless displays
      }
    }
  }
}

async function runMultiServiceQuotaProbe() {
  try {
    const { snapshot, newAlerts } = await refreshAllServicesQuotaLive();
    latestQuotaSnapshot = snapshot;
    lastQuotaSig = computeQuotaSignature(snapshot);
    sendToRenderer('quota:update', snapshot);
    if (remoteServer && remoteServer.running) {
      remoteServer.broadcastQuotaUpdate(snapshot);
    }
    refreshTrayMenu();
    if (newAlerts && newAlerts.length > 0) {
      dispatchQuotaAlerts(newAlerts, snapshot);
    }
    return snapshot;
  } catch {
    return latestQuotaSnapshot || syncQuotaAllowance({ forceEmit: false });
  }
}

function syncQuotaAllowance({ forceEmit = false } = {}) {
  try {
    const snap = computeAllowanceSnapshot();
    latestQuotaSnapshot = snap;
    const sig = computeQuotaSignature(snap);
    if (forceEmit || sig !== lastQuotaSig) {
      lastQuotaSig = sig;
      sendToRenderer('quota:update', snap);
      if (remoteServer && remoteServer.running) {
        remoteServer.broadcastQuotaUpdate(snap);
      }
      refreshTrayMenu();
    }
    return snap;
  } catch {
    return latestQuotaSnapshot;
  }
}

function startQuotaPolling() {
  if (!IS_SMOKE_TEST) {
    ensureAntigravityStatuslineHook();
  }
  const initial = syncQuotaAllowance({ forceEmit: true });

  if (quotaPollTimer) clearInterval(quotaPollTimer);
  quotaPollTimer = setInterval(() => {
    syncQuotaAllowance({ forceEmit: false });
  }, 4500);

  try {
    const { telemetryDir, sessionsDir, agySettingsFile } = getQuotaPaths();
    fs.mkdirSync(telemetryDir, { recursive: true });
    fs.mkdirSync(sessionsDir, { recursive: true });
    if (quotaFsWatcher) quotaFsWatcher.close();
    quotaFsWatcher = fs.watch(telemetryDir, () => {
      if (quotaWatchDebounce) clearTimeout(quotaWatchDebounce);
      quotaWatchDebounce = setTimeout(() => {
        syncQuotaAllowance({ forceEmit: false });
      }, 220);
    });
    if (sessionsFsWatcher) sessionsFsWatcher.close();
    sessionsFsWatcher = fs.watch(sessionsDir, () => {
      if (sessionsWatchDebounce) clearTimeout(sessionsWatchDebounce);
      sessionsWatchDebounce = setTimeout(() => {
        syncExternalTerminalsOnce({ silentInitialNotify: false });
        pollNativeProcessesOnce();
      }, 75);
    });
    const agyDir = path.dirname(agySettingsFile);
    if (fs.existsSync(agyDir)) {
      if (agySettingsFsWatcher) agySettingsFsWatcher.close();
      agySettingsFsWatcher = fs.watch(agyDir, (_ev, fname) => {
        if (fname && String(fname) !== 'settings.json') return;
        if (agySettingsWatchDebounce) clearTimeout(agySettingsWatchDebounce);
        agySettingsWatchDebounce = setTimeout(() => {
          syncExternalTerminalsOnce({ silentInitialNotify: false });
          pollNativeProcessesOnce();
        }, 90);
      });
    }
  } catch {
    // Fallback to interval polling if fs.watch unavailable
  }

  // Hourly live backend quota probing across all active services (Antigravity, Codex, Claude)
  if (!IS_SMOKE_TEST) {
    if (quotaHourlyTimer) clearInterval(quotaHourlyTimer);
    quotaHourlyTimer = setInterval(() => {
      runMultiServiceQuotaProbe();
    }, HOURLY_QUOTA_PROBE_MS);

    if (quotaAlertCheckTimer) clearInterval(quotaAlertCheckTimer);
    quotaAlertCheckTimer = setInterval(() => {
      try {
        const snap = computeAllowanceSnapshot();
        const { triggeredAlerts } = evaluateAndPersistQuotaAlerts(undefined, snap);
        if (triggeredAlerts.length > 0) {
          const fresh = syncQuotaAllowance({ forceEmit: true });
          dispatchQuotaAlerts(triggeredAlerts, fresh);
        }
      } catch {
        // ignore
      }
    }, 60 * 1000);

    const lastProbeMs =
      (initial && initial.hourlyProbe && initial.hourlyProbe.lastProbeAtMs) || 0;
    const isStale =
      !initial ||
      !initial.hasLiveQuota ||
      Date.now() - lastProbeMs > 55 * 60 * 1000 ||
      (initial.codex && initial.codex.source !== 'live_rpc');
    if (isStale) {
      runMultiServiceQuotaProbe();
    } else {
      const { triggeredAlerts } = evaluateAndPersistQuotaAlerts(undefined, initial);
      if (triggeredAlerts.length > 0) {
        const fresh = syncQuotaAllowance({ forceEmit: true });
        dispatchQuotaAlerts(triggeredAlerts, fresh);
      }
    }
  }
}

// ================= PTY WORKER & /PROC POLLING =================

function startPtyWorker() {
  const { bin, env } = resolveNodeBinary();
  const workerPath = path.join(__dirname, 'pty-worker.js');

  ptyWorker = spawn(bin, [workerPath], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: {
      ...process.env,
      ...env,
      CLIMATES_CONFIG_DIR: CONFIG_DIR,
      CLIMATES_OSC_SECRET: OSC_SECRET,
    },
  });

  ptyWorker.on('error', () => {});
  ptyWorker.stderr.on('error', () => {});
  ptyWorker.stderr.on('data', (d) => {
    process.stderr.write(`[pty-worker] ${d}`);
  });

  ptyWorker.on('message', (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'spawned') {
      const entry = terminals.get(msg.id);
      if (entry) {
        entry.pid = msg.pid;
        entry.tracker.cwd = msg.cwd || entry.tracker.cwd;
        const snap = inspectTerminalProcess(msg.pid);
        if (snap) {
          entry.tracker.updateProcSnapshot(snap, {
            isFocused: focusedTerminalId === msg.id && workspaceConfig.windowMode !== 'rail',
            windowFocused: mainWindow ? mainWindow.isFocused() : true,
          });
        }
        sendToRenderer('terminals:spawned', {
          id: msg.id,
          pid: msg.pid,
          cwd: msg.cwd,
        });
        if (remoteServer && remoteServer.running) {
          remoteServer.broadcastPtySpawned({
            id: msg.id,
            pid: msg.pid,
            cwd: msg.cwd,
          });
        }
        emitStatusIfChanged(entry, true);
      }
    } else if (msg.type === 'data') {
      const entry = terminals.get(msg.id);
      if (!entry) return;
      const winFocused = mainWindow ? mainWindow.isFocused() : true;
      const isFocused = focusedTerminalId === msg.id && workspaceConfig.windowMode !== 'rail';
      const cleaned = entry.tracker.ingestOutput(msg.data, {
        isFocused,
        windowFocused: winFocused,
      });
      if (cleaned) {
        entry.scrollback.append(cleaned);
        sendToRenderer('terminals:data', { id: msg.id, data: cleaned });
        if (remoteServer && remoteServer.running) {
          remoteServer.broadcastPtyData(msg.id, cleaned);
        }
      }
      emitStatusIfChanged(entry);
    } else if (msg.type === 'exit') {
      const entry = terminals.get(msg.id);
      terminals.delete(msg.id);
      updateWindowTitle();
      sendToRenderer('terminals:exit', {
        id: msg.id,
        exitCode: msg.exitCode,
        signal: msg.signal,
        hadEntry: Boolean(entry),
      });
      if (remoteServer && remoteServer.running) {
        remoteServer.broadcastPtyExit({
          id: msg.id,
          exitCode: msg.exitCode,
          signal: msg.signal,
        });
      }
    } else if (msg.type === 'error') {
      sendToRenderer('terminals:error', {
        id: msg.id,
        message: msg.message,
      });
    }
  });

  ptyWorker.on('exit', () => {
    ptyWorker = null;
  });
}

function pollNativeProcessesOnce() {
  if (terminals.size === 0) return;
  const winFocused = mainWindow && !mainWindow.isDestroyed() ? mainWindow.isFocused() : false;
  const changed = [];

  for (const entry of terminals.values()) {
    const isFocused = focusedTerminalId === entry.id && workspaceConfig.windowMode !== 'rail';
    if (entry.pid) {
      const snap = inspectTerminalProcess(entry.pid);
      if (snap) {
        entry.tracker.updateProcSnapshot(snap, { isFocused, windowFocused: winFocused });
      }
      const cliInfo =
        snap && !snap.isAtShellPrompt
          ? inspectMainCliForShell(entry.pid, { cwd: snap.cwd })
          : null;
      entry.tracker.updateCliIntelligence(cliInfo, { isFocused, windowFocused: winFocused });
    } else {
      entry.tracker.evaluate({ isFocused, windowFocused: winFocused });
    }

    const summary = entry.tracker.getSummary();
    maybeNotifyDesktop(entry, summary);
    const serialized = JSON.stringify(summary);
    if (serialized !== entry.lastJson) {
      entry.lastJson = serialized;
      changed.push(summary);
    }
  }

  if (changed.length > 0) {
    sendToRenderer('terminals:status-batch', changed);
    if (remoteServer && remoteServer.running) {
      const remoteBatch = changed
        .map((s) => terminals.get(s.id))
        .filter(Boolean)
        .map(serializeNativeEntryForRemote);
      remoteServer.broadcastStatusBatch(remoteBatch);
    }
    updateWindowTitle();
  }
}

function startProcPolling() {
  if (procPollTimer) clearInterval(procPollTimer);
  procPollTimer = setInterval(pollNativeProcessesOnce, 650);
}

function startX11Bridge() {
  if (process.platform !== 'linux' || x11Bridge) return;
  try {
    const bridgeScript = path.join(__dirname, 'x11-input-bridge.py');
    x11Bridge = spawn('python3', [bridgeScript], {
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    x11Bridge.on('error', () => {});
    if (x11Bridge.stdin) x11Bridge.stdin.on('error', () => {});
    x11Bridge.on('exit', () => {
      x11Bridge = null;
    });
  } catch {
    x11Bridge = null;
  }
}

function isCliSlashCommandText(trimmed) {
  if (!trimmed || !trimmed.startsWith('/')) return false;
  if (
    /^\/(?:home|usr|etc|tmp|var|opt|mnt|proc|dev|srv|root|lib|bin|sbin|Users|Applications|System|Volumes|private)\//.test(
      trimmed
    )
  ) {
    return false;
  }
  return /^\/[a-zA-Z0-9_-]+(?:\s|$)/.test(trimmed);
}

function resolveDefaultSubmitKey(summary, text, explicitSubmitKey = '', { hasImages = false } = {}) {
  if (explicitSubmitKey === 'Return' || explicitSubmitKey === 'alt+m') {
    return explicitSubmitKey;
  }
  const trimmed = String(text || '').trim();
  if (isCliSlashCommandText(trimmed)) {
    return 'Return';
  }
  const isAntigravity =
    summary && (summary.cliBrand === 'antigravity' || summary.fgCommand === 'agy');
  if (isAntigravity && (hasImages || (trimmed && !/^[yn]$/i.test(trimmed)))) {
    return 'alt+m';
  }
  return 'Return';
}

function parseClipboardFileUris(rawUriList) {
  if (!rawUriList || typeof rawUriList !== 'string') return [];
  const results = [];
  const seen = new Set();
  for (const rawLine of rawUriList.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line === 'copy' || line === 'cut') continue;
    if (!/^file:\/\//i.test(line)) continue;
    try {
      const fsPath = fileURLToPath(line);
      const realPath = fs.realpathSync(fsPath);
      if (seen.has(realPath)) continue;
      const st = fs.statSync(realPath);
      if (!st.isFile() || st.size <= 0 || st.size > 25 * 1024 * 1024) continue;
      if (typeof process.getuid === 'function' && st.uid !== process.getuid()) continue;
      seen.add(realPath);
      results.push(realPath);
      if (results.length >= 10) break;
    } catch {
      // ignore invalid or inaccessible URI
    }
  }
  return results;
}

function readX11ClipboardImageFallback() {
  return new Promise((resolve) => {
    if (process.platform !== 'linux' || !process.env.DISPLAY) {
      resolve(null);
      return;
    }
    execFile(
      'xclip',
      ['-selection', 'clipboard', '-t', 'TARGETS', '-o'],
      { timeout: 450, maxBuffer: 64 * 1024 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve(null);
          return;
        }
        const targets = new Set(
          String(stdout)
            .split(/\s+/)
            .map((t) => t.trim().toLowerCase())
            .filter(Boolean)
        );
        const preferred = [
          'image/png',
          'image/bmp',
          'image/x-bmp',
          'image/x-ms-bmp',
          'image/jpeg',
          'image/webp',
          'image/gif',
        ];
        const chosen = preferred.find((t) => targets.has(t));
        if (!chosen) {
          resolve(null);
          return;
        }
        execFile(
          'xclip',
          ['-selection', 'clipboard', '-t', chosen, '-o'],
          { encoding: 'buffer', timeout: 1500, maxBuffer: 26 * 1024 * 1024 },
          (readErr, rawBuf) => {
            if (readErr || !Buffer.isBuffer(rawBuf) || rawBuf.length === 0) {
              resolve(null);
              return;
            }
            try {
              const ni = nativeImage.createFromBuffer(rawBuf);
              if (ni && !ni.isEmpty()) {
                const pngBuf = ni.toPNG();
                if (pngBuf && pngBuf.length > 0) {
                  resolve({
                    ok: true,
                    kind: 'image',
                    fileName: `screenshot-${Date.now()}.png`,
                    mimeType: 'image/png',
                    dataBase64: pngBuf.toString('base64'),
                    size: pngBuf.length,
                  });
                  return;
                }
              }
            } catch {
              // fall through to magic-byte / pure-Node BMP conversion
            }
            const sniffed = sniffBufferMediaFormat(rawBuf);
            if (sniffed && sniffed.ext === '.bmp') {
              const pngBuf = convertBmpBufferToPng(rawBuf);
              if (pngBuf && pngBuf.length > 0) {
                resolve({
                  ok: true,
                  kind: 'image',
                  fileName: `screenshot-${Date.now()}.png`,
                  mimeType: 'image/png',
                  dataBase64: pngBuf.toString('base64'),
                  size: pngBuf.length,
                });
                return;
              }
            }
            if (sniffed && sniffed.kind === 'image') {
              resolve({
                ok: true,
                kind: 'image',
                fileName: `screenshot-${Date.now()}${sniffed.ext}`,
                mimeType: sniffed.mimeType,
                dataBase64: rawBuf.toString('base64'),
                size: rawBuf.length,
              });
              return;
            }
            resolve(null);
          }
        );
      }
    );
  });
}

function sendX11BridgeMessage(payload) {
  if (!x11Bridge && process.platform === 'linux') {
    startX11Bridge();
  }
  if (!x11Bridge || !x11Bridge.stdin || x11Bridge.stdin.destroyed) return false;
  const imgCount = Array.isArray(payload && payload.imagePaths) ? payload.imagePaths.length : 0;
  const lineCount =
    payload && typeof payload.text === 'string' ? payload.text.split('\n').length : 1;
  const extraMs = Math.min(6000, imgCount * 850 + Math.max(0, lineCount - 1) * 90);
  suppressBlurUntil = Date.now() + 750 + extraMs;
  try {
    x11Bridge.stdin.write(JSON.stringify(payload) + '\n');
    return true;
  } catch {
    return false;
  }
}

// ================= IPC SECURITY & HANDLERS =================

function isTrustedIpcEvent(event) {
  if (!event) return false;
  const frame = event.senderFrame;
  if (!frame) return false;
  const cleanUrl = (frame.url || '').split('?')[0].split('#')[0];
  if (
    mainWindow &&
    !mainWindow.isDestroyed() &&
    event.sender === mainWindow.webContents &&
    frame === mainWindow.webContents.mainFrame &&
    cleanUrl === TRUSTED_RENDERER_URL
  ) {
    return true;
  }
  if (
    syncPopupWindow &&
    !syncPopupWindow.isDestroyed() &&
    event.sender === syncPopupWindow.webContents &&
    frame === syncPopupWindow.webContents.mainFrame &&
    cleanUrl === TRUSTED_SYNC_WINDOW_URL
  ) {
    return true;
  }
  return false;
}

function getActiveFocusedSessionSnapshot() {
  let id = focusedTerminalId;
  if (!id || (!terminals.has(id) && !externalTerminals.has(id))) {
    const firstExt = externalTerminals.keys().next();
    const firstNat = terminals.keys().next();
    id = !firstExt.done ? firstExt.value : !firstNat.done ? firstNat.value : null;
  }
  if (!id) return null;
  if (terminals.has(id)) {
    const entry = terminals.get(id);
    const s = entry.tracker.getSummary();
    return {
      id: entry.id,
      title: entry.customTitle || entry.title || path.basename(s.cwd || '') || entry.id,
      cwd: s.cwd || '',
      cliBrand: s.cliBrand || '',
      fgCommand: s.fgCommand || '',
      sessionId: s.sessionId || '',
      resumeCommand: s.resumeCommand || '',
    };
  }
  const ext = externalTerminals.get(id);
  if (ext && ext.summary) {
    const enriched = enrichExternalForRemote(ext.summary);
    return {
      id: ext.id,
      title:
        enriched.customTitle ||
        path.basename(ext.summary.cwd || '') ||
        ext.summary.fgCommand ||
        ext.id,
      cwd: ext.summary.cwd || '',
      cliBrand: ext.summary.cliBrand || '',
      fgCommand: ext.summary.fgCommand || '',
      sessionId: ext.summary.sessionId || '',
      resumeCommand: ext.summary.resumeCommand || '',
    };
  }
  return null;
}

function openOrFocusSyncPopupWindow() {
  if (syncPopupWindow && !syncPopupWindow.isDestroyed()) {
    if (syncPopupWindow.isMinimized()) syncPopupWindow.restore();
    syncPopupWindow.show();
    syncPopupWindow.focus();
    return { ok: true, pinned: syncPopupWindow.isAlwaysOnTop() };
  }

  const initialBg =
    (currentThemeState && currentThemeState.bgApp) ||
    (nativeTheme.shouldUseDarkColors ? '#14171f' : '#f4f6f9');

  syncPopupWindow = new BrowserWindow({
    width: 840,
    height: 700,
    minWidth: 500,
    minHeight: 440,
    center: true,
    frame: true,
    autoHideMenuBar: true,
    backgroundColor: initialBg,
    title: 'CLImates — Sync Session Readout (URL & Code)',
    icon: createAppIcon(false, 64),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
    },
  });

  syncPopupWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const clean = (targetUrl || '').split('?')[0].split('#')[0];
    if (clean !== TRUSTED_SYNC_WINDOW_URL) {
      event.preventDefault();
    }
  });
  syncPopupWindow.webContents.on('will-redirect', (event, targetUrl) => {
    const clean = (targetUrl || '').split('?')[0].split('#')[0];
    if (clean !== TRUSTED_SYNC_WINDOW_URL) {
      event.preventDefault();
    }
  });
  syncPopupWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  syncPopupWindow.on('closed', () => {
    syncPopupWindow = null;
  });

  syncPopupWindow.loadFile(SYNC_WINDOW_INDEX_PATH);
  return { ok: true, pinned: false };
}

function handleTrusted(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedIpcEvent(event)) {
      throw new Error(`Blocked untrusted IPC invoke on ${channel}`);
    }
    return handler(event, ...args);
  });
}

function onTrusted(channel, handler) {
  ipcMain.on(channel, (event, ...args) => {
    if (!isTrustedIpcEvent(event)) return;
    handler(event, ...args);
  });
}

function registerIpcHandlers() {
  handleTrusted('workspace:load', () => {
    return {
      ...workspaceConfig,
      ...getWindowStateSnapshot(),
      homeDir: os.homedir(),
      launchCwd: process.cwd(),
      isSmokeTest: IS_SMOKE_TEST,
    };
  });

  handleTrusted('workspace:save', (_event, partial) => {
    if (!partial || typeof partial !== 'object') return false;
    const allowedKeys = new Set([
      'layoutMode',
      'themePreference',
      'desktopNotifications',
      'soundAlerts',
      'quotaNotifications',
      'userSettings',
      'presets',
      'savedTerminals',
      'externalCustomMeta',
      'fleetPaneOpen',
      'fleetPaneWidth',
    ]);
    const sanitized = {};
    for (const k of Object.keys(partial)) {
      if (allowedKeys.has(k)) sanitized[k] = partial[k];
    }
    workspaceConfig = {
      ...workspaceConfig,
      ...sanitized,
    };
    return saveWorkspaceConfig(workspaceConfig);
  });

  // System Theme IPC
  handleTrusted('theme:get', async () => {
    return currentThemeState || refreshSystemTheme({ forceProbe: false });
  });

  handleTrusted('theme:set-preference', async (_event, pref) => {
    const nextPref = ['system', 'light', 'dark'].includes(pref) ? pref : 'system';
    workspaceConfig.themePreference = nextPref;
    saveWorkspaceConfig(workspaceConfig);
    return refreshSystemTheme({ forceProbe: false });
  });

  // Sandboxed Clipboard IPC
  onTrusted('clipboard:write', (_event, text) => {
    if (typeof text === 'string') {
      clipboard.writeText(text.slice(0, 1048576));
    }
  });

  handleTrusted('clipboard:read', () => {
    return clipboard.readText();
  });

  handleTrusted('clipboard:read-media', async () => {
    // 1. Check copied files from OS file managers (Thunar, Nautilus, Dolphin, Finder)
    try {
      const gnomeFiles = clipboard.read('x-special/gnome-copied-files');
      const uriList = clipboard.read('text/uri-list');
      const filePaths = parseClipboardFileUris(`${gnomeFiles || ''}\n${uriList || ''}`);
      if (filePaths.length > 0) {
        return { ok: true, kind: 'files', filePaths };
      }
    } catch {
      // ignore unavailable clipboard format
    }

    // 2. Native Electron image clipboard (handles PNG, JPEG, GTK PIXMAP, Windows CF_DIB/BMP, macOS TIFF)
    try {
      const img = clipboard.readImage();
      if (img && !img.isEmpty()) {
        const pngBuf = img.toPNG();
        if (pngBuf && pngBuf.length > 0) {
          return {
            ok: true,
            kind: 'image',
            fileName: `screenshot-${Date.now()}.png`,
            mimeType: 'image/png',
            dataBase64: pngBuf.toString('base64'),
            size: pngBuf.length,
          };
        }
      }
    } catch {
      // fall through to X11 xclip target fallback
    }

    // 3. Linux X11 / XRDP (`xrdp-chansrv` `image/bmp`) explicit xclip target fallback
    const x11Img = await readX11ClipboardImageFallback();
    if (x11Img && x11Img.ok) {
      return x11Img;
    }

    return { ok: false, empty: true };
  });

  // External OS Terminals IPC
  handleTrusted('external:scan', async () => {
    const list = await syncExternalTerminalsOnce({ silentInitialNotify: true });
    return list.map(enrichExternalForRemote);
  });

  handleTrusted('external:spawn', async (_event, opts = {}) => {
    return spawnAndDiscoverOsTerminal(opts);
  });

  handleTrusted('external:close', async (_event, { id } = {}) => {
    const rec = externalTerminals.get(id);
    if (!rec || !rec.summary) return false;
    await closeExternalTerminal(rec.summary);
    externalTerminals.delete(id);
    sendToRenderer('external:sync', { changed: [], removedIds: [id] });
    if (remoteServer && remoteServer.running) {
      remoteServer.broadcastExternalSync({ changed: [], removedIds: [id] });
    }
    updateWindowTitle();
    return true;
  });

  // Plan Quota & Token Allowance IPC
  handleTrusted('quota:get', () => {
    return latestQuotaSnapshot || syncQuotaAllowance({ forceEmit: false });
  });

  handleTrusted('quota:refresh', async () => {
    return runMultiServiceQuotaProbe();
  });

  onTrusted('external:focus-window', (_event, { id } = {}) => {
    const rec = externalTerminals.get(id);
    if (rec && rec.summary && (rec.summary.xid || rec.summary.platformApp)) {
      acknowledgeExternalTerminal(id, rec.summary.stepCursor || 999999999);
      const isDocked =
        workspaceConfig.windowMode === 'dock' || workspaceConfig.windowMode === 'rail';
      focusExternalWindow(rec.summary.xid, {
        summary: rec.summary,
        safeBounds:
          isDocked && workspaceConfig.dockReserveSpace
            ? computeAvailableDesktopTileBounds()
            : null,
      });
      setTimeout(() => syncExternalTerminalsOnce(), 250);
    }
  });

  onTrusted('external:live-input', (_event, { id, type = 'text', text = '', key = '' } = {}) => {
    const rec = externalTerminals.get(id);
    if (!rec || !rec.summary || !rec.summary.xid) return;
    if (type === 'key' && !SAFE_X11_KEYS.has(key)) return;
    if (type !== 'text' && type !== 'key' && type !== 'raise') return;
    acknowledgeExternalTerminal(id, rec.summary.stepCursor || 999999999);
    const climatesXid = getWindowXid() || 0;
    sendX11BridgeMessage({
      type,
      targetXid: rec.summary.xid,
      returnXid: climatesXid,
      text: typeof text === 'string' ? text.slice(0, 16384) : '',
      key: typeof key === 'string' ? key : '',
      keepReturnOnTop: workspaceConfig.windowMode === 'window',
    });
  });

  handleTrusted(
    'external:send-input',
    async (
      _event,
      {
        id,
        text = '',
        key = '',
        submit = true,
        submitKey = '',
        imagePaths = [],
        leadChoice = '',
        leadKeys = [],
        repeatCount = 1,
      } = {}
    ) => {
      const rec = externalTerminals.get(id);
      if (!rec || !rec.summary || (!rec.summary.xid && !rec.summary.platformApp)) return false;
      if (key && !SAFE_X11_KEYS.has(key)) return false;
      acknowledgeExternalTerminal(id, rec.summary.stepCursor || 999999999);
      const climatesXid = getWindowXid() || 0;
      const keepTop = workspaceConfig.windowMode === 'window';
      const safeImagePaths = Array.isArray(imagePaths)
        ? imagePaths.filter((p) => typeof p === 'string' && p.length > 0).slice(0, 6)
        : [];
      const resolvedSubmitKey = resolveDefaultSubmitKey(rec.summary, text, submitKey, {
        hasImages: safeImagePaths.length > 0,
      });
      const safeLeadChoice = /^[1-9]$/.test(String(leadChoice || '').trim())
        ? String(leadChoice).trim()
        : '';
      const safeLeadKeys = Array.isArray(leadKeys)
        ? leadKeys.filter((k) => SAFE_X11_KEYS.has(k)).slice(0, 20)
        : [];
      const safeRepeatCount = Math.max(1, Math.min(12, Number(repeatCount) || 1));

      if (process.platform !== 'linux') {
        sendPlatformExternalInput(
          rec.summary,
          {
            text: String(text || '').slice(0, 32768),
            key,
            submit: Boolean(submit),
            submitKey: resolvedSubmitKey,
            leadChoice: safeLeadChoice,
            leadKeys: safeLeadKeys,
            repeatCount: safeRepeatCount,
          },
          { returnHwnd: climatesXid, keepReturnOnTop: keepTop }
        );
      } else if (key) {
        sendX11BridgeMessage({
          type: 'key',
          targetXid: rec.summary.xid,
          returnXid: climatesXid,
          key,
          repeatCount: safeRepeatCount,
          keepReturnOnTop: keepTop,
        });
      } else if (
        text ||
        submit ||
        safeImagePaths.length > 0 ||
        safeLeadChoice ||
        safeLeadKeys.length > 0
      ) {
        sendX11BridgeMessage({
          type: 'submit_text',
          targetXid: rec.summary.xid,
          returnXid: climatesXid,
          text: String(text || '').slice(0, 32768),
          imagePaths: safeImagePaths,
          leadChoice: safeLeadChoice,
          leadKeys: safeLeadKeys,
          isAiCli: Boolean(rec.summary.cliBrand),
          submit: Boolean(submit),
          submitKey: resolvedSubmitKey,
          keepReturnOnTop: keepTop,
        });
      }
      if (key === 'Escape' || key === 'ctrl+c') {
        setTimeout(() => syncExternalTerminalsOnce(), 180);
      }
      setTimeout(() => syncExternalTerminalsOnce(), 520);
      return true;
    }
  );

  handleTrusted('external:tile-windows', async (_event, { ids = [] } = {}) => {
    const safeIds = Array.isArray(ids) ? ids : [];
    let targetRecs = safeIds
      .map((id) => externalTerminals.get(id))
      .filter((r) => r && r.summary && (r.summary.xid || r.summary.platformApp));
    if (targetRecs.length === 0) {
      targetRecs = Array.from(externalTerminals.values()).filter(
        (r) => r.summary && (r.summary.xid || r.summary.platformApp)
      );
    }
    if (targetRecs.length === 0) return false;
    const targets =
      process.platform === 'linux'
        ? targetRecs.map((r) => r.summary.xid).filter(Boolean)
        : targetRecs.map((r) => r.summary);
    if (targets.length === 0) return false;
    return tileExternalWindowsOnScreen(targets, computeAvailableDesktopTileBounds());
  });

  handleTrusted('external:adopt', async (_event, { id } = {}) => {
    const rec = externalTerminals.get(id);
    if (!rec || !rec.summary) return null;
    const launchParams = await releaseExternalForAdoption(rec.summary);
    externalTerminals.delete(id);
    sendToRenderer('external:sync', { changed: [], removedIds: [id] });
    updateWindowTitle();
    return launchParams;
  });

  // Window & Left-Dock IPC
  handleTrusted('window:set-mode', (_event, mode) => {
    if (!['window', 'dock', 'rail'].includes(mode)) return getWindowStateSnapshot();
    return applyWindowMode(mode);
  });

  handleTrusted('window:update-dock-prefs', (_event, prefs = {}) => {
    if (typeof prefs.dockReserveSpace === 'boolean') {
      workspaceConfig.dockReserveSpace = prefs.dockReserveSpace;
    }
    if (typeof prefs.dockAlwaysOnTop === 'boolean') {
      workspaceConfig.dockAlwaysOnTop = prefs.dockAlwaysOnTop;
      if (
        mainWindow &&
        !mainWindow.isDestroyed() &&
        (workspaceConfig.windowMode === 'dock' || workspaceConfig.windowMode === 'rail')
      ) {
        mainWindow.setAlwaysOnTop(workspaceConfig.dockAlwaysOnTop);
      }
    }
    if (typeof prefs.dockAutoCollapse === 'boolean') {
      workspaceConfig.dockAutoCollapse = prefs.dockAutoCollapse;
    }
    if (typeof prefs.dockSplitRatio === 'number') {
      workspaceConfig.dockSplitRatio = Math.min(0.8, Math.max(0.2, prefs.dockSplitRatio));
    }
    if (typeof prefs.dockConsoleOpen === 'boolean') {
      workspaceConfig.dockConsoleOpen = prefs.dockConsoleOpen;
    }
    if (typeof prefs.dockWidth === 'number') {
      const clamped = Math.min(
        MAX_DOCK_WIDTH,
        Math.max(MIN_DOCK_WIDTH, Math.round(prefs.dockWidth))
      );
      workspaceConfig.dockWidth = clamped;
      if (mainWindow && !mainWindow.isDestroyed() && workspaceConfig.windowMode === 'dock') {
        const geom = computeLeftDockGeometry(clamped);
        mainWindow.setBounds({
          x: geom.x,
          y: geom.y,
          width: clamped,
          height: geom.height,
        });
      }
    }

    if (prefs.commitStrut !== false) {
      syncX11Strut();
      saveWorkspaceConfig(workspaceConfig);
    }
    broadcastWindowState();
    return getWindowStateSnapshot();
  });

  handleTrusted('window:get-bounds', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    return mainWindow.getBounds();
  });

  onTrusted('window:set-bounds', (_event, bounds) => {
    if (!mainWindow || mainWindow.isDestroyed() || !bounds) return;
    if (workspaceConfig.windowMode !== 'window') return;
    const b = {
      x: Math.round(Number(bounds.x) || 0),
      y: Math.round(Number(bounds.y) || 0),
      width: Math.max(760, Math.round(Number(bounds.width) || 1200)),
      height: Math.max(480, Math.round(Number(bounds.height) || 800)),
    };
    mainWindow.setBounds(b);
    workspaceConfig.windowBounds = b;
  });

  onTrusted('window:control', (_event, action) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (action === 'minimize') {
      mainWindow.minimize();
    } else if (action === 'maximize') {
      if (workspaceConfig.windowMode !== 'window') {
        applyWindowMode('window');
      } else if (mainWindow.isMaximized()) {
        mainWindow.unmaximize();
      } else {
        mainWindow.maximize();
      }
      broadcastWindowState();
    } else if (action === 'lower') {
      const xid = getWindowXid();
      if (xid && process.platform === 'linux') {
        execFile(
          'python3',
          [
            '-c',
            "import ctypes,sys;x=ctypes.cdll.LoadLibrary('libX11.so.6');x.XOpenDisplay.restype=ctypes.c_void_p;d=x.XOpenDisplay(None);d and (x.XLowerWindow(d,ctypes.c_ulong(int(sys.argv[1]))),x.XFlush(d),x.XCloseDisplay(d))",
            String(xid),
          ],
          () => {}
        );
      }
      mainWindow.blur();
    } else if (action === 'close') {
      isQuitting = true;
      app.quit();
    }
  });

  handleTrusted('dialog:pick-directory', async (_event, defaultPath) => {
    if (!mainWindow) return null;
    const safeDefault =
      typeof defaultPath === 'string' && fs.existsSync(defaultPath) ? defaultPath : os.homedir();
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose Working Directory',
      defaultPath: safeDefault,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths.length) return null;
    return res.filePaths[0];
  });

  handleTrusted('shell:open-external', async (_event, rawUrl) => {
    if (typeof rawUrl !== 'string' || rawUrl.length > 2048) return false;
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return false;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;

    if (parsed.hostname === '0.0.0.0') {
      parsed.hostname = '127.0.0.1';
    }

    const hn = parsed.hostname.toLowerCase();
    const ipv4Match = hn.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    let isPrivateIpv4 = false;
    if (ipv4Match) {
      const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
      isPrivateIpv4 =
        a === 127 ||
        a === 10 ||
        (a === 192 && b === 168) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 100 && b >= 64 && b <= 127);
    }

    const isLocalDev =
      isPrivateIpv4 ||
      hn === 'localhost' ||
      hn === '[::1]' ||
      hn.endsWith('.localhost') ||
      hn.endsWith('.local') ||
      hn.endsWith('.ts.net');

    if (!isLocalDev && mainWindow && !mainWindow.isDestroyed()) {
      const { response } = await dialog.showMessageBox(mainWindow, {
        type: 'question',
        buttons: ['Open Link', 'Cancel'],
        defaultId: 0,
        cancelId: 1,
        title: 'Open External Link',
        message: 'Open this URL in your default browser?',
        detail: parsed.href,
      });
      if (response !== 0) return false;
    }

    await shell.openExternal(parsed.href);
    return true;
  });

  handleTrusted('terminals:create', (_event, opts = {}) => {
    if (!ptyWorker) startPtyWorker();
    const {
      id,
      title = '',
      customTitle = '',
      color = 'system',
      note = '',
      cols = 100,
      rows = 30,
      cwd = os.homedir(),
      roleOverride = '',
      initialCommand = '',
    } = opts;
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{3,64}$/.test(id)) {
      throw new Error('Invalid terminal ID');
    }

    const tracker = new TerminalStatusTracker(id, {
      cwd,
      roleOverride,
      oscSecret: OSC_SECRET,
    });
    const entry = {
      id,
      title: String(title || '').slice(0, 120),
      customTitle: String(customTitle || '').slice(0, 120),
      color: String(color || 'system'),
      note: String(note || '').slice(0, 200),
      pid: null,
      tracker,
      scrollback: new ScrollbackBuffer(),
      lastJson: '',
      notifiedAttention: false,
    };
    terminals.set(id, entry);

    ptyWorker.send({
      type: 'spawn',
      id,
      cols,
      rows,
      cwd,
      initialCommand,
    });

    if (remoteServer && remoteServer.running) {
      remoteServer.broadcastTerminalCreated(serializeNativeEntryForRemote(entry));
    }

    return tracker.getSummary();
  });

  onTrusted('terminals:write', (_event, { id, data } = {}) => {
    const entry = terminals.get(id);
    if (entry) {
      entry.tracker.recordUserInput();
      emitStatusIfChanged(entry);
    }
    if (ptyWorker && typeof id === 'string' && typeof data === 'string') {
      ptyWorker.send({ type: 'write', id, data });
    }
  });

  onTrusted('terminals:resize', (_event, { id, cols, rows } = {}) => {
    if (ptyWorker && typeof id === 'string') {
      ptyWorker.send({ type: 'resize', id, cols, rows });
    }
  });

  onTrusted('terminals:signal', (_event, { id, signal } = {}) => {
    if (ptyWorker && typeof id === 'string') {
      ptyWorker.send({ type: 'signal', id, signal });
    }
  });

  onTrusted('terminals:kill', (_event, { id } = {}) => {
    if (typeof id !== 'string') return;
    terminals.delete(id);
    updateWindowTitle();
    if (ptyWorker) {
      ptyWorker.send({ type: 'kill', id });
    }
    if (remoteServer && remoteServer.running) {
      remoteServer.broadcastPtyExit({ id, exitCode: 0, signal: 'SIGTERM' });
    }
  });

  onTrusted('terminals:set-focus', (_event, { id } = {}) => {
    focusedTerminalId = typeof id === 'string' ? id : null;
    if (focusedTerminalId) {
      const entry = terminals.get(focusedTerminalId);
      if (entry && entry.tracker.needsAttention) {
        entry.tracker.acknowledge();
        emitStatusIfChanged(entry, true);
      }
      const ext = externalTerminals.get(focusedTerminalId);
      if (ext && ext.summary && ext.summary.needsAttention) {
        acknowledgeExternalTerminal(
          focusedTerminalId,
          ext.summary.stepCursor || 999999999
        );
        syncExternalTerminalsOnce();
      }
    }
  });

  onTrusted('terminals:acknowledge', (_event, { id } = {}) => {
    const entry = terminals.get(id);
    if (entry) {
      entry.tracker.acknowledge();
      emitStatusIfChanged(entry, true);
      return;
    }
    const ext = externalTerminals.get(id);
    if (ext) {
      acknowledgeExternalTerminal(
        id,
        ext.summary ? ext.summary.stepCursor || 999999999 : 999999999
      );
      syncExternalTerminalsOnce();
    }
  });

  onTrusted('terminals:acknowledge-all', () => {
    const batch = [];
    for (const entry of terminals.values()) {
      if (entry.tracker.needsAttention) {
        entry.tracker.acknowledge();
        const s = entry.tracker.getSummary();
        entry.lastJson = JSON.stringify(s);
        batch.push(s);
      }
    }
    for (const ext of externalTerminals.values()) {
      if (ext.summary && ext.summary.needsAttention) {
        acknowledgeExternalTerminal(ext.id, ext.summary.stepCursor || 999999999);
      }
    }
    if (batch.length > 0) {
      sendToRenderer('terminals:status-batch', batch);
      if (remoteServer && remoteServer.running) {
        const remoteBatch = batch
          .map((s) => terminals.get(s.id))
          .filter(Boolean)
          .map(serializeNativeEntryForRemote);
        remoteServer.broadcastStatusBatch(remoteBatch);
      }
    }
    syncExternalTerminalsOnce();
    updateWindowTitle();
  });

  onTrusted('terminals:update-meta', (_event, { id, title, customTitle, color, note, roleOverride } = {}) => {
    const entry = terminals.get(id);
    if (entry) {
      if (typeof title === 'string') entry.title = title.slice(0, 120);
      if (typeof customTitle === 'string') entry.customTitle = customTitle.slice(0, 120);
      if (typeof color === 'string') entry.color = color;
      if (typeof note === 'string') entry.note = note.slice(0, 200);
      if (typeof roleOverride === 'string') {
        entry.tracker.roleOverride = roleOverride;
        entry.tracker.evaluate({
          isFocused: focusedTerminalId === id && workspaceConfig.windowMode !== 'rail',
          windowFocused: mainWindow ? mainWindow.isFocused() : true,
        });
      }
      emitStatusIfChanged(entry, true);
      return;
    }

    const ext = externalTerminals.get(id);
    if (ext && ext.summary) {
      const patch = {};
      if (typeof customTitle === 'string') patch.customTitle = customTitle;
      else if (typeof title === 'string') patch.customTitle = title;
      if (typeof color === 'string') patch.color = color;
      if (typeof note === 'string') patch.note = note;
      if (typeof roleOverride === 'string') patch.roleOverride = roleOverride;

      const { metaMap } = writeExternalSessionMeta(
        workspaceConfig.externalCustomMeta || {},
        ext.summary,
        patch,
        { allSummaries: getAllActiveExternalSummaries(ext.summary) }
      );
      workspaceConfig.externalCustomMeta = metaMap;
      saveWorkspaceConfig(workspaceConfig);

      const enriched = enrichExternalForRemote(ext.summary);
      if (remoteServer && remoteServer.running) {
        remoteServer.broadcastExternalSync({ changed: [enriched], removedIds: [] });
      }
    }
  });

  // Tailscale Remote Server IPC
  handleTrusted('remote:get-status', async () => {
    const srv = ensureRemoteServer();
    if (!srv.running) {
      await srv.refreshTailscaleBinding();
    }
    return {
      ...srv.getServerStatus({ includeSecrets: true }),
      activeSession: getActiveFocusedSessionSnapshot(),
    };
  });

  handleTrusted('remote:open-sync-window', () => {
    return openOrFocusSyncPopupWindow();
  });

  handleTrusted('remote:set-sync-window-pin', (_event, pinned) => {
    if (!syncPopupWindow || syncPopupWindow.isDestroyed()) {
      return { ok: false, pinned: false };
    }
    const nextPin = Boolean(pinned);
    syncPopupWindow.setAlwaysOnTop(nextPin);
    return { ok: true, pinned: syncPopupWindow.isAlwaysOnTop() };
  });

  handleTrusted('remote:set-enabled', async (_event, { enabled, port } = {}) => {
    return setRemoteServerEnabled(Boolean(enabled), port);
  });

  handleTrusted('remote:rotate-token', () => {
    const srv = ensureRemoteServer();
    return srv.rotateToken();
  });

  handleTrusted('remote:refresh-tailscale', async () => {
    const srv = ensureRemoteServer();
    return srv.refreshTailscaleBinding();
  });

  // Session Transcript, Artifact, & Allowlisted Media IPC (for Desktop Transcript Viewer)
  const getSummaryByAnyId = (id) => {
    if (!id || typeof id !== 'string') return null;
    const nat = terminals.get(id);
    if (nat && nat.tracker) return nat.tracker.getSummary();
    const ext = externalTerminals.get(id);
    if (ext && ext.summary) return ext.summary;
    return null;
  };

  const resolveForDesktopIpc = (summary, requestedPath) => {
    let resolved = resolveAuthorizedSessionFile(summary, requestedPath);
    if (!resolved.ok && resolved.status === 403 && summary && summary.hasOlderHistory) {
      const full = readFullSessionTranscript(summary);
      if (full) {
        resolved = resolveAuthorizedSessionFile({ ...summary, ...full }, requestedPath);
      }
    }
    return resolved;
  };

  const detectSessionCliBrand = (summary) => {
    const s = summary || {};
    const brand = String(s.cliBrand || '').toLowerCase();
    const cmd = String(s.fgCommand || '').toLowerCase();
    if (brand === 'antigravity' || cmd === 'agy' || cmd.startsWith('agy ')) return 'antigravity';
    if (brand === 'claude' || cmd === 'claude' || cmd.startsWith('claude ')) return 'claude';
    if (brand === 'codex' || cmd === 'codex' || cmd.startsWith('codex ')) return 'codex';
    return '';
  };

  executeSessionModelSwitch = async (id, { modelId = '', effort = '' } = {}) => {
    const nat = terminals.get(id);
    const ext = externalTerminals.get(id);
    const summary = nat && nat.tracker ? nat.tracker.getSummary() : ext ? ext.summary : null;
    if (!summary) return { ok: false, status: 404, error: 'Session not found' };

    const cliBrand = detectSessionCliBrand(summary) || 'antigravity';
    const catalog = await listCliModels(cliBrand);
    const resolved = resolveModelSwitchCommand({
      cliBrand,
      modelId,
      effort,
      currentModel: summary.modelName || summary.modelId || '',
      catalogModels: catalog.models || [],
    });
    if (!resolved.ok) {
      return { ok: false, status: 400, error: resolved.error };
    }

    const optKeys = [
      id,
      summary.sessionId || '',
      summary.cliPid ? `pid:${summary.cliPid}` : '',
    ].filter(Boolean);
    setOptimisticSessionModel(optKeys, resolved.targetMeta);

    const applyOptimisticFields = (targetObj) => {
      if (!targetObj || !resolved.targetMeta) return;
      targetObj.modelId = resolved.targetMeta.modelId || targetObj.modelId || '';
      targetObj.modelFamily = resolved.targetMeta.familyId || targetObj.modelFamily || '';
      targetObj.modelName =
        resolved.targetMeta.displayName || resolved.targetMeta.modelId || targetObj.modelName || '';
      targetObj.modelShort = resolved.targetMeta.shortLabel || targetObj.modelShort || '';
      targetObj.reasoningEffort = resolved.targetMeta.effort || '';
    };

    const isBusy = Boolean(
      summary.isMidTurn ||
        summary.status === 'running' ||
        summary.phase === 'thinking' ||
        summary.phase === 'tool_running'
    );
    const leadKeys =
      cliBrand === 'antigravity' && !isBusy ? ['Escape', 'ctrl+u'] : ['ctrl+u'];

    if (ext && ext.summary) {
      applyOptimisticFields(ext.summary);
      sendToRenderer('external:sync', { changed: [ext.summary], removedIds: [] });
      if (remoteServer && remoteServer.running) {
        remoteServer.broadcastExternalSync({
          changed: [enrichExternalForRemote(ext.summary)],
          removedIds: [],
        });
      }

      const climatesFocused =
        mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused();
      const returnXid = climatesFocused ? getWindowXid() || 0 : 0;
      const keepTop = Boolean(climatesFocused && workspaceConfig.windowMode === 'window');

      const deliverExtCmd = (cmdStr, keysBefore) => {
        if (process.platform !== 'linux') {
          sendPlatformExternalInput(
            ext.summary,
            {
              text: cmdStr,
              submit: true,
              submitKey: 'Return',
              leadKeys: keysBefore,
            },
            { returnHwnd: returnXid, keepReturnOnTop: keepTop }
          );
        } else {
          sendX11BridgeMessage({
            type: 'submit_text',
            targetXid: ext.summary.xid,
            returnXid,
            text: cmdStr,
            leadKeys: keysBefore,
            submit: true,
            submitKey: 'Return',
            keepReturnOnTop: keepTop,
          });
        }
      };

      deliverExtCmd(resolved.command, leadKeys);
      if (resolved.extraCommand) {
        setTimeout(() => deliverExtCmd(resolved.extraCommand, ['ctrl+u']), 480);
      }
      setTimeout(() => syncExternalTerminalsOnce(), 520);
      setTimeout(() => syncExternalTerminalsOnce(), 1150);
    } else if (nat && ptyWorker) {
      if (nat.tracker && nat.tracker.cliInfo) {
        applyOptimisticFields(nat.tracker.cliInfo);
      }
      emitStatusIfChanged(nat, true);

      const writePtyCmd = (cmdStr, sendEscFirst) => {
        let delay = 0;
        if (sendEscFirst) {
          ptyWorker.send({ type: 'write', id, data: '\x1b' });
          delay += 75;
        }
        setTimeout(() => {
          ptyWorker.send({
            type: 'write',
            id,
            data: `\x15\x1b[200~${cmdStr}\x1b[201~`,
          });
        }, delay);
        setTimeout(() => {
          ptyWorker.send({ type: 'write', id, data: '\r' });
        }, delay + 140);
      };

      writePtyCmd(resolved.command, cliBrand === 'antigravity' && !isBusy);
      if (resolved.extraCommand) {
        setTimeout(() => writePtyCmd(resolved.extraCommand, false), 520);
      }
    }

    return {
      ok: true,
      id,
      cliBrand,
      command: resolved.command,
      model: resolved.targetMeta,
    };
  };

  handleTrusted('models:list', async (_event, { cliBrand = 'antigravity', forceRefresh = false } = {}) => {
    return listCliModels(cliBrand, { forceRefresh: Boolean(forceRefresh) });
  });

  handleTrusted('session:set-model', async (_event, { id, modelId = '', effort = '' } = {}) => {
    return executeSessionModelSwitch(id, { modelId, effort });
  });

  handleTrusted('dialog:pick-files', async () => {
    if (!mainWindow || mainWindow.isDestroyed()) return [];
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Attach Files or Images to Studio',
      properties: ['openFile', 'multiSelections'],
    });
    if (res.canceled || !Array.isArray(res.filePaths)) return [];
    return res.filePaths;
  });

  handleTrusted(
    'session:stage-attachment',
    (_event, { id, fileName = '', dataBase64 = '', sourcePath = '' } = {}) => {
      const summary = getSummaryByAnyId(id);
      if (!summary) return { ok: false, error: 'Session not found' };
      return stageSessionAttachment(summary, {
        fileName,
        dataBase64,
        sourcePath,
        normalizeImageBuffer: (rawBuf) => {
          const ni = nativeImage.createFromBuffer(rawBuf);
          return ni && !ni.isEmpty() ? ni.toPNG() : null;
        },
      });
    }
  );

  handleTrusted('session:read-transcript', (_event, { id } = {}) => {
    const summary = getSummaryByAnyId(id);
    if (!summary) return { ok: false, error: 'Session not found' };
    const full = readFullSessionTranscript(summary);
    return {
      ok: true,
      id,
      feed: full ? full.feed : summary.feed || [],
      feedTotalCount: full ? full.feedTotalCount : (summary.feed || []).length,
      hasOlderHistory: false,
      artifacts: full ? full.artifacts : summary.artifacts || [],
    };
  });

  handleTrusted('session:read-artifact', (_event, { id, filePath } = {}) => {
    const summary = getSummaryByAnyId(id);
    const resolved = resolveForDesktopIpc(summary, filePath);
    if (!resolved.ok) {
      return { ok: false, status: resolved.status || 403, error: resolved.error || 'Forbidden' };
    }
    if (resolved.kind === 'image' || resolved.kind === 'pdf') {
      if (resolved.size > 15 * 1024 * 1024) {
        return { ok: false, status: 413, error: 'Media exceeds 15 MiB inline IPC limit' };
      }
      const mimeBase = resolved.mimeType.split(';')[0].trim();
      const buf = fs.readFileSync(resolved.realPath);
      return {
        ok: true,
        name: resolved.name,
        path: resolved.realPath,
        kind: resolved.kind,
        mimeType: resolved.mimeType,
        size: resolved.size,
        mtimeMs: resolved.mtimeMs,
        dataUrl: `data:${mimeBase};base64,${buf.toString('base64')}`,
      };
    }
    const content = fs.readFileSync(resolved.realPath, 'utf8');
    return {
      ok: true,
      name: resolved.name,
      path: resolved.realPath,
      kind: resolved.kind,
      mimeType: resolved.mimeType,
      size: resolved.size,
      mtimeMs: resolved.mtimeMs,
      content,
    };
  });

  handleTrusted('session:read-asset', (_event, { id, filePath } = {}) => {
    const summary = getSummaryByAnyId(id);
    const resolved = resolveForDesktopIpc(summary, filePath);
    if (!resolved.ok) {
      return { ok: false, status: resolved.status || 403, error: resolved.error || 'Forbidden' };
    }
    if (resolved.size > 15 * 1024 * 1024) {
      return { ok: false, status: 413, error: 'Image exceeds 15 MiB inline IPC limit' };
    }
    const mimeBase = resolved.mimeType.split(';')[0].trim();
    const buf = fs.readFileSync(resolved.realPath);
    return {
      ok: true,
      name: resolved.name,
      path: resolved.realPath,
      kind: resolved.kind,
      mimeType: resolved.mimeType,
      size: resolved.size,
      dataUrl: `data:${mimeBase};base64,${buf.toString('base64')}`,
    };
  });

  handleTrusted('session:read-fleet-item', (_event, { id, itemType = '', itemId = '' } = {}) => {
    const summary = getSummaryByAnyId(id);
    if (!summary) return { ok: false, status: 404, error: 'Session not found' };
    return readFleetItemDetail(summary, { itemType, itemId });
  });

  handleTrusted('fleet:list-conversations', (_event, { limit = 90 } = {}) => {
    return {
      ok: true,
      conversations: listConversationsCatalog({ limit: Math.max(10, Math.min(180, Number(limit) || 90)) }),
    };
  });

  handleTrusted(
    'fleet:read-conversation',
    (_event, { cliBrand = 'antigravity', conversationId = '', parentSessionId = '', cwd = '' } = {}) => {
      return readConversationForReader({
        cliBrand,
        conversationId,
        parentSessionId,
        cwd,
      });
    }
  );

  handleTrusted(
    'fleet:read-conversation-media',
    (
      _event,
      {
        cliBrand = 'antigravity',
        conversationId = '',
        parentSessionId = '',
        cwd = '',
        filePath = '',
        mode = 'artifact',
      } = {}
    ) => {
      const reader = readConversationForReader({
        cliBrand,
        conversationId,
        parentSessionId,
        cwd,
      });
      if (!reader || !reader.ok || !reader.virtualSummary) {
        return { ok: false, status: 404, error: 'Conversation not found' };
      }
      const resolved = resolveAuthorizedSessionFile(reader.virtualSummary, filePath);
      if (!resolved.ok) {
        return { ok: false, status: resolved.status || 403, error: resolved.error || 'Forbidden' };
      }
      if (mode === 'asset' || resolved.kind === 'image' || resolved.kind === 'pdf') {
        if (resolved.size > 15 * 1024 * 1024) {
          return { ok: false, status: 413, error: 'Media exceeds 15 MiB inline IPC limit' };
        }
        const mimeBase = resolved.mimeType.split(';')[0].trim();
        const buf = fs.readFileSync(resolved.realPath);
        return {
          ok: true,
          name: resolved.name,
          path: resolved.realPath,
          kind: resolved.kind,
          mimeType: resolved.mimeType,
          size: resolved.size,
          mtimeMs: resolved.mtimeMs,
          dataUrl: `data:${mimeBase};base64,${buf.toString('base64')}`,
        };
      }
      return {
        ok: true,
        name: resolved.name,
        path: resolved.realPath,
        kind: resolved.kind,
        mimeType: resolved.mimeType,
        size: resolved.size,
        mtimeMs: resolved.mtimeMs,
        content: fs.readFileSync(resolved.realPath, 'utf8'),
      };
    }
  );
}

// ================= TAILSCALE REMOTE SERVER INTEGRATION =================

let lastWindowSourcesCache = { ts: 0, sources: [] };

async function captureExternalWindowFrame(extId) {
  const rec = externalTerminals.get(extId);
  if (!rec || !rec.summary || !rec.summary.xid) return null;
  const targetPrefix = `window:${rec.summary.xid}:`;

  try {
    const now = Date.now();
    if (now - lastWindowSourcesCache.ts > 180) {
      const sources = await desktopCapturer.getSources({
        types: ['window'],
        thumbnailSize: { width: 960, height: 720 },
        fetchWindowIcons: false,
      });
      lastWindowSourcesCache = { ts: now, sources };
    }
    const matched = lastWindowSourcesCache.sources.find(
      (s) => s && typeof s.id === 'string' && s.id.startsWith(targetPrefix)
    );
    if (!matched || !matched.thumbnail || matched.thumbnail.isEmpty()) {
      return null;
    }
    const jpegBuf = matched.thumbnail.toJPEG(74);
    if (!jpegBuf || jpegBuf.length === 0) return null;
    return `data:image/jpeg;base64,${jpegBuf.toString('base64')}`;
  } catch {
    return null;
  }
}

async function spawnAndDiscoverOsTerminal(opts = {}) {
  if (IS_SMOKE_TEST) return null;
  const cwd = typeof opts.cwd === 'string' && opts.cwd ? opts.cwd : os.homedir();
  const initialCommand = typeof opts.initialCommand === 'string' ? opts.initialCommand : '';
  const title = typeof opts.title === 'string' ? opts.title.trim().slice(0, 120) : '';
  const color = typeof opts.color === 'string' ? opts.color : 'system';
  const note = typeof opts.note === 'string' ? opts.note.trim().slice(0, 200) : '';

  const expandedCwd = cwd.startsWith('~/')
    ? path.join(os.homedir(), cwd.slice(2))
    : cwd === '~'
      ? os.homedir()
      : cwd;

  const beforeIds = new Set(externalTerminals.keys());
  const ok = spawnDedicatedOsTerminal({ cwd: expandedCwd, initialCommand });
  if (!ok) return null;

  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 150));
    const list = await syncExternalTerminalsOnce({ silentInitialNotify: true });
    const added = list.find((item) => !beforeIds.has(item.id));
    if (added) {
      if (title || note || (color && color !== 'system')) {
        const { metaMap } = writeExternalSessionMeta(
          workspaceConfig.externalCustomMeta || {},
          added,
          {
            customTitle: title,
            color: color && color !== 'system' ? color : 'system',
            colorPinned: Boolean(color && color !== 'system'),
            note,
          },
          { allSummaries: getAllActiveExternalSummaries(added) }
        );
        workspaceConfig.externalCustomMeta = metaMap;
        saveWorkspaceConfig(workspaceConfig);
      }
      const enriched = enrichExternalForRemote(added);
      if (title || note || (color && color !== 'system')) {
        sendToRenderer('terminals:remote-meta', {
          id: added.id,
          sessionId: added.sessionId || '',
          cwd: added.cwd,
          customTitle: enriched.customTitle || '',
          color: enriched.color || 'system',
          note: enriched.note || '',
          roleOverride: enriched.roleOverride || '',
        });
        if (remoteServer && remoteServer.running) {
          remoteServer.broadcastExternalSync({ changed: [enriched], removedIds: [] });
        }
      }
      return enriched;
    }
  }
  return null;
}

function spawnNativeFromRemote(opts = {}) {
  if (!ptyWorker) startPtyWorker();
  const seq = remoteTermSeq++;
  const id = `rterm-${Date.now().toString(36)}-${seq}`;
  const cwd = opts.cwd || os.homedir();
  const roleOverride = typeof opts.roleOverride === 'string' ? opts.roleOverride : '';
  const customTitle = typeof opts.title === 'string' ? opts.title.trim().slice(0, 120) : '';
  const color = typeof opts.color === 'string' ? opts.color : 'system';
  const note = typeof opts.note === 'string' ? opts.note.trim().slice(0, 200) : '';
  const cols = Math.max(20, Math.min(500, Number(opts.cols) || 90));
  const rows = Math.max(5, Math.min(250, Number(opts.rows) || 28));
  const initialCommand = typeof opts.initialCommand === 'string' ? opts.initialCommand : '';

  const tracker = new TerminalStatusTracker(id, {
    cwd,
    roleOverride,
    oscSecret: OSC_SECRET,
  });
  const entry = {
    id,
    title: customTitle,
    customTitle,
    color,
    note,
    pid: null,
    tracker,
    scrollback: new ScrollbackBuffer(),
    lastJson: '',
    notifiedAttention: false,
  };
  terminals.set(id, entry);

  ptyWorker.send({
    type: 'spawn',
    id,
    cols,
    rows,
    cwd,
    initialCommand,
  });

  const descriptor = serializeNativeEntryForRemote(entry);
  sendToRenderer('terminals:remote-created', descriptor);
  if (remoteServer && remoteServer.running) {
    remoteServer.broadcastTerminalCreated(descriptor);
  }
  updateWindowTitle();
  return descriptor;
}

function ensureRemoteServer() {
  if (remoteServer) return remoteServer;

  remoteServer = new TailscaleRemoteServer({
    configDir: CONFIG_DIR,
    homeDir: os.homedir(),
    mode: 'integrated',
    getNativeTerminals: () => Array.from(terminals.values()).map(serializeNativeEntryForRemote),
    getExternalTerminals: () =>
      Array.from(externalTerminals.values()).map((e) => enrichExternalForRemote(e.summary)),
    getScrollback: (id) => {
      const entry = terminals.get(id);
      return entry ? entry.scrollback.get() : '';
    },
    getPresets: () => workspaceConfig.presets || DEFAULT_PRESETS,
    getQuota: () => latestQuotaSnapshot || syncQuotaAllowance({ forceEmit: false }),
    refreshQuota: async () => {
      return runMultiServiceQuotaProbe();
    },
    scanExternal: async () => {
      const list = await syncExternalTerminalsOnce({ silentInitialNotify: true });
      return list.map(enrichExternalForRemote);
    },
    spawnOsTerminal: async (opts) => spawnAndDiscoverOsTerminal(opts),
    captureExternalWindowFrame: async (extId) => captureExternalWindowFrame(extId),
    createTerminal: async (opts) => spawnNativeFromRemote(opts),
    writeTerminal: (id, data) => {
      const entry = terminals.get(id);
      if (entry) {
        entry.tracker.recordUserInput();
        emitStatusIfChanged(entry);
      }
      if (ptyWorker && typeof id === 'string' && typeof data === 'string') {
        ptyWorker.send({ type: 'write', id, data });
      }
    },
    resizeTerminal: (id, cols, rows) => {
      if (ptyWorker && typeof id === 'string' && terminals.has(id)) {
        ptyWorker.send({ type: 'resize', id, cols, rows });
      }
    },
    signalTerminal: (id, signal) => {
      if (ptyWorker && typeof id === 'string' && terminals.has(id)) {
        ptyWorker.send({ type: 'signal', id, signal });
      }
    },
    killTerminal: async (id) => {
      if (typeof id !== 'string') return;
      if (terminals.has(id)) {
        terminals.delete(id);
        updateWindowTitle();
        if (ptyWorker) {
          ptyWorker.send({ type: 'kill', id });
        }
        sendToRenderer('terminals:exit', { id, exitCode: 0, signal: 'SIGTERM', hadEntry: true });
        if (remoteServer && remoteServer.running) {
          remoteServer.broadcastPtyExit({ id, exitCode: 0, signal: 'SIGTERM' });
        }
        return;
      }
      const ext = externalTerminals.get(id);
      if (ext && ext.summary) {
        await closeExternalTerminal(ext.summary);
        externalTerminals.delete(id);
        updateWindowTitle();
        sendToRenderer('external:sync', { changed: [], removedIds: [id] });
        if (remoteServer && remoteServer.running) {
          remoteServer.broadcastExternalSync({ changed: [], removedIds: [id] });
        }
      }
    },
    updateTerminalMeta: (id, meta = {}) => {
      const entry = terminals.get(id);
      if (entry) {
        const nextTitle =
          typeof meta.customTitle === 'string'
            ? meta.customTitle
            : typeof meta.title === 'string'
              ? meta.title
              : null;
        if (nextTitle !== null) {
          entry.customTitle = nextTitle.trim().slice(0, 120);
          entry.title = entry.customTitle;
        }
        if (typeof meta.color === 'string') entry.color = meta.color;
        if (typeof meta.note === 'string') entry.note = meta.note.trim().slice(0, 200);
        if (typeof meta.roleOverride === 'string') {
          entry.tracker.roleOverride = meta.roleOverride;
          entry.tracker.evaluate({
            isFocused: focusedTerminalId === id && workspaceConfig.windowMode !== 'rail',
            windowFocused: mainWindow ? mainWindow.isFocused() : true,
          });
        }
        sendToRenderer('terminals:remote-meta', {
          id,
          customTitle: entry.customTitle,
          color: entry.color,
          note: entry.note,
          roleOverride: entry.tracker.roleOverride,
        });
        emitStatusIfChanged(entry, true);
        return serializeNativeEntryForRemote(entry);
      }

      const ext = externalTerminals.get(id);
      if (ext && ext.summary) {
        const patch = {};
        if (typeof meta.customTitle === 'string') patch.customTitle = meta.customTitle;
        else if (typeof meta.title === 'string') patch.customTitle = meta.title;
        if (typeof meta.note === 'string') patch.note = meta.note;
        if (typeof meta.color === 'string') patch.color = meta.color;
        if (typeof meta.roleOverride === 'string') patch.roleOverride = meta.roleOverride;

        const { metaMap, entry: savedEntry } = writeExternalSessionMeta(
          workspaceConfig.externalCustomMeta || {},
          ext.summary,
          patch,
          { allSummaries: getAllActiveExternalSummaries(ext.summary) }
        );
        workspaceConfig.externalCustomMeta = metaMap;
        saveWorkspaceConfig(workspaceConfig);
        sendToRenderer('terminals:remote-meta', {
          id,
          sessionId: ext.summary.sessionId || '',
          cwd: ext.summary.cwd,
          customTitle: savedEntry.customTitle || '',
          color: savedEntry.color || 'system',
          note: savedEntry.note || '',
          roleOverride: savedEntry.roleOverride || '',
        });
        const enriched = enrichExternalForRemote(ext.summary);
        if (remoteServer && remoteServer.running) {
          remoteServer.broadcastExternalSync({ changed: [enriched], removedIds: [] });
        }
        return enriched;
      }
      return null;
    },
    acknowledgeTerminal: (id) => {
      const entry = terminals.get(id);
      if (entry) {
        entry.tracker.acknowledge();
        emitStatusIfChanged(entry, true);
        return;
      }
      const ext = externalTerminals.get(id);
      if (ext) {
        acknowledgeExternalTerminal(id, ext.summary ? ext.summary.stepCursor || 999999999 : 999999999);
        syncExternalTerminalsOnce();
      }
    },
    acknowledgeAll: () => {
      const batch = [];
      for (const entry of terminals.values()) {
        if (entry.tracker.needsAttention) {
          entry.tracker.acknowledge();
          const s = entry.tracker.getSummary();
          entry.lastJson = JSON.stringify(s);
          batch.push(s);
        }
      }
      for (const ext of externalTerminals.values()) {
        if (ext.summary && ext.summary.needsAttention) {
          acknowledgeExternalTerminal(ext.id, ext.summary.stepCursor || 999999999);
        }
      }
      if (batch.length > 0) {
        sendToRenderer('terminals:status-batch', batch);
        if (remoteServer && remoteServer.running) {
          remoteServer.broadcastStatusBatch(
            batch
              .map((s) => terminals.get(s.id))
              .filter(Boolean)
              .map(serializeNativeEntryForRemote)
          );
        }
      }
      syncExternalTerminalsOnce();
      updateWindowTitle();
    },
    sendExternalInput: async (
      id,
      {
        type = 'text',
        text = '',
        key = '',
        submit = true,
        submitKey = '',
        imagePaths = [],
        leadChoice = '',
        leadKeys = [],
        repeatCount = 1,
      } = {}
    ) => {
      const rec = externalTerminals.get(id);
      if (!rec || !rec.summary || (!rec.summary.xid && !rec.summary.platformApp)) return false;
      if (key && !SAFE_X11_KEYS.has(key)) return false;
      acknowledgeExternalTerminal(id, rec.summary.stepCursor || 999999999);
      const climatesFocused =
        mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused();
      const returnXid = climatesFocused ? getWindowXid() || 0 : 0;
      const keepTop = Boolean(climatesFocused && workspaceConfig.windowMode === 'window');
      const safeImagePaths = Array.isArray(imagePaths)
        ? imagePaths.filter((p) => typeof p === 'string' && p.length > 0).slice(0, 6)
        : [];
      const resolvedSubmitKey = resolveDefaultSubmitKey(rec.summary, text, submitKey, {
        hasImages: safeImagePaths.length > 0,
      });
      const safeLeadChoice = /^[1-9]$/.test(String(leadChoice || '').trim())
        ? String(leadChoice).trim()
        : '';
      const safeLeadKeys = Array.isArray(leadKeys)
        ? leadKeys.filter((k) => SAFE_X11_KEYS.has(k)).slice(0, 20)
        : [];
      const safeRepeatCount = Math.max(1, Math.min(12, Number(repeatCount) || 1));

      if (process.platform !== 'linux') {
        sendPlatformExternalInput(
          rec.summary,
          {
            text: String(text || '').slice(0, 32768),
            key: key || (type === 'key' ? key : ''),
            submit: Boolean(submit),
            submitKey: resolvedSubmitKey,
            leadChoice: safeLeadChoice,
            leadKeys: safeLeadKeys,
            repeatCount: safeRepeatCount,
          },
          { returnHwnd: returnXid, keepReturnOnTop: keepTop }
        );
      } else if (key || type === 'key') {
        sendX11BridgeMessage({
          type: 'key',
          targetXid: rec.summary.xid,
          returnXid,
          key,
          repeatCount: safeRepeatCount,
          keepReturnOnTop: keepTop,
        });
      } else if (
        text ||
        submit ||
        safeImagePaths.length > 0 ||
        safeLeadChoice ||
        safeLeadKeys.length > 0
      ) {
        sendX11BridgeMessage({
          type: 'submit_text',
          targetXid: rec.summary.xid,
          returnXid,
          text: String(text || '').slice(0, 32768),
          imagePaths: safeImagePaths,
          leadChoice: safeLeadChoice,
          leadKeys: safeLeadKeys,
          isAiCli: Boolean(rec.summary.cliBrand),
          submit: Boolean(submit),
          submitKey: resolvedSubmitKey,
          keepReturnOnTop: keepTop,
        });
      }
      if (key === 'Escape' || key === 'ctrl+c') {
        setTimeout(() => syncExternalTerminalsOnce(), 180);
      }
      setTimeout(() => syncExternalTerminalsOnce(), 520);
      return true;
    },
    adoptExternal: async (id) => {
      const rec = externalTerminals.get(id);
      if (!rec || !rec.summary) return null;
      const metaMap = workspaceConfig.externalCustomMeta || {};
      const savedMeta = lookupExternalSessionMeta(metaMap, rec.summary, {
        allSummaries: getAllActiveExternalSummaries(rec.summary),
      });
      const launchParams = await releaseExternalForAdoption(rec.summary);
      externalTerminals.delete(id);
      sendToRenderer('external:sync', { changed: [], removedIds: [id] });
      if (remoteServer && remoteServer.running) {
        remoteServer.broadcastExternalSync({ changed: [], removedIds: [id] });
      }
      return spawnNativeFromRemote({
        title: savedMeta.customTitle || '',
        color: savedMeta.colorPinned ? savedMeta.color || 'system' : 'system',
        note: savedMeta.note || '',
        cwd: launchParams.cwd,
        roleOverride: savedMeta.roleOverride || launchParams.roleOverride,
        initialCommand: launchParams.initialCommand,
      });
    },
    onRemoteFocus: (id) => {
      const entry = terminals.get(id);
      if (entry && entry.tracker.needsAttention) {
        entry.tracker.acknowledge();
        emitStatusIfChanged(entry, true);
      }
      const ext = externalTerminals.get(id);
      if (ext && ext.summary && ext.summary.needsAttention) {
        acknowledgeExternalTerminal(id, ext.summary.stepCursor || 999999999);
        syncExternalTerminalsOnce();
      }
    },
    setSessionModel: (id, payload) =>
      typeof executeSessionModelSwitch === 'function'
        ? executeSessionModelSwitch(id, payload)
        : { ok: false, error: 'Not ready' },
  });

  remoteServer.onStateChange((snap) => {
    sendToRenderer('remote:state', snap);
    refreshTrayMenu();
  });

  return remoteServer;
}

async function setRemoteServerEnabled(enabled, requestedPort) {
  const srv = ensureRemoteServer();
  const port = Math.max(
    1024,
    Math.min(65535, Math.floor(Number(requestedPort) || workspaceConfig.remotePort || DEFAULT_REMOTE_PORT))
  );
  workspaceConfig.remotePort = port;

  if (enabled) {
    try {
      const status = await srv.start({ port });
      workspaceConfig.remoteEnabled = true;
      saveWorkspaceConfig(workspaceConfig);
      refreshTrayMenu();
      return status;
    } catch (err) {
      workspaceConfig.remoteEnabled = false;
      saveWorkspaceConfig(workspaceConfig);
      refreshTrayMenu();
      return {
        ...srv.getServerStatus({ includeSecrets: true }),
        lastError: err.message || String(err),
      };
    }
  } else {
    const status = await srv.stop();
    workspaceConfig.remoteEnabled = false;
    saveWorkspaceConfig(workspaceConfig);
    refreshTrayMenu();
    return status;
  }
}

// ================= WINDOW CREATION & LIFECYCLE =================

function lockDownSessionPermissions() {
  const ses = session.defaultSession;
  if (!ses) return;

  const isTrustedMediaRequest = (permission, requestingUrl = '') => {
    if (permission !== 'media' && permission !== 'display-capture') return false;
    const clean = String(requestingUrl || '').split('?')[0].split('#')[0];
    return clean === TRUSTED_RENDERER_URL;
  };

  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    if (!mainWindow || mainWindow.isDestroyed() || webContents !== mainWindow.webContents) {
      return false;
    }
    const url =
      (details && details.requestingUrl) ||
      (typeof webContents.getURL === 'function' ? webContents.getURL() : '') ||
      requestingOrigin;
    return isTrustedMediaRequest(permission, url);
  });

  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const url =
      (details && details.requestingUrl) ||
      (webContents && typeof webContents.getURL === 'function' ? webContents.getURL() : '');
    const allowed =
      Boolean(mainWindow && !mainWindow.isDestroyed()) &&
      webContents === mainWindow.webContents &&
      isTrustedMediaRequest(permission, url);
    callback(Boolean(allowed));
  });
}

function createMainWindow() {
  const initialMode = workspaceConfig.windowMode || 'window';
  const savedBounds = workspaceConfig.windowBounds || { width: 1440, height: 900 };
  const initialBg =
    (currentThemeState && currentThemeState.bgApp) ||
    (nativeTheme.shouldUseDarkColors ? '#16171a' : '#f2f3f5');

  mainWindow = new BrowserWindow({
    width: savedBounds.width || 1440,
    height: savedBounds.height || 900,
    minWidth: initialMode === 'rail' ? RAIL_WIDTH : MIN_DOCK_WIDTH,
    minHeight: 320,
    frame: false,
    backgroundColor: initialBg,
    title: 'CLImates — Terminal Manager',
    icon: createAppIcon(false, 64),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
    },
  });

  // Prevent any accidental or malicious navigation / popup creation inside the privileged window
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const clean = (targetUrl || '').split('?')[0].split('#')[0];
    if (clean !== TRUSTED_RENDERER_URL) {
      event.preventDefault();
    }
  });
  mainWindow.webContents.on('will-redirect', (event, targetUrl) => {
    const clean = (targetUrl || '').split('?')[0].split('#')[0];
    if (clean !== TRUSTED_RENDERER_URL) {
      event.preventDefault();
    }
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  mainWindow.loadFile(RENDERER_INDEX_PATH);

  mainWindow.once('ready-to-show', () => {
    applyWindowMode(initialMode, { persist: false });
  });

  if (IS_SMOKE_TEST) {
    const rendererErrors = [];
    mainWindow.webContents.on('console-message', (ev) => {
      const isError = ev && (ev.level === 'error' || ev.level >= 3);
      if (isError) rendererErrors.push(ev.message || 'renderer error');
    });
    mainWindow.webContents.on('did-finish-load', () => {
      setTimeout(async () => {
        try {
          applyWindowMode('dock', { persist: false });
          await new Promise((r) => setTimeout(r, 350));
          const dockCheck = await mainWindow.webContents.executeJavaScript(`({
            modeClass: document.getElementById('app').className,
            themeMode: document.documentElement.dataset.theme || '',
            deFlavor: document.documentElement.dataset.de || '',
            sysAccent: getComputedStyle(document.documentElement).getPropertyValue('--sys-accent').trim(),
            fontSans: getComputedStyle(document.documentElement).getPropertyValue('--font-sans').trim(),
            panes: document.querySelectorAll('.term-pane').length,
            cards: document.querySelectorAll('#allTerminalsList .term-card').length,
            extCards: document.querySelectorAll('#allTerminalsList .term-card.is-external').length,
            liveMirrorActive: document.querySelectorAll('.term-pane .tab-mirror.active').length,
            liveSyncBadge: document.querySelectorAll('.term-pane .live-sync-badge').length,
            quotaHud: Boolean(document.getElementById('quotaHudCard')),
            tailscaleBtn: Boolean(document.getElementById('btnTopTailscale')),
            tailscaleModal: Boolean(document.getElementById('tailscaleModalOverlay')),
          })`);
          // Also verify clicking "📺 Live Window" starts live desktop capture stream when an OS terminal is present
          const liveCaptureCheck = await mainWindow.webContents.executeJavaScript(`(async () => {
            const mirrorBtn = document.querySelector('.term-pane .tab-mirror:not(:disabled)');
            if (!mirrorBtn) return { tested: false, ok: true };
            mirrorBtn.click();
            for (let i = 0; i < 12; i++) {
              await new Promise((r) => setTimeout(r, 80));
              const vid = document.querySelector('.term-pane video');
              if (vid && vid.videoWidth > 0 && vid.videoHeight > 0) {
                const feedBtn = document.querySelector('.term-pane .tab-feed');
                if (feedBtn) feedBtn.click();
                return { tested: true, ok: true, w: vid.videoWidth, h: vid.videoHeight };
              }
            }
            const vid = document.querySelector('.term-pane video');
            return { tested: true, ok: false, w: vid ? vid.videoWidth : 0 };
          })()`);
          // Squeeze dock to MIN_DOCK_WIDTH (250px) and verify control bars wrap without horizontal clipping
          const prevW = workspaceConfig.dockWidth;
          workspaceConfig.dockWidth = MIN_DOCK_WIDTH;
          applyWindowMode('dock', { persist: false });
          await new Promise((r) => setTimeout(r, 200));
          const narrowOverflow = await mainWindow.webContents.executeJavaScript(`(() => {
            const selectors = ['#dockHeaderBar', '#attentionBanner', '#quotaHudCard', '.sidebar-controls', '.sidebar-footer', '#dockSplitter', '.pane-header'];
            return selectors.filter((sel) => {
              const el = document.querySelector(sel);
              return el && !el.classList.contains('hidden') && el.scrollWidth > el.clientWidth + 2;
            });
          })()`);
          workspaceConfig.dockWidth = prevW;
          applyWindowMode('rail', { persist: false });
          await new Promise((r) => setTimeout(r, 200));
          const railCheck = await mainWindow.webContents.executeJavaScript(`({
            railItems: document.querySelectorAll('.rail-term-btn').length,
            railHidden: document.getElementById('edgeRail').classList.contains('hidden'),
            railQuotaPill: Boolean(document.getElementById('btnRailQuotaBadge')),
          })`);
          applyWindowMode('window', { persist: false });

          if (rendererErrors.length > 0) {
            console.error('SMOKE_RENDERER_ERRORS:', rendererErrors);
            clearX11StrutSync();
            if (stopDesktopSettingsWatch) {
    stopDesktopSettingsWatch();
    stopDesktopSettingsWatch = null;
  }
  cleanupSmokeTemp();
            app.exit(1);
            return;
          }
          if (
            dockCheck.panes >= 1 &&
            dockCheck.cards >= 1 &&
            dockCheck.quotaHud &&
            dockCheck.tailscaleBtn &&
            dockCheck.tailscaleModal &&
            narrowOverflow.length === 0 &&
            liveCaptureCheck.ok &&
            (dockCheck.themeMode === 'light' || dockCheck.themeMode === 'dark') &&
            Boolean(dockCheck.sysAccent) &&
            railCheck.railItems >= 1 &&
            railCheck.railQuotaPill &&
            !railCheck.railHidden
          ) {
            console.log('ELECTRON_SMOKE_OK', JSON.stringify({ dockCheck, railCheck, liveCaptureCheck }));
            clearX11StrutSync();
            if (stopDesktopSettingsWatch) {
    stopDesktopSettingsWatch();
    stopDesktopSettingsWatch = null;
  }
  cleanupSmokeTemp();
            app.exit(0);
          } else {
            console.error('SMOKE_DOM_INCOMPLETE', JSON.stringify({ dockCheck, railCheck, narrowOverflow }));
            clearX11StrutSync();
            if (stopDesktopSettingsWatch) {
    stopDesktopSettingsWatch();
    stopDesktopSettingsWatch = null;
  }
  cleanupSmokeTemp();
            app.exit(1);
          }
        } catch (err) {
          console.error('SMOKE_EXCEPTION', err);
          clearX11StrutSync();
          if (stopDesktopSettingsWatch) {
    stopDesktopSettingsWatch();
    stopDesktopSettingsWatch = null;
  }
  cleanupSmokeTemp();
          app.exit(1);
        }
      }, 1500);
    });
  }

  mainWindow.on('focus', () => {
    updateWindowTitle();
    broadcastWindowState();
  });

  mainWindow.on('blur', () => {
    broadcastWindowState();
    if (Date.now() < suppressBlurUntil) return;
    if (workspaceConfig.windowMode === 'dock' && workspaceConfig.dockAutoCollapse) {
      setTimeout(() => {
        if (
          Date.now() >= suppressBlurUntil &&
          mainWindow &&
          !mainWindow.isDestroyed() &&
          !mainWindow.isFocused() &&
          workspaceConfig.windowMode === 'dock' &&
          workspaceConfig.dockAutoCollapse
        ) {
          applyWindowMode('rail', { persist: false });
        }
      }, 180);
    }
  });

  mainWindow.on('maximize', () => broadcastWindowState());
  mainWindow.on('unmaximize', () => broadcastWindowState());

  mainWindow.on('resized', () => {
    if (
      mainWindow &&
      !mainWindow.isDestroyed() &&
      workspaceConfig.windowMode === 'window' &&
      !mainWindow.isMaximized()
    ) {
      workspaceConfig.windowBounds = mainWindow.getBounds();
    }
  });

  mainWindow.on('moved', () => {
    if (
      mainWindow &&
      !mainWindow.isDestroyed() &&
      workspaceConfig.windowMode === 'window' &&
      !mainWindow.isMaximized()
    ) {
      workspaceConfig.windowBounds = mainWindow.getBounds();
    }
  });

  mainWindow.on('close', () => {
    clearX11StrutSync();
    if (syncPopupWindow && !syncPopupWindow.isDestroyed()) {
      syncPopupWindow.destroy();
      syncPopupWindow = null;
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  screen.on('display-metrics-changed', () => {
    if (workspaceConfig.windowMode === 'dock' || workspaceConfig.windowMode === 'rail') {
      applyWindowMode(workspaceConfig.windowMode, { persist: false });
    }
  });
}

const hasSingleInstanceLock = IS_SMOKE_TEST ? true : app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  if (!IS_SMOKE_TEST) {
    app.on('second-instance', (_event, argv) => {
      if (argv.includes('--dock') || argv.includes('--dock-left')) {
        applyWindowMode('dock');
      } else if (argv.includes('--rail')) {
        applyWindowMode('rail');
      } else if (argv.includes('--window')) {
        applyWindowMode('window');
      }
      if (argv.includes('--remote') || argv.includes('--tailscale')) {
        setRemoteServerEnabled(true, workspaceConfig.remotePort).catch(() => {});
      }
      showAndFocusWindow();
    });
  }
}

if (hasSingleInstanceLock) app.whenReady().then(async () => {
  lockDownSessionPermissions();
  nativeTheme.themeSource = workspaceConfig.themePreference || 'system';
  await refreshSystemTheme({ forceProbe: true });

  nativeTheme.on('updated', () => {
    refreshSystemTheme({ forceProbe: true });
  });
  stopDesktopSettingsWatch = watchDesktopSettings(() => {
    refreshSystemTheme({ forceProbe: true });
  });

  startPtyWorker();
  startX11Bridge();
  registerIpcHandlers();
  createMainWindow();
  setupTray();
  startProcPolling();
  startExternalPolling();
  startQuotaPolling();
  if (!IS_SMOKE_TEST) {
    warmAgyModelCatalog();
  }
  if (!IS_SMOKE_TEST && workspaceConfig.remoteEnabled) {
    setRemoteServerEnabled(true, workspaceConfig.remotePort).catch(() => {});
  }

  try {
    globalShortcut.register('CommandOrControl+Alt+Space', () => {
      const actionCount = getActionCount();
      if (actionCount > 0 && (!mainWindow?.isFocused() || workspaceConfig.windowMode === 'rail')) {
        showAndFocusWindow();
        if (workspaceConfig.windowMode === 'rail') applyWindowMode('dock');
        sendToRenderer('terminals:jump-attention-request', {});
      } else {
        toggleWindowVisibility();
      }
    });
  } catch {
    // Ignore if shortcut already grabbed by another app
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    } else {
      showAndFocusWindow();
    }
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  clearX11StrutSync();
  globalShortcut.unregisterAll();
  if (procPollTimer) clearInterval(procPollTimer);
  if (extPollTimer) clearTimeout(extPollTimer);
  if (quotaPollTimer) clearInterval(quotaPollTimer);
  if (quotaHourlyTimer) clearInterval(quotaHourlyTimer);
  if (quotaAlertCheckTimer) clearInterval(quotaAlertCheckTimer);
  if (sessionsWatchDebounce) clearTimeout(sessionsWatchDebounce);
  if (agySettingsWatchDebounce) clearTimeout(agySettingsWatchDebounce);
  if (quotaFsWatcher) {
    try {
      quotaFsWatcher.close();
    } catch {
      // ignore
    }
  }
  if (sessionsFsWatcher) {
    try {
      sessionsFsWatcher.close();
    } catch {
      // ignore
    }
  }
  if (agySettingsFsWatcher) {
    try {
      agySettingsFsWatcher.close();
    } catch {
      // ignore
    }
  }
  if (remoteServer) {
    remoteServer.stop().catch(() => {});
  }
  if (ptyWorker) {
    try {
      ptyWorker.send({ type: 'shutdown' });
    } catch {
      ptyWorker.kill();
    }
  }
  if (x11Bridge) {
    try {
      x11Bridge.kill();
    } catch {
      // ignore
    }
  }
  if (stopDesktopSettingsWatch) {
    stopDesktopSettingsWatch();
    stopDesktopSettingsWatch = null;
  }
  cleanupSmokeTemp();
});

app.on('window-all-closed', () => {
  if (isQuitting || process.platform !== 'darwin') {
    app.quit();
  }
});
