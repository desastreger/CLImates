'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const binScript = path.join(rootDir, 'bin', 'termdeck');
const iconPath = path.join(rootDir, 'assets', 'icon.svg');

const localBinDir = path.join(os.homedir(), '.local', 'bin');
const appsDir = path.join(os.homedir(), '.local', 'share', 'applications');

fs.chmodSync(binScript, 0o755);
fs.mkdirSync(localBinDir, { recursive: true });
fs.mkdirSync(appsDir, { recursive: true });

const symlinkTarget = path.join(localBinDir, 'termdeck');
try {
  if (fs.existsSync(symlinkTarget) || fs.lstatSync(symlinkTarget)) {
    fs.unlinkSync(symlinkTarget);
  }
} catch {
  // did not exist
}
fs.symlinkSync(binScript, symlinkTarget);

const desktopEntry = `[Desktop Entry]
Version=1.0
Type=Application
Name=TermDeck
GenericName=Terminal Manager & Dock Widget
Comment=Manage CLI terminals in a multi-pane grid or left-docked desktop widget
Exec=${binScript} --foreground
Icon=${iconPath}
Terminal=false
Categories=Development;System;TerminalEmulator;Utility;
StartupWMClass=TermDeck
StartupNotify=true
Actions=DockLeft;EdgeRail;FullWindow;

[Desktop Action DockLeft]
Name=Open as Left-Docked Widget
Exec=${binScript} --foreground --dock-left

[Desktop Action EdgeRail]
Name=Open as Slim Left Edge Rail
Exec=${binScript} --foreground --rail

[Desktop Action FullWindow]
Name=Open Full Desktop Window
Exec=${binScript} --foreground --window
`;

const desktopPath = path.join(appsDir, 'termdeck.desktop');
fs.writeFileSync(desktopPath, desktopEntry, { mode: 0o755 });

try {
  execFileSync('update-desktop-database', [appsDir], { stdio: 'ignore' });
} catch {
  // Optional utility
}

console.log(`Installed CLI command: ${symlinkTarget}`);
console.log(`Installed desktop app launcher: ${desktopPath}`);
