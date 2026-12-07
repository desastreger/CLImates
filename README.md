<div align="center">

<img src="assets/icon.svg" width="72" height="72" alt="CLImates Icon" />

# CLImates

**A system-adaptive Linux terminal manager, left-docked screen widget, and Tailscale mobile/web companion for orchestrating parallel AI coding CLIs, dev servers, and dedicated OS terminals.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Linux%20%28X11%29-475569.svg)](#requirements--installation)
[![Tailscale](https://img.shields.io/badge/Tailscale-Mobile%20%26%20Web%20Companion-2563eb.svg)](#5-tailscale-remote-add-on-mobile-web--pwa--android-ready-api)
[![Security](https://img.shields.io/badge/Electron-Sandboxed%20%2B%20Allowlisted-16a34a.svg)](SECURITY.md)

<br />

<img src="assets/hero.svg" width="900" alt="CLImates overview showing Needs-Action sidebar, adaptive 3-terminal hero grid, rich CLI transcripts, categorized artifact drawers, and Tailscale live badge" />

</div>

---

## Why CLImates?

When you have 4–10 terminals running in parallel—AI coding agents executing multi-step tasks, dev servers, test watchers, and ops shells—it is easy to lose track of **which agent finished**, **which one hit an error**, and **which one is quietly waiting on a question or `[y/N]` prompt**.

CLImates keeps **every terminal running in its own independent OS window** (so closing or restarting CLImates never kills your work) while giving you a calm, status-sorted command center on desktop **and over Tailscale from your phone**:
- **Rich Untruncated AI Transcripts** (full conversation history from Turn 1, scrolled automatically to the latest message, with GFM tables, GitHub alerts, carousels, syntax-highlighted diffs, and replicated **📦 Context Compressed / Archived** checkpoints).
- **Sticky Categorized Drawers & Tool Toggle**: Browse **`📄 Artifacts`**, **`🖼 Pictures`** (with 1:1 zoom lightbox), and **`📎 Documents`** right from the top of any transcript, and toggle **`⚙ Tools: ON / Hidden`** in one tap.
- **Zero-Waste Adaptive Desktop Tiling**: Automatically fits open terminals with zero empty placeholder boxes (`1 = full`, `2 = halves`, `3 = 1 large hero + 2 stacked`, `4 = 2×2`, `5 = 2 wide + 3 stacked`).

---

## AI CLI Support Status (Contributions Welcome!)

> **Note:** CLImates is **heavily battle-tested for Google Antigravity (`agy`)**, with empirical full-history, compaction, and media/artifact adapters also built in for **Claude Code (`claude`)** and **OpenAI Codex (`codex`)**. Pull requests and schema updates for additional CLIs are very welcome!

| CLI / Agent | Status | What Works Today | Help Wanted |
| :--- | :--- | :--- | :--- |
| **Antigravity (`agy`)** | **First-Class / Battle-Tested** | `/proc/<pid>/fd` lockfile & full `transcript_full.jsonl` parsing (zero truncation), `CHECKPOINT` & `<CONTEXT_SUMMARY>` compaction cards, brain `*.md` + `.metadata.json` artifacts, `.user_uploaded/*` & generated pictures, interactive `ask_question` choices, live `update_steps` checklists, and zero-token `statusLine` Plan Quota & token allowance HUD. | Edge cases on new CLI flags or multi-agent swarms. |
| **Claude Code (`claude`)** | **Experimental+ (Rich History & Media)** | Full `~/.claude/projects` JSONL history, `compact_boundary` + `isCompactSummary` + `away_summary` compaction cards, `~/.claude/plans/*.md` artifacts, `~/.claude/uploads/<sessionId>/*` & pasted inline base64 image extraction into the `🖼 Pictures` drawer, and approval/question state detection. | Edge cases in subagent tool states and live rate-limit/usage display. |
| **OpenAI Codex / GPT (`codex`)** | **Experimental+ (Rich History & Media)** | Full `~/.codex/sessions` & `archived_sessions` rollout parsing, `compacted` + `context_compacted` checkpoints, `~/.codex/generated_images/<sessionId>/*` & `visualizations` discovery, patched doc tracking, and TUI approval detection. | Keeping up with evolving Codex CLI event schemas and model badges. |
| **Other CLIs** (`gemini`, `aider`, `opencode`, `goose`, shells) | **Generic Heuristics** | Kernel TTY stdin-wait detection (`n_tty_read` / `wait_woken`), `[y/N]` & `sudo` prompt matching, BEL alerts, exit-code tracking, and localhost URL pills. | Dedicated session adapters in [`src/cli-intelligence.js`](src/cli-intelligence.js)! |

Want to improve support for your favorite CLI? Check out [**CONTRIBUTING.md**](CONTRIBUTING.md) for a quick guide to the adapter files.

---

## Key Features

### 1. Dedicated Independent OS Terminal Windows (Zero Lock-In)
- Every terminal launched from CLImates (`+ New` or Quick Launch presets, from Desktop or Tailscale Mobile) spawns in its **own independent OS system terminal window** (`cosmic-term`, `xfce4-terminal`, `gnome-terminal`, `kitty`, `alacritty`, `wezterm`, `ghostty`, `konsole`) inside a detached `systemd --user --scope`.
- Your terminals **never** depend on CLImates staying open—you can quit, update, or restart CLImates (`climates --restart`) at any time without interrupting a single running agent.

### 2. Rich CLI Transcripts, Categorized Drawers, & Atomic Prompt Composer
- **Default Transcript View at Latest Turn**: Selecting any terminal opens directly to its **`💬 Transcript`** view pinned to the bottom.
- **Full Conversation & Compaction History**: Displays the complete untruncated Markdown conversation from Turn 1, including collapsible **`📦 Context Compressed`** checkpoint summaries (`519k → 6k tok`), collapsible `💭 Thought` blocks, GFM tables, GitHub alerts (`[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`), `carousel` slide decks, syntax-tinted `diff` & code fences with 1-tap `Copy`, clickable file pills, and tap-to-answer multiple-choice `ask_question` cards.
- **Sticky Categorized Drawers & `⚙ Tools` Toggle**: Pinned at the top of the transcript so they remain 1 tap away even at the bottom of long sessions—open **`📄 Artifacts`**, **`🖼 Pictures`** (with full-screen 1:1 zoom lightbox), or **`📎 Documents`**, and toggle **`⚙ Tools: ON / Hidden`** anytime.
- **Zero-Interference Atomic Composer**: Type prompts locally with full native keyboard editing (`Enter` sends, `Shift+Enter` newline); prompts are delivered atomically via serialized X11 clipboard paste + delayed `Return` so ANSI bracketed paste completes cleanly before submitting.

### 3. Three Desktop Modes & Zero-Waste Adaptive Tiling
Switch anytime with one click or shortcut:
- **Full Desktop Window (`Ctrl + Shift + L`)**: Adaptive **`Auto`** tile grid adjusts automatically to your open terminal count with **zero wasted empty slots** (`1` = full pane, `2` = 50/50 halves, `3` = 1 large full-height hero pane + 2 stacked panes, `4` = `2×2`, `5` = 2 wide + 3 stacked). Clicking **`⊞ Tile`** applies the exact same zero-waste geometry to your OS terminal windows on screen.
- **Left-Docked Screen Widget (`climates --dock-left`)**: Snaps flush to your monitor's left edge (gracefully wrapping controls down to `250px` narrow docks) with **X11 EWMH Struts (`🧱 Push`)** so maximized browsers and IDEs tile beside CLImates.
- **Slim `58px` Left Edge Rail (`Ctrl + Shift + [` / `climates --rail`)**: Minimal vertical strip with CLI icons, quota meter, and pulsing **Needs Action** indicators.

### 4. Adapts to Your Linux Desktop Environment, Fonts, & Window Shape
- Reads your live GTK3 `StyleContext` / KDE `kdeglobals` colors, Fontconfig (`fc-match`) UI & monospace fonts, DPI scaling, widget `border-radius`, and window manager button layout (`XFCE`, `GNOME`, `KDE Plasma`, `COSMIC`, `Cinnamon`, `MATE`, `i3`/`Sway`/`Hyprland`), updating live when system settings change.

### 5. Tailscale Remote Add-On (Mobile Web / PWA & Android-Ready API)

<div align="center">
<img src="assets/tailscale-remote.svg" width="860" alt="CLImates Tailscale Remote mobile companion showing status-sorted CLI menu, Plan Quota HUD, and rich transcript drawers" />
</div>

- Operate and review all your CLIs from your phone or laptop over your private Tailscale network (`100.64.0.0/10` + `127.0.0.1` only—never exposed on `0.0.0.0` or public LAN).
- **Permanent Bookmarkable Address**: Fixed port `7780` with MagicDNS (`http://<host>.<tailnet>.ts.net:7780/`) and persistent 365-day pairing sessions (`~/.config/climates/remote-auth.json`) so you can bookmark it or install it to your Android Home Screen once and drop right back in anytime.
- **Integrated or Headless**: Toggle **`📡 Tailscale`** in the desktop app (with offline SVG QR pairing modal) or run standalone via `npm run remote` / `climates --remote-only`.
- **Single-Session Mobile Focus**: Status-sorted CLI menu + 5h/Weekly Plan Quota & token allowance meter paired with **`💬 Transcript`** (rich Markdown, drawers, tool toggle, quick chips, composer) and **`📺 Window`** (live X11 window stream + mobile terminal keybar).

---

## Requirements & Installation

### System Requirements
- **OS**: Linux with X11 (or XWayland)
- **Runtime**: Node.js `>= 18` and `npm`
- **Desktop Utilities**:
  ```bash
  # Debian / Ubuntu / Pop!_OS
  sudo apt install x11-utils xdotool xclip python3 python3-gi gir1.2-gtk-3.0 build-essential
  ```

### Quick Start

```bash
git clone https://github.com/desastreger/CLImates.git
cd CLImates
npm install

# Launch CLImates (remembers your last window/dock mode)
npm start

# Launch desktop app with Tailscale Remote enabled, or reload a running instance cleanly
npm run start:remote
./bin/climates --restart --remote

# Or run standalone headless Tailscale server (no desktop GUI required)
npm run remote
```

### Optional: Install `.desktop` Launcher & `climates` CLI Command

```bash
npm run install-desktop
```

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
| `F2` | Rename active terminal |

---

## Security & Privacy

CLImates is a local-only tool with **zero cloud telemetry** and defense-in-depth hardening:
- **Sandboxed & Isolated Renderer**: Electron runs with `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, and strict CSP (`connect-src 'none'`), while the XSS-safe AST Markdown renderer builds DOM nodes without raw HTML injection.
- **Session-Allowlisted Artifact & Media Serving**: `/api/v1/sessions/:id/{artifact,asset}` and Desktop IPC strictly validate realpaths, UID ownership, safe media/doc extensions, and per-session allowlists (blocking arbitrary filesystem traversal and sensitive paths like `~/.ssh`, `.env`, credentials, and raw system logs).
- **Tailscale-Only Binding & CSRF/CSWSH Protection**: Remote listeners bind strictly to `127.0.0.1` and your Tailscale IPv4 (`100.64.0.0/10`), enforcing 256-bit constant-time token auth, `HttpOnly; SameSite=Strict` cookies, and strict `Origin` checks.

See [**SECURITY.md**](SECURITY.md) for full details.

---

## Running Tests

```bash
npm test
```
Runs the automated verification suite (status heuristics, OSC authentication, shell-quoting safety, PTY + `/proc` inspection, Antigravity/Claude/Codex full-history & compaction parsers, Markdown AST & XSS neutralization, session asset allowlist security, Tailscale HTTP/WS/Auth/TCP-RST resilience, and an isolated Electron desktop smoke test).

## License

Released under the [MIT License](LICENSE).
