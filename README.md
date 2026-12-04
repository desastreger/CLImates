<div align="center">

<img src="assets/icon.svg" width="72" height="72" alt="CLImates Icon" />

# CLImates

**A system-adaptive Linux terminal manager & left-docked screen widget for juggling parallel AI coding agents, dev servers, and interactive shells.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Linux%20%28X11%29-475569.svg)](#requirements)
[![Security](https://img.shields.io/badge/Electron-Sandboxed%20%2B%20Context%20Isolated-16a34a.svg)](SECURITY.md)
[![PRs Welcome](https://img.shields.io/badge/PRs-Welcome-2563eb.svg)](CONTRIBUTING.md)

<br />

<img src="assets/hero.svg" width="860" alt="CLImates overview showing Needs-Action sidebar and multi-pane terminal grid" />

</div>

---

## Why CLImates?

When you have 6–10 terminals open—AI coding agents running tasks in parallel, dev servers, test watchers, and ops shells—it is easy to lose track of **which terminal finished**, **which one hit an error**, and **which one is quietly waiting on a `[y/N]` prompt**.

CLImates keeps every session—both **terminals launched inside CLImates** and **already-open OS terminal windows**—in one calm, status-sorted workspace with a live **Needs-Action queue**, drag-and-drop multi-pane grid, and collapsible left-edge dock.

---

## AI CLI Support Status (Contributions Welcome!)

> **Note:** CLImates is currently **heavily battle-tested and very well suited for Google Antigravity (`agy`)**. Support for **GPT / OpenAI Codex, Claude Code, and other AI CLIs** is currently experimental—we would **love and welcome pull requests, bug reports, and adapter fixes** for GPT/Codex, Claude, Gemini CLI, Aider, OpenCode, or any other tool!

| CLI / Agent | Status | What Works Today | Help Wanted |
| :--- | :--- | :--- | :--- |
| **Antigravity (`agy`)** | **First-Class / Well-Tested** | `/proc/<pid>/fd` lockfile & `transcript.jsonl` inspection (`Thinking`, active tool name, `Question waiting`, `Error`, `Waiting for prompt`), zero-token `statusLine` quota & token allowance HUD, and 1-click session takeover (`agy --conversation <id>`). | Edge cases on new CLI flags or multi-agent swarms. |
| **OpenAI Codex / GPT (`codex`)** | **Experimental** | Basic `~/.codex/sessions` rollout JSONL matching, TUI approval prompt heuristics, and `codex resume` takeover. | Keeping up with evolving Codex/GPT CLI event schemas, model names, and approval states. |
| **Claude Code (`claude`)** | **Experimental** | Basic `~/.claude/projects` JSONL tracking (`tool_use`, `end_turn`, `AskUserQuestion` / `ExitPlanMode`) and `claude --resume` takeover. | Fixing edge cases in permission modes, subagent tool states, and live rate-limit/usage display. |
| **Other CLIs** (`gemini`, `aider`, `opencode`, `goose`, shells) | **Generic Heuristics** | Kernel TTY stdin-wait detection (`n_tty_read` / `wait_woken`), `[y/N]` & `sudo` prompt matching, BEL alerts, exit-code tracking, and localhost URL pills. | Dedicated session adapters in [`src/cli-intelligence.js`](src/cli-intelligence.js)! |

Want to improve support for **GPT/Codex, Claude, or your favorite CLI**? Check out [**CONTRIBUTING.md**](CONTRIBUTING.md) for a quick guide to the 3 adapter files.

---

## Key Features

### 1. Adapts to Your Linux Desktop Environment, Fonts, & Window Shape
Instead of bringing its own colors, fonts, or hardcoded web styling, CLImates inspects your active Linux desktop environment (`XFCE`, `GNOME`, `KDE Plasma`, `COSMIC`, `Cinnamon`, `MATE`, or tiling WMs like `i3`/`Sway`/`Hyprland`) and shapes itself to match:
- **Authentic Toolkit Colors**: Reads your live GTK3 `StyleContext` / KDE `kdeglobals` colors (`theme_bg_color`, `theme_base_color`, `theme_text_color`, `theme_selected_bg_color`, `borders`, `warning_color`, `error_color`, `success_color`, and unfocused `wm_unfocused_title` dimming), plus `/etc/os-release` distro fallbacks and custom `xfce4-terminal` palettes for `xterm.js`.
- **System Fonts, DPI, & Cursor Behavior**: Reads your OS UI font and monospace font (`gtk-font-name`, `xfconf`, `gsettings`, `kdeglobals`), resolves aliases like `Sans` and `Monospace` to concrete installed fonts via Fontconfig (`fc-match`), scales by `gtk-xft-dpi` / `text-scaling-factor`, and syncs `gtk-cursor-blink` & cursor shape directly into `xterm.js`.
- **Native Widget Radii & Window Manager Controls**: Reads GTK widget `border-radius` (e.g., `0px` window & `3px` tactile buttons on XFCE `Greybird`, `12px`/`7px` rounded chrome on GNOME Libadwaita, `4px` on KDE Breeze, `0px` sharp edges on tiling WMs), places `minimize`/`maximize`/`close` buttons on the left or right per `gtk-decoration-layout` / `xfwm4` / `kwinrc` (or hides them on tiling WMs), and honors WM titlebar double-click and middle-click actions (`maximize`, `minimize`, `lower`).
- **Live Reactivity**: Watches your GTK, Xfconf, KDE, and COSMIC config directories so switching themes or fonts in System Settings updates CLImates live without restarting.

### 2. Three Seamless Desktop Modes
Switch anytime with one click or shortcut without interrupting running processes:
- **Full Desktop Window (`Ctrl + Shift + L`)**: Resizable multi-pane workspace (`1×1`, `1×2`, `2×1`, `2×2`, `2×3`, and `Auto` grid) with drag-and-drop pane swapping, inline notes, scrollback search, and `Ctrl + Shift + Enter` pane zoom.
- **Left-Docked Screen Widget (`climates --dock-left`)**: Snaps flush to the left edge of your monitor with a status-sorted roster on top and 1 or 2 stacked interactive terminals below. Supports **X11 EWMH Struts (`🧱 Push`)** so maximized browsers and IDEs automatically tile beside CLImates instead of underneath it.
- **Slim `58px` Left Edge Rail (`Ctrl + Shift + [` / `climates --rail`)**: Collapses into a minimal vertical strip showing session icons and pulsing **Needs Action** indicators. Press **`Ctrl + Alt + Space`** from any app to jump straight to the next terminal waiting on you.

### 3. Automatic Ingestion of Existing OS Terminals
Already have `gnome-terminal`, `xfce4-terminal`, `cosmic-term`, `kitty`, `alacritty`, `wezterm`, `ghostty`, or `tmux` windows open?
- CLImates discovers them automatically via X11 + `/proc` inspection (restricted strictly to your own UID).
- View either a live window preview or structured conversation transcript, send quick replies (`y`, `n`, `Esc`, `^C`), tile external windows beside the dock, or click **`⬇ Pull Into CLImates`** to close the external window and resume the session natively inside an `xterm.js` pane.

### 4. Live Plan Quota & Token Allowance HUD (Antigravity)
- Uses a silent, zero-stdout `statusLine` hook (`stack_with_default: true`) to display your 5-hour and weekly remaining quota percentages, reset countdowns, and estimated remaining token allowance across the sidebar, topbar, edge rail, and system tray.

---

## Requirements & Installation

### System Requirements
- **OS**: Linux with X11 (or XWayland for window-management features; native PTY grid works anywhere Electron + `node-pty` run)
- **Runtime**: Node.js `>= 18` and `npm`
- **Desktop Utilities** (for OS terminal discovery, EWMH dock struts, and GTK theme detection):
  ```bash
  # Debian / Ubuntu / Pop!_OS
  sudo apt install x11-utils xdotool python3 python3-gi gir1.2-gtk-3.0 build-essential
  ```
  *(All X11 and GTK helpers degrade gracefully if unavailable.)*

### Quick Start

```bash
git clone https://github.com/desastreger/CLImates.git
cd CLImates
npm install

# Launch CLImates (remembers your last window/dock mode)
npm start

# Or launch directly in Left-Docked or Slim Edge Rail mode
npm run start:dock
npm run start:rail
```

### Optional: Install `.desktop` Launcher & `climates` CLI Command

```bash
npm run install-desktop
```
This registers `~/.local/share/applications/climates.desktop` and symlinks `~/.local/bin/climates` so you can launch `climates`, `climates --dock-left`, or `climates --rail` from anywhere.

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + Alt + Space` | **Global Hotkey**: Summon CLImates / Jump to next **Needs Action** terminal |
| `Ctrl + Shift + L` | Toggle **Left-Docked Widget** ↔ **Full Desktop Window** |
| `Ctrl + Shift + [` | Toggle **Left-Docked Widget** ↔ **Slim 58px Edge Rail** |
| `Alt + N` | Jump to next **Needs Action** terminal |
| `Alt + Shift + A` | Tile all **Needs Action** terminals into the grid |
| `Ctrl + Shift + P` | Quick Switcher / Search by name, CLI, directory, status, or note |
| `Ctrl + Shift + T` | New terminal in active terminal's working directory |
| `Ctrl + Shift + D` | Duplicate active terminal (same directory & role) |
| `Ctrl + Shift + Enter` | Maximize / Restore active pane |
| `Alt + Shift + ← / →` | Reorder active pane left / right |
| `Alt + 1 .. 9` | Focus terminal slot `1–9` |
| `F2` | Rename active terminal |
| `Ctrl + Shift + F` | Search scrollback in active terminal |
| `Ctrl + Shift + C / V` | Copy / Paste in terminal |

---

## Security & Privacy

CLImates is a local-only desktop tool with **zero cloud telemetry** and defense-in-depth Electron hardening:
- **Sandboxed & Isolated Renderer**: Runs with `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, and a strict Content-Security-Policy (`connect-src 'none'`).
- **Locked-Down IPC & Navigation**: Every IPC channel verifies `event.senderFrame` against the local `index.html` origin; external navigation and child window creation are blocked, and non-localhost links prompt for confirmation before opening in your browser.
- **Authenticated Shell Hooks**: Internal OSC `777` shell prompt hooks are authenticated with a per-session random 128-bit secret token (unset before child commands run) so untrusted terminal output cannot spoof working directories or command states.
- **Strict Local Permissions**: Configuration and session state under `~/.config/climates` are written with `0700` / `0600` user-only permissions, and `/proc` inspection is restricted to your own UID.

See [**SECURITY.md**](SECURITY.md) for full details and vulnerability reporting.

---

## Running Tests

```bash
npm test
```
Runs the automated verification suite (status & prompt heuristics, OSC authentication, shell-quoting safety, PTY + `/proc` inspection, AI CLI transcript parsers, quota calculations, and an isolated Electron smoke test).

## License

Released under the [MIT License](LICENSE).
