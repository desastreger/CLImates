'use strict';

const crypto = require('crypto');
const { execFile } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { acceptWebSocketUpgrade } = require('./ws-server');
const { renderQrSvg, renderQrTerminal } = require('./qr-svg');
const {
  readFullSessionTranscript,
  resolveAuthorizedSessionFile,
  stageSessionAttachment,
  readFleetItemDetail,
  listConversationsCatalog,
  readConversationForReader,
} = require('./cli-intelligence');
const {
  listCliModels,
  resolveModelSwitchCommand,
  setOptimisticSessionModel,
} = require('./model-catalog');

const DEFAULT_REMOTE_PORT = 7780;
const SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000; // 365 days sliding
const SESSION_COOKIE_MAX_AGE_SEC = 365 * 24 * 60 * 60;
const AUTH_WINDOW_MS = 60 * 1000;
const MAX_AUTH_FAILURES_PER_MIN = 10;
const MAX_HTTP_BODY_BYTES = 256 * 1024;
const DEFAULT_SCROLLBACK_MAX_CHARS = 98304; // 96 KiB

const STATIC_WEB_DIR = path.join(__dirname, 'remote-web');
const ASSETS_DIR = path.join(__dirname, '..', 'assets');
const NODE_MODULES_DIR = path.join(__dirname, '..', 'node_modules');

const VENDOR_ASSETS = new Map([
  ['/vendor/xterm/xterm.css', { file: path.join(NODE_MODULES_DIR, '@xterm', 'xterm', 'css', 'xterm.css'), type: 'text/css; charset=utf-8' }],
  ['/vendor/xterm/xterm.js', { file: path.join(NODE_MODULES_DIR, '@xterm', 'xterm', 'lib', 'xterm.js'), type: 'application/javascript; charset=utf-8' }],
  ['/vendor/xterm/addon-fit.js', { file: path.join(NODE_MODULES_DIR, '@xterm', 'addon-fit', 'lib', 'addon-fit.js'), type: 'application/javascript; charset=utf-8' }],
  ['/vendor/xterm/addon-search.js', { file: path.join(NODE_MODULES_DIR, '@xterm', 'addon-search', 'lib', 'addon-search.js'), type: 'application/javascript; charset=utf-8' }],
  ['/vendor/xterm/addon-web-links.js', { file: path.join(NODE_MODULES_DIR, '@xterm', 'addon-web-links', 'lib', 'addon-web-links.js'), type: 'application/javascript; charset=utf-8' }],
]);

const STATIC_ASSETS = new Map([
  ['/', { file: path.join(STATIC_WEB_DIR, 'index.html'), type: 'text/html; charset=utf-8' }],
  ['/index.html', { file: path.join(STATIC_WEB_DIR, 'index.html'), type: 'text/html; charset=utf-8' }],
  ['/styles.css', { file: path.join(STATIC_WEB_DIR, 'styles.css'), type: 'text/css; charset=utf-8' }],
  ['/rich-transcript.css', { file: path.join(__dirname, 'renderer', 'rich-transcript.css'), type: 'text/css; charset=utf-8' }],
  ['/session-meta.js', { file: path.join(__dirname, 'renderer', 'session-meta.js'), type: 'application/javascript; charset=utf-8' }],
  ['/rich-transcript.js', { file: path.join(__dirname, 'renderer', 'rich-transcript.js'), type: 'application/javascript; charset=utf-8' }],
  ['/cli-commands.js', { file: path.join(__dirname, 'renderer', 'cli-commands.js'), type: 'application/javascript; charset=utf-8' }],
  ['/app-settings.js', { file: path.join(__dirname, 'renderer', 'app-settings.js'), type: 'application/javascript; charset=utf-8' }],
  ['/fleet-pane.js', { file: path.join(__dirname, 'renderer', 'fleet-pane.js'), type: 'application/javascript; charset=utf-8' }],
  ['/app.js', { file: path.join(STATIC_WEB_DIR, 'app.js'), type: 'application/javascript; charset=utf-8' }],
  ['/manifest.webmanifest', { file: path.join(STATIC_WEB_DIR, 'manifest.webmanifest'), type: 'application/manifest+json; charset=utf-8' }],
  ['/icon.svg', { file: path.join(ASSETS_DIR, 'icon.svg'), type: 'image/svg+xml' }],
]);

class ScrollbackBuffer {
  constructor(maxChars = DEFAULT_SCROLLBACK_MAX_CHARS) {
    this.maxChars = maxChars;
    this.text = '';
  }

  append(chunk) {
    if (!chunk || typeof chunk !== 'string') return;
    if (chunk.length >= this.maxChars) {
      const cut = chunk.length - this.maxChars;
      const nl = chunk.indexOf('\n', cut);
      this.text = nl !== -1 && nl - cut < 512 ? chunk.slice(nl + 1) : chunk.slice(cut);
      return;
    }
    this.text += chunk;
    if (this.text.length > this.maxChars) {
      const excess = this.text.length - this.maxChars;
      const nl = this.text.indexOf('\n', excess);
      this.text = nl !== -1 && nl - excess < 512 ? this.text.slice(nl + 1) : this.text.slice(excess);
    }
  }

  get() {
    return this.text;
  }

  clear() {
    this.text = '';
  }
}

function normalizeRemoteIp(rawAddr) {
  if (!rawAddr || typeof rawAddr !== 'string') return '';
  const trimmed = rawAddr.trim();
  if (trimmed.startsWith('::ffff:')) {
    return trimmed.slice(7);
  }
  const zoneIdx = trimmed.indexOf('%');
  return zoneIdx !== -1 ? trimmed.slice(0, zoneIdx) : trimmed;
}

function isTailscaleIpv4(ip) {
  const parts = String(ip || '').split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return false;
  // Tailscale CGNAT range: 100.64.0.0/10 (100.64.0.0 - 100.127.255.255)
  return nums[0] === 100 && nums[1] >= 64 && nums[1] <= 127;
}

function isLoopbackIp(ip) {
  if (!ip) return false;
  if (ip === '::1') return true;
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(ip)) return true;
  return false;
}

function isAllowedClientIp(rawAddr) {
  const ip = normalizeRemoteIp(rawAddr);
  if (!ip) return false;
  if (isLoopbackIp(ip)) return true;
  if (isTailscaleIpv4(ip)) return true;
  // Tailscale ULA IPv6 range: fd7a:115c:a1e0::/48
  if (ip.toLowerCase().startsWith('fd7a:115c:a1e0:')) return true;
  return false;
}

function detectTailscaleInterfaceSync() {
  const nets = os.networkInterfaces();
  let preferred = null;
  let fallback = null;

  for (const [ifName, list] of Object.entries(nets)) {
    if (!Array.isArray(list)) continue;
    for (const addr of list) {
      if (!addr || addr.internal) continue;
      const family = addr.family === 4 || addr.family === 'IPv4' ? 'IPv4' : 'IPv6';
      if (family === 'IPv4' && isTailscaleIpv4(addr.address)) {
        if (/tailscale|ts|utun/i.test(ifName)) {
          preferred = { ip: addr.address, interfaceName: ifName };
          break;
        }
        if (!fallback) {
          fallback = { ip: addr.address, interfaceName: ifName };
        }
      }
    }
    if (preferred) break;
  }

  return preferred || fallback;
}

function resolveTailscaleCliBinary() {
  if (process.platform === 'darwin') {
    for (const c of [
      '/opt/homebrew/bin/tailscale',
      '/usr/local/bin/tailscale',
      '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
    ]) {
      if (fs.existsSync(c)) return c;
    }
  } else if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const winBin = path.join(pf, 'Tailscale', 'tailscale.exe');
    if (fs.existsSync(winBin)) return winBin;
  }
  return 'tailscale';
}

function detectTailscaleInfo() {
  const iface = detectTailscaleInterfaceSync();
  const tsBin = resolveTailscaleCliBinary();
  return new Promise((resolve) => {
    execFile(tsBin, ['status', '--json'], { encoding: 'utf8', timeout: 1200, windowsHide: true }, (err, stdout) => {
      let dnsName = '';
      let hostName = os.hostname();
      let backendState = iface ? 'Running' : 'Unavailable';
      let cliIp = '';

      if (!err && stdout) {
        try {
          const parsed = JSON.parse(stdout);
          backendState = parsed.BackendState || backendState;
          if (parsed.Self) {
            hostName = parsed.Self.HostName || hostName;
            dnsName = String(parsed.Self.DNSName || '').replace(/\.$/, '');
            if (Array.isArray(parsed.Self.TailscaleIPs)) {
              cliIp = parsed.Self.TailscaleIPs.find((ip) => isTailscaleIpv4(ip)) || '';
            }
          }
        } catch {
          // ignore JSON parse issues
        }
      }

      const ipv4 = (iface && iface.ip) || cliIp || '';
      resolve({
        available: Boolean(ipv4 && backendState === 'Running'),
        ipv4,
        interfaceName: iface ? iface.interfaceName : ipv4 ? 'tailscale' : '',
        dnsName,
        hostName,
        backendState,
      });
    });
  });
}

function safeConstantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

const UNAMBIGUOUS_PAIR_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // 31 chars: zero 0/O/1/I/L

function generateRandomToken(prefix = 'clm_') {
  return `${prefix}${crypto.randomBytes(32).toString('base64url')}`;
}

/**
 * Derive a deterministic, high-entropy 12-character human-transcribable Sync Code (`XXXX-XXXX-XXXX`)
 * from `accessToken` using only unambiguous characters (no `0`, `O`, `1`, `I`, `L`).
 * Rotates automatically whenever `accessToken` rotates.
 */
function deriveShortPairingCode(accessToken) {
  const tok = String(accessToken || '').trim();
  if (!tok) return '';
  const chars = [];
  const limit = Math.floor(256 / UNAMBIGUOUS_PAIR_ALPHABET.length) * UNAMBIGUOUS_PAIR_ALPHABET.length; // 248
  let round = 0;
  while (chars.length < 12 && round < 8) {
    const digest = crypto
      .createHmac('sha256', tok)
      .update(`climates-short-pair-v1:${round}`)
      .digest();
    for (let i = 0; i < digest.length && chars.length < 12; i++) {
      const b = digest[i];
      if (b < limit) {
        chars.push(UNAMBIGUOUS_PAIR_ALPHABET[b % UNAMBIGUOUS_PAIR_ALPHABET.length]);
      }
    }
    round += 1;
  }
  const raw = chars.join('');
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

function matchesAccessTokenOrShortCode(candidate, accessToken) {
  if (typeof candidate !== 'string' || typeof accessToken !== 'string' || !accessToken) {
    return false;
  }
  const trimmed = candidate.trim();
  if (!trimmed) return false;
  if (safeConstantTimeEqual(trimmed, accessToken)) {
    return true;
  }
  const expectedShortRaw = deriveShortPairingCode(accessToken).replace(/-/g, '');
  const normalizedCandidate = trimmed.toUpperCase().replace(/[\s_-]+/g, '');
  if (expectedShortRaw.length === 12 && normalizedCandidate.length === 12) {
    return safeConstantTimeEqual(normalizedCandidate, expectedShortRaw);
  }
  return false;
}

class TailscaleRemoteServer {
  constructor(hostAdapter) {
    this.host = hostAdapter;
    this.configDir =
      hostAdapter.configDir ||
      process.env.CLIMATES_CONFIG_DIR ||
      path.join(os.homedir(), '.config', 'climates');
    this.authFilePath = path.join(this.configDir, 'remote-auth.json');

    this.port = DEFAULT_REMOTE_PORT;
    this.bindLoopbackOnly = false;
    this.running = false;
    this.listeners = new Map(); // bindHost -> http.Server
    this.sockets = new Set(); // net.Socket
    this.wsClients = new Set(); // WsConnection
    this.sessions = new Map(); // sessionId -> { createdAt, lastSeenAt, remoteIp, userAgent }
    this.authFailures = new Map(); // ip -> { count, resetAt }
    this.tailscaleInfo = {
      available: false,
      ipv4: '',
      interfaceName: '',
      dnsName: '',
      hostName: os.hostname(),
      backendState: 'Unknown',
    };
    this.lastError = '';
    this._heartbeatTimer = null;
    this._tailscaleWatchTimer = null;
    this._extFrameTimer = null;
    this._extFrameInFlight = false;
    this._lastExtFrameSig = new Map(); // extId -> sig
    this._lastAuthDiskSaveAt = 0;
    this._authTokenCreatedAt = Date.now();
    this._stateListeners = new Set();

    this.accessToken = this._loadOrCreateAccessToken();
  }

  _loadOrCreateAccessToken() {
    try {
      fs.mkdirSync(this.configDir, { recursive: true, mode: 0o700 });
      if (fs.existsSync(this.authFilePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.authFilePath, 'utf8'));
        if (
          parsed &&
          typeof parsed.accessToken === 'string' &&
          parsed.accessToken.length >= 32
        ) {
          this._authTokenCreatedAt = Number(parsed.createdAt) || Date.now();
          if (parsed.sessions && typeof parsed.sessions === 'object') {
            const now = Date.now();
            for (const [sid, info] of Object.entries(parsed.sessions)) {
              if (
                sid.startsWith('sid_') &&
                info &&
                typeof info === 'object' &&
                now - (Number(info.lastSeenAt) || 0) <= SESSION_TTL_MS
              ) {
                this.sessions.set(sid, {
                  createdAt: Number(info.createdAt) || now,
                  lastSeenAt: Number(info.lastSeenAt) || now,
                  remoteIp: String(info.remoteIp || ''),
                  userAgent: String(info.userAgent || ''),
                });
              }
            }
          }
          return parsed.accessToken;
        }
      }
    } catch {
      // regenerate below
    }
    return this._persistNewAccessToken();
  }

  _saveAuthStateToDisk() {
    try {
      fs.mkdirSync(this.configDir, { recursive: true, mode: 0o700 });
      const sessionsObj = {};
      const now = Date.now();
      for (const [sid, info] of this.sessions.entries()) {
        if (now - info.lastSeenAt <= SESSION_TTL_MS) {
          sessionsObj[sid] = info;
        }
      }
      const tmp = `${this.authFilePath}.tmp.${process.pid}`;
      fs.writeFileSync(
        tmp,
        JSON.stringify(
          {
            accessToken: this.accessToken,
            createdAt: this._authTokenCreatedAt || now,
            sessions: sessionsObj,
          },
          null,
          2
        ),
        { encoding: 'utf8', mode: 0o600 }
      );
      fs.renameSync(tmp, this.authFilePath);
      this._lastAuthDiskSaveAt = now;
    } catch {
      // ignore fs errors in read-only environments; keep in memory
    }
  }

  _persistNewAccessToken() {
    const token = generateRandomToken('clm_');
    this.accessToken = token;
    this._authTokenCreatedAt = Date.now();
    this.sessions.clear();
    this._saveAuthStateToDisk();
    return token;
  }

  rotateToken() {
    this.sessions.clear();
    this.accessToken = this._persistNewAccessToken();
    for (const ws of Array.from(this.wsClients)) {
      ws.close(4001, 'Access token rotated');
    }
    this.wsClients.clear();
    this._syncExternalFramePolling();
    this._emitStateChange();
    return this.getServerStatus({ includeSecrets: true });
  }

  onStateChange(fn) {
    this._stateListeners.add(fn);
    return () => this._stateListeners.delete(fn);
  }

  _emitStateChange() {
    const snap = this.getServerStatus({ includeSecrets: true });
    for (const fn of this._stateListeners) {
      try {
        fn(snap);
      } catch {
        // ignore listener errors
      }
    }
  }

  getServerStatus({ includeSecrets = false } = {}) {
    const boundAddresses = Array.from(this.listeners.keys());
    const tsIp = this.tailscaleInfo.ipv4;
    const tsBound = Boolean(tsIp && this.listeners.has(tsIp));
    const dnsHost = this.tailscaleInfo.dnsName;

    // Expose Tailscale URL & QR even before the server is started so Sync info in Settings
    // is always populated with the true Tailscale address rather than 127.0.0.1.
    const preferTsAddress = tsBound || (!this.running && !this.bindLoopbackOnly && Boolean(tsIp));
    const primaryHost = preferTsAddress
      ? dnsHost || tsIp
      : boundAddresses[0] || '127.0.0.1';
    const baseUrl = `http://${primaryHost}:${this.port}`;
    const ipUrl = preferTsAddress ? `http://${tsIp}:${this.port}` : `http://127.0.0.1:${this.port}`;
    const localUrl = `http://127.0.0.1:${this.port}`;
    const shortCode = deriveShortPairingCode(this.accessToken);
    const pairUrl = `${baseUrl}/pair?token=${encodeURIComponent(this.accessToken)}`;
    const ipPairUrl = `${ipUrl}/pair?token=${encodeURIComponent(this.accessToken)}`;
    const shortPairUrl = `${baseUrl}/pair?code=${encodeURIComponent(shortCode)}`;
    const ipShortPairUrl = `${ipUrl}/pair?code=${encodeURIComponent(shortCode)}`;

    const status = {
      running: this.running,
      port: this.port,
      boundAddresses,
      tailscaleBound: tsBound,
      tailscale: this.tailscaleInfo,
      connectedClients: this.wsClients.size,
      baseUrl,
      ipUrl,
      localUrl,
      lastError: this.lastError,
      mode: this.host.mode || 'integrated',
    };

    if (includeSecrets) {
      status.accessToken = this.accessToken;
      status.shortCode = shortCode;
      status.pairUrl = pairUrl;
      status.ipPairUrl = ipPairUrl;
      status.shortPairUrl = shortPairUrl;
      status.ipShortPairUrl = ipShortPairUrl;
      try {
        status.qrSvg = renderQrSvg(pairUrl, { margin: 2 });
      } catch {
        status.qrSvg = '';
      }
    }

    return status;
  }

  renderTerminalQr() {
    const st = this.getServerStatus({ includeSecrets: true });
    return renderQrTerminal(st.pairUrl, { margin: 2 });
  }

  async start({ port = DEFAULT_REMOTE_PORT, bindLoopbackOnly = false } = {}) {
    const desiredPort =
      port === 0
        ? 0
        : Math.max(1024, Math.min(65535, Math.floor(Number(port) || DEFAULT_REMOTE_PORT)));
    if (this.running && this.port === desiredPort && this.bindLoopbackOnly === Boolean(bindLoopbackOnly)) {
      await this.refreshTailscaleBinding();
      return this.getServerStatus({ includeSecrets: true });
    }

    if (this.running) {
      await this.stop();
    }

    this.port = desiredPort;
    this.bindLoopbackOnly = Boolean(bindLoopbackOnly);
    this.lastError = '';
    this.tailscaleInfo = await detectTailscaleInfo();

    const targets = ['127.0.0.1'];
    if (!this.bindLoopbackOnly && this.tailscaleInfo.ipv4 && this.tailscaleInfo.ipv4 !== '127.0.0.1') {
      targets.push(this.tailscaleInfo.ipv4);
    }

    try {
      for (const host of targets) {
        await this._bindHost(host, this.port);
      }
    } catch (err) {
      this.lastError = err.message || String(err);
      await this._closeAllListeners();
      this._emitStateChange();
      throw err;
    }

    this.running = true;
    this._startMaintenanceTimers();
    this._emitStateChange();
    return this.getServerStatus({ includeSecrets: true });
  }

  async refreshTailscaleBinding() {
    this.tailscaleInfo = await detectTailscaleInfo();
    if (!this.running || this.bindLoopbackOnly) {
      this._emitStateChange();
      return this.getServerStatus({ includeSecrets: true });
    }

    const desiredTsIp = this.tailscaleInfo.ipv4;
    // Remove stale non-loopback listeners if Tailscale IP changed or went down
    for (const [host, srv] of Array.from(this.listeners.entries())) {
      if (host !== '127.0.0.1' && host !== desiredTsIp) {
        this.listeners.delete(host);
        await new Promise((r) => srv.close(() => r()));
      }
    }

    if (desiredTsIp && desiredTsIp !== '127.0.0.1' && !this.listeners.has(desiredTsIp)) {
      try {
        await this._bindHost(desiredTsIp, this.port);
        this.lastError = '';
      } catch (err) {
        this.lastError = `Tailscale bind (${desiredTsIp}:${this.port}): ${err.message}`;
      }
    }

    this._emitStateChange();
    return this.getServerStatus({ includeSecrets: true });
  }

  async _bindHost(bindHost, port) {
    if (this.listeners.has(bindHost)) return;

    const server = http.createServer((req, res) => {
      req.on('error', () => {});
      res.on('error', () => {});
      this._handleHttpRequest(req, res).catch((err) => {
        if (!res.headersSent && !res.destroyed) {
          this._sendJson(res, 500, { error: err.message || 'Internal server error' });
        } else if (!res.destroyed) {
          res.end();
        }
      });
    });

    server.on('connection', (socket) => {
      socket.on('error', () => {});
      if (!isAllowedClientIp(socket.remoteAddress)) {
        socket.destroy();
        return;
      }
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
    });

    server.on('clientError', (_err, socket) => {
      try {
        if (socket.writable && !socket.destroyed) {
          socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
        } else {
          socket.destroy();
        }
      } catch {
        // ignore
      }
    });

    server.on('upgrade', (req, socket, head) => {
      this._handleUpgrade(req, socket, head);
    });

    await new Promise((resolve, reject) => {
      const onError = (err) => {
        server.removeListener('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        const addr = server.address();
        if (addr && typeof addr === 'object' && addr.port) {
          this.port = addr.port;
        }
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, bindHost);
    });

    this.listeners.set(bindHost, server);
  }

  _startMaintenanceTimers() {
    this._stopMaintenanceTimers();

    this._heartbeatTimer = setInterval(() => {
      const now = Date.now();
      for (const [sid, sess] of Array.from(this.sessions.entries())) {
        if (now - sess.lastSeenAt > SESSION_TTL_MS) {
          this.sessions.delete(sid);
        }
      }
      for (const ws of Array.from(this.wsClients)) {
        if (!ws.isAlive) {
          ws.close(1001, 'Heartbeat timeout');
          this.wsClients.delete(ws);
          this._emitStateChange();
          continue;
        }
        ws.isAlive = false;
        ws.ping();
      }
    }, 25000);
    this._heartbeatTimer.unref?.();

    if (!this.bindLoopbackOnly) {
      this._tailscaleWatchTimer = setInterval(() => {
        this.refreshTailscaleBinding().catch(() => {});
      }, 12000);
      this._tailscaleWatchTimer.unref?.();
    }
  }

  _stopMaintenanceTimers() {
    if (this._heartbeatTimer) {
      clearInterval(this._heartbeatTimer);
      this._heartbeatTimer = null;
    }
    if (this._tailscaleWatchTimer) {
      clearInterval(this._tailscaleWatchTimer);
      this._tailscaleWatchTimer = null;
    }
    if (this._extFrameTimer) {
      clearInterval(this._extFrameTimer);
      this._extFrameTimer = null;
    }
  }

  async _closeAllListeners() {
    for (const ws of Array.from(this.wsClients)) {
      ws.close(1001, 'Server stopping');
    }
    this.wsClients.clear();

    for (const sock of Array.from(this.sockets)) {
      try {
        sock.destroy();
      } catch {
        // ignore
      }
    }
    this.sockets.clear();

    const closers = [];
    for (const srv of this.listeners.values()) {
      closers.push(new Promise((r) => srv.close(() => r())));
    }
    this.listeners.clear();
    await Promise.all(closers);
  }

  async stop() {
    this._stopMaintenanceTimers();
    await this._closeAllListeners();
    this.running = false;
    this._emitStateChange();
    return this.getServerStatus({ includeSecrets: true });
  }

  // ================= AUTH & SECURITY HELPERS =================

  _isRateLimited(ip) {
    const now = Date.now();
    const rec = this.authFailures.get(ip);
    if (!rec || now >= rec.resetAt) return false;
    return rec.count >= MAX_AUTH_FAILURES_PER_MIN;
  }

  _recordAuthFailure(ip) {
    const now = Date.now();
    const rec = this.authFailures.get(ip);
    if (!rec || now >= rec.resetAt) {
      this.authFailures.set(ip, { count: 1, resetAt: now + AUTH_WINDOW_MS });
    } else {
      rec.count += 1;
    }
  }

  _clearAuthFailures(ip) {
    this.authFailures.delete(ip);
  }

  _createSession(req) {
    const sid = generateRandomToken('sid_');
    const now = Date.now();
    this.sessions.set(sid, {
      createdAt: now,
      lastSeenAt: now,
      remoteIp: normalizeRemoteIp(req.socket.remoteAddress),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 180),
    });
    this._saveAuthStateToDisk();
    return sid;
  }

  _verifyOriginMatchesHost(req) {
    const origin = req.headers.origin;
    if (!origin || typeof origin !== 'string') return false;
    try {
      const parsed = new URL(origin);
      const reqHost = String(req.headers.host || '').trim().toLowerCase();
      return Boolean(reqHost && parsed.host.toLowerCase() === reqHost);
    } catch {
      return false;
    }
  }

  _authenticateRequest(req, { requireCsrfCheck = false } = {}) {
    // 1. Explicit Bearer token header (Android APK & native API clients)
    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      const bearer = authHeader.slice(7).trim();
      if (matchesAccessTokenOrShortCode(bearer, this.accessToken)) {
        return { ok: true, method: 'bearer' };
      }
      const sess = this.sessions.get(bearer);
      if (sess && Date.now() - sess.lastSeenAt <= SESSION_TTL_MS) {
        sess.lastSeenAt = Date.now();
        if (Date.now() - this._lastAuthDiskSaveAt > 10 * 60 * 1000) {
          this._saveAuthStateToDisk();
        }
        return { ok: true, method: 'bearer-session', sessionId: bearer };
      }
      return { ok: false };
    }

    // 2. HttpOnly SameSite=Strict cookie session (Web UI)
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies.climates_sid;
    if (sid && this.sessions.has(sid)) {
      const sess = this.sessions.get(sid);
      if (Date.now() - sess.lastSeenAt <= SESSION_TTL_MS) {
        if (requireCsrfCheck && !this._verifyOriginMatchesHost(req)) {
          return { ok: false, csrfBlocked: true };
        }
        sess.lastSeenAt = Date.now();
        if (Date.now() - this._lastAuthDiskSaveAt > 10 * 60 * 1000) {
          this._saveAuthStateToDisk();
        }
        return { ok: true, method: 'cookie', sessionId: sid };
      }
      this.sessions.delete(sid);
      this._saveAuthStateToDisk();
    }

    return { ok: false };
  }

  _setSecurityHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; form-action 'self';"
    );
  }

  _sendJson(res, statusCode, data, extraHeaders = {}) {
    this._setSecurityHeaders(res);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
    res.statusCode = statusCode;
    res.end(JSON.stringify(data));
  }

  _readJsonBody(req, maxBytes = MAX_HTTP_BODY_BYTES) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let bytes = 0;
      req.on('data', (chunk) => {
        bytes += chunk.length;
        if (bytes > maxBytes) {
          reject(new Error('Request body too large'));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (bytes === 0) {
          resolve({});
          return;
        }
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          resolve(parsed && typeof parsed === 'object' ? parsed : {});
        } catch {
          reject(new Error('Invalid JSON payload'));
        }
      });
      req.on('error', reject);
    });
  }

  _buildSessionCookieHeader(sid, maxAgeSec = SESSION_COOKIE_MAX_AGE_SEC) {
    return `climates_sid=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}`;
  }

  // ================= HTTP ROUTER =================

  async _handleHttpRequest(req, res) {
    const clientIp = normalizeRemoteIp(req.socket.remoteAddress);
    if (!isAllowedClientIp(clientIp)) {
      this._sendJson(res, 403, { error: 'Forbidden: Tailscale or loopback connection required' });
      return;
    }

    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = reqUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();

    // 1. One-click / QR Code Pairing Endpoint: GET /pair?token=... or /pair?code=... (or /?pair=...)
    const pairTokenParam =
      pathname === '/pair'
        ? reqUrl.searchParams.get('token') || reqUrl.searchParams.get('code')
        : pathname === '/'
          ? reqUrl.searchParams.get('pair') || reqUrl.searchParams.get('code')
          : null;

    if (method === 'GET' && pairTokenParam) {
      if (this._isRateLimited(clientIp)) {
        this._sendJson(res, 429, { error: 'Too many failed authentication attempts. Try again in 1 minute.' });
        return;
      }
      if (!matchesAccessTokenOrShortCode(pairTokenParam, this.accessToken)) {
        this._recordAuthFailure(clientIp);
        this._setSecurityHeaders(res);
        res.statusCode = 302;
        res.setHeader('Location', '/?auth_error=invalid_token');
        res.end();
        return;
      }
      this._clearAuthFailures(clientIp);
      const sid = this._createSession(req);
      this._setSecurityHeaders(res);
      res.statusCode = 302;
      res.setHeader('Set-Cookie', this._buildSessionCookieHeader(sid));
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Location', '/');
      res.end();
      return;
    }

    // 2. Public Auth Endpoints (/api/v1/auth/*)
    if (pathname === '/api/v1/auth/status' && method === 'GET') {
      const auth = this._authenticateRequest(req, { requireCsrfCheck: false });
      this._sendJson(res, 200, {
        authenticated: auth.ok,
        sessionToken: auth.ok && auth.sessionId ? auth.sessionId : undefined,
        hostName: this.tailscaleInfo.hostName,
        tailscaleIp: this.tailscaleInfo.ipv4,
        dnsName: this.tailscaleInfo.dnsName,
        mode: this.host.mode || 'integrated',
      });
      return;
    }

    if (pathname === '/api/v1/auth/restore' && method === 'POST') {
      const auth = this._authenticateRequest(req, { requireCsrfCheck: false });
      if (!auth.ok || !auth.sessionId) {
        this._sendJson(res, 401, { error: 'Session expired' });
        return;
      }
      this._sendJson(
        res,
        200,
        { ok: true, sessionToken: auth.sessionId },
        { 'Set-Cookie': this._buildSessionCookieHeader(auth.sessionId) }
      );
      return;
    }

    if (pathname === '/api/v1/auth/login' && method === 'POST') {
      if (this._isRateLimited(clientIp)) {
        this._sendJson(res, 429, { error: 'Too many failed attempts. Please wait a minute.' });
        return;
      }
      let body;
      try {
        body = await this._readJsonBody(req);
      } catch (err) {
        this._sendJson(res, 400, { error: err.message });
        return;
      }
      const candidate = typeof body.token === 'string' ? body.token.trim() : '';
      if (!matchesAccessTokenOrShortCode(candidate, this.accessToken)) {
        this._recordAuthFailure(clientIp);
        this._sendJson(res, 401, { error: 'Invalid access token' });
        return;
      }
      this._clearAuthFailures(clientIp);
      const sid = this._createSession(req);
      this._sendJson(
        res,
        200,
        { ok: true, sessionToken: sid, hostName: this.tailscaleInfo.hostName },
        { 'Set-Cookie': this._buildSessionCookieHeader(sid) }
      );
      return;
    }

    if (pathname === '/api/v1/auth/logout' && method === 'POST') {
      const auth = this._authenticateRequest(req, { requireCsrfCheck: true });
      if (auth.sessionId) {
        this.sessions.delete(auth.sessionId);
        this._saveAuthStateToDisk();
      }
      this._sendJson(
        res,
        200,
        { ok: true },
        { 'Set-Cookie': this._buildSessionCookieHeader('', 0) }
      );
      return;
    }

    // 3. Static Web UI & Local Xterm Vendor Assets
    if (method === 'GET' || method === 'HEAD') {
      const asset = STATIC_ASSETS.get(pathname) || VENDOR_ASSETS.get(pathname);
      if (asset) {
        this._serveStaticFile(res, asset.file, asset.type, method === 'HEAD');
        return;
      }
    }

    // 4. Protected REST API (/api/v1/*)
    if (pathname.startsWith('/api/v1/')) {
      const isMutating = method !== 'GET' && method !== 'HEAD';
      const auth = this._authenticateRequest(req, { requireCsrfCheck: isMutating });
      if (!auth.ok) {
        this._sendJson(res, auth.csrfBlocked ? 403 : 401, {
          error: auth.csrfBlocked ? 'Origin verification failed' : 'Authentication required',
        });
        return;
      }

      await this._handleProtectedApi(req, res, method, pathname, reqUrl);
      return;
    }

    this._sendJson(res, 404, { error: 'Not found' });
  }

  _serveStaticFile(res, filePath, contentType, headOnly = false) {
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) {
        this._sendJson(res, 404, { error: 'Asset not found' });
        return;
      }
      this._setSecurityHeaders(res);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', stat.size);
      res.setHeader('Cache-Control', filePath.includes('node_modules') ? 'public, max-age=3600' : 'no-cache');
      res.statusCode = 200;
      if (headOnly) {
        res.end();
        return;
      }
      const stream = fs.createReadStream(filePath);
      stream.on('error', () => {
        if (!res.destroyed) res.destroy();
      });
      res.on('error', () => stream.destroy());
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    } catch {
      this._sendJson(res, 404, { error: 'Asset not found' });
    }
  }

  _buildStateSnapshot() {
    return {
      server: this.getServerStatus({ includeSecrets: false }),
      homeDir: this.host.homeDir || os.homedir(),
      terminals: this.host.getNativeTerminals(),
      externalTerminals: this.host.getExternalTerminals(),
      presets: this.host.getPresets(),
      quota: this.host.getQuota(),
    };
  }

  _findSessionSummary(id) {
    if (!id || typeof id !== 'string') return null;
    const natives = this.host.getNativeTerminals ? this.host.getNativeTerminals() : [];
    for (const t of natives) {
      if (t && t.id === id) return t.summary || t;
    }
    const externals = this.host.getExternalTerminals ? this.host.getExternalTerminals() : [];
    for (const ext of externals) {
      if (ext && ext.id === id) return ext.summary || ext;
    }
    return null;
  }

  _resolveSessionFileWithFallback(summary, requestedPath) {
    let resolved = resolveAuthorizedSessionFile(summary, requestedPath);
    if (!resolved.ok && resolved.status === 403 && summary && summary.hasOlderHistory) {
      const full = readFullSessionTranscript(summary);
      if (full) {
        resolved = resolveAuthorizedSessionFile({ ...summary, ...full }, requestedPath);
      }
    }
    return resolved;
  }

  _serveAuthorizedAsset(res, resolved, headOnly = false) {
    try {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox"
      );
      res.setHeader('Content-Type', resolved.mimeType);
      res.setHeader('Content-Length', resolved.size);
      const safeFileName = resolved.name.replace(/[^\w.-]/g, '_');
      res.setHeader('Content-Disposition', `inline; filename="${safeFileName}"`);
      res.setHeader('Cache-Control', 'private, max-age=60');
      res.statusCode = 200;
      if (headOnly) {
        res.end();
        return;
      }
      const stream = fs.createReadStream(resolved.realPath);
      stream.on('error', () => {
        if (!res.destroyed) res.destroy();
      });
      res.on('error', () => stream.destroy());
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    } catch {
      this._sendJson(res, 404, { error: 'Asset could not be read' });
    }
  }

  async _handleProtectedApi(req, res, method, pathname, reqUrl) {
    if (pathname === '/api/v1/state' && method === 'GET') {
      this._sendJson(res, 200, this._buildStateSnapshot());
      return;
    }

    if (pathname === '/api/v1/sync-info' && method === 'GET') {
      this._sendJson(res, 200, {
        ok: true,
        sync: this.getServerStatus({ includeSecrets: true }),
      });
      return;
    }

    if (pathname === '/api/v1/sync-info/refresh' && method === 'POST') {
      const refreshed = await this.refreshTailscaleBinding();
      this._sendJson(res, 200, {
        ok: true,
        sync: refreshed,
      });
      return;
    }

    if (pathname === '/api/v1/conversations' && method === 'GET') {
      const rawLimit = reqUrl ? Number(reqUrl.searchParams.get('limit')) : 90;
      const limit = Math.max(10, Math.min(180, rawLimit || 90));
      const conversations = listConversationsCatalog({
        homeDir: this.host.homeDir || os.homedir(),
        limit,
      });
      this._sendJson(res, 200, { ok: true, conversations });
      return;
    }

    if (pathname === '/api/v1/conversations/read' && method === 'GET') {
      const cliBrand = reqUrl ? reqUrl.searchParams.get('brand') || 'antigravity' : 'antigravity';
      const conversationId = reqUrl ? reqUrl.searchParams.get('id') || '' : '';
      const parentSessionId = reqUrl ? reqUrl.searchParams.get('parent') || '' : '';
      const cwd = reqUrl ? reqUrl.searchParams.get('cwd') || '' : '';
      const payload = readConversationForReader({
        cliBrand,
        conversationId,
        parentSessionId,
        cwd,
        homeDir: this.host.homeDir || os.homedir(),
      });
      this._sendJson(res, payload && payload.ok ? 200 : (payload && payload.status) || 404, payload);
      return;
    }

    if (pathname === '/api/v1/conversations/media' && (method === 'GET' || method === 'HEAD')) {
      const cliBrand = reqUrl ? reqUrl.searchParams.get('brand') || 'antigravity' : 'antigravity';
      const conversationId = reqUrl ? reqUrl.searchParams.get('id') || '' : '';
      const parentSessionId = reqUrl ? reqUrl.searchParams.get('parent') || '' : '';
      const cwd = reqUrl ? reqUrl.searchParams.get('cwd') || '' : '';
      const requestedPath = reqUrl ? reqUrl.searchParams.get('path') || '' : '';
      const mode = reqUrl ? reqUrl.searchParams.get('mode') || 'artifact' : 'artifact';

      const reader = readConversationForReader({
        cliBrand,
        conversationId,
        parentSessionId,
        cwd,
        homeDir: this.host.homeDir || os.homedir(),
      });
      if (!reader || !reader.ok || !reader.virtualSummary) {
        this._sendJson(res, 404, { ok: false, error: 'Conversation not found' });
        return;
      }
      const resolved = resolveAuthorizedSessionFile(reader.virtualSummary, requestedPath);
      if (!resolved.ok) {
        this._sendJson(res, resolved.status || 403, { error: resolved.error || 'Forbidden' });
        return;
      }
      if (mode === 'asset') {
        this._serveAuthorizedAsset(res, resolved, method === 'HEAD');
        return;
      }
      const assetUrl = `/api/v1/conversations/media?mode=asset&brand=${encodeURIComponent(
        cliBrand
      )}&id=${encodeURIComponent(conversationId)}&parent=${encodeURIComponent(
        parentSessionId
      )}&path=${encodeURIComponent(resolved.realPath)}`;
      if (resolved.kind === 'image' || resolved.kind === 'pdf') {
        this._sendJson(res, 200, {
          ok: true,
          name: resolved.name,
          path: resolved.realPath,
          kind: resolved.kind,
          mimeType: resolved.mimeType,
          size: resolved.size,
          mtimeMs: resolved.mtimeMs,
          assetUrl,
        });
        return;
      }
      this._sendJson(res, 200, {
        ok: true,
        name: resolved.name,
        path: resolved.realPath,
        kind: resolved.kind,
        mimeType: resolved.mimeType,
        size: resolved.size,
        mtimeMs: resolved.mtimeMs,
        content: fs.readFileSync(resolved.realPath, 'utf8'),
      });
      return;
    }

    const fleetItemMatch = pathname.match(
      /^\/api\/v1\/sessions\/([A-Za-z0-9_-]{2,96})\/fleet-item$/
    );
    if (fleetItemMatch && method === 'GET') {
      const id = fleetItemMatch[1];
      const summary = this._findSessionSummary(id);
      if (!summary) {
        this._sendJson(res, 404, { ok: false, error: 'Session not found' });
        return;
      }
      const itemType = reqUrl ? reqUrl.searchParams.get('type') || '' : '';
      const itemId = reqUrl ? reqUrl.searchParams.get('itemId') || '' : '';
      const detail = readFleetItemDetail(summary, {
        itemType,
        itemId,
        homeDir: this.host.homeDir || os.homedir(),
      });
      this._sendJson(res, detail && detail.ok ? 200 : (detail && detail.status) || 404, detail);
      return;
    }

    if (pathname === '/api/v1/models' && method === 'GET') {
      const brand = reqUrl ? reqUrl.searchParams.get('brand') || 'antigravity' : 'antigravity';
      const forceRefresh = Boolean(
        reqUrl && ['1', 'true'].includes((reqUrl.searchParams.get('refresh') || '').toLowerCase())
      );
      const catalog = await listCliModels(brand, {
        forceRefresh,
        homeDir: this.host.homeDir || os.homedir(),
      });
      this._sendJson(res, 200, catalog);
      return;
    }

    const sessionModelMatch = pathname.match(
      /^\/api\/v1\/sessions\/([A-Za-z0-9_-]{2,96})\/model$/
    );
    if (sessionModelMatch && method === 'POST') {
      const id = sessionModelMatch[1];
      const body = await this._readJsonBody(req);
      const modelId = typeof body.modelId === 'string' ? body.modelId : '';
      const effort = typeof body.effort === 'string' ? body.effort : '';

      if (typeof this.host.setSessionModel === 'function') {
        const result = await this.host.setSessionModel(id, { modelId, effort });
        this._sendJson(res, result && result.ok ? 200 : (result && result.status) || 400, result);
        return;
      }

      const summary = this._findSessionSummary(id);
      if (!summary) {
        this._sendJson(res, 404, { ok: false, error: 'Session not found' });
        return;
      }
      const rawBrand = String(summary.cliBrand || summary.fgCommand || '').toLowerCase();
      const cliBrand =
        rawBrand === 'agy' || rawBrand.startsWith('agy ') || rawBrand === 'antigravity'
          ? 'antigravity'
          : rawBrand.startsWith('claude')
            ? 'claude'
            : rawBrand.startsWith('codex')
              ? 'codex'
              : 'antigravity';
      const catalog = await listCliModels(cliBrand, {
        homeDir: this.host.homeDir || os.homedir(),
      });
      const resolved = resolveModelSwitchCommand({
        cliBrand,
        modelId,
        effort,
        currentModel: summary.modelName || summary.modelId || '',
        catalogModels: catalog.models || [],
      });
      if (!resolved.ok) {
        this._sendJson(res, 400, { ok: false, error: resolved.error });
        return;
      }

      setOptimisticSessionModel(
        [id, summary.sessionId || '', summary.cliPid ? `pid:${summary.cliPid}` : ''].filter(
          Boolean
        ),
        resolved.targetMeta
      );

      const isBusy = Boolean(
        summary.isMidTurn ||
          summary.status === 'running' ||
          summary.phase === 'thinking' ||
          summary.phase === 'tool_running'
      );
      const leadKeys =
        cliBrand === 'antigravity' && !isBusy ? ['Escape', 'ctrl+u'] : ['ctrl+u'];

      const isExt = Boolean(
        summary.isExternal ||
          (this.host.getExternalTerminals &&
            this.host.getExternalTerminals().some((e) => e && e.id === id))
      );

      if (isExt && typeof this.host.sendExternalInput === 'function') {
        await this.host.sendExternalInput(id, {
          text: resolved.command,
          submit: true,
          submitKey: 'Return',
          leadKeys,
        });
        if (resolved.extraCommand) {
          setTimeout(() => {
            this.host.sendExternalInput(id, {
              text: resolved.extraCommand,
              submit: true,
              submitKey: 'Return',
              leadKeys: ['ctrl+u'],
            });
          }, 480);
        }
      } else if (typeof this.host.writeTerminal === 'function') {
        if (cliBrand === 'antigravity' && !isBusy) {
          await this.host.writeTerminal(id, '\x1b');
          await new Promise((r) => setTimeout(r, 75));
        }
        await this.host.writeTerminal(id, `\x15\x1b[200~${resolved.command}\x1b[201~`);
        setTimeout(() => {
          this.host.writeTerminal(id, '\r');
        }, 140);
      }

      this._sendJson(res, 200, {
        ok: true,
        id,
        cliBrand,
        command: resolved.command,
        model: resolved.targetMeta,
      });
      return;
    }

    const sessionAttachMatch = pathname.match(
      /^\/api\/v1\/sessions\/([A-Za-z0-9_-]{2,96})\/attach$/
    );
    if (sessionAttachMatch && method === 'POST') {
      const id = sessionAttachMatch[1];
      const summary = this._findSessionSummary(id);
      if (!summary) {
        this._sendJson(res, 404, { error: 'Session not found' });
        return;
      }
      // Allow up to 36 MiB JSON body for <=25 MiB base64 file/image uploads
      const body = await this._readJsonBody(req, 36 * 1024 * 1024);
      const staged = stageSessionAttachment(summary, {
        fileName: typeof body.fileName === 'string' ? body.fileName : '',
        dataBase64: typeof body.dataBase64 === 'string' ? body.dataBase64 : '',
      });
      if (!staged.ok) {
        this._sendJson(res, staged.status || 400, { error: staged.error || 'Upload failed' });
        return;
      }
      this._sendJson(res, 200, {
        ...staged,
        assetUrl: `/api/v1/sessions/${encodeURIComponent(id)}/asset?path=${encodeURIComponent(
          staged.filePath
        )}`,
      });
      return;
    }

    const sessionRouteMatch = pathname.match(
      /^\/api\/v1\/sessions\/([A-Za-z0-9_-]{2,96})\/(transcript|studio|artifact|asset)$/
    );
    if (sessionRouteMatch && (method === 'GET' || method === 'HEAD')) {
      const id = sessionRouteMatch[1];
      const subRoute = sessionRouteMatch[2] === 'studio' ? 'transcript' : sessionRouteMatch[2];
      const summary = this._findSessionSummary(id);
      if (!summary) {
        this._sendJson(res, 404, { error: 'Session not found' });
        return;
      }

      if (subRoute === 'transcript' && method === 'GET') {
        const full = readFullSessionTranscript(summary);
        this._sendJson(res, 200, {
          ok: true,
          id,
          feed: full ? full.feed : summary.feed || [],
          feedTotalCount: full ? full.feedTotalCount : (summary.feed || []).length,
          hasOlderHistory: false,
          artifacts: full ? full.artifacts : summary.artifacts || [],
        });
        return;
      }

      const requestedPath = reqUrl ? reqUrl.searchParams.get('path') || '' : '';
      const resolved = this._resolveSessionFileWithFallback(summary, requestedPath);
      if (!resolved.ok) {
        this._sendJson(res, resolved.status || 403, { error: resolved.error || 'Forbidden' });
        return;
      }

      if (subRoute === 'asset') {
        this._serveAuthorizedAsset(res, resolved, method === 'HEAD');
        return;
      }

      if (subRoute === 'artifact' && method === 'GET') {
        const assetUrl = `/api/v1/sessions/${encodeURIComponent(id)}/asset?path=${encodeURIComponent(
          resolved.realPath
        )}`;
        if (resolved.kind === 'image' || resolved.kind === 'pdf') {
          this._sendJson(res, 200, {
            ok: true,
            name: resolved.name,
            path: resolved.realPath,
            kind: resolved.kind,
            mimeType: resolved.mimeType,
            size: resolved.size,
            mtimeMs: resolved.mtimeMs,
            assetUrl,
          });
          return;
        }
        const content = fs.readFileSync(resolved.realPath, 'utf8');
        this._sendJson(res, 200, {
          ok: true,
          name: resolved.name,
          path: resolved.realPath,
          kind: resolved.kind,
          mimeType: resolved.mimeType,
          size: resolved.size,
          mtimeMs: resolved.mtimeMs,
          content,
        });
        return;
      }
    }

    if (pathname === '/api/v1/terminals' && method === 'POST') {
      const body = await this._readJsonBody(req);
      if (typeof this.host.spawnOsTerminal === 'function' && body.preferInternalPty !== true) {
        const spawnedExt = await this.host.spawnOsTerminal({
          title: typeof body.title === 'string' ? body.title : '',
          cwd: typeof body.cwd === 'string' ? body.cwd : '',
          initialCommand: typeof body.initialCommand === 'string' ? body.initialCommand : '',
          color: typeof body.color === 'string' ? body.color : 'system',
          note: typeof body.note === 'string' ? body.note : '',
        });
        if (spawnedExt) {
          this._sendJson(res, 201, { ok: true, isExternal: true, terminal: spawnedExt });
          return;
        }
      }
      const created = await this.host.createTerminal({
        title: typeof body.title === 'string' ? body.title : '',
        cwd: typeof body.cwd === 'string' ? body.cwd : '',
        roleOverride: typeof body.roleOverride === 'string' ? body.roleOverride : '',
        initialCommand: typeof body.initialCommand === 'string' ? body.initialCommand : '',
        color: typeof body.color === 'string' ? body.color : 'system',
        note: typeof body.note === 'string' ? body.note : '',
        cols: Number(body.cols) || 90,
        rows: Number(body.rows) || 28,
      });
      this._sendJson(res, 201, { ok: true, isExternal: false, terminal: created });
      return;
    }

    if (pathname === '/api/v1/terminals/ack-all' && method === 'POST') {
      await this.host.acknowledgeAll();
      this._sendJson(res, 200, { ok: true });
      return;
    }

    const termMatch = pathname.match(/^\/api\/v1\/terminals\/([A-Za-z0-9_-]{3,80})(?:\/([a-z-]+))?$/);
    if (termMatch) {
      const id = termMatch[1];
      const subAction = termMatch[2] || '';

      if (!subAction && method === 'GET') {
        const scrollback = this.host.getScrollback(id);
        this._sendJson(res, 200, { id, scrollback });
        return;
      }

      if (!subAction && method === 'PATCH') {
        const body = await this._readJsonBody(req);
        const updated = await this.host.updateTerminalMeta(id, body);
        this._sendJson(res, 200, { ok: true, terminal: updated });
        return;
      }

      if (!subAction && method === 'DELETE') {
        await this.host.killTerminal(id);
        this._sendJson(res, 200, { ok: true });
        return;
      }

      if (subAction === 'ack' && method === 'POST') {
        await this.host.acknowledgeTerminal(id);
        this._sendJson(res, 200, { ok: true });
        return;
      }

      if (subAction === 'signal' && method === 'POST') {
        const body = await this._readJsonBody(req);
        await this.host.signalTerminal(id, typeof body.signal === 'string' ? body.signal : 'SIGINT');
        this._sendJson(res, 200, { ok: true });
        return;
      }

      if (subAction === 'input' && method === 'POST') {
        const body = await this._readJsonBody(req);
        if (typeof body.data === 'string' && body.data.length <= 65536) {
          await this.host.writeTerminal(id, body.data);
        }
        this._sendJson(res, 200, { ok: true });
        return;
      }
    }

    if (pathname === '/api/v1/external/scan' && method === 'POST') {
      const list = await this.host.scanExternal();
      this._sendJson(res, 200, { ok: true, externalTerminals: list });
      return;
    }

    const extFrameMatch = pathname.match(/^\/api\/v1\/external\/([A-Za-z0-9_-]{3,80})\/frame$/);
    if (extFrameMatch && method === 'GET') {
      const id = extFrameMatch[1];
      const dataUrl =
        typeof this.host.captureExternalWindowFrame === 'function'
          ? await this.host.captureExternalWindowFrame(id)
          : null;
      this._sendJson(res, 200, { ok: Boolean(dataUrl), id, dataUrl: dataUrl || '' });
      return;
    }

    const extMatch = pathname.match(/^\/api\/v1\/external\/([A-Za-z0-9_-]{3,80})\/(adopt|input|ack)$/);
    if (extMatch && method === 'POST') {
      const id = extMatch[1];
      const action = extMatch[2];

      if (action === 'adopt') {
        const adopted = await this.host.adoptExternal(id);
        if (!adopted) {
          this._sendJson(res, 404, { error: 'External terminal not found or could not be adopted' });
          return;
        }
        this._sendJson(res, 200, { ok: true, terminal: adopted });
        return;
      }

      if (action === 'input') {
        const body = await this._readJsonBody(req);
        const ok = await this.host.sendExternalInput(id, body);
        this._scheduleBurstFrames(id);
        this._sendJson(res, 200, { ok: Boolean(ok) });
        return;
      }

      if (action === 'ack') {
        await this.host.acknowledgeTerminal(id);
        this._sendJson(res, 200, { ok: true });
        return;
      }
    }

    if (pathname === '/api/v1/quota/refresh' && method === 'POST') {
      const snap = await this.host.refreshQuota();
      this._sendJson(res, 200, { ok: true, quota: snap });
      return;
    }

    this._sendJson(res, 404, { error: 'Unknown API endpoint' });
  }

  // ================= WEBSOCKET STREAMING =================

  _handleUpgrade(req, socket, head) {
    socket.on('error', () => {});
    const clientIp = normalizeRemoteIp(req.socket.remoteAddress);
    if (!isAllowedClientIp(clientIp)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (reqUrl.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    // Verify auth via Cookie (with strict Origin check against CSWSH) or Authorization: Bearer
    const auth = this._authenticateRequest(req, { requireCsrfCheck: true });
    if (!auth.ok) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const conn = acceptWebSocketUpgrade(req, socket, head, {
      meta: { ip: clientIp, subscribedTermId: null, watchedExternalId: null },
    });
    if (!conn) return;
    conn.on('error', () => {});

    this.wsClients.add(conn);
    this._emitStateChange();

    // Send full initial state immediately upon connection
    conn.sendJson({
      type: 'init',
      ...this._buildStateSnapshot(),
    });

    conn.on('message', (raw, isBinary) => {
      if (isBinary) return;
      this._handleWsClientMessage(conn, raw);
    });

    conn.on('close', () => {
      if (this.wsClients.delete(conn)) {
        this._syncExternalFramePolling();
        this._emitStateChange();
      }
    });
  }

  _handleWsClientMessage(conn, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    switch (msg.type) {
      case 'ping':
        conn.sendJson({ type: 'pong', ts: Date.now() });
        break;

      case 'pty:subscribe': {
        const id = typeof msg.id === 'string' ? msg.id : null;
        conn.meta.subscribedTermId = id;
        if (id && msg.replay !== false) {
          const scrollback = this.host.getScrollback(id);
          conn.sendJson({ type: 'pty:scrollback', id, data: scrollback || '' });
        }
        break;
      }

      case 'pty:write': {
        const id = typeof msg.id === 'string' ? msg.id : '';
        const data = typeof msg.data === 'string' ? msg.data : '';
        if (id && data && data.length <= 65536) {
          this.host.writeTerminal(id, data);
        }
        break;
      }

      case 'pty:resize': {
        const id = typeof msg.id === 'string' ? msg.id : '';
        const cols = Math.max(20, Math.min(500, Math.floor(Number(msg.cols) || 80)));
        const rows = Math.max(5, Math.min(250, Math.floor(Number(msg.rows) || 24)));
        if (id) {
          this.host.resizeTerminal(id, cols, rows);
        }
        break;
      }

      case 'pty:signal': {
        const id = typeof msg.id === 'string' ? msg.id : '';
        const sig = typeof msg.signal === 'string' ? msg.signal : 'SIGINT';
        if (id) {
          this.host.signalTerminal(id, sig);
        }
        break;
      }

      case 'external:watch': {
        const id = typeof msg.id === 'string' && msg.id ? msg.id : null;
        conn.meta.watchedExternalId = id;
        this._syncExternalFramePolling();
        if (id) {
          this._pushExternalFrameOnce(id, true);
        }
        break;
      }

      case 'external:input': {
        const id = typeof msg.id === 'string' ? msg.id : '';
        if (id) {
          this.host.sendExternalInput(id, {
            type: msg.inputType || 'text',
            text: typeof msg.text === 'string' ? msg.text : '',
            key: typeof msg.key === 'string' ? msg.key : '',
            submit: msg.submit !== false,
            submitKey: typeof msg.submitKey === 'string' ? msg.submitKey : '',
            imagePaths: Array.isArray(msg.imagePaths) ? msg.imagePaths : [],
            leadChoice: typeof msg.leadChoice === 'string' ? msg.leadChoice : '',
            leadKeys: Array.isArray(msg.leadKeys) ? msg.leadKeys : [],
            repeatCount: Number(msg.repeatCount) || 1,
          });
          this._scheduleBurstFrames(id);
        }
        break;
      }

      case 'terminal:ack': {
        if (typeof msg.id === 'string') {
          this.host.acknowledgeTerminal(msg.id);
        }
        break;
      }

      case 'terminal:focus': {
        if (typeof msg.id === 'string') {
          conn.meta.subscribedTermId = msg.id;
          if (typeof this.host.onRemoteFocus === 'function') {
            this.host.onRemoteFocus(msg.id);
          }
        }
        break;
      }
    }
  }

  // ================= BROADCAST & LIVE WINDOW FRAME STREAMING =================

  _getWatchedExternalIds() {
    const ids = new Set();
    for (const ws of this.wsClients) {
      if (ws.meta && ws.meta.watchedExternalId) {
        ids.add(ws.meta.watchedExternalId);
      }
    }
    return ids;
  }

  _syncExternalFramePolling() {
    if (typeof this.host.captureExternalWindowFrame !== 'function') return;
    const watched = this._getWatchedExternalIds();
    if (watched.size === 0) {
      if (this._extFrameTimer) {
        clearInterval(this._extFrameTimer);
        this._extFrameTimer = null;
      }
      this._lastExtFrameSig.clear();
      return;
    }
    if (!this._extFrameTimer) {
      this._extFrameTimer = setInterval(() => {
        this._tickExternalFrames();
      }, 420);
      this._extFrameTimer.unref?.();
    }
  }

  _scheduleBurstFrames(extId) {
    if (!extId || typeof this.host.captureExternalWindowFrame !== 'function') return;
    setTimeout(() => this._pushExternalFrameOnce(extId, false), 95).unref?.();
    setTimeout(() => this._pushExternalFrameOnce(extId, false), 290).unref?.();
  }

  async _pushExternalFrameOnce(extId, forceSend = false) {
    if (typeof this.host.captureExternalWindowFrame !== 'function') return;
    try {
      const dataUrl = await this.host.captureExternalWindowFrame(extId);
      if (!dataUrl) return;
      const prevSig = this._lastExtFrameSig.get(extId);
      if (!forceSend && prevSig === dataUrl) return;
      this._lastExtFrameSig.set(extId, dataUrl);
      this._broadcast(
        { type: 'external:frame', id: extId, dataUrl },
        (ws) => ws.meta && ws.meta.watchedExternalId === extId
      );
    } catch {
      // ignore transient capture failures
    }
  }

  async _tickExternalFrames() {
    if (this._extFrameInFlight) return;
    this._extFrameInFlight = true;
    try {
      const watched = this._getWatchedExternalIds();
      for (const extId of watched) {
        await this._pushExternalFrameOnce(extId, false);
      }
    } finally {
      this._extFrameInFlight = false;
    }
  }

  _broadcast(payload, filterFn = null) {
    if (this.wsClients.size === 0) return;
    const serialized = JSON.stringify(payload);
    for (const ws of this.wsClients) {
      if (filterFn && !filterFn(ws)) continue;
      ws.sendText(serialized);
    }
  }

  broadcastPtyData(id, data) {
    if (!data || this.wsClients.size === 0) return;
    this._broadcast({ type: 'pty:data', id, data });
  }

  broadcastPtySpawned(info) {
    this._broadcast({ type: 'pty:spawned', ...info });
  }

  broadcastPtyExit(info) {
    this._broadcast({ type: 'pty:exit', ...info });
  }

  broadcastTerminalCreated(terminal) {
    this._broadcast({ type: 'terminals:created', terminal });
  }

  broadcastStatusBatch(terminals) {
    if (!Array.isArray(terminals) || terminals.length === 0) return;
    this._broadcast({ type: 'terminals:status', terminals });
  }

  broadcastExternalSync({ changed = [], removedIds = [] }) {
    if (changed.length === 0 && removedIds.length === 0) return;
    this._broadcast({ type: 'external:sync', changed, removedIds });
  }

  broadcastQuotaUpdate(quota) {
    if (!quota) return;
    this._broadcast({ type: 'quota:update', quota });
  }

  broadcastQuotaAlert(alert, quota = null) {
    if (!alert) return;
    this._broadcast({ type: 'quota:alert', alert, quota });
  }

  broadcastAttentionAlert(alert) {
    if (!alert) return;
    this._broadcast({ type: 'attention:alert', alert });
  }
}

module.exports = {
  TailscaleRemoteServer,
  ScrollbackBuffer,
  DEFAULT_REMOTE_PORT,
  detectTailscaleInfo,
  isAllowedClientIp,
  isTailscaleIpv4,
  safeConstantTimeEqual,
  deriveShortPairingCode,
  matchesAccessTokenOrShortCode,
};
