<div align="center">

<img src="assets/icon.svg" width="72" height="72" alt="CLImates Icon" />

# CLImates

**A cross-platform CLI Studio, terminal manager, left-docked screen widget, and Tailscale mobile/web companion for orchestrating parallel AI coding CLIs, dev servers, and dedicated OS terminals on Linux, macOS, and Windows.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Linux%20%7C%20macOS%20%7C%20Windows-475569.svg)](#requirements--installation)
[![Tailscale](https://img.shields.io/badge/Tailscale-Mobile%20%26%20Web%20Companion-2563eb.svg)](#6-tailscale-remote-add-on-mobile-web--pwa--android-ready-api)
[![Security](https://img.shields.io/badge/Electron-Sandboxed%20%2B%20Allowlisted-16a34a.svg)](SECURITY.md)

<br />

<img src="assets/hero.svg" width="900" alt="CLImates overview showing Needs-Action sidebar, adaptive 3-terminal hero grid, Unified CLI Studio, /commands palette, attachments, artifact drawers, and Tailscale live badge" />

</div>

---

## Why CLImates?

When you have 4–10 terminals running in parallel—AI coding agents executing multi-step tasks, dev servers, test watchers, and ops shells—it is easy to lose track of **which agent finished**, **which one hit an error**, and **which one is quietly waiting on a question or `[y/N]` prompt**.

CLImates keeps **every terminal running in its own independent OS window** (so closing or restarting CLImates never kills your work) while presenting every CLI consistently through a unified **`✦ Studio`** workspace on desktop **and over Tailscale from your phone**:
- **Unified `✦ Studio` Workspace**: Full untruncated Markdown conversation history from Turn 1, scrolled automatically to the latest message, with GFM tables, GitHub alerts, carousels, syntax-highlighted diffs, clickable bare IPv4 / `localhost:<port>` / `*.ts.net` & inline-code links, replicated **📦 Context Compressed / Archived** checkpoints, a step-by-step **one-question-at-a-time interactive options wizard**, **`● Sending…`** outbound delivery feedback, and a real-time **`● ● ● Thinking` / `Working`** indicator.
- **Interactive `✦ Model & Effort` Selector, `/` CLI Commands Palette, & `⇄ Mode` Cycler**: Click **`✦ <Model · Effort> ▾`** (or the header model badge) to switch Antigravity models and reasoning effort tiers (`Low / Med / High / XHigh`) discovered live via `agy models` without opening invisible TUI overlays; type `/` to browse and autocomplete CLI slash commands (`/model`, `/effort`, `/plan`, `/goal`, `/grill-me`, `/boost`, `/teamwork`, `/compact`, `/review`, `/diff`, etc.); and click **`⇄ Mode`** (`Shift+Tab`) to cycle execution/permission modes live.
- **Attach Files, Screenshots, & Photos (`📎`)**: Pick files, paste clipboard screenshots (`Ctrl+V` / `Cmd+V`), drag-and-drop onto any Studio pane, or upload photos from your phone over Tailscale—delivered via native clipboard image paste (`ctrl+v`) or `@/path` mentions, with newline-free per-line X11 clipboard delivery + `ctrl+j` newlines so multi-line itemized prompts with images never trigger VTE/`xfce4-terminal` `"Unsafe Paste"` dialogs.
- **Parallel Same-Folder Sessions, Per-Session Renaming, & Right-Click Context Menu**: Right-click any sidebar card, pane header, or edge-rail icon (or click **`⋯`** / press **`Ctrl+Shift+D`**) to open a **2nd or N-th independent CLI session in the exact same folder** (auto-numbered `Folder #2` until renamed, with sticky X11 window affinity), **rename any session** (`F2` or double-click, persisted per-session across restarts and synced live with Tailscale Remote/Web), or access decluttered actions (notes, color & role, model switcher, focus/tile OS windows, copy folder path, and close session).
- **Sticky Categorized Drawers & Tool Toggle**: Browse **`📄 Artifacts`**, **`🖼 Pictures`** (with 1:1 zoom lightbox), and **`📎 Documents`** right from the top of Studio, and toggle **`⚙ Tools: ON / Hidden`** in one tap (keeping transient internal tool-retry errors neatly inside the tool drawer).
- **Hourly Multi-Service Token Limit Probing & Smart Alerts**: Automatically probes active CLI services (`Antigravity`, `OpenAI Codex`, and `Claude Code`) every hour via cross-platform `node-pty` / RPC with zero token consumption, notifying you when limits replenish or when multi-day/weekly limits will reset within 24 hours with significant untouched allowance (`≥ 35%`).
- **Zero-Waste Adaptive Desktop Tiling**: Automatically fits open terminals with zero empty placeholder boxes (`1 = full`, `2 = halves`, `3 = 1 large hero + 2 stacked`, `4 = 2×2`, `5 = 2 wide + 3 stacked`).

---

## AI CLI Support Status (Contributions Welcome!)

> **Note:** CLImates is **heavily battle-tested for Google Antigravity (`agy`)**, with empirical full-history, `/` commands, compaction, and media/artifact adapters built in for **Claude Code (`claude`)** and **OpenAI Codex (`codex`)**. Pull requests and schema updates for additional CLIs are very welcome!

| CLI / Agent | Status | What Works Today | Help Wanted |
| :--- | :--- | :--- | :--- |
| **Antigravity (`agy`)** | **First-Class / Battle-Tested** | Lockfile / `lsof` / real-time `fs.watch` telemetry session matching & full `transcript_full.jsonl` parsing (zero truncation), live `agy models` catalog & 1-click **`✦ Model & Effort`** selector (`Orchestrator`, `Gemini 4 Neon/Carbon/Hydrogen`, `Claude Opus/Sonnet 5.5` with `Low → XHigh` effort pills & TUI-trap guard), `/` slash-command palette, `⇄ Mode` (`Shift+Tab`) cycler, `📎` image & file attachments, step-by-step `ask_question` wizard, `CHECKPOINT` & `<CONTEXT_SUMMARY>` cards, brain `*.md` artifacts, `Alt+M` instant-send default, `● Sending…` outbound bubbles, scheduled/cron wakeup suppression (`AGY: Scheduled`), and hourly zero-token Plan Quota probing & alerts. | Edge cases on new CLI flags or multi-agent swarms. |
| **Claude Code (`claude`)** | **Experimental+ (Studio, Commands & Media)** | Full `~/.claude/projects` JSONL history, `/` command palette (`/compact`, `/plan`, `/model`, `/effort`, `/review`, `/cost`, `/memory`, `/init`, `/doctor`), `⇄ Mode` (`Shift+Tab`) permission mode cycler, `📎` attachments into `~/.claude/uploads/<sessionId>`, `compact_boundary` + `isCompactSummary` cards, `~/.claude/plans/*.md` artifacts, pasted inline base64 image extraction, and zero-token `claude auth status` + `statusLine` hourly quota probing. | Edge cases in subagent tool states and OAuth tier display. |
| **OpenAI Codex / GPT (`codex`)** | **Experimental+ (Studio, Commands & Media)** | Full `~/.codex/sessions` & `archived_sessions` rollout parsing, `/` command palette (`/compact`, `/model`, `/review`, `/diff`, `/approval`, `/status`, `/new`), `📎` file & image `@/path` attachments, `compacted` checkpoints, `~/.codex/generated_images/<sessionId>/*` discovery, patched doc tracking, TUI approval detection, and live zero-token `codex app-server` (`account/rateLimits/read`) hourly rate-limit probing. | Keeping up with evolving Codex CLI event schemas and model badges. |
| **Other CLIs** (`gemini`, `aider`, `opencode`, `goose`, shells) | **Generic Heuristics** | TTY foreground process inspection (`bash`, `zsh`, `pwsh`), `[y/N]` & `sudo` prompt matching, quick shell actions palette, BEL alerts, exit-code tracking, and localhost URL pills. | Dedicated session adapters in [`src/cli-intelligence.js`](src/cli-intelligence.js)! |

Want to improve support for your favorite CLI? Check out [**CONTRIBUTING.md**](CONTRIBUTING.md) for a quick guide to the adapter files.

---

## Key Features

### 1. Cross-Platform Independent OS Terminal Windows (Linux, macOS, & Windows)
- Every terminal launched from CLImates (`+ New` or Quick Launch presets, from Desktop or Tailscale Mobile) spawns in its **own independent OS system terminal window**:
  - **Linux (`X11`)**: `xfce4-terminal`, `cosmic-term`, `gnome-terminal`, `kitty`, `alacritty`, `wezterm`, `ghostty`, `konsole` (in detached `systemd --user --scope`).
  - **macOS (`darwin`)**: `iTerm2`, `Terminal.app`, `Ghostty`, `kitty`, `Alacritty` (discovered via `ps` + `lsof` + AppleScript, with background TTY input on `iTerm2` or `System Events` paste).
  - **Windows (`win32`)**: `Windows Terminal` (`wt.exe`) and `PowerShell` (`pwsh.exe` / `powershell.exe`) (discovered via Win32 process tree + `MainWindowHandle`, with Win32 P/Invoke window focus, tiling, and ConPTY local support).
- Your terminals **never** depend on CLImates staying open—you can quit, update, or restart CLImates (`climates --restart`) at any time without interrupting a single running agent.

### 2. Unified `✦ Studio`, `/` CLI Commands, Attachments, & Categorized Drawers
- **Default `✦ Studio` View at Latest Turn**: Selecting any terminal opens directly to its **`✦ Studio`** tab (paired with **`📺 Terminal`** for live screen/PTY access) pinned to the bottom, and immediately clears any pending attention badge on open.
- **Interactive `✦ Model & Effort` Picker, `/` Commands, & `⇄ Mode` Controls**: Click **`✦ <Model · Effort> ▾`** (or the pane/session model badge, or `/model` & `/effort` in `/`) to switch models and thinking effort levels in one click with live quota hints and continuous model-sync polling; type `/` (or tap **`/`**) for keyboard-navigable CLI commands; and use **`⇄ Mode`** (`Shift+Tab`) to cycle execution modes while displaying the active `cycleMode`.
- **Clickable URLs, Bare IP Addresses, & `localhost:<port>` Links**: Automatically linkifies bare IPv4 addresses (`100.64.65.42:7780`, `192.168.1.50`, `127.0.0.1:3000`, `0.0.0.0:5173`), `localhost:<port>`, `*.ts.net` / `*.local` hosts, inline backtick addresses, and server URLs inside code blocks—mapping `localhost:<port>` automatically to your host's Tailscale address when tapped from Mobile/Web.
- **Attach Files & Images (`📎`, Paste, or Drag & Drop)**: Attach screenshots, diagrams, PDFs, or source files from desktop or mobile. Images pasted or attached to Antigravity on Linux X11 paste directly as native `image/*` clipboard media (`ctrl+v`), while cross-platform and document attachments stage cleanly into the session's allowlisted upload folder as `@/path` mentions.
- **Step-by-Step Multi-Question Wizard (`✎ Write instead…` & `⏭ Skip`)**: When an AI asks multiple `ask_question` choices at once, Studio guides you through them **one question at a time**, complete with an inline **`✎ Write instead…`** custom response composer, **`⏭ Skip question` / `⏭ Skip all`** actions (plus automatic Write-in routing if you type directly in the bottom prompt bar), collapsing each completed prompt into a `✓ Answered` or `⏭ Skipped` badge as it advances.
- **Clean Tool Drawer Isolation**: Sticky **`📄 Artifacts`**, **`🖼 Pictures`** (with 1:1 lightbox), and **`📎 Documents`** drawers stay 1 tap away, while **`⚙ Tools: ON / Hidden`** keeps internal tool calls and transient tool-retry errors tucked cleanly inside the collapsible tool group rather than cluttering Studio with red error banners.
- **Composer with `Alt+M` Instant Send & `↑`/`↓` Prompt History**: `Enter` instant-sends via `Alt+M` on Antigravity sessions (`Ctrl+Enter` / `Cmd+Enter` queues via `Return`, `Shift+Enter` inserts newline, and `↑`/`↓` recalls previously sent prompts).

### 3. Hourly Multi-Service Quota Probing & Smart Notifications
- Probes token and rate limits automatically every **60 minutes** (plus on manual `↻` refresh) across **Antigravity (`agy`)**, **OpenAI Codex (`codex app-server`)**, and **Claude Code (`claude`)** with zero LLM token usage.
- Issues deduplicated OS Desktop Notifications and Desktop / Tailscale Mobile/Web toast alerts when:
  1. A previously used token/quota window **replenishes (`limit_reset`)**, or
  2. A multi-day/weekly quota window will **reset within 24 hours with significant untouched allowance (`≥ 35%`)** (`expiring_unused`).

### 4. Three Desktop Modes & Zero-Waste Adaptive Tiling
Switch anytime with one click or shortcut:
- **Full Desktop Window (`Ctrl + Shift + L`)**: Adaptive **`Auto`** tile grid adjusts automatically to your open terminal count with **zero wasted empty slots** (`1` = full pane, `2` = 50/50 halves, `3` = 1 large full-height hero pane + 2 stacked panes, `4` = `2×2`, `5` = 2 wide + 3 stacked). Clicking **`⊞ Tile`** applies the exact same zero-waste geometry to your OS terminal windows on Linux, macOS, and Windows.
- **Left-Docked Screen Widget (`climates --dock-left`)**: Snaps flush to your monitor's left edge (reserving desktop workarea via X11 EWMH Struts on Linux or floating always-on-top on macOS/Windows).
- **Slim `58px` Left Edge Rail (`Ctrl + Shift + [` / `climates --rail`)**: Minimal vertical strip with CLI icons, quota meter, and pulsing **Needs Action** indicators.

### 5. Native OS Theme Adaptation, Color Schemes, & Accessibility (`⚙ Settings`)
- Adapts automatically by default to **Linux** (GTK3 `StyleContext` / KDE `kdeglobals` colors, `fc-match` fonts, WM button order), **macOS** (`macOS Aqua`, left traffic-light controls, SF Pro / SF Mono), and **Windows** (`Windows Fluent`, right controls, Segoe UI Variable / Cascadia Mono).
- Open **`⚙ Settings & Accessibility`** (`Ctrl + ,` on Desktop, or **`⚙`** on Tailscale Mobile/Web) for live-preview customization across devices:
  - **8 Color Schemes & Accents**: `System / Default`, `OLED Midnight` (true black), `Nord Frost`, `Solarized` (Dark & Light), `Catppuccin` (Mocha & Latte), `Dracula`, `Gruvbox` (Dark & Light), and `High Contrast (AAA)`, each with matching 16-color `xterm.js` ANSI palettes and custom accent overrides.
  - **Typography & Density**: Independent Studio UI (`11px–20px`) and Terminal PTY (`10px–22px`) font size steppers, font presets (`System`, `Modern Sans & JetBrains Mono`, `Monospace Everywhere`, `Dyslexia-Friendly`), `Compact / Comfortable / Spacious` density, cursor shape/blink, and scrollback size.
  - **Colorblind & Accessibility Options**: Okabe-Ito **Deuteranopia / Protanopia Safe** (Blue · Orange · Magenta), **Tritanopia Safe** (Teal · Coral · Ruby), and **Monochrome + Pattern Shapes** semantic palettes across status badges, quota meters, diffs, and question cards, plus shape/border reinforcement, high-contrast focus rings, reduced motion, and dyslexia-friendly reading spacing.
  - **Studio & Alert Preferences**: Toggle Antigravity `Enter` behavior (`Instant Alt+M` vs `Standard Return`), default view (`✦ Studio` vs `📺 Terminal`), `💭 Reasoning` blocks (`Collapsed / Expanded / Hidden`), default `⚙ Tools` visibility, notifications, alert chime test, and mobile haptics.

### 6. Tailscale Remote Add-On (Mobile Web / PWA & Android-Ready API)

<div align="center">
<img src="assets/tailscale-remote.svg" width="860" alt="CLImates Tailscale Remote mobile companion showing status-sorted CLI menu, Plan Quota HUD, and Unified CLI Studio" />
</div>

- Operate and review all your CLIs from your phone or laptop over your private Tailscale network (`100.64.0.0/10` + `127.0.0.1` only—never exposed on `0.0.0.0` or public LAN).
- **Permanent Bookmarkable Address**: Fixed port `7780` with MagicDNS (`http://<host>.<tailnet>.ts.net:7780/`) and persistent 365-day pairing sessions (`~/.config/climates/remote-auth.json`).
- **Integrated or Headless**: Toggle **`📡 Tailscale`** in the desktop app (with offline SVG QR pairing modal) or run standalone via `npm run remote` / `climates --remote-only`.
- **Full Mobile `✦ Studio`**: Status-sorted CLI menu + 5h/Weekly Plan Quota HUD paired with **`✦ Studio`** (`📎` camera/photo & file uploads, `/` commands palette, `⇄ Mode` cycler, one-by-one question wizard, artifact/picture drawers) and **`📺 Terminal`** (live OS window stream or interactive `xterm.js` PTY + mobile keybar).

---

## Requirements & Installation

### System Requirements
- **Runtime**: Node.js `>= 18` and `npm` (plus native build tools if `node-pty` compiles from source)
- **Linux (`X11` / XWayland)**:
  ```bash
  # Debian / Ubuntu / Pop!_OS
  sudo apt install x11-utils xdotool xclip python3 python3-gi gir1.2-gtk-3.0 build-essential
  ```
- **macOS (`darwin`)**: macOS 12+ with Xcode Command Line Tools (`xcode-select --install`). Grant Accessibility permission to Terminal / iTerm2 / Electron if using `System Events` keystroke forwarding.
- **Windows (`win32`)**: Windows 10/11 with PowerShell (`pwsh` or Windows PowerShell 5.1) and Windows Terminal (`wt.exe` recommended).

### Quick Start

```bash
git clone https://github.com/desastreger/CLImates.git
cd CLImates
npm install

# Launch CLImates (remembers your last window/dock mode)
npm start

# Launch desktop app with Tailscale Remote enabled, or reload a running instance cleanly
npm run start:remote
./bin/climates --restart --remote      # Linux / macOS
.\bin\climates.cmd --remote            # Windows

# Or run standalone headless Tailscale server (no desktop GUI required)
npm run remote
```

### Optional: Install OS Launcher & `climates` CLI Command

```bash
npm run install-desktop
```
Installs `~/.local/bin/climates` + `~/.local/share/applications/climates.desktop` on Linux, `~/Applications/CLImates.command` on macOS, or `%LOCALAPPDATA%\CLImates\bin\climates.cmd` + a Start Menu launcher on Windows.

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
| `Ctrl + Shift + T` | Launch new dedicated OS terminal in active directory |
| `Ctrl + Shift + Enter` | Maximize / Restore active pane |
| `Alt + Shift + ← / →` | Reorder active pane left / right |
| `Ctrl + ,` | Open **Settings, Color Schemes & Accessibility** |
| `F2` | Rename active terminal |

---

## Security & Privacy

CLImates is a local-only tool with **zero cloud telemetry** and defense-in-depth hardening:
- **Sandboxed & Isolated Renderer**: Electron runs with `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, and strict CSP (`connect-src 'none'`), while the XSS-safe AST Markdown renderer builds DOM nodes without raw HTML injection.
- **Session-Allowlisted Artifact, Media, & Attachment Staging**: `/api/v1/sessions/:id/{artifact,asset,attach}` and Desktop IPC strictly validate realpaths, UID ownership, `25 MiB` size limits, safe extensions, and per-session allowlists (blocking arbitrary filesystem traversal and sensitive paths like `~/.ssh`, `.env`, credentials, and raw system logs).
- **Tailscale-Only Binding & CSRF/CSWSH Protection**: Remote listeners bind strictly to `127.0.0.1` and your Tailscale IPv4 (`100.64.0.0/10`), enforcing 256-bit constant-time token auth, `HttpOnly; SameSite=Strict` cookies, and strict `Origin` checks.

See [**SECURITY.md**](SECURITY.md) for full details.

---

## Running Tests

```bash
npm test
```
Runs the automated verification suite (status heuristics, OSC authentication, shell-quoting safety, PTY + process graph inspection, Antigravity/Claude/Codex full-history & compaction parsers, `/` command autocomplete, attachment staging & path security, internal tool-retry error isolation, cross-platform adaptive tiling, Tailscale HTTP/WS/Auth resilience, and an Electron desktop smoke test).

## License

Released under the [MIT License](LICENSE).
