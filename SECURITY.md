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
   - External X11 key forwarding enforces a strict `SAFE_X11_KEYS` keysym allowlist so `xdotool` subcommands cannot be chained.
   - Clicking non-localhost URLs inside terminals prompts for confirmation before invoking `shell.openExternal`, and rejects URLs containing embedded credentials.

5. **Local File Permissions & UID Isolation**
   - Runtime files in `~/.config/climates` are created with `0700` directory permissions and `0600` file permissions.
   - `/proc` process inspection only inspects processes owned by `process.getuid()`.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities. Instead, use **[GitHub Private Vulnerability Reporting](https://github.com/desastreger/CLImates/security/advisories/new)** on this repository so we can investigate and release a fix promptly.
