# Security Policy & Architecture

## Threat Model

A desktop terminal manager sits in a sensitive position: while it launches local shells on behalf of the user, the **output** printed inside those terminals (e.g., `curl` responses, `git log` from untrusted repositories, build logs, SSH sessions, or `.jsonl` agent transcripts) must be treated as **untrusted input**.

CLImates applies multiple layers of defense-in-depth to prevent untrusted terminal output or external pages from escalating privileges:

1. **Sandboxed & Network-Isolated Renderer**
   - Electron `BrowserWindow` runs with `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`, and `allowRunningInsecureContent: false`.
   - Content-Security-Policy enforces `default-src 'self'; script-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`.
   - All `will-navigate`, `will-redirect`, and `setWindowOpenHandler` events to non-app URLs are blocked.

2. **Verified IPC Origin**
   - Every `ipcMain.handle` and `ipcMain.on` channel checks `event.sender` and `event.senderFrame` to verify the call originated from `mainWindow`'s top-level local `index.html` frame.

3. **Authenticated OSC 777 Shell Hooks**
   - CLImates generates a cryptographically random 128-bit secret token on every launch.
   - `bash_init.sh` captures this token into an unexported shell variable and `unset`s the environment variable before user commands execute, preventing untrusted terminal output (`cat`, `curl`) or child processes from spoofing OSC `777` `cwd` or status events.

4. **Safe Shell Quoting & Allowlisted X11 Input**
   - Session takeover (`resumeCommand`) strictly validates session UUIDs and POSIX-quotes flag arguments, never blindly re-executing raw `/proc/<pid>/cmdline` strings.
   - External X11 key forwarding enforces strict `SAFE_X11_KEYS` and `SAFE_SUBMIT_KEYS` (`Return`, `alt+m`) allowlists so `xdotool` subcommands cannot be chained.
   - Clicking non-localhost URLs inside terminals prompts for confirmation before invoking `shell.openExternal`, and rejects URLs containing embedded credentials.

5. **Local File Permissions & UID Isolation**
   - Runtime and quota telemetry files in `~/.config/climates` (including `antigravity-quota.json`, `codex-quota.json`, `claude-quota.json`, and `quota-alerts.json`) are written atomically with `0700` directory permissions and `0600` file permissions.
   - `/proc` process inspection only inspects processes owned by `process.getuid()`.

6. **Session-Allowlisted Artifact & Media Previewing**
   - Transcript Markdown and CLI blocks are tokenized into a structured AST and rendered exclusively via safe DOM node creation (`document.createElement` / `textContent`), neutralizing raw `<script>` / event-handler HTML and `javascript:` / `data:text/html` links in untrusted CLI output.
   - Artifact and image endpoints (`/api/v1/sessions/:id/artifact`, `/api/v1/sessions/:id/asset`, and Desktop IPC `session:read-*`) resolve `fs.realpathSync`, verify `st.uid === process.getuid()`, enforce a 25 MiB cap and safe extension list, block sensitive credential paths (`~/.ssh`, `~/.gnupg`, `~/.aws`, `remote-auth.json`, `.credentials.json`, `auth.json`, `.env`, private keys, `.system_generated`), and restrict access strictly to the active session's brain/uploads/generated-images directory and explicitly referenced session artifacts.
   - Streamed assets include `Content-Security-Policy: default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox` and `X-Content-Type-Options: nosniff` so even direct navigation to an `.svg` or `.html` artifact cannot execute scripts.

7. **Opt-In Tailscale Remote Server Hardening**
   - Listeners bind strictly to `127.0.0.1` and the detected Tailscale IPv4 (`100.64.0.0/10`), and every socket verifies `remoteAddress` against loopback and Tailscale CGNAT/ULA ranges.
   - Requires a 256-bit cryptographically random token (`~/.config/climates/remote-auth.json`, `0600` permissions) verified with `crypto.timingSafeEqual` and per-IP brute-force rate limiting, with persistent session tokens stored under `0600` permissions.
   - Web sessions use `HttpOnly; SameSite=Strict` cookies with strict `Origin` verification on state-changing requests and WebSocket `/ws` upgrades (preventing CSRF and Cross-Site WebSocket Hijacking), while native/mobile API clients authenticate via `Authorization: Bearer <token>`.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities. Instead, use **[GitHub Private Vulnerability Reporting](https://github.com/desastreger/CLImates/security/advisories/new)** on this repository so we can investigate and release a fix promptly.
