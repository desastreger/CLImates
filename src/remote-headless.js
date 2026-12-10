#!/usr/bin/env node
'use strict';

const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { inspectTerminalProcess } = require('./proc-inspector');
const { TerminalStatusTracker } = require('./status-engine');
const { inspectMainCliForShell } = require('./cli-intelligence');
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
  sendPlatformExternalInput,
  releaseExternalForAdoption,
  spawnDedicatedOsTerminal,
  SAFE_X11_KEYS,
} = require('./external-ingestor');
const {
  TailscaleRemoteServer,
  ScrollbackBuffer,
  DEFAULT_REMOTE_PORT,
} = require('./tailscale-remote');

const CONFIG_DIR =
  process.env.CLIMATES_CONFIG_DIR || path.join(os.homedir(), '.config', 'climates');
const WORKSPACE_FILE = path.join(CONFIG_DIR, 'workspace.json');
const OSC_SECRET = crypto.randomBytes(16).toString('hex');

const DEFAULT_PRESETS = [
  { id: 'preset-agy', name: 'Antigravity', icon: '✦', command: 'agy', cwd: '', color: 'system', role: 'ai' },
  { id: 'preset-codex', name: 'Codex', icon: '◈', command: 'codex', cwd: '', color: 'system', role: 'ai' },
  { id: 'preset-claude', name: 'Claude Code', icon: '✳', command: 'claude', cwd: '', color: 'system', role: 'ai' },
  { id: 'preset-shell', name: 'Shell', icon: '›_', command: '', cwd: '', color: 'system', role: 'shell' },
  { id: 'preset-dev', name: 'Dev Server', icon: '⚡', command: 'npm run dev', cwd: '', color: 'system', role: 'server' },
];

function parseCliArgs(argv) {
  const opts = {
    port: Number(process.env.CLIMATES_REMOTE_PORT) || 0,
    rotateToken: false,
    localOnly: false,
    noQr: false,
    printJson: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if ((a === '--port' || a === '-p') && argv[i + 1]) {
      opts.port = Number(argv[++i]) || DEFAULT_REMOTE_PORT;
    } else if (a.startsWith('--port=')) {
      opts.port = Number(a.slice(7)) || DEFAULT_REMOTE_PORT;
    } else if (a === '--rotate-token') {
      opts.rotateToken = true;
    } else if (a === '--local-only') {
      opts.localOnly = true;
    } else if (a === '--no-qr') {
      opts.noQr = true;
    } else if (a === '--json') {
      opts.printJson = true;
    }
  }
  return opts;
}

function loadWorkspaceFile() {
  try {
    if (fs.existsSync(WORKSPACE_FILE)) {
      return JSON.parse(fs.readFileSync(WORKSPACE_FILE, 'utf8')) || {};
    }
  } catch {
    // ignore
  }
  return {};
}

function saveWorkspacePartial(partial) {
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
    const existing = loadWorkspaceFile();
    const merged = { ...existing, ...partial };
    const tmp = `${WORKSPACE_FILE}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(merged, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, WORKSPACE_FILE);
  } catch {
    // ignore
  }
}

async function startHeadlessDaemon(rawArgv = process.argv.slice(2)) {
  const cliOpts = parseCliArgs(rawArgv);
  const wsCfg = loadWorkspaceFile();
  const effectivePort = cliOpts.port || Number(wsCfg.remotePort) || DEFAULT_REMOTE_PORT;

  const terminals = new Map(); // id -> { id, title, customTitle, color, note, roleOverride, pid, tracker, scrollback, lastJson, notifiedAttention, createdAt }
  const externalTerminals = new Map(); // extId -> { id, summary, lastJson, notifiedAttention }
  const externalCustomMeta =
    wsCfg.externalCustomMeta && typeof wsCfg.externalCustomMeta === 'object'
      ? { ...wsCfg.externalCustomMeta }
      : {};
  const presets =
    Array.isArray(wsCfg.presets) && wsCfg.presets.length > 0 ? wsCfg.presets : DEFAULT_PRESETS;

  let ptyWorker = null;
  let x11Bridge = null;
  let procPollTimer = null;
  let extPollTimer = null;
  let extPollInFlight = false;
  let quotaPollTimer = null;
  let quotaHourlyTimer = null;
  let quotaFsWatcher = null;
  let latestQuotaSnapshot = null;
  let lastQuotaSig = '';
  let focusedTerminalId = null;
  let nextSeq = 1;
  let remoteServer = null;

  function serializeNativeTerminal(entry) {
    const summary = entry.tracker.getSummary();
    return {
      id: entry.id,
      seq: entry.seq,
      isExternal: false,
      title: entry.customTitle || entry.title || '',
      customTitle: entry.customTitle || '',
      color: entry.color || 'system',
      note: entry.note || '',
      roleOverride: entry.tracker.roleOverride || '',
      pid: entry.pid,
      createdAt: entry.createdAt,
      summary,
    };
  }

  function enrichExternalSummary(summary) {
    const meta = (summary.cwd && externalCustomMeta[summary.cwd]) || {};
    return {
      ...summary,
      customTitle: meta.customTitle || '',
      color: meta.colorPinned ? meta.color || 'system' : 'system',
      note: meta.note || '',
    };
  }

  function emitNativeStatusIfChanged(entry, force = false) {
    const summary = entry.tracker.getSummary();
    if (!summary.needsAttention) {
      entry.notifiedAttention = false;
    } else if (!entry.notifiedAttention) {
      entry.notifiedAttention = true;
      if (remoteServer) {
        remoteServer.broadcastAttentionAlert({
          id: entry.id,
          title: entry.customTitle || entry.title || path.basename(summary.cwd || '') || 'Terminal',
          status: summary.status,
          reason: summary.statusReason,
          lastLine: summary.lastLine,
        });
      }
    }

    const descriptor = serializeNativeTerminal(entry);
    const sig = JSON.stringify(descriptor);
    if (force || sig !== entry.lastJson) {
      entry.lastJson = sig;
      if (remoteServer) {
        remoteServer.broadcastStatusBatch([descriptor]);
      }
    }
  }

  function startPtyWorker() {
    if (ptyWorker) return;
    const workerPath = path.join(__dirname, 'pty-worker.js');
    ptyWorker = spawn(process.execPath, [workerPath], {
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: {
        ...process.env,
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
        if (!entry) return;
        entry.pid = msg.pid;
        entry.tracker.cwd = msg.cwd || entry.tracker.cwd;
        const snap = inspectTerminalProcess(msg.pid);
        if (snap) {
          entry.tracker.updateProcSnapshot(snap, { isFocused: false, windowFocused: false });
        }
        if (remoteServer) {
          remoteServer.broadcastPtySpawned({ id: msg.id, pid: msg.pid, cwd: msg.cwd });
        }
        emitNativeStatusIfChanged(entry, true);
      } else if (msg.type === 'data') {
        const entry = terminals.get(msg.id);
        if (!entry) return;
        const hasRemoteClients = remoteServer ? remoteServer.wsClients.size > 0 : false;
        const isFocused = hasRemoteClients && focusedTerminalId === msg.id;
        const cleaned = entry.tracker.ingestOutput(msg.data, {
          isFocused,
          windowFocused: hasRemoteClients,
        });
        if (cleaned) {
          entry.scrollback.append(cleaned);
          if (remoteServer) {
            remoteServer.broadcastPtyData(msg.id, cleaned);
          }
        }
        emitNativeStatusIfChanged(entry);
      } else if (msg.type === 'exit') {
        terminals.delete(msg.id);
        if (remoteServer) {
          remoteServer.broadcastPtyExit({
            id: msg.id,
            exitCode: msg.exitCode,
            signal: msg.signal,
          });
        }
      }
    });

    ptyWorker.on('exit', () => {
      ptyWorker = null;
    });
  }

  function startX11BridgeIfAvailable() {
    if (process.platform !== 'linux' || !process.env.DISPLAY || x11Bridge) return;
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

  function sendX11Bridge(payload) {
    if (!x11Bridge) startX11BridgeIfAvailable();
    if (!x11Bridge || !x11Bridge.stdin || x11Bridge.stdin.destroyed) return false;
    try {
      x11Bridge.stdin.write(JSON.stringify(payload) + '\n');
      return true;
    } catch {
      return false;
    }
  }

  let extPollQueued = false;
  let sessionsFsWatcher = null;
  let sessionsWatchDebounce = null;
  let shuttingDown = false;

  async function syncExternalOnce({ silentInitial = false } = {}) {
    if (extPollInFlight) {
      extPollQueued = true;
      return Array.from(externalTerminals.values()).map((e) => enrichExternalSummary(e.summary));
    }
    extPollInFlight = true;
    try {
      const excludePids = [process.pid, ptyWorker ? ptyWorker.pid : 0].filter(Boolean);
      const list = await pollExternalTerminals({ excludePids });
      const seenIds = new Set();
      const changed = [];

      for (const item of list) {
        seenIds.add(item.id);
        let rec = externalTerminals.get(item.id);
        const isFirst = !rec;
        if (!rec) {
          rec = {
            id: item.id,
            summary: item,
            lastJson: '',
            notifiedAttention: silentInitial && item.needsAttention ? true : false,
          };
          externalTerminals.set(item.id, rec);
        } else {
          rec.summary = item;
        }

        if (!item.needsAttention) {
          rec.notifiedAttention = false;
        } else if (!rec.notifiedAttention && (!silentInitial || !isFirst)) {
          rec.notifiedAttention = true;
          if (remoteServer) {
            remoteServer.broadcastAttentionAlert({
              id: item.id,
              title: path.basename(item.cwd || '') || item.pts || 'OS Terminal',
              status: item.status,
              reason: item.statusReason,
              lastLine: item.lastLine,
            });
          }
        }

        const enriched = enrichExternalSummary(item);
        const sig = JSON.stringify(enriched);
        if (sig !== rec.lastJson) {
          rec.lastJson = sig;
          changed.push(enriched);
        }
      }

      const removedIds = [];
      for (const oldId of Array.from(externalTerminals.keys())) {
        if (!seenIds.has(oldId)) {
          externalTerminals.delete(oldId);
          removedIds.push(oldId);
        }
      }

      if ((changed.length > 0 || removedIds.length > 0) && remoteServer) {
        remoteServer.broadcastExternalSync({ changed, removedIds });
      }

      return list.map(enrichExternalSummary);
    } finally {
      extPollInFlight = false;
      if (extPollQueued && !shuttingDown) {
        extPollQueued = false;
        setImmediate(() => {
          syncExternalOnce({ silentInitial: false });
        });
      }
    }
  }

  function syncQuotaOnce({ forceEmit = false } = {}) {
    try {
      const snap = computeAllowanceSnapshot();
      latestQuotaSnapshot = snap;
      const sig = JSON.stringify({
        upd: snap && snap.updatedAtMs,
        g5: snap && snap.buckets && snap.buckets.gemini5h && snap.buckets.gemini5h.remainingPct,
        gw: snap && snap.buckets && snap.buckets.geminiWeekly && snap.buckets.geminiWeekly.remainingPct,
      });
      if ((forceEmit || sig !== lastQuotaSig) && remoteServer) {
        lastQuotaSig = sig;
        remoteServer.broadcastQuotaUpdate(snap);
      }
      return snap;
    } catch {
      return latestQuotaSnapshot;
    }
  }

  function createNativeTerminal(opts = {}) {
    if (!ptyWorker) startPtyWorker();
    const seq = nextSeq++;
    const rawId =
      typeof opts.id === 'string' && /^[A-Za-z0-9_-]{3,64}$/.test(opts.id)
        ? opts.id
        : `term-${Date.now().toString(36)}-${seq}`;
    const cwd = opts.cwd || os.homedir();
    const roleOverride = typeof opts.roleOverride === 'string' ? opts.roleOverride : '';
    const customTitle = typeof opts.title === 'string' ? opts.title.trim().slice(0, 120) : '';
    const color = typeof opts.color === 'string' ? opts.color : 'system';
    const note = typeof opts.note === 'string' ? opts.note.trim().slice(0, 200) : '';
    const cols = Math.max(20, Math.min(500, Number(opts.cols) || 90));
    const rows = Math.max(5, Math.min(250, Number(opts.rows) || 28));
    const initialCommand = typeof opts.initialCommand === 'string' ? opts.initialCommand : '';

    const tracker = new TerminalStatusTracker(rawId, {
      cwd,
      roleOverride,
      oscSecret: OSC_SECRET,
    });

    const entry = {
      id: rawId,
      seq,
      title: customTitle,
      customTitle,
      color,
      note,
      pid: null,
      tracker,
      scrollback: new ScrollbackBuffer(),
      lastJson: '',
      notifiedAttention: false,
      createdAt: Date.now(),
    };
    terminals.set(rawId, entry);

    ptyWorker.send({
      type: 'spawn',
      id: rawId,
      cols,
      rows,
      cwd,
      initialCommand,
    });

    const descriptor = serializeNativeTerminal(entry);
    entry.lastJson = JSON.stringify(descriptor);
    if (remoteServer) {
      remoteServer.broadcastTerminalCreated(descriptor);
    }
    return descriptor;
  }

  const hostAdapter = {
    configDir: CONFIG_DIR,
    homeDir: os.homedir(),
    mode: 'headless',
    getNativeTerminals: () => Array.from(terminals.values()).map(serializeNativeTerminal),
    getExternalTerminals: () =>
      Array.from(externalTerminals.values()).map((e) => enrichExternalSummary(e.summary)),
    getScrollback: (id) => {
      const entry = terminals.get(id);
      return entry ? entry.scrollback.get() : '';
    },
    getPresets: () => presets,
    getQuota: () => latestQuotaSnapshot || syncQuotaOnce({ forceEmit: false }),
    refreshQuota: async () => {
      const { snapshot, newAlerts } = await refreshAllServicesQuotaLive();
      latestQuotaSnapshot = snapshot;
      if (remoteServer) {
        remoteServer.broadcastQuotaUpdate(snapshot);
        for (const alert of newAlerts || []) {
          remoteServer.broadcastQuotaAlert(alert, snapshot);
        }
      }
      return snapshot;
    },
    scanExternal: async () => syncExternalOnce({ silentInitial: true }),
    spawnOsTerminal: async (opts = {}) => {
      if (process.platform === 'linux' && !process.env.DISPLAY) return null;
      const beforeIds = new Set(externalTerminals.keys());
      const ok = spawnDedicatedOsTerminal({
        cwd: opts.cwd || os.homedir(),
        initialCommand: opts.initialCommand || '',
      });
      if (!ok) return null;
      for (let i = 0; i < 10; i++) {
        await new Promise((r) => setTimeout(r, 150));
        const list = await syncExternalOnce({ silentInitial: true });
        const added = list.find((item) => !beforeIds.has(item.id));
        if (added) return added;
      }
      return null;
    },
    createTerminal: async (opts) => createNativeTerminal(opts),
    writeTerminal: (id, data) => {
      const entry = terminals.get(id);
      if (!entry) return;
      entry.tracker.recordUserInput();
      emitNativeStatusIfChanged(entry);
      if (ptyWorker && typeof data === 'string') {
        ptyWorker.send({ type: 'write', id, data });
      }
    },
    resizeTerminal: (id, cols, rows) => {
      if (ptyWorker && terminals.has(id)) {
        ptyWorker.send({ type: 'resize', id, cols, rows });
      }
    },
    signalTerminal: (id, signal) => {
      if (ptyWorker && terminals.has(id)) {
        ptyWorker.send({ type: 'signal', id, signal });
      }
    },
    killTerminal: (id) => {
      if (!terminals.has(id)) return;
      terminals.delete(id);
      if (ptyWorker) {
        ptyWorker.send({ type: 'kill', id });
      }
      if (remoteServer) {
        remoteServer.broadcastPtyExit({ id, exitCode: 0, signal: 'SIGTERM' });
      }
    },
    updateTerminalMeta: (id, meta = {}) => {
      const entry = terminals.get(id);
      if (entry) {
        if (typeof meta.title === 'string') {
          entry.customTitle = meta.title.trim().slice(0, 120);
          entry.title = entry.customTitle;
        }
        if (typeof meta.color === 'string') entry.color = meta.color;
        if (typeof meta.note === 'string') entry.note = meta.note.trim().slice(0, 200);
        if (typeof meta.roleOverride === 'string') {
          entry.tracker.roleOverride = meta.roleOverride;
          entry.tracker.evaluate({ isFocused: false, windowFocused: false });
        }
        emitNativeStatusIfChanged(entry, true);
        return serializeNativeTerminal(entry);
      }

      const ext = externalTerminals.get(id);
      if (ext && ext.summary && ext.summary.cwd) {
        const cur = externalCustomMeta[ext.summary.cwd] || {};
        if (typeof meta.title === 'string') cur.customTitle = meta.title.trim().slice(0, 120);
        if (typeof meta.note === 'string') cur.note = meta.note.trim().slice(0, 200);
        if (typeof meta.color === 'string') {
          cur.color = meta.color;
          cur.colorPinned = meta.color !== 'system';
        }
        externalCustomMeta[ext.summary.cwd] = cur;
        saveWorkspacePartial({ externalCustomMeta });
        const enriched = enrichExternalSummary(ext.summary);
        ext.lastJson = JSON.stringify(enriched);
        if (remoteServer) {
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
        emitNativeStatusIfChanged(entry, true);
        return;
      }
      const ext = externalTerminals.get(id);
      if (ext) {
        acknowledgeExternalTerminal(id, ext.summary ? ext.summary.stepCursor || 999999999 : 999999999);
        syncExternalOnce({ silentInitial: true });
      }
    },
    acknowledgeAll: () => {
      const batch = [];
      for (const entry of terminals.values()) {
        if (entry.tracker.needsAttention) {
          entry.tracker.acknowledge();
          const desc = serializeNativeTerminal(entry);
          entry.lastJson = JSON.stringify(desc);
          batch.push(desc);
        }
      }
      if (batch.length > 0 && remoteServer) {
        remoteServer.broadcastStatusBatch(batch);
      }
      for (const ext of externalTerminals.values()) {
        if (ext.summary && ext.summary.needsAttention) {
          acknowledgeExternalTerminal(ext.id, ext.summary.stepCursor || 999999999);
        }
      }
      syncExternalOnce({ silentInitial: true });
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
      const trimmed = String(text || '').trim();
      const isSlashCmd =
        /^\/[a-zA-Z0-9_-]+(?:\s|$)/.test(trimmed) &&
        !/^\/(?:home|usr|etc|tmp|var|opt|mnt|proc|dev|srv|root|lib|bin|sbin|Users|Applications|System|Volumes|private)\//.test(
          trimmed
        );
      const isAntigravity =
        rec.summary.cliBrand === 'antigravity' || rec.summary.fgCommand === 'agy';
      const resolvedSubmitKey =
        submitKey === 'Return' || submitKey === 'alt+m'
          ? submitKey
          : isSlashCmd
            ? 'Return'
            : isAntigravity && trimmed && !/^[yn]$/i.test(trimmed)
              ? 'alt+m'
              : 'Return';
      const safeImagePaths = Array.isArray(imagePaths)
        ? imagePaths.filter((p) => typeof p === 'string' && p.length > 0).slice(0, 6)
        : [];
      const safeLeadChoice = /^[1-9]$/.test(String(leadChoice || '').trim())
        ? String(leadChoice).trim()
        : '';
      const safeLeadKeys = Array.isArray(leadKeys)
        ? leadKeys.filter((k) => SAFE_X11_KEYS.has(k)).slice(0, 20)
        : [];
      const safeRepeatCount = Math.max(1, Math.min(12, Number(repeatCount) || 1));
      if (process.platform !== 'linux') {
        const ok = sendPlatformExternalInput(rec.summary, {
          text: String(text || '').slice(0, 32768),
          key: key || (type === 'key' ? key : ''),
          submit: Boolean(submit),
          submitKey: resolvedSubmitKey,
          leadChoice: safeLeadChoice,
          leadKeys: safeLeadKeys,
          repeatCount: safeRepeatCount,
        });
        setTimeout(() => syncExternalOnce({ silentInitial: true }), 520);
        return ok;
      }
      if (key || type === 'key') {
        const ok = sendX11Bridge({
          type: 'key',
          targetXid: rec.summary.xid,
          returnXid: 0,
          key,
          repeatCount: safeRepeatCount,
          keepReturnOnTop: false,
        });
        setTimeout(() => syncExternalOnce({ silentInitial: true }), 350);
        return ok;
      }
      if (
        text ||
        submit ||
        safeImagePaths.length > 0 ||
        safeLeadChoice ||
        safeLeadKeys.length > 0
      ) {
        const ok = sendX11Bridge({
          type: 'submit_text',
          targetXid: rec.summary.xid,
          returnXid: 0,
          text: String(text || '').slice(0, 32768),
          imagePaths: safeImagePaths,
          leadChoice: safeLeadChoice,
          leadKeys: safeLeadKeys,
          submit: Boolean(submit),
          submitKey: resolvedSubmitKey,
          keepReturnOnTop: false,
        });
        setTimeout(() => syncExternalOnce({ silentInitial: true }), 520);
        return ok;
      }
      return false;
    },
    adoptExternal: async (id) => {
      const rec = externalTerminals.get(id);
      if (!rec || !rec.summary) return null;
      const savedMeta = (rec.summary.cwd && externalCustomMeta[rec.summary.cwd]) || {};
      const launchParams = await releaseExternalForAdoption(rec.summary);
      externalTerminals.delete(id);
      if (remoteServer) {
        remoteServer.broadcastExternalSync({ changed: [], removedIds: [id] });
      }
      return createNativeTerminal({
        title: savedMeta.customTitle || '',
        color: savedMeta.colorPinned ? savedMeta.color || 'system' : 'system',
        note: savedMeta.note || '',
        cwd: launchParams.cwd,
        roleOverride: launchParams.roleOverride,
        initialCommand: launchParams.initialCommand,
      });
    },
    onRemoteFocus: (id) => {
      focusedTerminalId = id;
      const entry = terminals.get(id);
      if (entry && entry.tracker.needsAttention) {
        entry.tracker.acknowledge();
        emitNativeStatusIfChanged(entry, true);
      }
      const ext = externalTerminals.get(id);
      if (ext && ext.summary && ext.summary.needsAttention) {
        acknowledgeExternalTerminal(id, ext.summary.stepCursor || 999999999);
        syncExternalOnce({ silentInitial: true });
      }
    },
  };

  remoteServer = new TailscaleRemoteServer(hostAdapter);
  if (cliOpts.rotateToken) {
    remoteServer.rotateToken();
  }

  startPtyWorker();
  startX11BridgeIfAvailable();
  ensureAntigravityStatuslineHook();
  syncQuotaOnce({ forceEmit: false });
  await syncExternalOnce({ silentInitial: true });

  // Spawn an initial shell if there are no open OS sessions yet
  if (terminals.size === 0 && externalTerminals.size === 0) {
    createNativeTerminal({ cwd: os.homedir() });
  }

  const pollNativeOnce = () => {
    if (terminals.size === 0) return;
    const hasRemoteClients = remoteServer.wsClients.size > 0;
    const changed = [];

    for (const entry of terminals.values()) {
      const isFocused = hasRemoteClients && focusedTerminalId === entry.id;
      if (entry.pid) {
        const snap = inspectTerminalProcess(entry.pid);
        if (snap) {
          entry.tracker.updateProcSnapshot(snap, { isFocused, windowFocused: hasRemoteClients });
        }
        const cliInfo =
          snap && !snap.isAtShellPrompt
            ? inspectMainCliForShell(entry.pid, { cwd: snap.cwd })
            : null;
        entry.tracker.updateCliIntelligence(cliInfo, { isFocused, windowFocused: hasRemoteClients });
      } else {
        entry.tracker.evaluate({ isFocused, windowFocused: hasRemoteClients });
      }

      const summary = entry.tracker.getSummary();
      if (!summary.needsAttention) {
        entry.notifiedAttention = false;
      } else if (!entry.notifiedAttention) {
        entry.notifiedAttention = true;
        remoteServer.broadcastAttentionAlert({
          id: entry.id,
          title: entry.customTitle || entry.title || path.basename(summary.cwd || '') || 'Terminal',
          status: summary.status,
          reason: summary.statusReason,
          lastLine: summary.lastLine,
        });
      }

      const desc = serializeNativeTerminal(entry);
      const sig = JSON.stringify(desc);
      if (sig !== entry.lastJson) {
        entry.lastJson = sig;
        changed.push(desc);
      }
    }

    if (changed.length > 0) {
      remoteServer.broadcastStatusBatch(changed);
    }
  };

  procPollTimer = setInterval(pollNativeOnce, 650);

  const hasActiveHeadlessExtWork = () => {
    for (const rec of externalTerminals.values()) {
      const s = rec && rec.summary;
      if (s && (s.isMidTurn || (s.status === 'running' && s.category !== 'server'))) {
        return true;
      }
    }
    return false;
  };

  const scheduleHeadlessExtPoll = () => {
    if (shuttingDown) return;
    const delayMs = hasActiveHeadlessExtWork() ? 700 : 1400;
    extPollTimer = setTimeout(async () => {
      if (shuttingDown) return;
      await syncExternalOnce({ silentInitial: false });
      scheduleHeadlessExtPoll();
    }, delayMs);
  };
  scheduleHeadlessExtPoll();

  quotaPollTimer = setInterval(() => {
    syncQuotaOnce({ forceEmit: false });
  }, 5000);

  const runHeadlessQuotaProbe = async () => {
    try {
      const { snapshot, newAlerts } = await refreshAllServicesQuotaLive();
      latestQuotaSnapshot = snapshot;
      if (remoteServer && remoteServer.running) {
        remoteServer.broadcastQuotaUpdate(snapshot);
        for (const alert of newAlerts || []) {
          remoteServer.broadcastQuotaAlert(alert, snapshot);
        }
      }
    } catch {
      // ignore
    }
  };

  quotaHourlyTimer = setInterval(runHeadlessQuotaProbe, HOURLY_QUOTA_PROBE_MS);
  if (
    !process.env.CLIMATES_CONFIG_DIR ||
    !process.env.CLIMATES_CONFIG_DIR.startsWith(os.tmpdir())
  ) {
    const cur = latestQuotaSnapshot;
    const lastMs = (cur && cur.hourlyProbe && cur.hourlyProbe.lastProbeAtMs) || 0;
    if (!lastMs || Date.now() - lastMs > 55 * 60 * 1000) {
      runHeadlessQuotaProbe();
    } else {
      evaluateAndPersistQuotaAlerts(undefined, cur);
    }
  }

  try {
    const { telemetryDir, sessionsDir } = getQuotaPaths();
    fs.mkdirSync(telemetryDir, { recursive: true });
    fs.mkdirSync(sessionsDir, { recursive: true });
    quotaFsWatcher = fs.watch(telemetryDir, () => {
      syncQuotaOnce({ forceEmit: false });
    });
    sessionsFsWatcher = fs.watch(sessionsDir, () => {
      if (sessionsWatchDebounce) clearTimeout(sessionsWatchDebounce);
      sessionsWatchDebounce = setTimeout(() => {
        syncExternalOnce({ silentInitial: false });
        pollNativeOnce();
      }, 75);
    });
  } catch {
    // ignore
  }

  const status = await remoteServer.start({
    port: effectivePort,
    bindLoopbackOnly: cliOpts.localOnly,
  });

  if (cliOpts.printJson) {
    process.stdout.write(`${JSON.stringify(status)}\n`);
  } else {
    console.log('\n============================================================');
    console.log('  CLImates — Tailscale Remote Server (Headless Mode)');
    console.log('============================================================');
    if (status.tailscaleBound) {
      console.log(`  Tailscale IP   : ${status.ipUrl}`);
      if (status.tailscale.dnsName) {
        console.log(`  MagicDNS URL   : ${status.baseUrl}`);
      }
    } else if (cliOpts.localOnly) {
      console.log(`  Local Loopback : ${status.localUrl} (--local-only)`);
    } else {
      console.log(`  Local Loopback : ${status.localUrl}`);
      console.log('  [!] Tailscale interface not detected yet — watching for tailscale0...');
    }
    console.log(`  Pairing Link   : ${status.pairUrl}`);
    console.log(`  Access Token   : ${status.accessToken}`);
    console.log('============================================================');
    if (!cliOpts.noQr) {
      try {
        console.log('\n  Scan with your phone on Tailscale to pair immediately:\n');
        console.log(
          remoteServer
            .renderTerminalQr()
            .split('\n')
            .map((l) => `    ${l}`)
            .join('\n')
        );
        console.log('');
      } catch {
        // ignore QR print error
      }
    }
    console.log('  Press Ctrl+C to stop.\n');
  }

  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (procPollTimer) clearInterval(procPollTimer);
    if (extPollTimer) clearTimeout(extPollTimer);
    if (quotaPollTimer) clearInterval(quotaPollTimer);
    if (quotaHourlyTimer) clearInterval(quotaHourlyTimer);
    if (sessionsWatchDebounce) clearTimeout(sessionsWatchDebounce);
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
    await remoteServer.stop();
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
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  return { remoteServer, shutdown, status };
}

if (require.main === module) {
  startHeadlessDaemon().catch((err) => {
    console.error('Failed to start CLImates Tailscale server:', err.message || err);
    process.exit(1);
  });
}

module.exports = {
  startHeadlessDaemon,
};
