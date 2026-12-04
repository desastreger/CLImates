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
} = require('electron');
const { spawn, execFile, execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { inspectTerminalProcess } = require('./proc-inspector');
const { TerminalStatusTracker } = require('./status-engine');
const { inspectMainCliForShell } = require('./cli-intelligence');
const { resolveSystemThemeState, watchDesktopSettings } = require('./system-theme');
const {
  getPaths: getQuotaPaths,
  ensureAntigravityStatuslineHook,
  computeAllowanceSnapshot,
  refreshAntigravityQuotaLive,
} = require('./quota-tracker');
const {
  pollExternalTerminals,
  acknowledgeExternalTerminal,
  focusExternalWindow,
  tileExternalWindowsOnScreen,
  releaseExternalForAdoption,
  SAFE_X11_KEYS,
} = require('./external-ingestor');

app.setName('CLImates');

const IS_SMOKE_TEST = process.argv.includes('--smoke-test');
let smokeTempRoot = null;
if (IS_SMOKE_TEST) {
  smokeTempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'climates-smoke-'));
  process.env.CLIMATES_CONFIG_DIR = path.join(smokeTempRoot, 'config');
  app.setPath('userData', path.join(smokeTempRoot, 'userdata'));
}

const OSC_SECRET = crypto.randomBytes(16).toString('hex');
const RENDERER_INDEX_PATH = path.join(__dirname, 'renderer', 'index.html');
const TRUSTED_RENDERER_URL = pathToFileURL(RENDERER_INDEX_PATH).href;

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
const MIN_DOCK_WIDTH = 310;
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
let tray = null;
let ptyWorker = null;
let x11Bridge = null;
let suppressBlurUntil = 0;
let procPollTimer = null;
let extPollTimer = null;
let extPollInFlight = false;
let quotaPollTimer = null;
let quotaFsWatcher = null;
let quotaWatchDebounce = null;
let latestQuotaSnapshot = null;
let lastQuotaSig = '';
let currentThemeState = null;
let stopDesktopSettingsWatch = null;
let isQuitting = false;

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
        layoutMode: parsed.layoutMode || '1x2',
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
    layoutMode: '1x2',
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
        const snap = await refreshAntigravityQuotaLive();
        latestQuotaSnapshot = snap;
        lastQuotaSig = '';
        sendToRenderer('quota:update', snap);
        refreshTrayMenu();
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

function emitStatusIfChanged(entry, force = false) {
  const summary = entry.tracker.getSummary();
  maybeNotifyDesktop(entry, summary);
  const serialized = JSON.stringify(summary);
  if (force || serialized !== entry.lastJson) {
    entry.lastJson = serialized;
    sendToRenderer('terminals:status-batch', [summary]);
    updateWindowTitle();
  }
}

// ================= EXTERNAL OS TERMINAL POLLING =================

async function syncExternalTerminalsOnce({ silentInitialNotify = false } = {}) {
  if (extPollInFlight) return Array.from(externalTerminals.values()).map((e) => e.summary);
  extPollInFlight = true;
  try {
    const excludePids = [process.pid, ptyWorker ? ptyWorker.pid : 0].filter(Boolean);
    const list = await pollExternalTerminals({ excludePids });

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
      sendToRenderer('external:sync', { changed, removedIds });
      updateWindowTitle();
    }

    return list;
  } finally {
    extPollInFlight = false;
  }
}

function startExternalPolling() {
  if (extPollTimer) clearInterval(extPollTimer);
  extPollTimer = setInterval(() => {
    syncExternalTerminalsOnce({ silentInitialNotify: false });
  }, 1400);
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
    cx: snap.codex ? [snap.codex.remainingPct, snap.codex.creditsBalance] : null,
    cl: snap.claude ? snap.claude.tokens7d : 0,
  });
}

function syncQuotaAllowance({ forceEmit = false } = {}) {
  try {
    const snap = computeAllowanceSnapshot();
    latestQuotaSnapshot = snap;
    const sig = computeQuotaSignature(snap);
    if (forceEmit || sig !== lastQuotaSig) {
      lastQuotaSig = sig;
      sendToRenderer('quota:update', snap);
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
    const { telemetryDir } = getQuotaPaths();
    fs.mkdirSync(telemetryDir, { recursive: true });
    if (quotaFsWatcher) quotaFsWatcher.close();
    quotaFsWatcher = fs.watch(telemetryDir, () => {
      if (quotaWatchDebounce) clearTimeout(quotaWatchDebounce);
      quotaWatchDebounce = setTimeout(() => {
        syncQuotaAllowance({ forceEmit: false });
      }, 220);
    });
  } catch {
    // Fallback to interval polling if fs.watch unavailable
  }

  // Trigger live backend quota check on boot if missing or older than 20 minutes
  if (!process.argv.includes('--smoke-test')) {
    const isStale = !initial || !initial.hasLiveQuota || Date.now() - (initial.updatedAtMs || 0) > 20 * 60 * 1000;
    if (isStale) {
      refreshAntigravityQuotaLive().then((snap) => {
        latestQuotaSnapshot = snap;
        lastQuotaSig = computeQuotaSignature(snap);
        sendToRenderer('quota:update', snap);
        refreshTrayMenu();
      });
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
        sendToRenderer('terminals:data', { id: msg.id, data: cleaned });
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

function startProcPolling() {
  if (procPollTimer) clearInterval(procPollTimer);
  procPollTimer = setInterval(() => {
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
      updateWindowTitle();
    }
  }, 650);
}

function startX11Bridge() {
  if (process.platform !== 'linux' || x11Bridge) return;
  try {
    const bridgeScript = path.join(__dirname, 'x11-input-bridge.py');
    x11Bridge = spawn('python3', [bridgeScript], {
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    x11Bridge.on('exit', () => {
      x11Bridge = null;
    });
  } catch {
    x11Bridge = null;
  }
}

function sendX11BridgeMessage(payload) {
  if (!x11Bridge && process.platform === 'linux') {
    startX11Bridge();
  }
  if (!x11Bridge || !x11Bridge.stdin || x11Bridge.stdin.destroyed) return false;
  suppressBlurUntil = Date.now() + 260;
  try {
    x11Bridge.stdin.write(JSON.stringify(payload) + '\n');
    return true;
  } catch {
    return false;
  }
}

// ================= IPC SECURITY & HANDLERS =================

function isTrustedIpcEvent(event) {
  if (!event || !mainWindow || mainWindow.isDestroyed()) return false;
  if (event.sender !== mainWindow.webContents) return false;
  const frame = event.senderFrame;
  if (!frame || frame !== mainWindow.webContents.mainFrame) return false;
  const cleanUrl = (frame.url || '').split('?')[0].split('#')[0];
  return cleanUrl === TRUSTED_RENDERER_URL;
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
    };
  });

  handleTrusted('workspace:save', (_event, partial) => {
    if (!partial || typeof partial !== 'object') return false;
    const allowedKeys = new Set([
      'layoutMode',
      'themePreference',
      'desktopNotifications',
      'soundAlerts',
      'presets',
      'savedTerminals',
      'externalCustomMeta',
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

  // External OS Terminals IPC
  handleTrusted('external:scan', async () => {
    return syncExternalTerminalsOnce({ silentInitialNotify: true });
  });

  // Plan Quota & Token Allowance IPC
  handleTrusted('quota:get', () => {
    return latestQuotaSnapshot || syncQuotaAllowance({ forceEmit: false });
  });

  handleTrusted('quota:refresh', async () => {
    const snap = await refreshAntigravityQuotaLive();
    latestQuotaSnapshot = snap;
    lastQuotaSig = computeQuotaSignature(snap);
    sendToRenderer('quota:update', snap);
    refreshTrayMenu();
    return snap;
  });

  onTrusted('external:focus-window', (_event, { id } = {}) => {
    const rec = externalTerminals.get(id);
    if (rec && rec.summary && rec.summary.xid) {
      acknowledgeExternalTerminal(id, rec.summary.stepCursor || 999999999);
      const isDocked =
        workspaceConfig.windowMode === 'dock' || workspaceConfig.windowMode === 'rail';
      focusExternalWindow(rec.summary.xid, {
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
    async (_event, { id, text = '', key = '', submit = true } = {}) => {
      const rec = externalTerminals.get(id);
      if (!rec || !rec.summary || !rec.summary.xid) return false;
      if (key && !SAFE_X11_KEYS.has(key)) return false;
      acknowledgeExternalTerminal(id, rec.summary.stepCursor || 999999999);
      const climatesXid = getWindowXid() || 0;
      const keepTop = workspaceConfig.windowMode === 'window';

      if (key) {
        sendX11BridgeMessage({
          type: 'key',
          targetXid: rec.summary.xid,
          returnXid: climatesXid,
          key,
          keepReturnOnTop: keepTop,
        });
      } else if (text) {
        const prevClip = clipboard.readText();
        clipboard.writeText(String(text).slice(0, 32768));
        sendX11BridgeMessage({
          type: 'key',
          targetXid: rec.summary.xid,
          returnXid: climatesXid,
          key: 'ctrl+shift+v',
          keepReturnOnTop: keepTop,
        });
        if (submit) {
          sendX11BridgeMessage({
            type: 'key',
            targetXid: rec.summary.xid,
            returnXid: climatesXid,
            key: 'Return',
            keepReturnOnTop: keepTop,
          });
        }
        setTimeout(() => {
          try {
            clipboard.writeText(prevClip);
          } catch {
            // ignore
          }
        }, 250);
      } else if (submit) {
        sendX11BridgeMessage({
          type: 'key',
          targetXid: rec.summary.xid,
          returnXid: climatesXid,
          key: 'Return',
          keepReturnOnTop: keepTop,
        });
      }
      setTimeout(() => syncExternalTerminalsOnce(), 400);
      return true;
    }
  );

  handleTrusted('external:tile-windows', async (_event, { ids = [] } = {}) => {
    const safeIds = Array.isArray(ids) ? ids : [];
    let targetRecs = safeIds
      .map((id) => externalTerminals.get(id))
      .filter((r) => r && r.summary && r.summary.xid);
    if (targetRecs.length === 0) {
      targetRecs = Array.from(externalTerminals.values()).filter(
        (r) => r.summary && r.summary.xid
      );
    }
    const xids = targetRecs.map((r) => r.summary.xid);
    if (xids.length === 0) return false;
    return tileExternalWindowsOnScreen(xids, computeAvailableDesktopTileBounds());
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

    const isLocalDev =
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '[::1]';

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
      pid: null,
      tracker,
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
  });

  onTrusted('terminals:set-focus', (_event, { id } = {}) => {
    focusedTerminalId = typeof id === 'string' ? id : null;
    if (focusedTerminalId) {
      const entry = terminals.get(focusedTerminalId);
      if (entry && entry.tracker.status === 'completed') {
        entry.tracker.acknowledge();
        emitStatusIfChanged(entry);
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
    }
    syncExternalTerminalsOnce();
    updateWindowTitle();
  });

  onTrusted('terminals:update-meta', (_event, { id, title, roleOverride } = {}) => {
    const entry = terminals.get(id);
    if (!entry) return;
    if (typeof title === 'string') entry.title = title.slice(0, 120);
    if (typeof roleOverride === 'string') {
      entry.tracker.roleOverride = roleOverride;
      entry.tracker.evaluate({
        isFocused: focusedTerminalId === id && workspaceConfig.windowMode !== 'rail',
        windowFocused: mainWindow ? mainWindow.isFocused() : true,
      });
      emitStatusIfChanged(entry, true);
    }
  });
}

// ================= WINDOW CREATION & LIFECYCLE =================

function lockDownSessionPermissions() {
  const ses = session.defaultSession;
  if (!ses) return;

  const isTrustedMediaRequest = (permission, requestingUrl = '') => {
    if (permission !== 'media') return false;
    const clean = String(requestingUrl || '').split('?')[0].split('#')[0];
    return clean === TRUSTED_RENDERER_URL;
  };

  ses.setPermissionCheckHandler((_webContents, permission, requestingOrigin, details) => {
    return isTrustedMediaRequest(permission, (details && details.requestingUrl) || requestingOrigin);
  });

  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const allowed =
      webContents === mainWindow?.webContents &&
      isTrustedMediaRequest(permission, details && details.requestingUrl);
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
    minWidth: initialMode === 'rail' ? RAIL_WIDTH : 310,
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
          })`);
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
            (dockCheck.themeMode === 'light' || dockCheck.themeMode === 'dark') &&
            Boolean(dockCheck.sysAccent) &&
            railCheck.railItems >= 1 &&
            railCheck.railQuotaPill &&
            !railCheck.railHidden
          ) {
            console.log('ELECTRON_SMOKE_OK', JSON.stringify({ dockCheck, railCheck }));
            clearX11StrutSync();
            if (stopDesktopSettingsWatch) {
    stopDesktopSettingsWatch();
    stopDesktopSettingsWatch = null;
  }
  cleanupSmokeTemp();
            app.exit(0);
          } else {
            console.error('SMOKE_DOM_INCOMPLETE', JSON.stringify({ dockCheck, railCheck }));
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

app.whenReady().then(async () => {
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
  if (extPollTimer) clearInterval(extPollTimer);
  if (quotaPollTimer) clearInterval(quotaPollTimer);
  if (quotaFsWatcher) {
    try {
      quotaFsWatcher.close();
    } catch {
      // ignore
    }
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
