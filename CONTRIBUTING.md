# Contributing to CLImates

Contributions, bug reports, and pull requests are very welcome!

## High-Priority Area: Better Support for GPT / Codex, Claude Code, & Other CLIs

Right now, CLImates's deepest integration is with **Google Antigravity (`agy`)**, which is heavily used and tested daily. Adapters for **OpenAI Codex / GPT CLIs (`codex`)**, **Claude Code (`claude`)**, and other coding agents (`gemini`, `aider`, `opencode`, `goose`, etc.) exist in basic/experimental form and frequently benefit from real-world fixes as those CLIs evolve.

If you use **Codex/GPT, Claude Code, or another AI CLI**, here are the exact files to look at:

1. **[`src/cli-intelligence.js`](src/cli-intelligence.js)** — **Session & Transcript Analyzers**
   - `classifyMainCliProcess(pid, commHint)`: Detects which AI CLI binary is running inside a shell tree.
   - `analyzeCodexSession(pid, cwd, activeChildCount)`: Matches open sessions in `~/.codex/sessions/YYYY/MM/DD/*.jsonl`, extracts active tool calls / approval states / turn completion, and builds a safe shell-quoted `resumeCommand`.
   - `analyzeClaudeSession(pid, cwd, activeChildCount)`: Matches sessions in `~/.claude/projects/<encoded-cwd>/*.jsonl`, detects `tool_use` / `AskUserQuestion` / `ExitPlanMode` / `end_turn`, and builds a safe `claude --resume` command.
   - **Adding a new CLI**: Add a branch in `classifyMainCliProcess` + `inspectMainCliForShell` returning `{ cliBrand, cliLabel, cliShort, sessionId, modelName, modelShort, contextTokens, contextPct, phase, reason, stepCursor, mtimeMs, previewLine, feed, resumeCommand }` (supported `phase` values include `'idle_start'`, `'thinking'`, `'tool_running'`, `'question'`, `'approval'`, `'turn_done'`, `'scheduled'`, `'error'`, and `'aborted'`).

2. **[`src/status-engine.js`](src/status-engine.js)** — **Live PTY Output & TUI Prompt Heuristics**
   - `PROMPT_RULES`: Regex patterns that detect interactive TUI approval prompts, `[y/N]` confirmations, and auth prompts directly from terminal output.

3. **[`src/quota-tracker.js`](src/quota-tracker.js)** — **Hourly Zero-Token Quota Probers & Alert Evaluator**
   - Zero-token hourly backend probers (`refreshAntigravityQuotaLive`, `refreshCodexQuotaLive` via `codex app-server`, `refreshClaudeQuotaLive` via `claude auth status` + `statusLine`), local usage readers (`readLatestCodexQuota`, `readRecentClaudeUsage`), and `evaluateQuotaAlerts` for limit-reset and `< 24h` unused-allowance notifications.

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
