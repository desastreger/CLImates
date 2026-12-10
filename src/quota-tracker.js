'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FIVE_HOURS_MS = 5 * 3600 * 1000;
const TWENTY_FOUR_HOURS_MS = 24 * 3600 * 1000;
const SEVEN_DAYS_MS = 7 * 86400 * 1000;
const HOURLY_QUOTA_PROBE_MS = 60 * 60 * 1000;
const SIGNIFICANT_UNTOUCHED_PCT_DEFAULT = 35;

// Incremental caches keyed by file path -> { sig, mtimeMs, ... }
const agyTranscriptUsageCache = new Map();
const codexQuotaFileCache = new Map();
const claudeUsageFileCache = new Map();

let refreshInFlight = null;
let codexRefreshInFlight = null;
let claudeRefreshInFlight = null;
let allServicesRefreshInFlight = null;

function writeAtomicJsonFile(targetPath, obj) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true, mode: 0o700 });
  const tmpPath = `${targetPath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(obj, null, 2) + '\n', {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tmpPath, targetPath);
}

function quoteShellTokenIfNeeded(val) {
  const s = String(val || '').replace(/[\r\n\x00]/g, '');
  if (/^[A-Za-z0-9_./:@=-]+$/.test(s)) return s;
  if (process.platform === 'win32') {
    return `"${s.replace(/"/g, '\\"')}"`;
  }
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

function buildCrossPlatformCliEnv(homeDir = os.homedir()) {
  const extraDirs = [
    path.join(homeDir, '.local', 'bin'),
    path.join(homeDir, '.cargo', 'bin'),
    ...(process.platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : []),
    ...(process.platform === 'linux' ? ['/usr/local/bin', '/usr/bin', '/bin'] : []),
    ...(process.platform === 'win32' && process.env.APPDATA
      ? [path.join(process.env.APPDATA, 'npm')]
      : []),
  ];
  const env = { ...process.env, HOME: homeDir };
  delete env.ELECTRON_RUN_AS_NODE;
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  const curParts = (env[pathKey] || '').split(path.delimiter).filter(Boolean);
  for (const d of extraDirs.reverse()) {
    if (!curParts.includes(d)) curParts.unshift(d);
  }
  env[pathKey] = curParts.join(path.delimiter);
  return env;
}

function getPaths(homeDir = os.homedir()) {
  const climatesDir =
    homeDir === os.homedir() && process.env.CLIMATES_CONFIG_DIR
      ? process.env.CLIMATES_CONFIG_DIR
      : path.join(homeDir, '.config', 'climates');
  const hooksDir = path.join(climatesDir, 'hooks');
  const telemetryDir = path.join(climatesDir, 'telemetry');
  const sessionsDir = path.join(telemetryDir, 'sessions');
  return {
    homeDir,
    climatesDir,
    hooksDir,
    telemetryDir,
    sessionsDir,
    agyHookScript: path.join(hooksDir, 'agy-statusline.js'),
    agyQuotaFile: path.join(telemetryDir, 'antigravity-quota.json'),
    codexQuotaFile: path.join(telemetryDir, 'codex-quota.json'),
    claudeQuotaFile: path.join(telemetryDir, 'claude-quota.json'),
    quotaAlertsFile: path.join(telemetryDir, 'quota-alerts.json'),
    probeConvIdFile: path.join(telemetryDir, 'probe-conversation-id.txt'),
    agySettingsFile: path.join(homeDir, '.gemini', 'antigravity-cli', 'settings.json'),
    agyBrainDir: path.join(homeDir, '.gemini', 'antigravity-cli', 'brain'),
    codexSessionsDir: path.join(homeDir, '.codex', 'sessions'),
    claudeProjectsDir: path.join(homeDir, '.claude', 'projects'),
  };
}

function buildAgyHookScriptSource(telemetryDir) {
  return `#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const TELEMETRY_DIR = ${JSON.stringify(telemetryDir)};
const SESSIONS_DIR = path.join(TELEMETRY_DIR, 'sessions');
const QUOTA_FILE = path.join(TELEMETRY_DIR, 'antigravity-quota.json');

function writeAtomicJson(targetPath, obj) {
  const tmpPath = targetPath + '.tmp.' + process.pid;
  fs.writeFileSync(tmpPath, JSON.stringify(obj, null, 2) + '\\n', { mode: 0o600 });
  fs.renameSync(tmpPath, targetPath);
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  if (raw.length < 524288) raw += chunk;
});
process.stdin.on('end', () => {
  try {
    if (!raw.trim()) process.exit(0);
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') process.exit(0);

    fs.mkdirSync(SESSIONS_DIR, { recursive: true, mode: 0o700 });
    const now = Date.now();

    if (data.quota && typeof data.quota === 'object' && Object.keys(data.quota).length > 0) {
      let existing = {};
      try {
        existing = JSON.parse(fs.readFileSync(QUOTA_FILE, 'utf8'));
      } catch {
        existing = {};
      }
      writeAtomicJson(QUOTA_FILE, {
        updatedAtMs: now,
        source: 'statusline',
        version: data.version || existing.version || '',
        planTier: data.plan_tier || existing.planTier || '',
        activeModel: data.model || existing.activeModel || null,
        quota: data.quota,
      });
    }

    const convId = data.conversation_id || data.session_id || '';
    if (/^[0-9a-f-]{36}$/i.test(convId)) {
      writeAtomicJson(path.join(SESSIONS_DIR, convId + '.json'), {
        updatedAtMs: now,
        conversationId: convId,
        conversationTitle: data.conversation_title || '',
        cwd: data.cwd || '',
        model: data.model || null,
        contextWindow: data.context_window || null,
        exceeds200kTokens: Boolean(data.exceeds_200k_tokens),
        agentState: data.agent_state || '',
        cycleMode: data.cycle_mode || '',
        toolConfirmationPending: Boolean(data.tool_confirmation_pending),
        pendingInputCount: Number(data.pending_input_count) || 0,
        subagentRunningCount: Array.isArray(data.subagents)
          ? data.subagents.filter((s) => s && s.status === 'running').length
          : 0,
        cost: data.cost || null,
        taskCount: Number(data.task_count) || 0,
      });
    }
  } catch {
    // Always exit cleanly so Antigravity never disables the statusLine hook
  }
  process.exit(0);
});
`;
}

function resolveNodeExecutable() {
  const isElectron = Boolean(process.versions && process.versions.electron);
  if (!isElectron && process.execPath && fs.existsSync(process.execPath)) {
    return process.execPath;
  }
  const winCandidates =
    process.platform === 'win32'
      ? [
          path.join(process.env.ProgramFiles || 'C:\\Program Files', 'nodejs', 'node.exe'),
          path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'nodejs', 'node.exe'),
        ]
      : [];
  const candidates = [
    process.env.CLIMATES_NODE_BIN,
    ...winCandidates,
    path.join(os.homedir(), '.local', 'bin', 'node'),
    '/opt/homebrew/bin/node',
    '/usr/local/bin/node',
    '/usr/bin/node',
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {
      // ignore
    }
  }
  return process.platform === 'win32' ? 'node.exe' : 'node';
}

/**
 * Installs the zero-output `agy-statusline.js` telemetry hook (`stack_with_default: true`)
 * into `~/.gemini/antigravity-cli/settings.json` ONLY if the user does not already have
 * a custom statusLine command configured.
 */
function ensureAntigravityStatuslineHook(homeDir = os.homedir()) {
  const paths = getPaths(homeDir);
  try {
    fs.mkdirSync(paths.climatesDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(paths.hooksDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(paths.telemetryDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(paths.sessionsDir, { recursive: true, mode: 0o700 });

    const scriptContent = buildAgyHookScriptSource(paths.telemetryDir);
    let existingScript = '';
    try {
      existingScript = fs.readFileSync(paths.agyHookScript, 'utf8');
    } catch {
      // write fresh
    }
    if (existingScript !== scriptContent) {
      fs.writeFileSync(paths.agyHookScript, scriptContent, { mode: 0o700 });
      if (process.platform !== 'win32') {
        fs.chmodSync(paths.agyHookScript, 0o700);
      }
    }

    if (!fs.existsSync(paths.agySettingsFile)) {
      return { installed: false, reason: 'no_agy_settings' };
    }

    const tmpRoot = os.tmpdir();
    if (
      homeDir === os.homedir() &&
      paths.climatesDir &&
      (paths.climatesDir === tmpRoot || paths.climatesDir.startsWith(tmpRoot + path.sep))
    ) {
      return { installed: false, reason: 'temp_config_override_skip' };
    }

    const rawSettings = fs.readFileSync(paths.agySettingsFile, 'utf8');
    const settings = JSON.parse(rawSettings);
    const curSl = settings.statusLine;
    const nodeBin = resolveNodeExecutable();
    const desiredCmd = `${quoteShellTokenIfNeeded(nodeBin)} ${quoteShellTokenIfNeeded(
      paths.agyHookScript
    )}`;

    const curCmd = curSl && typeof curSl === 'object' ? String(curSl.command || '').trim() : '';
    const isEmptyOrOurs =
      !curCmd ||
      curCmd.includes('climates/hooks/agy-statusline.js') ||
      curCmd.includes('termdeck/hooks/agy-statusline.js') ||
      /\/hooks\/agy-statusline\.js(?:\s|$|'|")/.test(curCmd);

    if (!isEmptyOrOurs) {
      return { installed: false, reason: 'custom_user_statusline_present', command: curCmd };
    }

    const alreadyConfigured =
      curSl &&
      typeof curSl === 'object' &&
      curSl.type === 'command' &&
      curSl.command === desiredCmd &&
      curSl.enabled !== false &&
      curSl.stack_with_default === true;

    if (!alreadyConfigured) {
      settings.statusLine = {
        type: 'command',
        command: desiredCmd,
        enabled: true,
        stack_with_default: true,
      };
      const tmpSettings = `${paths.agySettingsFile}.climates.tmp.${process.pid}`;
      fs.writeFileSync(tmpSettings, JSON.stringify(settings, null, 2) + '\n', {
        encoding: 'utf8',
        mode: 0o600,
      });
      fs.renameSync(tmpSettings, paths.agySettingsFile);
    }

    return { installed: true, command: desiredCmd };
  } catch (err) {
    return { installed: false, reason: err.message };
  }
}

function classifyModelGroup(modelStr) {
  const m = String(modelStr || '').toLowerCase();
  if (!m) return 'gemini';
  if (m.startsWith('claude') || m.startsWith('gpt') || m.includes('sonnet') || m.includes('opus')) {
    return '3p';
  }
  return 'gemini';
}

function scanAntigravityTranscriptUsage(brainDir, minCutoffMs) {
  const events = [];
  if (!fs.existsSync(brainDir)) return events;

  let convDirs = [];
  try {
    convDirs = fs.readdirSync(brainDir);
  } catch {
    return events;
  }

  const activePaths = new Set();

  for (const convId of convDirs) {
    const txPath = path.join(brainDir, convId, '.system_generated', 'logs', 'transcript.jsonl');
    let st;
    try {
      st = fs.statSync(txPath);
    } catch {
      continue;
    }
    if (!st.isFile() || st.mtimeMs < minCutoffMs) continue;
    activePaths.add(txPath);

    const sig = `${st.mtimeMs}:${st.size}`;
    let cached = agyTranscriptUsageCache.get(txPath);
    if (!cached || cached.sig !== sig) {
      const records = [];
      try {
        const content = fs.readFileSync(txPath, 'utf8');
        for (const line of content.split('\n')) {
          if (!line.includes('"PLANNER_RESPONSE"')) continue;
          try {
            const obj = JSON.parse(line);
            if (obj.type !== 'PLANNER_RESPONSE') continue;
            const tsMs = Date.parse(obj.created_at || '');
            if (!Number.isFinite(tsMs)) continue;
            const inp = Number(obj.input_tokens) || 0;
            const cr = Number(obj.cache_read_tokens) || 0;
            const out = Number(obj.output_tokens) || 0;
            if (inp === 0 && cr === 0 && out === 0) continue;
            records.push({
              tsMs,
              group: classifyModelGroup(obj.model),
              model: obj.model || '',
              inp,
              cr,
              out,
            });
          } catch {
            // ignore malformed line
          }
        }
      } catch {
        // ignore read race
      }
      cached = { sig, mtimeMs: st.mtimeMs, records };
      agyTranscriptUsageCache.set(txPath, cached);
    }

    for (const rec of cached.records) {
      if (rec.tsMs >= minCutoffMs) {
        events.push(rec);
      }
    }
  }

  // Prune stale cache entries occasionally
  if (agyTranscriptUsageCache.size > activePaths.size + 40) {
    for (const key of Array.from(agyTranscriptUsageCache.keys())) {
      if (!activePaths.has(key)) agyTranscriptUsageCache.delete(key);
    }
  }

  return events;
}

function aggregateWindowTokens(events, group, windowStartMs, nowMs) {
  let turns = 0;
  let freshInputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;

  for (const ev of events) {
    if (ev.group !== group) continue;
    if (ev.tsMs >= windowStartMs && ev.tsMs <= nowMs + 60000) {
      turns++;
      freshInputTokens += ev.inp;
      cacheReadTokens += ev.cr;
      outputTokens += ev.out;
    }
  }

  const netTokens = freshInputTokens + outputTokens;
  const totalTokens = freshInputTokens + cacheReadTokens + outputTokens;

  return {
    turns,
    freshInputTokens,
    cacheReadTokens,
    outputTokens,
    netTokens,
    totalTokens,
  };
}

function buildBucketAllowance({
  id,
  label,
  shortLabel,
  group,
  windowDurationMs,
  rawBucket,
  events,
  nowMs,
}) {
  const resetIso = rawBucket && rawBucket.reset_time ? String(rawBucket.reset_time) : '';
  const parsedResetMs = resetIso ? Date.parse(resetIso) : 0;
  const hasActiveReset = Number.isFinite(parsedResetMs) && parsedResetMs > 946684800000; // > year 2000

  let remainingFraction =
    rawBucket && typeof rawBucket.remaining_fraction === 'number'
      ? Math.max(0, Math.min(1, rawBucket.remaining_fraction))
      : 1;

  let windowResetAlreadyPassed = false;
  if (hasActiveReset && nowMs >= parsedResetMs) {
    // Quota reset timestamp already passed since last CLI turn — bucket is back at 100%!
    remainingFraction = 1;
    windowResetAlreadyPassed = true;
  }

  const usedFraction = Math.max(0, Math.min(1, 1 - remainingFraction));
  const remainingPct = Math.round(remainingFraction * 1000) / 10;
  const usedPct = Math.round(usedFraction * 1000) / 10;

  const resetsAtMs = hasActiveReset && !windowResetAlreadyPassed ? parsedResetMs : 0;
  const resetsInSec = resetsAtMs > nowMs ? Math.max(0, Math.round((resetsAtMs - nowMs) / 1000)) : 0;

  const windowStartMs =
    resetsAtMs > 0 ? resetsAtMs - windowDurationMs : nowMs - windowDurationMs;

  const usage = aggregateWindowTokens(events, group, windowStartMs, nowMs);

  let estRemainingTotalTokens = null;
  let estRemainingNetTokens = null;
  let estTotalBudgetTokens = null;
  let estNetBudgetTokens = null;
  let estRemainingTurns = null;

  // Estimate remaining token allowance from observed burn rate when >= 1.5% used in this window
  if (usedFraction >= 0.015 && usage.totalTokens > 0) {
    const ratio = remainingFraction / usedFraction;
    estRemainingTotalTokens = Math.round(usage.totalTokens * ratio);
    estRemainingNetTokens = Math.round(usage.netTokens * ratio);
    estTotalBudgetTokens = usage.totalTokens + estRemainingTotalTokens;
    estNetBudgetTokens = usage.netTokens + estRemainingNetTokens;
    if (usage.turns > 0) {
      estRemainingTurns = Math.round(usage.turns * ratio);
    }
  } else if (remainingFraction === 0) {
    estRemainingTotalTokens = 0;
    estRemainingNetTokens = 0;
    estRemainingTurns = 0;
  }

  let health = 'emerald';
  if (remainingPct <= 10) health = 'rose';
  else if (remainingPct <= 25) health = 'amber';
  else if (remainingPct <= 50) health = 'cyan';

  return {
    id,
    label,
    shortLabel,
    group,
    windowDurationMs,
    remainingFraction,
    usedFraction,
    remainingPct,
    usedPct,
    resetsAtMs,
    resetsAtIso: resetsAtMs ? new Date(resetsAtMs).toISOString() : '',
    resetsInSec,
    windowStartMs,
    windowResetAlreadyPassed,
    health,
    usage,
    estRemainingTotalTokens,
    estRemainingNetTokens,
    estTotalBudgetTokens,
    estNetBudgetTokens,
    estRemainingTurns,
  };
}

function normalizeCodexWindow(winObj, nowMs, fallbackMins = 10080) {
  if (!winObj || typeof winObj !== 'object') return null;
  const rawResets =
    winObj.resetsAt != null
      ? Number(winObj.resetsAt)
      : winObj.resets_at != null
        ? Number(winObj.resets_at)
        : 0;
  const resetsAtMs = rawResets > 1e12 ? rawResets : rawResets > 0 ? rawResets * 1000 : 0;
  const resetPassed = resetsAtMs > 0 && nowMs >= resetsAtMs;
  const rawUsed =
    winObj.usedPercent != null
      ? Number(winObj.usedPercent)
      : winObj.used_percent != null
        ? Number(winObj.used_percent)
        : 0;
  const usedPct =
    !resetPassed && Number.isFinite(rawUsed) ? Math.max(0, Math.min(100, rawUsed)) : 0;
  const remainingPct = Math.max(0, Math.min(100, Math.round((100 - usedPct) * 10) / 10));
  const mins =
    Number(winObj.windowDurationMins || winObj.window_minutes || fallbackMins) || fallbackMins;
  const windowDurationMs = Math.max(60 * 1000, mins * 60 * 1000);
  const label =
    mins <= 360
      ? `${Math.round(mins / 60)}h Window`
      : mins <= 10080
        ? 'Weekly Window'
        : `${Math.round(mins / 1440)}d Window`;
  return {
    label,
    windowDurationMins: mins,
    windowDurationMs,
    remainingPct,
    usedPct: Math.round(usedPct * 10) / 10,
    resetsAtMs: resetPassed ? 0 : resetsAtMs,
    resetsInSec:
      !resetPassed && resetsAtMs > nowMs ? Math.round((resetsAtMs - nowMs) / 1000) : 0,
  };
}

function formatCodexRateLimitsRecord(rl, updatedAtMs, nowMs, source = 'session_log') {
  if (!rl || typeof rl !== 'object') return null;
  const primary = normalizeCodexWindow(rl.primary, nowMs, 10080);
  const secondary = normalizeCodexWindow(rl.secondary, nowMs, 10080);
  const mainWin = primary || secondary;
  if (!mainWin) return null;

  const creditsObj = rl.credits || null;
  const creditsBalance =
    creditsObj && creditsObj.balance != null && Number.isFinite(Number(creditsObj.balance))
      ? Math.round(Number(creditsObj.balance) * 10) / 10
      : null;
  const rawPlan = rl.planType || rl.plan_type || '';

  return {
    provider: 'codex',
    label: 'Codex',
    source,
    planTier: rawPlan ? `OpenAI ${String(rawPlan).toUpperCase()}` : 'Codex',
    windowLabel: mainWin.label,
    windowDurationMs: mainWin.windowDurationMs,
    remainingPct: mainWin.remainingPct,
    usedPct: mainWin.usedPct,
    resetsAtMs: mainWin.resetsAtMs,
    resetsInSec: mainWin.resetsInSec,
    primary,
    secondary,
    creditsBalance,
    updatedAtMs: updatedAtMs || nowMs,
  };
}

function readLatestCodexQuota(codexSessionsDir, nowMs, codexQuotaFile = '') {
  let liveCandidate = null;
  if (codexQuotaFile && fs.existsSync(codexQuotaFile)) {
    try {
      const raw = JSON.parse(fs.readFileSync(codexQuotaFile, 'utf8'));
      if (raw && raw.rateLimits) {
        liveCandidate = formatCodexRateLimitsRecord(
          raw.rateLimits,
          Number(raw.updatedAtMs) || 0,
          nowMs,
          'live_rpc'
        );
      }
    } catch {
      liveCandidate = null;
    }
  }

  let logCandidate = null;
  if (fs.existsSync(codexSessionsDir)) {
    const candidates = [];
    try {
      const years = fs.readdirSync(codexSessionsDir).sort().reverse().slice(0, 2);
      for (const y of years) {
        const yPath = path.join(codexSessionsDir, y);
        if (!fs.statSync(yPath).isDirectory()) continue;
        const months = fs.readdirSync(yPath).sort().reverse().slice(0, 3);
        for (const m of months) {
          const mPath = path.join(yPath, m);
          if (!fs.statSync(mPath).isDirectory()) continue;
          const days = fs.readdirSync(mPath).sort().reverse().slice(0, 6);
          for (const d of days) {
            const dPath = path.join(mPath, d);
            if (!fs.statSync(dPath).isDirectory()) continue;
            for (const f of fs.readdirSync(dPath)) {
              if (!f.endsWith('.jsonl')) continue;
              const full = path.join(dPath, f);
              const st = fs.statSync(full);
              candidates.push({ full, mtimeMs: st.mtimeMs, size: st.size });
            }
            if (candidates.length >= 20) break;
          }
          if (candidates.length >= 20) break;
        }
        if (candidates.length >= 20) break;
      }
    } catch {
      // ignore
    }

    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const item of candidates.slice(0, 12)) {
      const sig = `${item.mtimeMs}:${item.size}`;
      let cached = codexQuotaFileCache.get(item.full);
      if (!cached || cached.sig !== sig) {
        let lastRateLimits = null;
        try {
          const fd = fs.openSync(item.full, 'r');
          const readLen = Math.min(item.size, 131072);
          const buf = Buffer.alloc(readLen);
          fs.readSync(fd, buf, 0, readLen, item.size - readLen);
          fs.closeSync(fd);
          const lines = buf.toString('utf8').split('\n');
          for (let i = lines.length - 1; i >= 0; i--) {
            const ln = lines[i];
            if (!ln.includes('"rate_limits"')) continue;
            try {
              const obj = JSON.parse(ln);
              if (obj.payload && obj.payload.rate_limits) {
                lastRateLimits = {
                  tsMs: Date.parse(obj.timestamp || '') || item.mtimeMs,
                  rateLimits: obj.payload.rate_limits,
                };
                break;
              }
            } catch {
              // continue
            }
          }
        } catch {
          // ignore
        }
        cached = { sig, found: lastRateLimits };
        codexQuotaFileCache.set(item.full, cached);
      }

      if (cached.found && cached.found.rateLimits) {
        logCandidate = formatCodexRateLimitsRecord(
          cached.found.rateLimits,
          cached.found.tsMs,
          nowMs,
          'session_log'
        );
        break;
      }
    }
  }

  if (liveCandidate && logCandidate) {
    return (liveCandidate.updatedAtMs || 0) >= (logCandidate.updatedAtMs || 0)
      ? liveCandidate
      : logCandidate;
  }
  return liveCandidate || logCandidate;
}

function normalizeClaudeBucket(rawWin, label, windowDurationMs, nowMs) {
  if (!rawWin || typeof rawWin !== 'object') return null;
  const rawResets =
    rawWin.resetsAtMs != null
      ? Number(rawWin.resetsAtMs)
      : rawWin.resets_at != null
        ? Number(rawWin.resets_at)
        : 0;
  const resetsAtMs = rawResets > 1e12 ? rawResets : rawResets > 0 ? rawResets * 1000 : 0;
  const resetPassed = resetsAtMs > 0 && nowMs >= resetsAtMs;
  let usedPct = 0;
  if (!resetPassed) {
    if (rawWin.usedPct != null) usedPct = Number(rawWin.usedPct);
    else if (rawWin.used_percentage != null) usedPct = Number(rawWin.used_percentage);
    else if (rawWin.remainingPct != null) usedPct = 100 - Number(rawWin.remainingPct);
  }
  usedPct = Number.isFinite(usedPct) ? Math.max(0, Math.min(100, usedPct)) : 0;
  const remainingPct = Math.max(0, Math.min(100, Math.round((100 - usedPct) * 10) / 10));
  return {
    label,
    windowDurationMs,
    remainingPct,
    usedPct: Math.round(usedPct * 10) / 10,
    resetsAtMs: resetPassed ? 0 : resetsAtMs,
    resetsInSec:
      !resetPassed && resetsAtMs > nowMs ? Math.round((resetsAtMs - nowMs) / 1000) : 0,
  };
}

function readRecentClaudeUsage(claudeProjectsDir, nowMs, claudeQuotaFile = '') {
  let liveClaude = null;
  if (claudeQuotaFile && fs.existsSync(claudeQuotaFile)) {
    try {
      liveClaude = JSON.parse(fs.readFileSync(claudeQuotaFile, 'utf8'));
    } catch {
      liveClaude = null;
    }
  }

  let turns7d = 0;
  let total7d = 0;
  let total5h = 0;
  let latestMs = 0;

  if (fs.existsSync(claudeProjectsDir)) {
    const sevenDaysAgo = nowMs - SEVEN_DAYS_MS;
    const fiveHoursAgo = nowMs - FIVE_HOURS_MS;

    try {
      for (const proj of fs.readdirSync(claudeProjectsDir)) {
        const pDir = path.join(claudeProjectsDir, proj);
        let stDir;
        try {
          stDir = fs.statSync(pDir);
        } catch {
          continue;
        }
        if (!stDir.isDirectory()) continue;

        for (const f of fs.readdirSync(pDir)) {
          if (!f.endsWith('.jsonl')) continue;
          const full = path.join(pDir, f);
          let st;
          try {
            st = fs.statSync(full);
          } catch {
            continue;
          }
          if (st.mtimeMs > latestMs) latestMs = st.mtimeMs;
          if (st.mtimeMs < sevenDaysAgo) continue;

          const sig = `${st.mtimeMs}:${st.size}`;
          let cached = claudeUsageFileCache.get(full);
          if (!cached || cached.sig !== sig) {
            const recs = [];
            try {
              const raw = fs.readFileSync(full, 'utf8');
              for (const ln of raw.split('\n')) {
                if (!ln.includes('"usage"')) continue;
                try {
                  const obj = JSON.parse(ln);
                  const u = obj.message && obj.message.usage;
                  if (!u) continue;
                  const ts = Date.parse(obj.timestamp || '') || st.mtimeMs;
                  const tok =
                    (Number(u.input_tokens) || 0) +
                    (Number(u.cache_creation_input_tokens) || 0) +
                    (Number(u.cache_read_input_tokens) || 0) +
                    (Number(u.output_tokens) || 0);
                  if (tok > 0) recs.push({ ts, tok });
                } catch {
                  // ignore
                }
              }
            } catch {
              // ignore
            }
            cached = { sig, recs };
            claudeUsageFileCache.set(full, cached);
          }

          for (const r of cached.recs) {
            if (r.ts >= sevenDaysAgo) {
              turns7d++;
              total7d += r.tok;
            }
            if (r.ts >= fiveHoursAgo) {
              total5h += r.tok;
            }
          }
        }
      }
    } catch {
      // ignore
    }
  }

  const fiveHourBucket =
    liveClaude && liveClaude.rateLimits
      ? normalizeClaudeBucket(
          liveClaude.rateLimits.five_hour || liveClaude.rateLimits.fiveHour,
          'Claude · 5-Hour Window',
          FIVE_HOURS_MS,
          nowMs
        )
      : null;
  const weeklyBucket =
    liveClaude && liveClaude.rateLimits
      ? normalizeClaudeBucket(
          liveClaude.rateLimits.seven_day || liveClaude.rateLimits.weekly,
          'Claude · Weekly Window',
          SEVEN_DAYS_MS,
          nowMs
        )
      : null;
  const hasLiveQuota = Boolean(fiveHourBucket || weeklyBucket);

  if (turns7d === 0 && !hasLiveQuota) return null;
  return {
    provider: 'claude',
    label: 'Claude Code',
    loggedIn: liveClaude ? Boolean(liveClaude.loggedIn) : turns7d > 0,
    hasLiveQuota,
    planTier: (liveClaude && liveClaude.planTier) || 'Claude Code',
    buckets: hasLiveQuota ? { fiveHour: fiveHourBucket, weekly: weeklyBucket } : null,
    remainingPct: weeklyBucket
      ? weeklyBucket.remainingPct
      : fiveHourBucket
        ? fiveHourBucket.remainingPct
        : null,
    resetsInSec: weeklyBucket
      ? weeklyBucket.resetsInSec
      : fiveHourBucket
        ? fiveHourBucket.resetsInSec
        : 0,
    turns7d,
    tokens5h: total5h,
    tokens7d: total7d,
    updatedAtMs: Math.max(latestMs, (liveClaude && Number(liveClaude.updatedAtMs)) || 0),
  };
}

/**
 * Compute full live plan & token allowance snapshot for CLImates UI & Tray.
 */
function computeAllowanceSnapshot(homeDir = os.homedir(), nowMs = Date.now()) {
  const paths = getPaths(homeDir);
  let rawAgy = null;

  try {
    if (fs.existsSync(paths.agyQuotaFile)) {
      rawAgy = JSON.parse(fs.readFileSync(paths.agyQuotaFile, 'utf8'));
    }
  } catch {
    rawAgy = null;
  }

  // Scan local Antigravity transcripts over the last 8 days (fast mtime:size cached)
  const minCutoffMs = nowMs - 8 * 86400 * 1000;
  const agyEvents = scanAntigravityTranscriptUsage(paths.agyBrainDir, minCutoffMs);

  const qMap = (rawAgy && rawAgy.quota) || {};

  const gemini5h = buildBucketAllowance({
    id: 'gemini-5h',
    label: 'Gemini · 5-Hour Window',
    shortLabel: '5h',
    group: 'gemini',
    windowDurationMs: FIVE_HOURS_MS,
    rawBucket: qMap['gemini-5h'] || null,
    events: agyEvents,
    nowMs,
  });

  const geminiWeekly = buildBucketAllowance({
    id: 'gemini-weekly',
    label: 'Gemini · Weekly Window',
    shortLabel: 'Wk',
    group: 'gemini',
    windowDurationMs: SEVEN_DAYS_MS,
    rawBucket: qMap['gemini-weekly'] || null,
    events: agyEvents,
    nowMs,
  });

  const partner5h = buildBucketAllowance({
    id: '3p-5h',
    label: 'Partner (Claude / GPT) · 5h',
    shortLabel: '3P 5h',
    group: '3p',
    windowDurationMs: FIVE_HOURS_MS,
    rawBucket: qMap['3p-5h'] || null,
    events: agyEvents,
    nowMs,
  });

  const partnerWeekly = buildBucketAllowance({
    id: '3p-weekly',
    label: 'Partner (Claude / GPT) · Weekly',
    shortLabel: '3P Wk',
    group: '3p',
    windowDurationMs: SEVEN_DAYS_MS,
    rawBucket: qMap['3p-weekly'] || null,
    events: agyEvents,
    nowMs,
  });

  const hasLiveQuota = Boolean(rawAgy && rawAgy.quota && Object.keys(rawAgy.quota).length > 0);
  const bottleneck =
    gemini5h.remainingPct <= geminiWeekly.remainingPct ? gemini5h : geminiWeekly;

  const codex = readLatestCodexQuota(paths.codexSessionsDir, nowMs, paths.codexQuotaFile);
  const claude = readRecentClaudeUsage(paths.claudeProjectsDir, nowMs, paths.claudeQuotaFile);
  const alertsState = loadQuotaAlertsState(paths.quotaAlertsFile);

  const activeServices = [];
  if (hasLiveQuota) activeServices.push('antigravity');
  if (codex) activeServices.push('codex');
  if (claude && (claude.hasLiveQuota || claude.loggedIn || claude.turns7d > 0)) {
    activeServices.push('claude');
  }

  const lastProbeAtMs = Number(alertsState.lastHourlyProbeAtMs) || (rawAgy ? rawAgy.updatedAtMs || 0 : 0);
  const recentAlerts = Array.isArray(alertsState.history)
    ? alertsState.history
        .filter((a) => a && nowMs - (Number(a.createdAtMs) || 0) <= 36 * 3600 * 1000)
        .slice(0, 6)
    : [];

  return {
    computedAtMs: nowMs,
    hasLiveQuota,
    updatedAtMs: rawAgy ? rawAgy.updatedAtMs || 0 : 0,
    source: rawAgy ? rawAgy.source || 'statusline' : 'transcripts_only',
    planTier: (rawAgy && rawAgy.planTier) || (hasLiveQuota ? 'Antigravity Plan' : 'Antigravity'),
    cliVersion: (rawAgy && rawAgy.version) || '',
    activeModel: (rawAgy && rawAgy.activeModel) || null,
    bottleneckBucketId: bottleneck.id,
    overallHealth: bottleneck.health,
    buckets: {
      gemini5h,
      geminiWeekly,
      partner5h,
      partnerWeekly,
    },
    codex,
    claude,
    hourlyProbe: {
      intervalMs: HOURLY_QUOTA_PROBE_MS,
      lastProbeAtMs,
      nextProbeAtMs: lastProbeAtMs > 0 ? lastProbeAtMs + HOURLY_QUOTA_PROBE_MS : nowMs + HOURLY_QUOTA_PROBE_MS,
      activeServices,
    },
    recentAlerts,
  };
}

/**
 * Triggers a zero-token live backend quota refresh using `agy` in a short-lived PTY
 * via `/usage` + documented `--settings` statusLine hook, reusing a single probe
 * conversation ID so zero clutter conversations accumulate.
 */
function refreshAntigravityQuotaLive(homeDir = os.homedir()) {
  if (refreshInFlight) return refreshInFlight;

  const paths = getPaths(homeDir);
  ensureAntigravityStatuslineHook(homeDir);

  refreshInFlight = new Promise((resolve) => {
    const nodePtyModuleDir = path.join(__dirname, '..', 'node_modules', 'node-pty');
    const nodeScript = `
const fs = require('fs');
const path = require('path');
let pty;
try { pty = require(${JSON.stringify(nodePtyModuleDir)}); } catch { process.exit(1); }

const [hookScript, quotaFile, probeIdFile, nodeBin] = process.argv.slice(1);
const prevMtime = fs.existsSync(quotaFile) ? fs.statSync(quotaFile).mtimeMs : 0;
let savedConvId = '';
if (fs.existsSync(probeIdFile)) {
  try {
    const cand = fs.readFileSync(probeIdFile, 'utf8').trim();
    if (/^[0-9a-f-]{36}$/i.test(cand)) savedConvId = cand;
  } catch {}
}

const quoteTok = (s) => process.platform === 'win32' ? '"' + String(s).replace(/"/g, '\\\\"') + '"' : "'" + String(s).replace(/'/g, "'\\\\''") + "'";
const settingsJson = JSON.stringify({
  statusLine: {
    type: 'command',
    command: quoteTok(nodeBin) + ' ' + quoteTok(hookScript),
    enabled: true,
    stack_with_default: true
  }
});

const agyBin = process.platform === 'win32' ? 'agy.cmd' : 'agy';
const args = ['--settings', settingsJson];
if (savedConvId) args.push('--conversation', savedConvId);

let term;
try {
  term = pty.spawn(agyBin, args, {
    name: 'xterm-256color',
    cols: 110,
    rows: 32,
    cwd: process.env.HOME || process.cwd(),
    env: { ...process.env, TERM: 'xterm-256color' }
  });
} catch {
  process.exit(1);
}

let buf = '';
let finished = false;
const finish = () => {
  if (finished) return;
  finished = true;
  const m = buf.match(/--conversation[=\\s]+([0-9a-f-]{36})/i);
  if (m && !savedConvId) {
    try {
      fs.mkdirSync(path.dirname(probeIdFile), { recursive: true, mode: 0o700 });
      fs.writeFileSync(probeIdFile, m[1] + '\\n', { mode: 0o600 });
    } catch {}
  }
  try { term.kill(); } catch {}
  setTimeout(() => process.exit(0), 60);
};

term.onData((chunk) => {
  if (buf.length < 262144) buf += chunk;
});
term.onExit(() => finish());

setTimeout(() => {
  try { term.write('/usage\\r'); } catch {}
}, 2200);

const poll = setInterval(() => {
  if (fs.existsSync(quotaFile)) {
    try {
      if (fs.statSync(quotaFile).mtimeMs > prevMtime) {
        const d = JSON.parse(fs.readFileSync(quotaFile, 'utf8'));
        if (d && d.planTier) {
          clearInterval(poll);
          try { term.write('\\x1b\\x04\\x04'); } catch {}
          setTimeout(finish, 300);
        }
      }
    } catch {}
  }
}, 140);

setTimeout(() => {
  clearInterval(poll);
  finish();
}, 6800);
`;

    const nodeBin = resolveNodeExecutable();
    const child = spawn(
      nodeBin,
      ['-e', nodeScript, paths.agyHookScript, paths.agyQuotaFile, paths.probeConvIdFile, nodeBin],
      {
        stdio: 'ignore',
        windowsHide: true,
        env: buildCrossPlatformCliEnv(homeDir),
      }
    );

    const killTimer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    }, 8500);

    child.on('close', () => {
      clearTimeout(killTimer);
      refreshInFlight = null;
      resolve(computeAllowanceSnapshot(homeDir));
    });

    child.on('error', () => {
      clearTimeout(killTimer);
      refreshInFlight = null;
      resolve(computeAllowanceSnapshot(homeDir));
    });
  });

  return refreshInFlight;
}

function loadQuotaAlertsState(quotaAlertsFile) {
  try {
    if (quotaAlertsFile && fs.existsSync(quotaAlertsFile)) {
      const parsed = JSON.parse(fs.readFileSync(quotaAlertsFile, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        return {
          lastHourlyProbeAtMs: Number(parsed.lastHourlyProbeAtMs) || 0,
          buckets: parsed.buckets && typeof parsed.buckets === 'object' ? parsed.buckets : {},
          sentKeys: parsed.sentKeys && typeof parsed.sentKeys === 'object' ? parsed.sentKeys : {},
          history: Array.isArray(parsed.history) ? parsed.history : [],
        };
      }
    }
  } catch {
    // ignore corrupt state
  }
  return {
    lastHourlyProbeAtMs: 0,
    buckets: {},
    sentKeys: {},
    history: [],
  };
}

function formatCompactTokensShort(n) {
  const num = Number(n) || 0;
  if (num >= 1e9) return `${(num / 1e9).toFixed(1)}B`;
  if (num >= 1e6) return `${(num / 1e6).toFixed(1)}M`;
  if (num >= 1e3) return `${Math.round(num / 1e3)}k`;
  return String(Math.round(num));
}

function formatDurationShort(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${Math.max(1, m)}m`;
}

/**
 * Normalize all active service quota windows into a flat list for alert evaluation.
 */
function collectServiceQuotaWindows(snapshot) {
  const list = [];
  if (!snapshot || typeof snapshot !== 'object') return list;

  if (snapshot.hasLiveQuota && snapshot.buckets) {
    const agyTier = snapshot.planTier || 'Antigravity';
    const bList = [
      snapshot.buckets.gemini5h,
      snapshot.buckets.geminiWeekly,
      snapshot.buckets.partner5h,
      snapshot.buckets.partnerWeekly,
    ].filter(Boolean);
    for (const b of bList) {
      list.push({
        key: `antigravity:${b.id}`,
        service: 'Antigravity',
        planTier: agyTier,
        bucketId: b.id,
        label: b.label,
        windowDurationMs: Number(b.windowDurationMs) || FIVE_HOURS_MS,
        remainingPct: Number(b.remainingPct ?? 100),
        usedPct: Number(b.usedPct ?? 0),
        resetsAtMs: Number(b.resetsAtMs) || 0,
        resetsInSec: Number(b.resetsInSec) || 0,
        estRemainingTokens:
          b.estRemainingTotalTokens != null ? Number(b.estRemainingTotalTokens) : null,
      });
    }
  }

  if (snapshot.codex && typeof snapshot.codex === 'object') {
    const cx = snapshot.codex;
    const p = cx.primary || {
      label: cx.windowLabel || 'Primary Window',
      windowDurationMs: Number(cx.windowDurationMs) || SEVEN_DAYS_MS,
      remainingPct: cx.remainingPct,
      usedPct: cx.usedPct,
      resetsAtMs: cx.resetsAtMs,
      resetsInSec: cx.resetsInSec,
    };
    if (p && p.remainingPct != null) {
      list.push({
        key: 'codex:primary',
        service: 'OpenAI Codex',
        planTier: cx.planTier || 'Codex',
        bucketId: 'primary',
        label: `Codex · ${p.label || 'Primary Window'}`,
        windowDurationMs: Number(p.windowDurationMs) || SEVEN_DAYS_MS,
        remainingPct: Number(p.remainingPct),
        usedPct: Number(p.usedPct ?? Math.max(0, 100 - Number(p.remainingPct))),
        resetsAtMs: Number(p.resetsAtMs) || 0,
        resetsInSec: Number(p.resetsInSec) || 0,
        estRemainingTokens: null,
      });
    }
    if (cx.secondary && cx.secondary.remainingPct != null) {
      const s = cx.secondary;
      list.push({
        key: 'codex:secondary',
        service: 'OpenAI Codex',
        planTier: cx.planTier || 'Codex',
        bucketId: 'secondary',
        label: `Codex · ${s.label || 'Secondary Window'}`,
        windowDurationMs: Number(s.windowDurationMs) || SEVEN_DAYS_MS,
        remainingPct: Number(s.remainingPct),
        usedPct: Number(s.usedPct ?? Math.max(0, 100 - Number(s.remainingPct))),
        resetsAtMs: Number(s.resetsAtMs) || 0,
        resetsInSec: Number(s.resetsInSec) || 0,
        estRemainingTokens: null,
      });
    }
  }

  if (snapshot.claude && snapshot.claude.hasLiveQuota && snapshot.claude.buckets) {
    const cl = snapshot.claude;
    for (const [bKey, bObj] of [
      ['5h', cl.buckets.fiveHour],
      ['weekly', cl.buckets.weekly],
    ]) {
      if (!bObj || bObj.remainingPct == null) continue;
      list.push({
        key: `claude:${bKey}`,
        service: 'Claude Code',
        planTier: cl.planTier || 'Claude Code',
        bucketId: bKey,
        label: bObj.label || `Claude · ${bKey}`,
        windowDurationMs: Number(bObj.windowDurationMs) || FIVE_HOURS_MS,
        remainingPct: Number(bObj.remainingPct),
        usedPct: Number(bObj.usedPct ?? Math.max(0, 100 - Number(bObj.remainingPct))),
        resetsAtMs: Number(bObj.resetsAtMs) || 0,
        resetsInSec: Number(bObj.resetsInSec) || 0,
        estRemainingTokens: null,
      });
    }
  }

  return list;
}

/**
 * Pure quota alert evaluator across all active services:
 *  1) Limit Reset (`limit_reset`): fires once when a previously used bucket resets.
 *  2) Reset <= 24h With Significant Untouched Tokens (`expiring_unused`): fires once per reset cycle
 *     when a >=24h quota window enters its final 24 hours with >= significantRemainingPct untouched.
 */
function evaluateQuotaAlerts(
  prevState,
  snapshot,
  nowMs = Date.now(),
  { significantRemainingPct = SIGNIFICANT_UNTOUCHED_PCT_DEFAULT } = {}
) {
  const base = prevState && typeof prevState === 'object' ? prevState : {};
  const prevBuckets = base.buckets && typeof base.buckets === 'object' ? base.buckets : {};
  const prevSent = base.sentKeys && typeof base.sentKeys === 'object' ? base.sentKeys : {};
  const prevHistory = Array.isArray(base.history) ? base.history : [];

  const nextBuckets = { ...prevBuckets };
  const nextSent = {};
  const pruneCutoff = nowMs - 14 * 86400 * 1000;
  for (const [k, ts] of Object.entries(prevSent)) {
    if (Number(ts) >= pruneCutoff) {
      nextSent[k] = Number(ts);
    }
  }

  const triggeredAlerts = [];
  const windows = collectServiceQuotaWindows(snapshot);

  for (const win of windows) {
    const prev = prevBuckets[win.key] || null;
    // Normalize reset cycle timestamp to 10-minute bucket so +-seconds jitter never duplicates alerts
    const cycleKey =
      win.resetsAtMs > 0 ? String(Math.round(win.resetsAtMs / (10 * 60 * 1000))) : 'idle';
    const hasUsageNow = win.usedPct >= 5 || win.remainingPct <= 95;

    let didReset = false;
    if (prev && prev.hadUsageInCycle) {
      const prevResetPassed =
        prev.resetsAtMs > 0 &&
        nowMs >= prev.resetsAtMs - 60 * 1000 &&
        (win.resetsAtMs === 0 ||
          win.resetsAtMs > prev.resetsAtMs + 5 * 60 * 1000 ||
          win.remainingPct >= prev.remainingPct + 8 ||
          win.remainingPct >= 97);
      const jumpedBackUp = win.remainingPct >= (Number(prev.remainingPct) || 0) + 15;
      if (prevResetPassed || jumpedBackUp) {
        didReset = true;
        const resetDedupeKey = `reset:${win.key}:${
          prev.cycleKey && prev.cycleKey !== 'idle'
            ? prev.cycleKey
            : Math.floor(nowMs / (3600 * 1000))
        }`;
        if (!nextSent[resetDedupeKey]) {
          nextSent[resetDedupeKey] = nowMs;
          const tokHint =
            win.estRemainingTokens != null && win.estRemainingTokens > 0
              ? ` (~${formatCompactTokensShort(win.estRemainingTokens)} tokens)`
              : '';
          triggeredAlerts.push({
            id: resetDedupeKey,
            kind: 'limit_reset',
            service: win.service,
            bucketKey: win.key,
            bucketId: win.bucketId,
            label: win.label,
            title: `${win.service} · Token Limit Reset`,
            body: `${win.label} replenished to ${Math.round(win.remainingPct)}%${tokHint} (was ${Math.round(
              Number(prev.remainingPct) || 0
            )}%).`,
            remainingPct: win.remainingPct,
            estRemainingTokens: win.estRemainingTokens,
            resetsAtMs: win.resetsAtMs,
            resetsInSec: win.resetsInSec,
            createdAtMs: nowMs,
          });
        }
      }
    }

    // Condition 2: Limit will reset within 24 hours AND a significant share of tokens remains untouched
    const isMultiDayWindow = win.windowDurationMs >= TWENTY_FOUR_HOURS_MS;
    if (
      isMultiDayWindow &&
      win.resetsAtMs > nowMs &&
      win.resetsInSec > 0 &&
      win.resetsInSec <= 86400 &&
      win.remainingPct >= significantRemainingPct
    ) {
      const expDedupeKey = `expiring24h:${win.key}:${cycleKey}`;
      if (!nextSent[expDedupeKey]) {
        nextSent[expDedupeKey] = nowMs;
        const tokHint =
          win.estRemainingTokens != null && win.estRemainingTokens > 0
            ? ` (~${formatCompactTokensShort(win.estRemainingTokens)} tokens)`
            : '';
        triggeredAlerts.push({
          id: expDedupeKey,
          kind: 'expiring_unused',
          service: win.service,
          bucketKey: win.key,
          bucketId: win.bucketId,
          label: win.label,
          title: `${win.service} · Unused Quota Resets Soon`,
          body: `${win.label} resets in ${formatDurationShort(
            win.resetsInSec
          )} with ${win.remainingPct}% untouched${tokHint}.`,
          remainingPct: win.remainingPct,
          estRemainingTokens: win.estRemainingTokens,
          resetsAtMs: win.resetsAtMs,
          resetsInSec: win.resetsInSec,
          createdAtMs: nowMs,
        });
      }
    }

    const sameCycle = Boolean(
      prev && !didReset && prev.cycleKey === cycleKey && cycleKey !== 'idle'
    );
    nextBuckets[win.key] = {
      service: win.service,
      label: win.label,
      remainingPct: win.remainingPct,
      usedPct: win.usedPct,
      resetsAtMs: win.resetsAtMs,
      cycleKey,
      hadUsageInCycle: sameCycle ? Boolean(prev.hadUsageInCycle || hasUsageNow) : hasUsageNow,
      updatedAtMs: nowMs,
    };
  }

  const nextHistory = [...triggeredAlerts, ...prevHistory].slice(0, 25);
  return {
    nextState: {
      lastHourlyProbeAtMs: Number(base.lastHourlyProbeAtMs) || 0,
      buckets: nextBuckets,
      sentKeys: nextSent,
      history: nextHistory,
    },
    triggeredAlerts,
  };
}

function evaluateAndPersistQuotaAlerts(homeDir = os.homedir(), snapshot = null, nowMs = Date.now(), opts = {}) {
  const paths = getPaths(homeDir);
  const snap = snapshot || computeAllowanceSnapshot(homeDir, nowMs);
  const prevState = loadQuotaAlertsState(paths.quotaAlertsFile);
  if (opts.markHourlyProbe) {
    prevState.lastHourlyProbeAtMs = nowMs;
  }
  const { nextState, triggeredAlerts } = evaluateQuotaAlerts(prevState, snap, nowMs, opts);
  if (opts.markHourlyProbe) {
    nextState.lastHourlyProbeAtMs = nowMs;
  }
  try {
    writeAtomicJsonFile(paths.quotaAlertsFile, nextState);
  } catch {
    // ignore write failures in read-only environments
  }
  return { state: nextState, triggeredAlerts };
}

/**
 * Zero-token live OpenAI Codex rate-limit probe via `codex app-server` stdio JSON-RPC (`account/rateLimits/read`).
 */
function refreshCodexQuotaLive(homeDir = os.homedir()) {
  if (codexRefreshInFlight) return codexRefreshInFlight;
  const paths = getPaths(homeDir);

  codexRefreshInFlight = new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      codexRefreshInFlight = null;
      resolve(val);
    };

    let child;
    try {
      const codexBin = process.platform === 'win32' ? 'codex.cmd' : 'codex';
      child = spawn(codexBin, ['app-server'], {
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
        shell: process.platform === 'win32',
        env: buildCrossPlatformCliEnv(homeDir),
      });
    } catch {
      finish(null);
      return;
    }

    let stdoutBuf = '';
    const killTimer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      finish(null);
    }, 4500);

    child.on('error', () => {
      clearTimeout(killTimer);
      finish(null);
    });

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk;
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop();
      for (const ln of lines) {
        if (!ln.trim()) continue;
        try {
          const msg = JSON.parse(ln);
          if (msg && msg.id === 2 && msg.result && msg.result.rateLimits) {
            clearTimeout(killTimer);
            const record = {
              updatedAtMs: Date.now(),
              source: 'codex_app_server',
              ordinaryUsageAllowed: Boolean(msg.result.ordinaryUsageAllowed),
              rateLimits: msg.result.rateLimits,
            };
            try {
              writeAtomicJsonFile(paths.codexQuotaFile, record);
            } catch {
              // ignore
            }
            try {
              child.kill('SIGTERM');
            } catch {
              // ignore
            }
            finish(record);
            return;
          }
        } catch {
          // ignore
        }
      }
    });

    child.on('close', () => {
      clearTimeout(killTimer);
      finish(null);
    });

    try {
      child.stdin.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { clientInfo: { name: 'climates', version: '1.0.0' } },
        }) + '\n'
      );
      child.stdin.write(
        JSON.stringify({ jsonrpc: '2.0', method: 'initialized', params: {} }) + '\n'
      );
      child.stdin.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'account/rateLimits/read',
          params: {},
        }) + '\n'
      );
    } catch {
      clearTimeout(killTimer);
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      finish(null);
    }
  });

  return codexRefreshInFlight;
}

/**
 * Zero-token live Claude Code auth & subscription rate-limit probe.
 * Checks `claude auth status` first (50ms); only opens a short-lived statusLine PTY if signed in.
 */
function refreshClaudeQuotaLive(homeDir = os.homedir()) {
  if (claudeRefreshInFlight) return claudeRefreshInFlight;
  const paths = getPaths(homeDir);

  claudeRefreshInFlight = new Promise((resolve) => {
    const env = buildCrossPlatformCliEnv(homeDir);
    const claudeBin = process.platform === 'win32' ? 'claude.cmd' : 'claude';

    let authChild;
    try {
      authChild = spawn(claudeBin, ['auth', 'status'], {
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
        shell: process.platform === 'win32',
        env,
      });
    } catch {
      claudeRefreshInFlight = null;
      resolve(null);
      return;
    }

    let authOut = '';
    const authTimer = setTimeout(() => {
      try {
        authChild.kill('SIGTERM');
      } catch {
        // ignore
      }
    }, 2500);

    authChild.stdout.setEncoding('utf8');
    authChild.stdout.on('data', (c) => {
      if (authOut.length < 16384) authOut += c;
    });

    authChild.on('error', () => {
      clearTimeout(authTimer);
      claudeRefreshInFlight = null;
      resolve(null);
    });

    authChild.on('close', () => {
      clearTimeout(authTimer);
      let authJson = null;
      const braceStart = authOut.indexOf('{');
      const braceEnd = authOut.lastIndexOf('}');
      if (braceStart !== -1 && braceEnd > braceStart) {
        try {
          authJson = JSON.parse(authOut.slice(braceStart, braceEnd + 1));
        } catch {
          authJson = null;
        }
      }

      if (!authJson || !authJson.loggedIn) {
        const record = {
          updatedAtMs: Date.now(),
          loggedIn: false,
          authMethod: (authJson && authJson.authMethod) || 'none',
          rateLimits: null,
        };
        try {
          writeAtomicJsonFile(paths.claudeQuotaFile, record);
        } catch {
          // ignore
        }
        claudeRefreshInFlight = null;
        resolve(record);
        return;
      }

      // Signed in: capture statusLine rate_limits via short-lived cross-platform node-pty without sending any LLM message
      const statusDumpFile = path.join(paths.telemetryDir, 'claude-statusline-raw.json');
      const dumpWriterScript = path.join(paths.hooksDir, 'claude-statusline-dump.js');
      try {
        fs.writeFileSync(
          dumpWriterScript,
          `const fs=require('fs');let s='';process.stdin.on('data',c=>s+=c);process.stdin.on('end',()=>{try{fs.writeFileSync(${JSON.stringify(
            statusDumpFile
          )},s,{mode:0o600});}catch{}process.exit(0);});\n`,
          { mode: 0o700 }
        );
      } catch {
        // ignore
      }
      const nodeBin = resolveNodeExecutable();
      const nodePtyModuleDir = path.join(__dirname, '..', 'node_modules', 'node-pty');
      const nodeProbe = `
const fs = require('fs');
const path = require('path');
let pty;
try { pty = require(${JSON.stringify(nodePtyModuleDir)}); } catch { process.exit(1); }
const [dumpFile, homeDir, nodeBin, dumpScript] = process.argv.slice(1);
try { if (fs.existsSync(dumpFile)) fs.unlinkSync(dumpFile); } catch {}
let trustedDir = homeDir;
const cjPath = path.join(homeDir, '.claude.json');
if (fs.existsSync(cjPath)) {
  try {
    const cj = JSON.parse(fs.readFileSync(cjPath, 'utf8'));
    for (const [p, meta] of Object.entries(cj.projects || {})) {
      if (meta && meta.hasTrustDialogAccepted && fs.existsSync(p)) { trustedDir = p; break; }
    }
  } catch {}
}
const quoteTok = (s) => process.platform === 'win32' ? '"' + String(s).replace(/"/g, '\\\\"') + '"' : "'" + String(s).replace(/'/g, "'\\\\''") + "'";
const settings = JSON.stringify({ statusLine: { type: 'command', command: quoteTok(nodeBin) + ' ' + quoteTok(dumpScript) } });
const bin = process.platform === 'win32' ? 'claude.cmd' : 'claude';
let term;
try {
  term = pty.spawn(bin, ['--settings', settings], { name: 'xterm-256color', cols: 110, rows: 32, cwd: trustedDir, env: process.env });
} catch { process.exit(1); }
const finish = () => {
  try { term.kill(); } catch {}
  if (fs.existsSync(dumpFile)) {
    try {
      const d = JSON.parse(fs.readFileSync(dumpFile, 'utf8'));
      if (d && d.transcript_path && fs.existsSync(d.transcript_path) && fs.statSync(d.transcript_path).size === 0) {
        fs.unlinkSync(d.transcript_path);
      }
    } catch {}
  }
  setTimeout(() => process.exit(0), 50);
};
const poll = setInterval(() => {
  if (fs.existsSync(dumpFile) && fs.statSync(dumpFile).size > 20) {
    clearInterval(poll);
    finish();
  }
}, 120);
setTimeout(() => { clearInterval(poll); finish(); }, 4000);
`;
      const pChild = spawn(
        nodeBin,
        ['-e', nodeProbe, statusDumpFile, homeDir, nodeBin, dumpWriterScript],
        {
          stdio: 'ignore',
          windowsHide: true,
          env,
        }
      );
      const pTimer = setTimeout(() => {
        try {
          pChild.kill('SIGTERM');
        } catch {
          // ignore
        }
      }, 5500);
      pChild.on('close', () => {
        clearTimeout(pTimer);
        let rawSl = null;
        try {
          if (fs.existsSync(statusDumpFile)) {
            rawSl = JSON.parse(fs.readFileSync(statusDumpFile, 'utf8'));
            if (
              rawSl &&
              rawSl.transcript_path &&
              fs.existsSync(rawSl.transcript_path) &&
              fs.statSync(rawSl.transcript_path).size === 0
            ) {
              fs.unlinkSync(rawSl.transcript_path);
            }
          }
        } catch {
          rawSl = null;
        }
        const record = {
          updatedAtMs: Date.now(),
          loggedIn: true,
          authMethod: authJson.authMethod || 'oauth',
          planTier: authJson.subscriptionType
            ? `Claude ${String(authJson.subscriptionType).toUpperCase()}`
            : 'Claude Code',
          rateLimits: (rawSl && rawSl.rate_limits) || null,
        };
        try {
          writeAtomicJsonFile(paths.claudeQuotaFile, record);
        } catch {
          // ignore
        }
        claudeRefreshInFlight = null;
        resolve(record);
      });
      pChild.on('error', () => {
        clearTimeout(pTimer);
        claudeRefreshInFlight = null;
        resolve(null);
      });
    });
  });

  return claudeRefreshInFlight;
}

/**
 * Probes all active/installed CLI services (Antigravity, OpenAI Codex, Claude Code) in parallel,
 * records the hourly probe timestamp, evaluates reset & <24h unused-allowance notifications,
 * and returns `{ snapshot, newAlerts }`.
 */
function refreshAllServicesQuotaLive(homeDir = os.homedir(), opts = {}) {
  if (allServicesRefreshInFlight) return allServicesRefreshInFlight;

  allServicesRefreshInFlight = (async () => {
    try {
      await Promise.allSettled([
        refreshAntigravityQuotaLive(homeDir),
        refreshCodexQuotaLive(homeDir),
        refreshClaudeQuotaLive(homeDir),
      ]);
      const nowMs = Date.now();
      const rawSnap = computeAllowanceSnapshot(homeDir, nowMs);
      const { triggeredAlerts } = evaluateAndPersistQuotaAlerts(homeDir, rawSnap, nowMs, {
        ...opts,
        markHourlyProbe: true,
      });
      const snapshot = computeAllowanceSnapshot(homeDir, Date.now());
      return { snapshot, newAlerts: triggeredAlerts };
    } finally {
      allServicesRefreshInFlight = null;
    }
  })();

  return allServicesRefreshInFlight;
}

module.exports = {
  HOURLY_QUOTA_PROBE_MS,
  SIGNIFICANT_UNTOUCHED_PCT_DEFAULT,
  getPaths,
  ensureAntigravityStatuslineHook,
  computeAllowanceSnapshot,
  collectServiceQuotaWindows,
  evaluateQuotaAlerts,
  evaluateAndPersistQuotaAlerts,
  refreshAntigravityQuotaLive,
  refreshCodexQuotaLive,
  refreshClaudeQuotaLive,
  refreshAllServicesQuotaLive,
};
