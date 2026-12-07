'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const AI_BINARIES = new Set([
  'claude',
  'agy',
  'antigravity',
  'gemini',
  'codex',
  'aider',
  'opencode',
  'goose',
  'cursor-agent',
  'gh-copilot',
  'ollama',
]);

const SERVER_KEYWORDS = [
  /\b(vite|next|nuxt|astro|remix|webpack-dev-server|turbopack|parcel)\b/i,
  /\b(nodemon|ts-node-dev|tsx\s+watch|uvicorn|gunicorn|flask\s+run|manage\.py\s+runserver)\b/i,
  /\b(npm|pnpm|yarn|bun)\s+(run\s+)?(dev|start|serve|preview|watch)\b/i,
  /\bcargo\s+(watch|run)\b/i,
  /\bgo\s+run\b/i,
  /\bdocker(-compose|\s+compose)\s+up\b/i,
  /\bhttp\.server\b/i,
];

const BUILD_KEYWORDS = [
  /\b(npm|pnpm|yarn|bun)\s+(run\s+)?(build|test|lint|check|typecheck|ci)\b/i,
  /\b(pytest|jest|vitest|mocha|cargo\s+(build|test|check|clippy)|go\s+(build|test)|tsc|make|cmake| ninja|gradle|mvn)\b/i,
];

const OPS_BINARIES = new Set([
  'ssh',
  'scp',
  'sftp',
  'rsync',
  'sudo',
  'su',
  'kubectl',
  'terraform',
  'ansible',
  'ansible-playbook',
  'docker',
  'podman',
  'systemctl',
  'journalctl',
]);

const SHELL_BINARIES = new Set([
  'bash',
  'zsh',
  'fish',
  'sh',
  'dash',
  'ksh',
  'tcsh',
  'csh',
  'pwsh',
  'powershell',
  'cmd',
]);

const PASSIVE_VIEWERS = new Set([
  'less',
  'more',
  'most',
  'man',
  'top',
  'htop',
  'btop',
  'watch',
  'tail',
  'tmux',
  'zellij',
  'vim',
  'nvim',
  'nano',
  'emacs',
]);

function safeReadFile(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

function safeReadlink(filePath) {
  try {
    return fs.readlinkSync(filePath);
  } catch {
    return null;
  }
}

/**
 * Parse /proc/<pid>/stat safely even when comm contains spaces or parentheses.
 */
function readProcStat(pid) {
  const raw = safeReadFile(`/proc/${pid}/stat`);
  if (!raw) return null;
  const openIdx = raw.indexOf('(');
  const closeIdx = raw.lastIndexOf(')');
  if (openIdx === -1 || closeIdx === -1 || closeIdx <= openIdx) return null;

  const comm = raw.slice(openIdx + 1, closeIdx);
  const rest = raw.slice(closeIdx + 2).trim().split(/\s+/);
  // rest[0]=state, rest[1]=ppid, rest[2]=pgrp, rest[3]=session, rest[4]=tty_nr, rest[5]=tpgid
  if (rest.length < 6) return null;
  return {
    pid: Number(pid),
    comm,
    state: rest[0],
    ppid: Number(rest[1]),
    pgrp: Number(rest[2]),
    tpgid: Number(rest[5]),
  };
}

function readCmdline(pid) {
  try {
    const buf = fs.readFileSync(`/proc/${pid}/cmdline`);
    if (!buf || buf.length === 0) return '';
    const parts = buf
      .toString('utf8')
      .split('\0')
      .filter(Boolean);
    return parts.join(' ');
  } catch {
    return '';
  }
}

function readChildren(pid) {
  const raw = safeReadFile(`/proc/${pid}/task/${pid}/children`);
  if (!raw) return [];
  return raw
    .trim()
    .split(/\s+/)
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n > 0);
}

/**
 * Walk down child processes to find the deepest active descendant in the foreground group
 * (or deepest child overall if tpgid matches).
 */
function findDeepestProcess(rootPid, targetPgrp, visited = new Set()) {
  if (visited.has(rootPid)) return rootPid;
  visited.add(rootPid);
  const children = readChildren(rootPid);
  if (!children.length) return rootPid;

  // Prefer children belonging to the terminal foreground process group
  for (let i = children.length - 1; i >= 0; i--) {
    const childPid = children[i];
    const st = readProcStat(childPid);
    if (st && (!targetPgrp || st.pgrp === targetPgrp)) {
      return findDeepestProcess(childPid, targetPgrp, visited);
    }
  }
  return findDeepestProcess(children[children.length - 1], targetPgrp, visited);
}

/**
 * Turn a raw cmdline like "/home/user/.local/bin/node /home/user/.local/bin/claude --resume"
 * into a concise, readable command description like "claude --resume".
 */
function formatCleanCommand(cmdline, comm) {
  if (!cmdline) return comm || '';
  const tokens = cmdline.trim().split(/\s+/);
  if (tokens.length === 0) return comm || '';

  let startIdx = 0;
  const firstBase = path.basename(tokens[0]);

  // Unwrap interpreter wrappers like "node /path/to/cli.js" or "python3 /path/to/script.py"
  if (
    /^(node|nodejs|python|python3|ruby|perl|deno|bun)$/.test(firstBase) &&
    tokens.length >= 2 &&
    !tokens[1].startsWith('-')
  ) {
    const secondBase = path.basename(tokens[1]);
    // Keep e.g. "python3 -m http.server", unwrap "/usr/bin/node /home/.../.local/bin/agy"
    const rest = tokens.slice(2).join(' ');
    return rest ? `${secondBase} ${rest}`.slice(0, 80) : secondBase;
  }

  const cleanFirst = firstBase.replace(/^-/, ''); // login shell "-bash" -> "bash"
  const rest = tokens.slice(startIdx + 1).join(' ');
  const combined = rest ? `${cleanFirst} ${rest}` : cleanFirst;
  return combined.slice(0, 80);
}

function classifyProcess(cleanCmd, comm, isShell) {
  if (isShell) return 'shell';
  const lowerCmd = (cleanCmd || '').toLowerCase();
  const lowerComm = (comm || '').toLowerCase();
  const firstToken = lowerCmd.split(/\s+/)[0]?.replace(/\.(js|py|sh)$/, '') || '';

  if (
    AI_BINARIES.has(firstToken) ||
    AI_BINARIES.has(lowerComm) ||
    /\b(claude|antigravity|agy|gemini|codex|aider|opencode)\b/i.test(lowerCmd)
  ) {
    return 'ai';
  }

  for (const re of SERVER_KEYWORDS) {
    if (re.test(lowerCmd)) return 'server';
  }

  for (const re of BUILD_KEYWORDS) {
    if (re.test(lowerCmd)) return 'build';
  }

  if (OPS_BINARIES.has(firstToken) || OPS_BINARIES.has(lowerComm)) {
    return 'ops';
  }

  return 'cli';
}

function inspectProcessFromGraph(shellPid, procs, childrenMap, cwdMap = null) {
  const shellNode = procs.get(shellPid);
  if (!shellNode) return null;

  // Walk descendants to find deepest active foreground child
  let leafNode = shellNode;
  let fgRootNode = shellNode;
  const directKids = childrenMap.get(shellPid) || [];
  if (directKids.length > 0) {
    fgRootNode = procs.get(directKids[directKids.length - 1]) || shellNode;
    let cur = fgRootNode;
    const visited = new Set([shellPid]);
    while (cur && !visited.has(cur.pid)) {
      visited.add(cur.pid);
      leafNode = cur;
      const kids = childrenMap.get(cur.pid) || [];
      if (kids.length === 0) break;
      const fgKid = kids.map((k) => procs.get(k)).find((n) => n && n.isForegroundTty);
      cur = fgKid || procs.get(kids[kids.length - 1]);
    }
  }

  const leafCommBase = (leafNode.comm || '').replace(/^-/, '').toLowerCase();
  const rootCommBase = (fgRootNode.comm || '').replace(/^-/, '').toLowerCase();
  const isAtShellPrompt =
    leafNode.pid === shellPid ||
    (SHELL_BINARIES.has(leafCommBase) && (childrenMap.get(leafNode.pid) || []).length === 0 && directKids.length === 0);

  const cleanRootCmd = formatCleanCommand(fgRootNode.cmdline || '', rootCommBase);
  const cleanLeafCmd = formatCleanCommand(leafNode.cmdline || '', leafCommBase);
  const displayCmd =
    SHELL_BINARIES.has(rootCommBase) && !isAtShellPrompt
      ? cleanLeafCmd
      : cleanRootCmd || cleanLeafCmd;

  const cwd =
    (typeof cwdMap === 'string'
      ? cwdMap
      : cwdMap && typeof cwdMap.get === 'function'
        ? cwdMap.get(leafNode.pid) || cwdMap.get(shellPid)
        : '') ||
    leafNode.cwd ||
    shellNode.cwd ||
    '';

  const category = classifyProcess(
    `${cleanRootCmd} ${cleanLeafCmd}`.trim(),
    leafCommBase,
    isAtShellPrompt
  );
  const isPassiveViewer =
    PASSIVE_VIEWERS.has(leafCommBase) || PASSIVE_VIEWERS.has(displayCmd.split(/\s+/)[0]);

  return {
    shellPid,
    fgPid: leafNode.pid,
    tpgid: leafNode.pid,
    isAtShellPrompt,
    fgCommand: isAtShellPrompt ? leafCommBase || 'shell' : displayCmd,
    leafCommand: cleanLeafCmd,
    fgComm: leafCommBase,
    state: 'S',
    wchan: '',
    cwd,
    category,
    isPassiveViewer,
  };
}

/**
 * Inspect a PTY shell process on Linux (/proc), macOS (ps/lsof), or Windows.
 */
function inspectTerminalProcess(shellPid) {
  if (!shellPid) {
    return null;
  }

  if (process.platform === 'darwin') {
    try {
      const psOut = execFileSync('ps', ['-eo', 'pid=,ppid=,stat=,comm=,args='], {
        encoding: 'utf8',
        timeout: 900,
      });
      const procs = new Map();
      const childrenMap = new Map();
      for (const ln of psOut.split('\n')) {
        const m = ln.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s*(.*)$/);
        if (!m) continue;
        const pid = Number(m[1]);
        const ppid = Number(m[2]);
        const comm = path.basename(m[4]).replace(/^-/, '').toLowerCase();
        procs.set(pid, {
          pid,
          ppid,
          isForegroundTty: m[3].includes('+'),
          comm,
          cmdline: (m[5] || m[4]).trim(),
        });
        if (!childrenMap.has(ppid)) childrenMap.set(ppid, []);
        childrenMap.get(ppid).push(pid);
      }
      return inspectProcessFromGraph(Number(shellPid), procs, childrenMap, null);
    } catch {
      return null;
    }
  }

  if (process.platform !== 'linux') {
    return null;
  }

  const shellStat = readProcStat(shellPid);
  if (!shellStat) {
    return null;
  }

  const tpgid = shellStat.tpgid > 0 ? shellStat.tpgid : shellPid;
  let fgRootPid = tpgid;
  let fgStat = readProcStat(fgRootPid);

  if (!fgStat) {
    // Fallback to deepest child of shell if tpgid leader exited
    const leaf = findDeepestProcess(shellPid, null);
    fgRootPid = leaf;
    fgStat = readProcStat(leaf) || shellStat;
  }

  const leafPid = findDeepestProcess(fgRootPid, fgStat.pgrp);
  const leafStat = readProcStat(leafPid) || fgStat;

  const rootCmdline = readCmdline(fgRootPid);
  const leafCmdline = readCmdline(leafPid);

  const cleanRootCmd = formatCleanCommand(rootCmdline, fgStat.comm);
  const cleanLeafCmd = formatCleanCommand(leafCmdline, leafStat.comm);

  const leafCommBase = path.basename(leafStat.comm || '').replace(/^-/, '');
  const isAtShellPrompt =
    leafPid === shellPid ||
    (fgRootPid === shellPid && SHELL_BINARIES.has(leafCommBase) && readChildren(shellPid).length === 0);

  // Prefer root foreground command for things like "npm run dev", or leaf if root is a subshell
  const rootBase = cleanRootCmd.split(/\s+/)[0] || '';
  const displayCmd =
    SHELL_BINARIES.has(rootBase) && !isAtShellPrompt ? cleanLeafCmd : cleanRootCmd || cleanLeafCmd;

  const cwd = safeReadlink(`/proc/${leafPid}/cwd`) || safeReadlink(`/proc/${shellPid}/cwd`) || '';
  const wchan = (safeReadFile(`/proc/${leafPid}/wchan`) || '').trim();

  const category = classifyProcess(
    `${cleanRootCmd} ${cleanLeafCmd}`.trim(),
    leafCommBase,
    isAtShellPrompt
  );

  const isPassiveViewer =
    PASSIVE_VIEWERS.has(leafCommBase) ||
    PASSIVE_VIEWERS.has(displayCmd.split(/\s+/)[0]);

  return {
    shellPid,
    fgPid: leafPid,
    tpgid,
    isAtShellPrompt,
    fgCommand: isAtShellPrompt ? leafCommBase || 'bash' : displayCmd,
    leafCommand: cleanLeafCmd,
    fgComm: leafCommBase,
    state: leafStat.state,
    wchan,
    cwd,
    category,
    isPassiveViewer,
  };
}

module.exports = {
  inspectTerminalProcess,
  inspectProcessFromGraph,
  classifyProcess,
  SHELL_BINARIES,
  AI_BINARIES,
};
