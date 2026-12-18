'use strict';

const { spawn, execFile, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  inspectTerminalProcess,
  inspectProcessFromGraph,
  SHELL_BINARIES,
} = require('./proc-inspector');
const { inspectMainCliForShell, inspectSessionFleet } = require('./cli-intelligence');
const {
  computeAdaptiveTileBoxes,
  scanDarwinProcessTree,
  readDarwinLsofCwds,
  queryDarwinTerminalWindows,
  spawnDarwinOsTerminal,
  focusDarwinExternalWindow,
  sendDarwinExternalInput,
  tileDarwinExternalWindows,
  scanWin32ProcessTree,
  spawnWin32OsTerminal,
  focusWin32ExternalWindow,
  sendWin32ExternalInput,
  tileWin32ExternalWindows,
} = require('./platform');

const TERMINAL_WM_RE =
  /cosmic-term|cosmic terminal|x-terminal-emulator|xfce4-terminal|gnome-terminal|kitty|alacritty|wezterm|tilix|terminator|konsole|ghostty|xterm|urxvt|foot|lxterminal|mate-terminal|sakura/i;

const NON_TERMINAL_PARENTS = new Set([
  'agy',
  'antigravity',
  'claude',
  'gemini',
  'codex',
  'aider',
  'node',
  'nodejs',
  'python',
  'python3',
  'npm',
  'pnpm',
  'yarn',
  'bun',
  'cargo',
  'make',
  'electron',
]);

const x11WinCache = new Map(); // xid -> { wmPid, wmClass, wmName, isTerm, lastTitleCheck }
const externalState = new Map(); // extId -> { ackedStep, ackedAt }
const shellXidAffinity = new Map(); // shellPid -> xid (prevents XID swapping when 2+ windows share cwd)

const SAFE_X11_KEYS = new Set([
  'Return',
  'BackSpace',
  'Escape',
  'Tab',
  'shift+Tab',
  'ISO_Left_Tab',
  'Up',
  'Down',
  'Left',
  'Right',
  'Home',
  'End',
  'Prior',
  'Next',
  'Delete',
  'space',
  'ctrl+c',
  'ctrl+shift+v',
  'ctrl+u',
  'ctrl+w',
  'ctrl+d',
  'ctrl+z',
  'ctrl+l',
  'ctrl+r',
  'ctrl+e',
  'ctrl+a',
  'ctrl+k',
  'ctrl+v',
  'ctrl+j',
  'shift+Insert',
  'alt+m',
]);

function isValidXid(xid) {
  const n = Number(xid);
  return Number.isInteger(n) && n > 0 && n <= 0xffffffff;
}

function execFileAsync(cmd, args, timeout = 1000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { encoding: 'utf8', timeout }, (err, stdout) => {
      if (err) resolve('');
      else resolve(stdout || '');
    });
  });
}

/**
 * Query X11 top-level windows and active window in <10ms.
 */
async function scanX11TerminalWindows(excludePid) {
  const rootOut = await execFileAsync('xprop', ['-root', '_NET_CLIENT_LIST', '_NET_ACTIVE_WINDOW']);
  if (!rootOut) return { windows: [], activeXid: 0 };

  let activeXid = 0;
  const activeMatch = rootOut.match(
    /_NET_ACTIVE_WINDOW\(WINDOW\):\s*window id #\s*(0x[0-9a-fA-F]+)/
  );
  if (activeMatch) {
    activeXid = parseInt(activeMatch[1], 16) || 0;
  }

  const listLine = rootOut.split('\n').find((l) => l.startsWith('_NET_CLIENT_LIST'));
  if (!listLine) return { windows: [], activeXid };

  const hexIds = listLine.match(/0x[0-9a-fA-F]+/g) || [];
  const xids = hexIds.map((h) => parseInt(h, 16)).filter((n) => n > 0);
  const activeSet = new Set(xids);

  for (const cachedId of Array.from(x11WinCache.keys())) {
    if (!activeSet.has(cachedId)) x11WinCache.delete(cachedId);
  }

  const now = Date.now();
  const toQuery = xids.filter((xid) => {
    const c = x11WinCache.get(xid);
    if (!c) return true;
    return c.isTerm && now - c.lastTitleCheck > 2500;
  });

  await Promise.all(
    toQuery.map(async (xid) => {
      const out = await execFileAsync('xprop', [
        '-id',
        String(xid),
        '_NET_WM_PID',
        'WM_CLASS',
        '_NET_WM_NAME',
        'WM_NAME',
      ]);
      if (!out) return;
      const pidMatch = out.match(/_NET_WM_PID\(CARDINAL\)\s*=\s*(\d+)/);
      const classLine = out.split('\n').find((l) => l.startsWith('WM_CLASS')) || '';
      const utfNameMatch = out.match(/_NET_WM_NAME\(UTF8_STRING\)\s*=\s*"(.*)"/);
      const fallbackNameMatch = out.match(/WM_NAME\([^)]+\)\s*=\s*"(.*)"/);

      const wmPid = pidMatch ? Number(pidMatch[1]) : 0;
      const wmName = (
        utfNameMatch ? utfNameMatch[1] : fallbackNameMatch ? fallbackNameMatch[1] : ''
      ).trim();
      const isSelf = wmPid === excludePid || /\b(climates|termdeck)\b/i.test(classLine);
      const isTerm = !isSelf && (TERMINAL_WM_RE.test(classLine) || TERMINAL_WM_RE.test(wmName));

      x11WinCache.set(xid, {
        xid,
        wmPid,
        wmClass: classLine,
        wmName,
        isTerm,
        lastTitleCheck: now,
      });
    })
  );

  const windows = [];
  for (const xid of xids) {
    const info = x11WinCache.get(xid);
    if (info && info.isTerm) {
      windows.push(info);
    }
  }

  return { windows, activeXid };
}

function scanUserProcGraph(excludePids) {
  const myUid = typeof process.getuid === 'function' ? process.getuid() : -1;
  const procs = new Map();
  const childrenMap = new Map();

  let entries = [];
  try {
    entries = fs.readdirSync('/proc');
  } catch {
    return { procs, childrenMap, excludedAll: new Set() };
  }

  for (const name of entries) {
    const pid = Number(name);
    if (!Number.isInteger(pid) || pid <= 0) continue;

    try {
      if (myUid >= 0) {
        const st = fs.statSync(`/proc/${pid}`);
        if (st.uid !== myUid) continue;
      }
      const statRaw = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const openIdx = statRaw.indexOf('(');
      const closeIdx = statRaw.lastIndexOf(')');
      if (openIdx === -1 || closeIdx === -1) continue;

      const comm = statRaw.slice(openIdx + 1, closeIdx);
      const rest = statRaw.slice(closeIdx + 2).trim().split(/\s+/);
      const ppid = Number(rest[1]);
      const pgrp = Number(rest[2]);
      const sid = Number(rest[3]);
      const ttyNr = Number(rest[4]);

      const major = (ttyNr >> 8) & 0xfff;
      const minor = (ttyNr & 0xff) | ((ttyNr >> 12) & 0xfff00);
      const ptsNum = major >= 136 && major <= 143 ? minor : null;

      procs.set(pid, { pid, ppid, pgrp, sid, ttyNr, ptsNum, comm });
      if (!childrenMap.has(ppid)) childrenMap.set(ppid, []);
      childrenMap.get(ppid).push(pid);
    } catch {
      // process exited
    }
  }

  const excludedAll = new Set();
  const queue = Array.from(excludePids).filter(Boolean);
  while (queue.length > 0) {
    const cur = queue.pop();
    if (excludedAll.has(cur)) continue;
    excludedAll.add(cur);
    for (const k of childrenMap.get(cur) || []) queue.push(k);
  }

  return { procs, childrenMap, excludedAll };
}

function findInteractiveShellsUnder(rootPid, procs, childrenMap, excludedAll) {
  const shells = [];
  const queue = [...(childrenMap.get(rootPid) || [])];
  const visited = new Set();

  while (queue.length > 0) {
    const pid = queue.shift();
    if (visited.has(pid) || excludedAll.has(pid)) continue;
    visited.add(pid);
    const p = procs.get(pid);
    if (!p) continue;
    const baseComm = p.comm.replace(/^-/, '');
    if (SHELL_BINARIES.has(baseComm) && p.ptsNum !== null) {
      shells.push(p);
      continue;
    }
    for (const child of childrenMap.get(pid) || []) {
      queue.push(child);
    }
  }
  return shells;
}

function collectDescendants(rootPid, childrenMap) {
  const out = [];
  const q = [...(childrenMap.get(rootPid) || [])];
  const seen = new Set();
  while (q.length > 0) {
    const cur = q.shift();
    if (seen.has(cur)) continue;
    seen.add(cur);
    out.push(cur);
    for (const k of childrenMap.get(cur) || []) q.push(k);
  }
  return out;
}

async function pollNonLinuxExternalTerminals({ excludePids = [], focusedExtId = null } = {}) {
  const now = Date.now();
  const results = [];
  const activeExtIds = new Set();

  if (process.platform === 'darwin') {
    const [{ procs, childrenMap, excludedAll }, ttyWinMap] = await Promise.all([
      scanDarwinProcessTree(excludePids),
      queryDarwinTerminalWindows(),
    ]);

    const shellCandidates = [];
    for (const p of procs.values()) {
      if (excludedAll.has(p.pid) || !p.tty) continue;
      if (!SHELL_BINARIES.has(p.comm)) continue;
      const parent = procs.get(p.ppid);
      if (parent && SHELL_BINARIES.has(parent.comm) && parent.tty === p.tty) continue;
      if (parent && NON_TERMINAL_PARENTS.has(parent.comm)) continue;
      shellCandidates.push(p);
    }

    const cwdPids = [];
    for (const sh of shellCandidates) {
      cwdPids.push(sh.pid);
      for (const d of collectDescendants(sh.pid, childrenMap)) cwdPids.push(d);
    }
    const cwdMap = await readDarwinLsofCwds(cwdPids);

    for (const sh of shellCandidates) {
      const extId = `ext-${sh.tty.replace(/[^a-zA-Z0-9]/g, '')}-${sh.pid}`;
      activeExtIds.add(extId);
      if (!externalState.has(extId)) externalState.set(extId, { ackedStep: -1, ackedAt: 0 });
      const st = externalState.get(extId);
      const winInfo = ttyWinMap.get(sh.tty) || { appName: 'Terminal', winId: 0, isFocused: false };
      const snap = inspectProcessFromGraph(sh.pid, procs, childrenMap, cwdMap);
      if (!snap) continue;
      const cliInfo = inspectMainCliForShell(sh.pid, {
        cwd: snap.cwd,
        procs,
        childrenMap,
      });
      results.push(
        buildExternalTerminalRecord({
          extId,
          ptsLabel: sh.tty,
          shellPid: sh.pid,
          xid: winInfo.winId || 0,
          platformApp: winInfo.appName || 'Terminal',
          wmName: `${winInfo.appName || 'Terminal'} (${sh.tty})`,
          isOsWindowFocused: Boolean(winInfo.isFocused),
          isClimatesViewing: Boolean(focusedExtId && focusedExtId === extId),
          snap,
          cliInfo,
          st,
          ptsMtimeMs: now,
          bgTasks: [],
          now,
        })
      );
    }
  } else if (process.platform === 'win32') {
    const { procs, childrenMap, excludedAll } = await scanWin32ProcessTree(excludePids);
    const WIN_TERM_PARENTS = new Set(['windowsterminal', 'openconsole', 'conhost', 'explorer', 'wezterm-gui', 'alacritty']);
    for (const p of procs.values()) {
      if (excludedAll.has(p.pid)) continue;
      const isShell = SHELL_BINARIES.has(p.comm);
      const isDirectCli = p.comm === 'agy' || p.comm === 'claude' || p.comm === 'codex';
      if (!isShell && !isDirectCli) continue;
      const parent = procs.get(p.ppid);
      if (parent && (SHELL_BINARIES.has(parent.comm) || NON_TERMINAL_PARENTS.has(parent.comm))) {
        continue;
      }
      if (parent && !WIN_TERM_PARENTS.has(parent.comm) && !p.hwnd && !parent.hwnd) {
        continue;
      }
      const hwnd = p.hwnd || (parent && parent.hwnd) || 0;
      const winTitle = p.winTitle || (parent && parent.winTitle) || p.comm;
      const extId = `ext-win-${p.pid}`;
      activeExtIds.add(extId);
      if (!externalState.has(extId)) externalState.set(extId, { ackedStep: -1, ackedAt: 0 });
      const st = externalState.get(extId);
      const snap = inspectProcessFromGraph(p.pid, procs, childrenMap, null);
      if (!snap) continue;
      const cliInfo = inspectMainCliForShell(p.pid, {
        cwd: snap.cwd || os.homedir(),
        procs,
        childrenMap,
      });
      results.push(
        buildExternalTerminalRecord({
          extId,
          ptsLabel: `pid/${p.pid}`,
          shellPid: p.pid,
          xid: hwnd,
          platformApp: 'WindowsTerminal',
          wmName: winTitle,
          isOsWindowFocused: false,
          isClimatesViewing: Boolean(focusedExtId && focusedExtId === extId),
          snap,
          cliInfo,
          st,
          ptsMtimeMs: now,
          bgTasks: [],
          now,
        })
      );
    }
  }

  for (const oldId of Array.from(externalState.keys())) {
    if (!activeExtIds.has(oldId)) externalState.delete(oldId);
  }
  for (const oldShellPid of Array.from(shellXidAffinity.keys())) {
    if (!discovered.has(oldShellPid)) shellXidAffinity.delete(oldShellPid);
  }
  results.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  return results;
}

function buildExternalTerminalRecord({
  extId,
  ptsLabel,
  shellPid,
  xid,
  platformApp = '',
  wmName,
  isOsWindowFocused,
  isClimatesViewing,
  snap,
  cliInfo,
  st,
  ptsMtimeMs,
  bgTasks,
  now,
}) {
  const isActivelyViewed = isOsWindowFocused || isClimatesViewing;
  let status = 'idle';
  let statusReason = 'Idle';
  let needsAttention = false;
  let lastLine = '';
  let lastUserPrompt = '';
  let feed = [];
  let isMidTurn = false;
  const effectiveCwd = (cliInfo && cliInfo.cwd) || snap.cwd || os.homedir();

  if (cliInfo) {
    lastUserPrompt = cliInfo.lastUserPrompt || '';
    lastLine = cliInfo.previewLine || '';
    feed = cliInfo.feed || [];

    if (isActivelyViewed && cliInfo.phase === 'turn_done' && cliInfo.stepCursor > 0) {
      st.ackedStep = cliInfo.stepCursor;
    }
    const isStepAcked = st.ackedStep >= cliInfo.stepCursor && cliInfo.stepCursor > 0;

    if (cliInfo.phase === 'scheduled') {
      status = 'idle';
      statusReason = cliInfo.reason;
      needsAttention = false;
    } else if (cliInfo.phase === 'question' || cliInfo.phase === 'approval') {
      if (isStepAcked) {
        status = 'idle';
        statusReason = cliInfo.reason;
      } else {
        status = 'needs_action';
        statusReason = cliInfo.reason;
        needsAttention = true;
      }
    } else if (cliInfo.phase === 'error') {
      if (isStepAcked) {
        status = 'idle';
        statusReason = `${cliInfo.cliShort}: Ready`;
      } else {
        status = 'error';
        statusReason = cliInfo.reason;
        needsAttention = true;
      }
    } else if (cliInfo.phase === 'tool_running' || cliInfo.phase === 'thinking') {
      status = 'running';
      statusReason = cliInfo.reason;
      isMidTurn = true;
    } else if (cliInfo.phase === 'turn_done') {
      if (isStepAcked || isActivelyViewed) {
        status = 'idle';
        statusReason = `${cliInfo.cliShort}: Ready`;
      } else {
        status = 'needs_action';
        statusReason = cliInfo.reason;
        needsAttention = true;
      }
    } else {
      status = 'idle';
      statusReason = cliInfo.reason;
    }
  } else if (!snap.isAtShellPrompt) {
    status = 'running';
    statusReason =
      snap.category === 'server' ? 'Server running' : `Running ${snap.fgComm || 'CLI'}`;
    isMidTurn = true;
    lastLine = wmName || snap.fgCommand;
  } else {
    status = 'idle';
    statusReason = 'Idle';
    lastLine = wmName || effectiveCwd;
  }

  if (bgTasks && bgTasks.length > 0 && !lastLine.includes('bg:')) {
    const uniqBg = Array.from(new Set(bgTasks)).slice(0, 2).join(', ');
    lastLine = lastLine ? `${lastLine}  [+bg: ${uniqBg}]` : `Background: ${uniqBg}`;
  }

  return {
    id: extId,
    isExternal: true,
    platformApp,
    pts: ptsLabel,
    shellPid,
    fgPid: snap.fgPid,
    cliPid: cliInfo ? cliInfo.cliPid : 0,
    cliBrand: cliInfo ? cliInfo.cliBrand : '',
    cliShort: cliInfo ? cliInfo.cliShort : '',
    cliLabel: cliInfo ? cliInfo.cliLabel : '',
    cliPhase: cliInfo ? cliInfo.phase || '' : '',
    sessionId: cliInfo ? cliInfo.sessionId : '',
    modelId: cliInfo ? cliInfo.modelId || '' : '',
    modelFamily: cliInfo ? cliInfo.modelFamily || '' : '',
    modelName: cliInfo ? cliInfo.modelName || '' : '',
    modelShort: cliInfo ? cliInfo.modelShort || '' : '',
    reasoningEffort: cliInfo ? cliInfo.reasoningEffort || '' : '',
    cycleMode: cliInfo ? cliInfo.cycleMode || '' : '',
    pendingInputCount: cliInfo ? Number(cliInfo.pendingInputCount) || 0 : 0,
    contextTokens: cliInfo ? cliInfo.contextTokens || 0 : 0,
    contextPct: cliInfo && typeof cliInfo.contextPct === 'number' ? cliInfo.contextPct : null,
    sessionTitle: cliInfo ? cliInfo.sessionTitle || '' : '',
    resumeCommand: cliInfo ? cliInfo.resumeCommand || '' : '',
    stepCursor: cliInfo ? cliInfo.stepCursor : 0,
    xid,
    mediaSourceId: xid > 0 ? `window:${xid}:0` : '',
    wmName,
    isOsWindowFocused,
    cwd: effectiveCwd,
    oscTitle: wmName,
    status,
    statusReason,
    needsAttention,
    fgCommand: cliInfo
      ? cliInfo.cliBrand === 'antigravity'
        ? 'agy'
        : cliInfo.cliBrand
      : snap.fgCommand || 'shell',
    fgComm: cliInfo ? cliInfo.cliBrand : snap.fgComm || 'shell',
    isAtShellPrompt: Boolean(snap.isAtShellPrompt && !cliInfo),
    category: cliInfo ? 'ai' : snap.category,
    roleOverride: '',
    localUrl: '',
    lastLine,
    lastUserPrompt,
    feed,
    feedTotalCount: cliInfo ? cliInfo.feedTotalCount || feed.length : 0,
    hasOlderHistory: Boolean(cliInfo && cliInfo.hasOlderHistory),
    artifacts: cliInfo && Array.isArray(cliInfo.artifacts) ? cliInfo.artifacts : [],
    fleet:
      (cliInfo && cliInfo.fleet) ||
      inspectSessionFleet({ shellPid, cwd: effectiveCwd }),
    isMidTurn,
    lastOutputAt: ptsMtimeMs || now,
  };
}

/**
 * Discover and inspect all existing external OS terminals (with deep X-ray for Antigravity, Codex, and Claude Code).
 */
async function pollExternalTerminals({ excludePids = [], focusedExtId = null } = {}) {
  if (process.platform !== 'linux') {
    return pollNonLinuxExternalTerminals({ excludePids, focusedExtId });
  }

  const [{ windows, activeXid }, { procs, childrenMap, excludedAll }] = await Promise.all([
    scanX11TerminalWindows(process.pid),
    Promise.resolve(scanUserProcGraph(excludePids)),
  ]);

  const discovered = new Map();

  const windowsByPid = new Map();
  for (const w of windows) {
    if (!w.wmPid) continue;
    if (!windowsByPid.has(w.wmPid)) windowsByPid.set(w.wmPid, []);
    windowsByPid.get(w.wmPid).push(w);
  }

  for (const [wmPid, winList] of windowsByPid.entries()) {
    const shells = findInteractiveShellsUnder(wmPid, procs, childrenMap, excludedAll);
    if (shells.length === 1 && winList.length === 1) {
      shellXidAffinity.set(shells[0].pid, winList[0].xid);
      discovered.set(shells[0].pid, {
        shellProc: shells[0],
        xid: winList[0].xid,
        wmName: winList[0].wmName,
      });
    } else if (shells.length > 0) {
      const unusedWins = [...winList];
      const unmatchedShells = [];
      // Pass 1: Honor sticky shellPid -> xid affinity so multiple windows in the exact same folder never swap XIDs
      for (const sh of shells) {
        const stickyXid = shellXidAffinity.get(sh.pid);
        const stickyIdx =
          stickyXid != null ? unusedWins.findIndex((w) => w.xid === stickyXid) : -1;
        if (stickyIdx >= 0) {
          const win = unusedWins.splice(stickyIdx, 1)[0];
          discovered.set(sh.pid, {
            shellProc: sh,
            xid: win.xid,
            wmName: win.wmName,
          });
        } else {
          unmatchedShells.push(sh);
        }
      }
      // Pass 2: Match newly created shells to remaining windows by directory title, then record sticky affinity
      for (const sh of unmatchedShells) {
        let shCwd = '';
        try {
          shCwd = fs.readlinkSync(`/proc/${sh.pid}/cwd`);
        } catch {
          // ignore
        }
        const shortDir = shCwd.replace(os.homedir(), '~');
        let matchedIdx = unusedWins.findIndex(
          (w) => shortDir && w.wmName && w.wmName.includes(shortDir)
        );
        if (matchedIdx === -1 && unusedWins.length > 0) matchedIdx = 0;
        const win = matchedIdx >= 0 ? unusedWins.splice(matchedIdx, 1)[0] : winList[0];
        if (win && win.xid) {
          shellXidAffinity.set(sh.pid, win.xid);
        }
        discovered.set(sh.pid, {
          shellProc: sh,
          xid: win ? win.xid : 0,
          wmName: win ? win.wmName : '',
        });
      }
    }
  }

  // Headless tmux/screen shells
  for (const p of procs.values()) {
    if (excludedAll.has(p.pid) || discovered.has(p.pid)) continue;
    if (p.ptsNum === null || p.sid !== p.pid) continue;
    const baseComm = p.comm.replace(/^-/, '');
    if (!SHELL_BINARIES.has(baseComm)) continue;

    const parent = procs.get(p.ppid);
    const parentComm = parent ? parent.comm.replace(/^-/, '').toLowerCase() : '';
    if (NON_TERMINAL_PARENTS.has(parentComm)) continue;
    if (/^(tmux|screen)/.test(parentComm)) {
      discovered.set(p.pid, {
        shellProc: p,
        xid: 0,
        wmName: `${parentComm} (pts/${p.ptsNum})`,
      });
    }
  }

  const results = [];
  const now = Date.now();
  const activeExtIds = new Set();

  for (const { shellProc, xid, wmName } of discovered.values()) {
    const extId = `ext-pts-${shellProc.ptsNum}-${shellProc.pid}`;
    activeExtIds.add(extId);

    if (!externalState.has(extId)) {
      externalState.set(extId, {
        ackedStep: -1,
        ackedAt: 0,
      });
    }
    const st = externalState.get(extId);

    const snap = inspectTerminalProcess(shellProc.pid);
    if (!snap) continue;

    let ptsMtimeMs = 0;
    try {
      ptsMtimeMs = fs.statSync(`/dev/pts/${shellProc.ptsNum}`).mtimeMs;
    } catch {
      // ignore
    }

    const isOsWindowFocused = xid > 0 && xid === activeXid;
    const isClimatesViewing = Boolean(focusedExtId && focusedExtId === extId);
    const isActivelyViewed = isOsWindowFocused || isClimatesViewing;

    // Unified Intelligence for Antigravity, Codex, and Claude Code!
    const cliInfo = inspectMainCliForShell(shellProc.pid, {
      cwd: snap.cwd,
      procs,
      childrenMap,
      ptsMtimeMs,
      isOsWindowFocused,
    });

    const descendants = collectDescendants(shellProc.pid, childrenMap);
    const bgTasks = [];
    for (const dPid of descendants) {
      const dp = procs.get(dPid);
      if (
        dp &&
        dp.ptsNum !== null &&
        dp.ptsNum !== shellProc.ptsNum &&
        !SHELL_BINARIES.has(dp.comm) &&
        dp.comm !== 'ps' &&
        dp.comm !== 'grep'
      ) {
        bgTasks.push(dp.comm);
      }
    }
    let status = 'idle';
    let statusReason = 'Idle';
    let needsAttention = false;
    let lastLine = '';
    let lastUserPrompt = '';
    let feed = [];
    let isMidTurn = false;
    let effectiveCwd = (cliInfo && cliInfo.cwd) || snap.cwd;

    if (cliInfo) {
      lastUserPrompt = cliInfo.lastUserPrompt || '';
      lastLine = cliInfo.previewLine || '';
      feed = cliInfo.feed || [];

      if (isActivelyViewed && cliInfo.phase === 'turn_done' && cliInfo.stepCursor > 0) {
        st.ackedStep = cliInfo.stepCursor;
      }

      const isStepAcked = st.ackedStep >= cliInfo.stepCursor && cliInfo.stepCursor > 0;

      if (cliInfo.phase === 'scheduled') {
        status = 'idle';
        statusReason = cliInfo.reason;
        needsAttention = false;
      } else if (cliInfo.phase === 'question' || cliInfo.phase === 'approval') {
        if (isStepAcked) {
          status = 'idle';
          statusReason = cliInfo.reason;
          needsAttention = false;
        } else {
          status = 'needs_action';
          statusReason = cliInfo.reason;
          needsAttention = true;
        }
      } else if (cliInfo.phase === 'error') {
        if (isStepAcked) {
          status = 'idle';
          statusReason = `${cliInfo.cliShort}: Ready`;
        } else {
          status = 'error';
          statusReason = cliInfo.reason;
          needsAttention = true;
        }
      } else if (cliInfo.phase === 'tool_running' || cliInfo.phase === 'thinking') {
        status = 'running';
        statusReason = cliInfo.reason;
        needsAttention = false;
        isMidTurn = true;
      } else if (cliInfo.phase === 'turn_done') {
        if (isStepAcked || isActivelyViewed) {
          status = 'idle';
          statusReason = `${cliInfo.cliShort}: Ready`;
          needsAttention = false;
        } else {
          status = 'needs_action';
          statusReason = cliInfo.reason;
          needsAttention = true;
        }
      } else {
        // idle_start or aborted
        const quietMs = ptsMtimeMs ? now - ptsMtimeMs : 5000;
        if (quietMs < 2200) {
          status = 'running';
          statusReason = `${cliInfo.cliShort}: Working...`;
          isMidTurn = true;
        } else {
          status = 'idle';
          statusReason = cliInfo.reason;
        }
      }
    } else if (!snap.isAtShellPrompt) {
      const quietMs = ptsMtimeMs ? now - ptsMtimeMs : 5000;
      const inTtyWait = snap.wchan === 'n_tty_read' || snap.wchan === 'wait_woken';
      const hasNewOutputSinceAck = !st.ackedAt || (ptsMtimeMs || 0) > st.ackedAt;
      if (
        inTtyWait &&
        !snap.isPassiveViewer &&
        snap.category !== 'server' &&
        quietMs >= 1500 &&
        hasNewOutputSinceAck &&
        now - st.ackedAt >= 2000 &&
        !isActivelyViewed
      ) {
        status = 'needs_action';
        statusReason = 'Waiting for input';
        needsAttention = true;
      } else if (inTtyWait && !hasNewOutputSinceAck) {
        status = 'idle';
        statusReason = 'Ready';
        needsAttention = false;
      } else {
        status = 'running';
        statusReason =
          snap.category === 'server' ? 'Server running' : `Running ${snap.fgComm || 'CLI'}`;
        isMidTurn = true;
      }
      lastLine = wmName || snap.fgCommand;
    } else {
      status = 'idle';
      statusReason = 'Idle';
      lastLine = wmName ? wmName.replace(/\s*[—-]\s*COSMIC Terminal$/i, '') : effectiveCwd;
    }

    if (bgTasks.length > 0 && !lastLine.includes('bg:')) {
      const uniqBg = Array.from(new Set(bgTasks)).slice(0, 2).join(', ');
      lastLine = lastLine ? `${lastLine}  [+bg: ${uniqBg}]` : `Background: ${uniqBg}`;
    }

    const resolvedFleet =
      (cliInfo && cliInfo.fleet) ||
      inspectSessionFleet({
        shellPid: shellProc.pid,
        cwd: effectiveCwd,
        procs,
        childrenMap,
      });
    const autoLocalUrl =
      resolvedFleet &&
      Array.isArray(resolvedFleet.listeningPorts) &&
      resolvedFleet.listeningPorts.length > 0
        ? `http://127.0.0.1:${resolvedFleet.listeningPorts[0]}`
        : '';

    results.push({
      id: extId,
      isExternal: true,
      pts: `pts/${shellProc.ptsNum}`,
      shellPid: shellProc.pid,
      fgPid: snap.fgPid,
      cliPid: cliInfo ? cliInfo.cliPid : 0,
      cliBrand: cliInfo ? cliInfo.cliBrand : '',
      cliShort: cliInfo ? cliInfo.cliShort : '',
      cliLabel: cliInfo ? cliInfo.cliLabel : '',
      cliPhase: cliInfo ? cliInfo.phase || '' : '',
      sessionId: cliInfo ? cliInfo.sessionId : '',
      modelId: cliInfo ? cliInfo.modelId || '' : '',
      modelFamily: cliInfo ? cliInfo.modelFamily || '' : '',
      modelName: cliInfo ? cliInfo.modelName || '' : '',
      modelShort: cliInfo ? cliInfo.modelShort || '' : '',
      reasoningEffort: cliInfo ? cliInfo.reasoningEffort || '' : '',
      cycleMode: cliInfo ? cliInfo.cycleMode || '' : '',
      pendingInputCount: cliInfo ? Number(cliInfo.pendingInputCount) || 0 : 0,
      contextTokens: cliInfo ? cliInfo.contextTokens || 0 : 0,
      contextPct: cliInfo && typeof cliInfo.contextPct === 'number' ? cliInfo.contextPct : null,
      sessionTitle: cliInfo ? cliInfo.sessionTitle || '' : '',
      resumeCommand: cliInfo ? cliInfo.resumeCommand || '' : '',
      stepCursor: cliInfo ? cliInfo.stepCursor : 0,
      xid,
      mediaSourceId: xid > 0 ? `window:${xid}:0` : '',
      wmName,
      isOsWindowFocused,
      cwd: effectiveCwd,
      oscTitle: wmName,
      status,
      statusReason,
      needsAttention,
      fgCommand: cliInfo
        ? cliInfo.cliBrand === 'antigravity'
          ? 'agy'
          : cliInfo.cliBrand
        : snap.fgCommand || 'bash',
      fgComm: cliInfo ? cliInfo.cliBrand : snap.fgComm || 'bash',
      isAtShellPrompt: Boolean(snap.isAtShellPrompt && !cliInfo),
      category: cliInfo ? 'ai' : snap.category,
      roleOverride: '',
      localUrl: autoLocalUrl,
      lastLine,
      lastUserPrompt,
      feed,
      feedTotalCount: cliInfo ? cliInfo.feedTotalCount || feed.length : 0,
      hasOlderHistory: Boolean(cliInfo && cliInfo.hasOlderHistory),
      artifacts: cliInfo && Array.isArray(cliInfo.artifacts) ? cliInfo.artifacts : [],
      fleet: resolvedFleet,
      isMidTurn,
      lastOutputAt: ptsMtimeMs || now,
    });
  }

  for (const oldId of Array.from(externalState.keys())) {
    if (!activeExtIds.has(oldId)) externalState.delete(oldId);
  }
  for (const oldShellPid of Array.from(shellXidAffinity.keys())) {
    if (!discovered.has(oldShellPid)) shellXidAffinity.delete(oldShellPid);
  }

  results.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  return results;
}

function acknowledgeExternalTerminal(extId, currentStepCursor = 999999999) {
  const st = externalState.get(extId) || { ackedStep: -1, ackedAt: 0 };
  st.ackedStep = currentStepCursor;
  st.ackedAt = Date.now();
  externalState.set(extId, st);
}

function focusExternalWindow(xidOrSummary, { safeBounds = null, summary = null } = {}) {
  const targetSummary =
    summary || (xidOrSummary && typeof xidOrSummary === 'object' ? xidOrSummary : null);
  if (process.platform === 'darwin') {
    return focusDarwinExternalWindow(targetSummary || { xid: xidOrSummary });
  }
  if (process.platform === 'win32') {
    return focusWin32ExternalWindow(targetSummary || { xid: xidOrSummary });
  }
  const xid = targetSummary ? targetSummary.xid : xidOrSummary;
  if (!isValidXid(xid)) return false;
  const safeXid = String(Number(xid));
  if (safeBounds && safeBounds.x > 0) {
    execFile('xdotool', ['getwindowgeometry', '--shell', safeXid], (_err, stdout) => {
      const xMatch = (stdout || '').match(/^X=(-?\d+)/m);
      const yMatch = (stdout || '').match(/^Y=(-?\d+)/m);
      const wMatch = (stdout || '').match(/^WIDTH=(\d+)/m);
      const hMatch = (stdout || '').match(/^HEIGHT=(\d+)/m);
      const curX = xMatch ? Number(xMatch[1]) : safeBounds.x;
      const curY = yMatch ? Number(yMatch[1]) : safeBounds.y;
      const curW = wMatch ? Number(wMatch[1]) : 900;
      const curH = hMatch ? Number(hMatch[1]) : 700;

      const args = [];
      if (curX < safeBounds.x) {
        const nextX = safeBounds.x + 4;
        const nextY = Math.max(safeBounds.y, curY);
        args.push('windowmove', safeXid, String(nextX), String(nextY));
        if (nextX + curW > safeBounds.x + safeBounds.width) {
          const clampedW = Math.max(400, safeBounds.width - 12);
          const clampedH = Math.min(curH, safeBounds.height - 16);
          args.push('windowsize', safeXid, String(clampedW), String(clampedH));
        }
      }
      args.push('windowactivate', safeXid);
      execFile('xdotool', args, () => {});
    });
    return true;
  }
  execFile('xdotool', ['windowactivate', safeXid], () => {});
  return true;
}

function sendInputToExternalWindow(
  xid,
  { text = '', key = '', submit = true, submitKey = 'Return' },
  clipboard
) {
  if (!isValidXid(xid)) return false;
  const safeXid = String(Number(xid));
  const effSubmitKey = submitKey === 'alt+m' ? 'alt+m' : 'Return';

  if (key) {
    if (!SAFE_X11_KEYS.has(key)) return false;
    execFile(
      'xdotool',
      ['windowactivate', '--sync', safeXid, 'key', '--clearmodifiers', key],
      () => {}
    );
    return true;
  }

  if (!text && submit) {
    execFile(
      'xdotool',
      ['windowactivate', '--sync', safeXid, 'key', '--clearmodifiers', effSubmitKey],
      () => {}
    );
    return true;
  }

  const prevClip = clipboard ? clipboard.readText() : '';
  if (clipboard) {
    clipboard.writeText(String(text).slice(0, 32768));
  }

  const args = ['windowactivate', '--sync', safeXid, 'key', '--clearmodifiers', 'ctrl+shift+v'];
  if (submit) {
    args.push('key', '--clearmodifiers', effSubmitKey);
  }

  execFile('xdotool', args, () => {
    if (clipboard) {
      setTimeout(() => {
        try {
          clipboard.writeText(prevClip);
        } catch {
          // ignore
        }
      }, 220);
    }
  });
  return true;
}

function sendPlatformExternalInput(summary, payload = {}, opts = {}) {
  if (process.platform === 'darwin') {
    return sendDarwinExternalInput(summary, payload, opts);
  }
  if (process.platform === 'win32') {
    return sendWin32ExternalInput(summary, payload, opts);
  }
  return false;
}

function tileExternalWindowsOnScreen(xidsOrSummaries, targetBounds) {
  if (!targetBounds) return false;
  if (process.platform === 'darwin') {
    return tileDarwinExternalWindows(xidsOrSummaries, targetBounds);
  }
  if (process.platform === 'win32') {
    return tileWin32ExternalWindows(xidsOrSummaries, targetBounds);
  }
  const valid = (xidsOrSummaries || [])
    .map((item) => Number(item && typeof item === 'object' ? item.xid : item))
    .filter((n) => isValidXid(n));
  if (valid.length === 0) return false;

  const pyUnmax = `
import ctypes, sys
x11 = ctypes.cdll.LoadLibrary('libX11.so.6')
x11.XOpenDisplay.restype = ctypes.c_void_p
x11.XInternAtom.restype = ctypes.c_ulong
d = x11.XOpenDisplay(None)
if d:
    root = x11.XDefaultRootWindow(d)
    wm_state = x11.XInternAtom(d, b'_NET_WM_STATE', False)
    max_v = x11.XInternAtom(d, b'_NET_WM_STATE_MAXIMIZED_VERT', False)
    max_h = x11.XInternAtom(d, b'_NET_WM_STATE_MAXIMIZED_HORZ', False)
    class XClientMessageEvent(ctypes.Structure):
        _fields_ = [('type', ctypes.c_int), ('serial', ctypes.c_ulong), ('send_event', ctypes.c_int),
                    ('display', ctypes.c_void_p), ('window', ctypes.c_ulong), ('message_type', ctypes.c_ulong),
                    ('format', ctypes.c_int), ('l', ctypes.c_long * 5), ('pad', ctypes.c_long * 12)]
    for xid_s in sys.argv[1:]:
        w = int(xid_s)
        ev = XClientMessageEvent()
        ev.type = 33
        ev.send_event = 1
        ev.display = d
        ev.window = w
        ev.message_type = wm_state
        ev.format = 32
        ev.l[0] = 0
        ev.l[1] = max_v
        ev.l[2] = max_h
        ev.l[3] = 1
        x11.XSendEvent(d, root, False, 0x180000, ctypes.byref(ev))
    x11.XFlush(d)
    x11.XCloseDisplay(d)
`;
  try {
    execFileSync('python3', ['-c', pyUnmax, ...valid.map(String)], { timeout: 1500 });
  } catch {
    // fallback
  }

  const boxes = computeAdaptiveTileBoxes(valid.length, targetBounds, 8);

  valid.forEach((xid, idx) => {
    const b = boxes[idx];
    if (!b) return;
    try {
      execFileSync(
        'xdotool',
        [
          'windowsize',
          String(xid),
          String(Math.max(300, b.w)),
          String(Math.max(200, b.h - 28)),
          'windowmove',
          String(xid),
          String(b.x),
          String(b.y),
          'windowactivate',
          String(xid),
        ],
        { timeout: 1500 }
      );
    } catch {
      // ignore
    }
  });

  return true;
}

/**
 * Gracefully close an external terminal session (Antigravity, Codex, Claude Code, or shell)
 * and return the exact command & directory to resume it natively inside CLImates.
 */
async function releaseExternalForAdoption(extSummary) {
  // Only auto-execute deterministic, shell-quoted AI session resume commands.
  // Never blindly re-execute raw unquoted /proc/<pid>/cmdline strings in a shell.
  const initialCommand =
    typeof extSummary.resumeCommand === 'string' ? extSummary.resumeCommand : '';

  if (extSummary.cliPid) {
    try {
      process.kill(extSummary.cliPid, 'SIGTERM');
    } catch {
      // ignore
    }
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 80));
      try {
        process.kill(extSummary.cliPid, 0);
      } catch {
        break;
      }
    }
  }

  if (isValidXid(extSummary.xid)) {
    await execFileAsync('xdotool', ['windowclose', String(Number(extSummary.xid))], 1000);
  }
  if (extSummary.shellPid) {
    try {
      process.kill(extSummary.shellPid, 'SIGHUP');
    } catch {
      // ignore
    }
  }

  return {
    cwd: extSummary.cwd,
    roleOverride: extSummary.category === 'ai' ? 'ai' : '',
    initialCommand,
  };
}

const BASH_LAUNCH_SNIPPET =
  '__c="$__CLIMATES_LAUNCH_CMD"; unset __CLIMATES_LAUNCH_CMD; eval "$__c"; exec bash -i';

function resolveSystemTerminalBinary() {
  const candidates = [
    '/usr/bin/x-terminal-emulator',
    '/usr/bin/cosmic-term',
    '/usr/bin/xfce4-terminal',
    '/usr/bin/gnome-terminal',
    '/usr/bin/kitty',
    '/usr/bin/alacritty',
    '/usr/bin/wezterm',
    '/usr/bin/ghostty',
    '/usr/bin/konsole',
    '/usr/bin/tilix',
    '/usr/bin/mate-terminal',
    '/usr/bin/lxterminal',
    '/usr/bin/xterm',
  ];

  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) {
        let real = fs.realpathSync(c) || c;
        if (real.endsWith('.wrapper')) {
          const unwrapped = real.slice(0, -'.wrapper'.length);
          if (fs.existsSync(unwrapped)) real = unwrapped;
        }
        return { bin: real, name: path.basename(real).toLowerCase() };
      }
    } catch {
      // continue
    }
  }
  return null;
}

function resolveSpawnDirectory(requestedCwd) {
  if (typeof requestedCwd === 'string' && requestedCwd && !/[\x00-\x1f\x7f]/.test(requestedCwd)) {
    const expanded = requestedCwd.startsWith('~/')
      ? path.join(os.homedir(), requestedCwd.slice(2))
      : requestedCwd === '~'
        ? os.homedir()
        : requestedCwd;
    try {
      if (fs.statSync(expanded).isDirectory()) return expanded;
    } catch {
      // fallback
    }
  }
  return os.homedir();
}

function buildTerminalLaunchArgs(termName, validCwd, hasCmd) {
  if (termName.includes('cosmic-term')) {
    return hasCmd
      ? ['-w', validCwd, '-e', '/bin/bash', '-ic', BASH_LAUNCH_SNIPPET]
      : ['-w', validCwd];
  }
  if (termName.includes('xfce4-terminal')) {
    return hasCmd
      ? ['--disable-server', '--working-directory', validCwd, '-x', '/bin/bash', '-ic', BASH_LAUNCH_SNIPPET]
      : ['--disable-server', '--working-directory', validCwd];
  }
  if (termName.includes('gnome-terminal')) {
    return hasCmd
      ? [`--working-directory=${validCwd}`, '--', '/bin/bash', '-ic', BASH_LAUNCH_SNIPPET]
      : [`--working-directory=${validCwd}`];
  }
  if (termName.includes('kitty')) {
    return hasCmd
      ? ['--directory', validCwd, '/bin/bash', '-ic', BASH_LAUNCH_SNIPPET]
      : ['--directory', validCwd];
  }
  if (termName.includes('alacritty')) {
    return hasCmd
      ? ['--working-directory', validCwd, '-e', '/bin/bash', '-ic', BASH_LAUNCH_SNIPPET]
      : ['--working-directory', validCwd];
  }
  if (termName.includes('wezterm')) {
    return hasCmd
      ? ['start', '--cwd', validCwd, '--', '/bin/bash', '-ic', BASH_LAUNCH_SNIPPET]
      : ['start', '--cwd', validCwd];
  }
  if (termName.includes('ghostty')) {
    return hasCmd
      ? [`--working-directory=${validCwd}`, '-e', '/bin/bash', '-ic', BASH_LAUNCH_SNIPPET]
      : [`--working-directory=${validCwd}`];
  }
  if (termName.includes('konsole')) {
    return hasCmd
      ? ['--workdir', validCwd, '-e', '/bin/bash', '-ic', BASH_LAUNCH_SNIPPET]
      : ['--workdir', validCwd];
  }
  return hasCmd ? ['-e', '/bin/bash', '-ic', BASH_LAUNCH_SNIPPET] : [];
}

/**
 * Spawn a completely independent OS desktop terminal window in its own systemd user scope
 * (or detached session) so its lifecycle never depends on CLImates staying open.
 */
function spawnDedicatedOsTerminal({ cwd = '', initialCommand = '' } = {}) {
  if (process.platform === 'darwin') {
    return spawnDarwinOsTerminal({ cwd, initialCommand });
  }
  if (process.platform === 'win32') {
    return spawnWin32OsTerminal({ cwd, initialCommand });
  }
  if (process.platform !== 'linux' || !process.env.DISPLAY) {
    return false;
  }

  const term = resolveSystemTerminalBinary();
  if (!term) return false;

  const validCwd = resolveSpawnDirectory(cwd);
  const cleanCmd =
    typeof initialCommand === 'string'
      ? initialCommand.replace(/[\r\n\x00]/g, '').trim()
      : '';

  const extraPaths = [
    path.join(os.homedir(), '.local', 'bin'),
    path.join(os.homedir(), '.cargo', 'bin'),
  ];
  const pathParts = (process.env.PATH || '').split(path.delimiter);
  for (const ep of extraPaths) {
    if (!pathParts.includes(ep) && fs.existsSync(ep)) {
      pathParts.unshift(ep);
    }
  }
  const mergedPath = pathParts.filter(Boolean).join(path.delimiter);

  const childEnv = {
    ...process.env,
    PATH: mergedPath,
  };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  delete childEnv.CLIMATES_OSC_SECRET;
  if (cleanCmd) {
    childEnv.__CLIMATES_LAUNCH_CMD = cleanCmd;
  } else {
    delete childEnv.__CLIMATES_LAUNCH_CMD;
  }

  const termArgs = buildTerminalLaunchArgs(term.name, validCwd, Boolean(cleanCmd));

  // Prefer systemd-run --user --scope so the OS terminal window inherits the full desktop
  // environment while living in its own independent systemd cgroup/scope!
  if (process.env.XDG_RUNTIME_DIR && fs.existsSync('/usr/bin/systemd-run')) {
    try {
      const p = spawn('/usr/bin/systemd-run', ['--user', '--scope', '--collect', term.bin, ...termArgs], {
        cwd: validCwd,
        env: childEnv,
        detached: true,
        stdio: 'ignore',
      });
      p.on('error', () => {});
      p.unref();
      return true;
    } catch {
      // Fallback to direct detached spawn below
    }
  }

  try {
    const p = spawn(term.bin, termArgs, {
      cwd: validCwd,
      env: childEnv,
      detached: true,
      stdio: 'ignore',
    });
    p.on('error', () => {});
    p.unref();
    return true;
  } catch {
    return false;
  }
}

async function closeExternalTerminal(extSummary) {
  if (!extSummary || typeof extSummary !== 'object') return false;
  if (extSummary.cliPid) {
    try {
      process.kill(extSummary.cliPid, 'SIGTERM');
    } catch {
      // ignore
    }
  }
  if (process.platform === 'linux' && isValidXid(extSummary.xid)) {
    await execFileAsync('xdotool', ['windowclose', String(Number(extSummary.xid))], 1000);
  }
  if (extSummary.shellPid) {
    try {
      process.kill(extSummary.shellPid, 'SIGHUP');
    } catch {
      // ignore
    }
  }
  if (extSummary.id) {
    externalState.delete(extSummary.id);
  }
  if (extSummary.shellPid) {
    shellXidAffinity.delete(extSummary.shellPid);
  }
  return true;
}

module.exports = {
  pollExternalTerminals,
  acknowledgeExternalTerminal,
  focusExternalWindow,
  sendInputToExternalWindow,
  sendPlatformExternalInput,
  tileExternalWindowsOnScreen,
  computeAdaptiveTileBoxes,
  releaseExternalForAdoption,
  closeExternalTerminal,
  spawnDedicatedOsTerminal,
  SAFE_X11_KEYS,
};
