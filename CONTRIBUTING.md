# Contributing to CLImates

Contributions, bug reports, and pull requests are very welcome!

## High-Priority Areas: Additional CLI Studio Adapters & Cross-Platform Refinements

CLImates's deepest integration is with **Google Antigravity (`agy`)**, alongside rich Studio history, `/` commands, compaction, and media/artifact adapters for **Claude Code (`claude`)** and **OpenAI Codex (`codex`)** across **Linux**, **macOS**, and **Windows**.

If you want to add or improve a CLI adapter or OS terminal integration, here are the exact files to look at:

1. **[`src/cli-intelligence.js`](src/cli-intelligence.js)** — **Session Analyzers & Attachment Staging**
   - `classifyMainCliProcess(pid, commHint, argsOverride)`: Detects which AI CLI binary is running inside a shell tree (handling POSIX binaries and Windows `.exe`/`.cmd` shims).
   - `analyzeCodexSession` & `analyzeClaudeSession`: Match active session `.jsonl` logs, extract active tool calls / approval states / turn completion / compaction checkpoints, and build a safe shell-quoted `resumeCommand`.
   - `stageSessionAttachment(summary, { fileName, dataBase64, sourcePath })`: Stages user-attached images and documents into the session's allowlisted upload directory.
   - **Adding a new CLI**: Add a branch in `classifyMainCliProcess` + `inspectMainCliForShell` returning `{ cliBrand, cliLabel, cliShort, sessionId, modelName, modelShort, cycleMode, contextTokens, contextPct, phase, reason, stepCursor, mtimeMs, previewLine, feed, resumeCommand }`.

2. **[`src/renderer/cli-commands.js`](src/renderer/cli-commands.js)** — **Studio `/` Commands Catalog & Composer Controller**
   - `COMMAND_CATALOG`: Defines the interactive `/` slash commands, argument hints, descriptions, and `Shift+Tab` mode-cycle actions shown in `✦ Studio` for each CLI (`antigravity`, `claude`, `codex`, `shell`).

3. **[`src/platform/index.js`](src/platform/index.js)** — **macOS (`darwin`) & Windows (`win32`) OS Terminal Adapters**
   - Houses cross-platform process discovery, OS terminal spawning (`iTerm2`, `Terminal.app`, `wt.exe`, `PowerShell`), window focus/tiling (`computeAdaptiveTileBoxes`), and terminal input delivery alongside the Linux X11 engine in [`src/external-ingestor.js`](src/external-ingestor.js).

4. **[`src/status-engine.js`](src/status-engine.js)** & **[`src/quota-tracker.js`](src/quota-tracker.js)**
   - Live PTY/TUI prompt heuristics (`PROMPT_RULES`) and zero-token hourly quota probers (`refreshAntigravityQuotaLive`, `refreshCodexQuotaLive`, `refreshClaudeQuotaLive`).

## Security Guidelines for Contributors

Because terminal managers handle untrusted terminal output, filenames, and session logs:
- **Never** interpolate untrusted strings (process names, CWDs, session titles, `.jsonl` fields) into `innerHTML` without `escapeHtml()`, or prefer `document.createElement` + `textContent`.
- **Always** use `shellQuote()` (from `src/cli-intelligence.js`) and strict ID validation (`isSafeSessionId`) when constructing any `resumeCommand` that may be written to a shell.
- Keep `sandbox: true`, `contextIsolation: true`, and `connect-src 'none'` intact.

## Development Workflow

```bash
npm install
npm start       # Run locally
npm test        # Run the full verification & isolated Electron smoke suite
npm audit       # Verify 0 dependency vulnerabilities
```

Before opening a PR, please make sure `npm test` passes cleanly!
