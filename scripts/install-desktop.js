'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const binScript = path.join(rootDir, 'bin', 'climates');
const winBinScript = path.join(rootDir, 'bin', 'climates.cmd');
const iconPath = path.join(rootDir, 'assets', 'icon.svg');

if (process.platform === 'win32') {
  const localAppData =
    process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const winBinDir = path.join(localAppData, 'CLImates', 'bin');
  fs.mkdirSync(winBinDir, { recursive: true });
  const shimPath = path.join(winBinDir, 'climates.cmd');
  fs.writeFileSync(
    shimPath,
    `@echo off\r\ncall "${winBinScript}" %*\r\n`,
    { encoding: 'utf8' }
  );

  const startMenuDir = path.join(
    process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
    'Microsoft',
    'Windows',
    'Start Menu',
    'Programs'
  );
  if (fs.existsSync(startMenuDir)) {
    const startLauncher = path.join(startMenuDir, 'CLImates.cmd');
    fs.writeFileSync(
      startLauncher,
      `@echo off\r\ncall "${winBinScript}"\r\n`,
      { encoding: 'utf8' }
    );
    console.log(`Installed Start Menu launcher: ${startLauncher}`);
  }
  console.log(`Installed Windows CLI shim: ${shimPath}`);
  console.log(`Add "${winBinDir}" to your user PATH (or run "npm link") to invoke "climates" anywhere.`);
  process.exit(0);
}

fs.chmodSync(binScript, 0o755);
const localBinDir = path.join(os.homedir(), '.local', 'bin');
fs.mkdirSync(localBinDir, { recursive: true });

// Clean up legacy 'termdeck' symlink if it points to this repo
const legacySymlink = path.join(localBinDir, 'termdeck');
try {
  const target = fs.readlinkSync(legacySymlink);
  if (target.startsWith(rootDir)) {
    fs.unlinkSync(legacySymlink);
  }
} catch {
  // did not exist or not ours
}

const symlinkTarget = path.join(localBinDir, 'climates');
try {
  if (fs.existsSync(symlinkTarget) || fs.lstatSync(symlinkTarget)) {
    fs.unlinkSync(symlinkTarget);
  }
} catch {
  // did not exist
}
fs.symlinkSync(binScript, symlinkTarget);
console.log(`Installed CLI command: ${symlinkTarget}`);

if (process.platform === 'darwin') {
  const macAppsDir = path.join(os.homedir(), 'Applications');
  fs.mkdirSync(macAppsDir, { recursive: true });
  const commandLauncher = path.join(macAppsDir, 'CLImates.command');
  const scriptBody = `#!/usr/bin/env bash
exec "${binScript}" "$@"
`;
  fs.writeFileSync(commandLauncher, scriptBody, { mode: 0o755 });
  console.log(`Installed macOS launcher: ${commandLauncher}`);
  console.log(`Ensure ~/.local/bin is in your PATH (or run "npm link") to run "climates" from Terminal / iTerm2.`);
  process.exit(0);
}

// Linux / XDG Desktop Entry installation
const appsDir = path.join(os.homedir(), '.local', 'share', 'applications');
fs.mkdirSync(appsDir, { recursive: true });

const legacyDesktop = path.join(appsDir, 'termdeck.desktop');
try {
  if (fs.existsSync(legacyDesktop)) {
    const raw = fs.readFileSync(legacyDesktop, 'utf8');
    if (raw.includes(rootDir)) {
      fs.unlinkSync(legacyDesktop);
    }
  }
} catch {
  // ignore
}

const desktopEntry = `[Desktop Entry]
Version=1.0
Type=Application
Name=CLImates
GenericName=CLI Studio & Terminal Manager
Comment=Manage parallel AI coding CLIs in a unified Studio, multi-pane grid, or left-docked desktop widget
Exec=${binScript} --foreground
Icon=${iconPath}
Terminal=false
Categories=Development;System;TerminalEmulator;Utility;
StartupWMClass=CLImates
StartupNotify=true
Actions=DockLeft;EdgeRail;FullWindow;TailscaleRemote;

[Desktop Action DockLeft]
Name=Open as Left-Docked Widget
Exec=${binScript} --foreground --dock-left

[Desktop Action EdgeRail]
Name=Open as Slim Left Edge Rail
Exec=${binScript} --foreground --rail

[Desktop Action FullWindow]
Name=Open Full Desktop Window
Exec=${binScript} --foreground --window

[Desktop Action TailscaleRemote]
Name=Open with Tailscale Remote Server
Exec=${binScript} --foreground --remote
`;

const desktopPath = path.join(appsDir, 'climates.desktop');
fs.writeFileSync(desktopPath, desktopEntry, { mode: 0o755 });

try {
  execFileSync('update-desktop-database', [appsDir], { stdio: 'ignore' });
} catch {
  // Optional utility
}

console.log(`Installed desktop app launcher: ${desktopPath}`);
