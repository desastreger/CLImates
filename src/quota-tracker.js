'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FIVE_HOURS_MS = 5 * 3600 * 1000;
const SEVEN_DAYS_MS = 7 * 86400 * 1000;

// Incremental caches keyed by file path -> { sig, mtimeMs, ... }
const agyTranscriptUsageCache = new Map();
const codexQuotaFileCache = new Map();
const claudeUsageFileCache = new Map();

let refreshInFlight = null;

function quoteShellTokenIfNeeded(val) {
  const s = String(val || '').replace(/[\r\n\x00]/g, '');
  if (/^[A-Za-z0-9_./:@=-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, `'\\''`)}'`;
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
  const candidates = [
    process.env.CLIMATES_NODE_BIN,
    path.join(os.homedir(), '.local', 'bin', 'node'),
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
  return 'node';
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
      fs.chmodSync(paths.agyHookScript, 0o700);
    }

    if (!fs.existsSync(paths.agySettingsFile)) {
      return { installed: false, reason: 'no_agy_settings' };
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
      curCmd.includes('termdeck/hooks/agy-statusline.js');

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

function readLatestCodexQuota(codexSessionsDir, nowMs) {
  if (!fs.existsSync(codexSessionsDir)) return null;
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
    return null;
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
      const rl = cached.found.rateLimits;
      const prim = rl.primary || null;
      const resetsAtMs = prim && prim.resets_at ? Number(prim.resets_at) * 1000 : 0;
      const resetPassed = resetsAtMs > 0 && nowMs >= resetsAtMs;
      const usedPct = prim && !resetPassed ? Number(prim.used_percent || 0) : 0;
      const remainingPct = Math.max(0, Math.min(100, Math.round((100 - usedPct) * 10) / 10));
      const creditsBalance =
        rl.credits && rl.credits.balance != null
          ? Math.round(Number(rl.credits.balance) * 10) / 10
          : null;

      return {
        provider: 'codex',
        label: 'Codex',
        planTier: rl.plan_type ? `OpenAI ${String(rl.plan_type).toUpperCase()}` : 'Codex',
        remainingPct,
        usedPct: Math.round(usedPct * 10) / 10,
        resetsAtMs: resetPassed ? 0 : resetsAtMs,
        resetsInSec: !resetPassed && resetsAtMs > nowMs ? Math.round((resetsAtMs - nowMs) / 1000) : 0,
        creditsBalance,
        updatedAtMs: cached.found.tsMs,
      };
    }
  }
  return null;
}

function readRecentClaudeUsage(claudeProjectsDir, nowMs) {
  if (!fs.existsSync(claudeProjectsDir)) return null;
  const sevenDaysAgo = nowMs - SEVEN_DAYS_MS;
  const fiveHoursAgo = nowMs - FIVE_HOURS_MS;
  let turns7d = 0;
  let total7d = 0;
  let total5h = 0;
  let latestMs = 0;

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
    return null;
  }

  if (turns7d === 0) return null;
  return {
    provider: 'claude',
    label: 'Claude Code',
    turns7d,
    tokens5h: total5h,
    tokens7d: total7d,
    updatedAtMs: latestMs,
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

  const codex = readLatestCodexQuota(paths.codexSessionsDir, nowMs);
  const claude = readRecentClaudeUsage(paths.claudeProjectsDir, nowMs);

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
    const pyScript = `
import os, sys, pty, time, json, select, signal, fcntl, termios, struct, re, shlex

hook_script = sys.argv[1]
quota_file = sys.argv[2]
probe_id_file = sys.argv[3]
node_bin = sys.argv[4]

prev_mtime = os.path.getmtime(quota_file) if os.path.exists(quota_file) else 0
saved_conv_id = ""
if os.path.exists(probe_id_file):
    try:
        cand = open(probe_id_file).read().strip()
        if re.match(r"^[0-9a-f-]{36}$", cand, re.I):
            saved_conv_id = cand
    except Exception:
        pass

settings_json = json.dumps({
    "statusLine": {
        "type": "command",
        "command": f"{shlex.quote(node_bin)} {shlex.quote(hook_script)}",
        "enabled": True,
        "stack_with_default": True
    }
})

cmd = ["agy", "--settings", settings_json]
if saved_conv_id:
    cmd.extend(["--conversation", saved_conv_id])

try:
    pid, fd = pty.fork()
except Exception:
    sys.exit(1)

if pid == 0:
    os.environ["TERM"] = "xterm-256color"
    try:
        os.execvp("agy", cmd)
    except Exception:
        os._exit(1)

try:
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 32, 110, 0, 0))
except Exception:
    pass

buf = b""
def pump(max_sec, stop_on_update=False):
    global buf
    end = time.time() + max_sec
    while time.time() < end:
        if stop_on_update and os.path.exists(quota_file):
            try:
                if os.path.getmtime(quota_file) > prev_mtime:
                    d = json.load(open(quota_file))
                    if d.get("planTier") or (end - time.time() < 1.0):
                        return True
            except Exception:
                pass
        r, _, _ = select.select([fd], [], [], 0.1)
        if fd in r:
            try:
                chunk = os.read(fd, 8192)
                if not chunk:
                    break
                buf += chunk
            except OSError:
                break
    return False

pump(2.4, stop_on_update=False)
try:
    os.write(fd, b"/usage\\r")
except OSError:
    pass
pump(3.2, stop_on_update=True)
try:
    os.write(fd, b"\\x1b")
    pump(0.25, False)
    os.write(fd, b"\\x04\\x04")
    pump(0.6, False)
except OSError:
    pass

try:
    os.kill(pid, signal.SIGTERM)
except Exception:
    pass
try:
    os.close(fd)
except Exception:
    pass

text = buf.decode("utf-8", errors="ignore")
m = re.search(r"--conversation[=\\s]+([0-9a-f-]{36})", text, re.I)
if m and not saved_conv_id:
    try:
        os.makedirs(os.path.dirname(probe_id_file), mode=0o700, exist_ok=True)
        fd_out = os.open(probe_id_file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd_out, "w") as out:
            out.write(m.group(1) + "\\n")
    except Exception:
        pass
`;

    const nodeBin = resolveNodeExecutable();
    const child = spawn(
      'python3',
      ['-c', pyScript, paths.agyHookScript, paths.agyQuotaFile, paths.probeConvIdFile, nodeBin],
      {
        stdio: 'ignore',
        env: {
          ...process.env,
          HOME: homeDir,
          PATH: `${path.join(homeDir, '.local', 'bin')}:/usr/local/bin:/usr/bin:/bin:${process.env.PATH || ''}`,
        },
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

module.exports = {
  getPaths,
  ensureAntigravityStatuslineHook,
  computeAllowanceSnapshot,
  refreshAntigravityQuotaLive,
};
