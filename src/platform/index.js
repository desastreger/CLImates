'use strict';

const { execFile, execFileSync, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DARWIN_TERMINAL_APPS = [
  { app: 'iTerm', proc: 'iTerm2', bundlePaths: ['/Applications/iTerm.app'] },
  { app: 'Ghostty', proc: 'ghostty', bundlePaths: ['/Applications/Ghostty.app'] },
  { app: 'WezTerm', proc: 'wezterm-gui', bundlePaths: ['/Applications/WezTerm.app'] },
  { app: 'kitty', proc: 'kitty', bundlePaths: ['/Applications/kitty.app'] },
  { app: 'Alacritty', proc: 'alacritty', bundlePaths: ['/Applications/Alacritty.app'] },
  {
    app: 'Terminal',
    proc: 'Terminal',
    bundlePaths: ['/System/Applications/Utilities/Terminal.app', '/Applications/Utilities/Terminal.app'],
  },
];

const SHELL_NAMES = new Set([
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

function normalizeBinaryBaseName(rawName) {
  const base = String(rawName || '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .split(/[\\/]/)
    .pop()
    .toLowerCase();
  return base.replace(/^-+/, '').replace(/\.(exe|cmd|bat|ps1)$/i, '');
}

function execFileText(cmd, args, timeout = 2500) {
  return new Promise((resolve) => {
    execFile(cmd, args, { encoding: 'utf8', timeout, windowsHide: true }, (err, stdout) => {
      if (err) resolve('');
      else resolve(stdout || '');
    });
  });
}

/**
 * Shared zero-waste adaptive desktop tiling geometry across Linux X11, macOS, and Windows:
 * 1 = full screen, 2 = 50/50 halves, 3 = 1 full-height hero + 2 stacked, 4 = 2x2, 5+ = balanced rows.
 */
function computeAdaptiveTileBoxes(count, targetBounds, gap = 8) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n === 0 || !targetBounds) return [];
  const boxes = [];

  if (n === 1) {
    boxes.push({
      x: targetBounds.x + gap,
      y: targetBounds.y + gap,
      w: targetBounds.width - gap * 2,
      h: targetBounds.height - gap * 2,
    });
  } else if (n === 2) {
    const cellW = Math.floor((targetBounds.width - gap * 3) / 2);
    const cellH = targetBounds.height - gap * 2;
    for (let c = 0; c < 2; c++) {
      boxes.push({
        x: targetBounds.x + gap + c * (cellW + gap),
        y: targetBounds.y + gap,
        w: cellW,
        h: cellH,
      });
    }
  } else if (n === 3) {
    const leftW = Math.floor((targetBounds.width - gap * 3) * 0.54);
    const rightW = targetBounds.width - gap * 3 - leftW;
    const fullH = targetBounds.height - gap * 2;
    const halfH = Math.floor((fullH - gap) / 2);
    const rightX = targetBounds.x + gap * 2 + leftW;
    boxes.push(
      { x: targetBounds.x + gap, y: targetBounds.y + gap, w: leftW, h: fullH },
      { x: rightX, y: targetBounds.y + gap, w: rightW, h: halfH },
      { x: rightX, y: targetBounds.y + gap * 2 + halfH, w: rightW, h: fullH - gap - halfH }
    );
  } else {
    const cols = n <= 4 ? 2 : 3;
    const rows = Math.ceil(n / cols);
    const cellH = Math.floor((targetBounds.height - gap * (rows + 1)) / rows);
    let idx = 0;
    for (let r = 0; r < rows; r++) {
      const itemsInRow = r === rows - 1 ? n - idx : Math.min(cols, n - idx);
      const rowCellW = Math.floor((targetBounds.width - gap * (itemsInRow + 1)) / itemsInRow);
      for (let c = 0; c < itemsInRow; c++) {
        boxes.push({
          x: targetBounds.x + gap + c * (rowCellW + gap),
          y: targetBounds.y + gap + r * (cellH + gap),
          w: rowCellW,
          h: cellH,
        });
        idx++;
      }
    }
  }
  return boxes;
}

// ============================================================================
// MACOS (darwin) DISCOVERY, SPAWNING, WINDOW TILING, & INPUT ADAPTER
// ============================================================================

async function scanDarwinProcessTree(excludePids = []) {
  const out = await execFileText('ps', ['-eo', 'pid=,ppid=,tty=,stat=,comm=,args='], 2000);
  const procs = new Map();
  const childrenMap = new Map();
  const excludedSet = new Set((excludePids || []).map(Number).filter(Boolean));

  for (const line of out.split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/);
    if (!m) continue;
    const pid = Number(m[1]);
    const ppid = Number(m[2]);
    const tty = m[3] === '??' || m[3] === '?' ? '' : m[3];
    const stat = m[4];
    const comm = normalizeBinaryBaseName(m[5]);
    const args = (m[6] || m[5] || '').trim();
    procs.set(pid, {
      pid,
      ppid,
      tty,
      isForegroundTty: stat.includes('+'),
      comm,
      cmdline: args,
      argsList: args.split(/\s+/).filter(Boolean),
    });
    if (!childrenMap.has(ppid)) childrenMap.set(ppid, []);
    childrenMap.get(ppid).push(pid);
  }

  const excludedAll = new Set();
  const stack = Array.from(excludedSet);
  while (stack.length > 0) {
    const cur = stack.pop();
    if (excludedAll.has(cur)) continue;
    excludedAll.add(cur);
    for (const ch of childrenMap.get(cur) || []) stack.push(ch);
  }

  return { procs, childrenMap, excludedAll };
}

async function readDarwinLsofCwds(pids) {
  const cwdMap = new Map();
  if (!pids || pids.length === 0) return cwdMap;
  const out = await execFileText(
    'lsof',
    ['-a', '-p', pids.slice(0, 64).join(','), '-d', 'cwd', '-Fn'],
    2200
  );
  let curPid = 0;
  for (const ln of out.split('\n')) {
    if (ln.startsWith('p')) {
      curPid = Number(ln.slice(1)) || 0;
    } else if (ln.startsWith('n') && curPid > 0) {
      cwdMap.set(curPid, ln.slice(1));
    }
  }
  return cwdMap;
}

async function queryDarwinTerminalWindows() {
  const script = `
set outLines to {}
tell application "System Events"
  set frontApp to name of first application process whose frontmost is true
end tell
if application "Terminal" is running then
  try
    tell application "Terminal"
      repeat with w in windows
        set wid to id of w
        repeat with t in tabs of w
          set ttyPath to tty of t
          set end of outLines to "Terminal|" & wid & "|" & ttyPath & "|" & (frontApp is "Terminal")
        end repeat
      end repeat
    end tell
  end try
end if
if application "iTerm2" is running then
  try
    tell application "iTerm2"
      repeat with w in windows
        set wid to id of w
        repeat with t in tabs of w
          repeat with s in sessions of t
            set ttyPath to tty of s
            set end of outLines to "iTerm2|" & wid & "|" & ttyPath & "|" & (frontApp is "iTerm2")
          end repeat
        end repeat
      end repeat
    end tell
  end try
end if
set AppleScript's text item delimiters to linefeed
return outLines as text
`;
  const raw = await execFileText('osascript', ['-e', script], 1800);
  const byTty = new Map();
  for (const ln of raw.split('\n')) {
    const parts = ln.trim().split('|');
    if (parts.length < 4) continue;
    const appName = parts[0];
    const winId = Number(parts[1]) || 0;
    const ttyShort = parts[2].replace(/^\/dev\//, '');
    const isFocused = parts[3] === 'true';
    byTty.set(ttyShort, { appName, winId, ttyPath: parts[2], isFocused });
  }
  return byTty;
}

function spawnDarwinOsTerminal({ cwd = '', initialCommand = '' } = {}) {
  const validCwd = cwd && fs.existsSync(cwd) ? cwd : os.homedir();
  const posixQuote = (s) => `'${String(s || '').replace(/'/g, `'\\''`)}'`;
  const cleanCmd = String(initialCommand || '').replace(/[\r\n\x00]/g, '').trim();
  const shellBoot = cleanCmd
    ? `cd ${posixQuote(validCwd)} && ${cleanCmd}`
    : `cd ${posixQuote(validCwd)}`;

  // Prefer iTerm2 if installed, otherwise macOS built-in Terminal.app, or cross-platform GPU terminals
  if (fs.existsSync('/Applications/iTerm.app')) {
    const as = `tell application "iTerm"\ncreate window with default profile\ntell current session of current window\nwrite text ${JSON.stringify(
      shellBoot
    )}\nend tell\nactivate\nend tell`;
    const p = spawn('osascript', ['-e', as], { detached: true, stdio: 'ignore' });
    p.unref();
    return true;
  }

  for (const gpuTerm of [
    {
      bin: '/Applications/Ghostty.app/Contents/MacOS/ghostty',
      args: cleanCmd
        ? [`--working-directory=${validCwd}`, '-e', '/bin/zsh', '-lic', `${cleanCmd}; exec zsh -i`]
        : [`--working-directory=${validCwd}`],
    },
    {
      bin: '/Applications/kitty.app/Contents/MacOS/kitty',
      args: cleanCmd
        ? ['--directory', validCwd, '/bin/zsh', '-lic', `${cleanCmd}; exec zsh -i`]
        : ['--directory', validCwd],
    },
    {
      bin: '/Applications/Alacritty.app/Contents/MacOS/alacritty',
      args: cleanCmd
        ? ['--working-directory', validCwd, '-e', '/bin/zsh', '-lic', `${cleanCmd}; exec zsh -i`]
        : ['--working-directory', validCwd],
    },
  ]) {
    if (fs.existsSync(gpuTerm.bin)) {
      const p = spawn(gpuTerm.bin, gpuTerm.args, { detached: true, stdio: 'ignore' });
      p.unref();
      return true;
    }
  }

  // Built-in macOS Terminal.app fallback (present on 100% of Macs)
  const termAs = `tell application "Terminal"\ndo script ${JSON.stringify(
    shellBoot
  )}\nactivate\nend tell`;
  const p = spawn('osascript', ['-e', termAs], { detached: true, stdio: 'ignore' });
  p.unref();
  return true;
}

function focusDarwinExternalWindow(summary) {
  if (!summary) return false;
  const appName = summary.platformApp || 'Terminal';
  const winId = Number(summary.xid) || 0;
  const script =
    winId > 0 && (appName === 'Terminal' || appName === 'iTerm2')
      ? `tell application ${JSON.stringify(
          appName
        )}\nactivate\ntry\nset index of (first window whose id is ${winId}) to 1\nend try\nend tell`
      : `tell application ${JSON.stringify(appName)} to activate`;
  execFile('osascript', ['-e', script], () => {});
  return true;
}

function sendDarwinExternalInput(
  summary,
  { text = '', key = '', submit = true, submitKey = 'Return', leadChoice = '', leadKeys = [], repeatCount = 1 } = {},
  { keepReturnOnTop = false } = {}
) {
  if (!summary) return false;
  const appName = summary.platformApp || 'Terminal';
  const ttyPath = summary.pts ? `/dev/${summary.pts}` : '';
  const safeRepeat = Math.max(1, Math.min(12, Number(repeatCount) || 1));
  const safeLeadChoice = /^[1-9]$/.test(String(leadChoice || '').trim())
    ? String(leadChoice).trim()
    : '';

  // iTerm2 supports direct background TTY session injection without even stealing window focus!
  if (appName === 'iTerm2' && ttyPath) {
    const keyMap = {
      Return: '\r',
      Escape: '\x1b',
      Tab: '\t',
      'shift+Tab': '\x1b[Z',
      Up: '\x1b[A',
      Down: '\x1b[B',
      Left: '\x1b[D',
      Right: '\x1b[C',
      'ctrl+c': '\x03',
      'ctrl+d': '\x04',
      'ctrl+u': '\x15',
      'ctrl+l': '\x0c',
      'alt+m': '\x1bm',
    };
    let payload = '';
    if (key) {
      const kSeq = keyMap[key] || '';
      payload = kSeq ? kSeq.repeat(safeRepeat) : '';
    } else {
      const leadPrefix = safeLeadChoice
        ? safeLeadChoice
        : Array.isArray(leadKeys)
          ? leadKeys.slice(0, 20).map((k) => keyMap[k] || '').join('')
          : '';
      const suffix = !submit ? '' : submitKey === 'alt+m' ? '\x1bm' : '\r';
      payload = `${leadPrefix}${text}${suffix}`;
    }
    if (!payload) return false;
    const as = `
tell application "iTerm2"
  repeat with w in windows
    repeat with t in tabs of w
      repeat with s in sessions of t
        if tty of s is ${JSON.stringify(ttyPath)} then
          tell s to write text ${JSON.stringify(payload)} newline NO
          return "ok"
        end if
      end repeat
    end repeat
  end repeat
end tell`;
    execFile('osascript', ['-e', as], () => {});
    return true;
  }

  // Generic macOS Terminal.app / Ghostty / Kitty / Alacritty via pbcopy + System Events keystroke
  let keystrokeScript = '';
  const asKeyMap = {
    Return: 'key code 36',
    Escape: 'key code 53',
    Tab: 'key code 48',
    'shift+Tab': 'key code 48 using {shift down}',
    Up: 'key code 126',
    Down: 'key code 125',
    Left: 'key code 123',
    Right: 'key code 124',
    'ctrl+c': 'keystroke "c" using {control down}',
    'ctrl+d': 'keystroke "d" using {control down}',
    'ctrl+l': 'keystroke "l" using {control down}',
    'alt+m': 'keystroke "m" using {option down}',
  };
  if (key) {
    const singleKeyStmt = asKeyMap[key] || '';
    if (!singleKeyStmt) return false;
    keystrokeScript = Array(safeRepeat).fill(singleKeyStmt).join('\ndelay 0.08\n');
  } else {
    try {
      const pb = spawn('pbcopy', [], { stdio: ['pipe', 'ignore', 'ignore'] });
      pb.stdin.end(String(text || ''), 'utf8');
    } catch {
      // ignore
    }
    const leadStmt = safeLeadChoice
      ? `keystroke "${safeLeadChoice}"\ndelay 0.09\n`
      : Array.isArray(leadKeys) && leadKeys.length > 0
        ? leadKeys
            .slice(0, 20)
            .map((k) => asKeyMap[k] || '')
            .filter(Boolean)
            .join('\ndelay 0.04\n') + '\ndelay 0.08\n'
        : '';
    const submitStmt = !submit
      ? ''
      : submitKey === 'alt+m'
        ? '\ndelay 0.14\nkeystroke "m" using {option down}'
        : '\ndelay 0.14\nkey code 36';
    keystrokeScript = text
      ? `${leadStmt}keystroke "v" using {command down}${submitStmt}`
      : `${leadStmt}${submitStmt}`;
  }

  const restoreStmt = keepReturnOnTop ? '\ndelay 0.08\ntell application "Electron" to activate' : '';
  const fullScript = `
tell application ${JSON.stringify(appName)} to activate
delay 0.08
tell application "System Events"
  ${keystrokeScript}
end tell${restoreStmt}`;
  execFile('osascript', ['-e', fullScript], () => {});
  return true;
}

function tileDarwinExternalWindows(summaries, targetBounds) {
  const valid = (summaries || []).filter((s) => s && (s.xid || s.platformApp));
  if (valid.length === 0 || !targetBounds) return false;
  const boxes = computeAdaptiveTileBoxes(valid.length, targetBounds);
  const stmts = [];
  valid.forEach((s, idx) => {
    const b = boxes[idx];
    if (!b) return;
    const app = s.platformApp || 'Terminal';
    const wid = Number(s.xid) || 0;
    if (wid > 0 && (app === 'Terminal' || app === 'iTerm2')) {
      stmts.push(
        `try\ntell application ${JSON.stringify(
          app
        )} to set bounds of (first window whose id is ${wid}) to {${b.x}, ${b.y}, ${b.x + b.w}, ${
          b.y + b.h
        }}\nend try`
      );
    }
  });
  if (stmts.length === 0) return false;
  execFile('osascript', ['-e', stmts.join('\n')], () => {});
  return true;
}

// ============================================================================
// WINDOWS (win32) DISCOVERY, SPAWNING, WINDOW TILING, & INPUT ADAPTER
// ============================================================================

function findWindowsShell() {
  const candidates = [
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe'),
    'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    'powershell.exe',
  ];
  for (const c of candidates) {
    if (!c.includes('\\') || fs.existsSync(c)) return c;
  }
  return 'powershell.exe';
}

async function scanWin32ProcessTree(excludePids = []) {
  const psBin = findWindowsShell();
  const psCmd = `
$ErrorActionPreference = 'SilentlyContinue'
$wins = @{}
Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object {
  $wins[[int]$_.Id] = @{ hwnd = [int64]$_.MainWindowHandle; title = [string]$_.MainWindowTitle }
}
$procs = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, CommandLine
$out = foreach ($p in $procs) {
  $w = $wins[[int]$p.ProcessId]
  [PSCustomObject]@{
    pid = [int]$p.ProcessId
    ppid = [int]$p.ParentProcessId
    name = [string]$p.Name
    cmd = [string]$p.CommandLine
    hwnd = if ($w) { $w.hwnd } else { 0 }
    title = if ($w) { $w.title } else { '' }
  }
}
$out | ConvertTo-Json -Compress
`;
  const raw = await execFileText(psBin, ['-NoProfile', '-NonInteractive', '-Command', psCmd], 3500);
  const procs = new Map();
  const childrenMap = new Map();
  const excludedSet = new Set((excludePids || []).map(Number).filter(Boolean));

  if (raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of arr) {
        if (!item || !item.pid) continue;
        const pid = Number(item.pid);
        const ppid = Number(item.ppid) || 0;
        const comm = normalizeBinaryBaseName(item.name);
        const cmdline = String(item.cmd || item.name || '').trim();
        procs.set(pid, {
          pid,
          ppid,
          comm,
          cmdline,
          argsList: cmdline.split(/\s+/).filter(Boolean),
          hwnd: Number(item.hwnd) || 0,
          winTitle: String(item.title || '').trim(),
        });
        if (!childrenMap.has(ppid)) childrenMap.set(ppid, []);
        childrenMap.get(ppid).push(pid);
      }
    } catch {
      // ignore JSON parse failure
    }
  }

  const excludedAll = new Set();
  const stack = Array.from(excludedSet);
  while (stack.length > 0) {
    const cur = stack.pop();
    if (excludedAll.has(cur)) continue;
    excludedAll.add(cur);
    for (const ch of childrenMap.get(cur) || []) stack.push(ch);
  }

  return { procs, childrenMap, excludedAll };
}

function spawnWin32OsTerminal({ cwd = '', initialCommand = '' } = {}) {
  const validCwd = cwd && fs.existsSync(cwd) ? cwd : os.homedir();
  const cleanCmd = String(initialCommand || '').replace(/[\r\n\x00]/g, '').trim();
  const psBin = findWindowsShell();

  // Check if Windows Terminal (wt.exe) is installed in WindowsApps
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const wtCandidate = path.join(localAppData, 'Microsoft', 'WindowsApps', 'wt.exe');
  if (fs.existsSync(wtCandidate)) {
    const wtArgs = cleanCmd
      ? ['-w', 'new', '-d', validCwd, psBin, '-NoExit', '-Command', cleanCmd]
      : ['-w', 'new', '-d', validCwd];
    const p = spawn(wtCandidate, wtArgs, {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    p.unref();
    return true;
  }

  // Fallback: independent PowerShell console window via cmd.exe `start`
  const psArgs = cleanCmd
    ? ['/c', 'start', '""', '/D', validCwd, psBin, '-NoExit', '-Command', cleanCmd]
    : ['/c', 'start', '""', '/D', validCwd, psBin, '-NoExit'];
  const p = spawn(process.env.COMSPEC || 'cmd.exe', psArgs, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  p.unref();
  return true;
}

function focusWin32ExternalWindow(summary) {
  const hwnd = Number(summary && summary.xid) || 0;
  if (!hwnd) return false;
  const psBin = findWindowsShell();
  const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Win32Focus {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
}
"@
$h = [IntPtr]${hwnd}
if ([Win32Focus]::IsIconic($h)) { [Win32Focus]::ShowWindow($h, 9) | Out-Null }
[Win32Focus]::SetForegroundWindow($h) | Out-Null
`;
  execFile(psBin, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true }, () => {});
  return true;
}

function sendWin32ExternalInput(
  summary,
  { text = '', key = '', submit = true, submitKey = 'Return', leadChoice = '', leadKeys = [], repeatCount = 1 } = {},
  { returnHwnd = 0, keepReturnOnTop = false } = {}
) {
  const hwnd = Number(summary && summary.xid) || 0;
  if (!hwnd) return false;
  const psBin = findWindowsShell();
  const safeRepeat = Math.max(1, Math.min(12, Number(repeatCount) || 1));
  const safeLeadChoice = /^[1-9]$/.test(String(leadChoice || '').trim())
    ? String(leadChoice).trim()
    : '';

  const sendKeysMap = {
    Return: '{ENTER}',
    Escape: '{ESC}',
    Tab: '{TAB}',
    'shift+Tab': '+{TAB}',
    Up: '{UP}',
    Down: '{DOWN}',
    Left: '{LEFT}',
    Right: '{RIGHT}',
    BackSpace: '{BS}',
    Delete: '{DEL}',
    'ctrl+c': '^c',
    'ctrl+v': '^v',
    'ctrl+shift+v': '^+v',
    'alt+m': '%m',
  };

  let leadSequence = '';
  let sendSequence = '';
  let b64Text = '';
  if (key) {
    const kToken = sendKeysMap[key] || '';
    if (!kToken) return false;
    sendSequence = kToken.repeat(safeRepeat);
  } else {
    leadSequence = safeLeadChoice
      ? safeLeadChoice
      : Array.isArray(leadKeys)
        ? leadKeys.slice(0, 20).map((k) => sendKeysMap[k] || '').join('')
        : '';
    b64Text = text ? Buffer.from(String(text), 'utf8').toString('base64') : '';
    sendSequence = !submit ? '' : submitKey === 'alt+m' ? '%m' : '{ENTER}';
  }

  const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Win32Bridge {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
}
"@
$target = [IntPtr]${hwnd}
if ([Win32Bridge]::IsIconic($target)) {
  [Win32Bridge]::ShowWindow($target, 9) | Out-Null
  Start-Sleep -Milliseconds 70
}
[Win32Bridge]::SetForegroundWindow($target) | Out-Null
Start-Sleep -Milliseconds 55
${
  leadSequence
    ? `[System.Windows.Forms.SendKeys]::SendWait('${leadSequence}')\nStart-Sleep -Milliseconds 95`
    : ''
}
${
  b64Text
    ? `$prev = Get-Clipboard -Raw -ErrorAction SilentlyContinue
$txt = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64Text}'))
Set-Clipboard -Value $txt
Start-Sleep -Milliseconds 30
[System.Windows.Forms.SendKeys]::SendWait('^v')
Start-Sleep -Milliseconds 150`
    : ''
}
${sendSequence ? `[System.Windows.Forms.SendKeys]::SendWait('${sendSequence}')` : ''}
${
  b64Text
    ? `Start-Sleep -Milliseconds 120
if ($null -ne $prev) { Set-Clipboard -Value $prev }`
    : ''
}
${
  keepReturnOnTop && returnHwnd > 0
    ? `Start-Sleep -Milliseconds 60
[Win32Bridge]::SetForegroundWindow([IntPtr]${Number(returnHwnd)}) | Out-Null`
    : ''
}
`;
  execFile(psBin, ['-NoProfile', '-STA', '-NonInteractive', '-Command', script], { windowsHide: true }, () => {});
  return true;
}

function tileWin32ExternalWindows(summaries, targetBounds) {
  const valid = (summaries || []).filter((s) => s && Number(s.xid) > 0);
  if (valid.length === 0 || !targetBounds) return false;
  const boxes = computeAdaptiveTileBoxes(valid.length, targetBounds);
  const psBin = findWindowsShell();
  const moves = valid
    .map((s, idx) => {
      const b = boxes[idx];
      if (!b) return '';
      const h = Number(s.xid);
      return `[Win32Tile]::ShowWindow([IntPtr]${h}, 9) | Out-Null; [Win32Tile]::MoveWindow([IntPtr]${h}, ${b.x}, ${b.y}, ${b.w}, ${b.h}, $true) | Out-Null`;
    })
    .filter(Boolean)
    .join('\n');

  const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Win32Tile {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int W, int H, bool bRepaint);
}
"@
${moves}
`;
  try {
    execFileSync(psBin, ['-NoProfile', '-NonInteractive', '-Command', script], {
      timeout: 3000,
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  SHELL_NAMES,
  DARWIN_TERMINAL_APPS,
  normalizeBinaryBaseName,
  computeAdaptiveTileBoxes,
  // macOS
  scanDarwinProcessTree,
  readDarwinLsofCwds,
  queryDarwinTerminalWindows,
  spawnDarwinOsTerminal,
  focusDarwinExternalWindow,
  sendDarwinExternalInput,
  tileDarwinExternalWindows,
  // Windows
  findWindowsShell,
  scanWin32ProcessTree,
  spawnWin32OsTerminal,
  focusWin32ExternalWindow,
  sendWin32ExternalInput,
  tileWin32ExternalWindows,
};
