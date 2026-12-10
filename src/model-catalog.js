'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildCrossPlatformCliEnv } = require('./quota-tracker');

const MODEL_CACHE_TTL_MS = 15 * 60 * 1000;
const SESSION_MODEL_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const SAFE_MODEL_SLUG_RE = /^[A-Za-z0-9._:/-]{1,120}$/;
const SAFE_EFFORT_LEVELS = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
const EFFORT_ORDER = {
  none: 0,
  low: 1,
  medium: 2,
  high: 3,
  xhigh: 4,
  max: 5,
};

const EFFORT_SHORT_LABELS = {
  none: 'None',
  low: 'Low',
  medium: 'Med',
  high: 'High',
  xhigh: 'XHigh',
  max: 'Max',
};

const EFFORT_DISPLAY_LABELS = {
  none: 'None',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'XHigh',
  max: 'Max',
};

const DEFAULT_AGY_RAW_MODELS = [
  { id: 'gemini-pro-orchestrator-neon', displayName: 'Orchestrator (Neon)' },
  { id: 'gemini-pro-orchestrator', displayName: 'Orchestrator (Carbon)' },
  { id: 'gemini-pro-orchestrator-argon', displayName: 'Orchestrator (Argon)' },
  { id: 'gemini-4-neon-low', displayName: 'Gemini 4 Neon (Low)' },
  { id: 'gemini-4-neon-medium', displayName: 'Gemini 4 Neon (Medium)' },
  { id: 'gemini-4-neon-high', displayName: 'Gemini 4 Neon (High)' },
  { id: 'gemini-4-neon-xhigh', displayName: 'Gemini 4 Neon (XHigh)' },
  { id: 'gemini-4-carbon-low', displayName: 'Gemini 4 Carbon (Low)' },
  { id: 'gemini-4-carbon-medium', displayName: 'Gemini 4 Carbon (Medium)' },
  { id: 'gemini-4-carbon-high', displayName: 'Gemini 4 Carbon (High)' },
  { id: 'gemini-4-hydrogen-low', displayName: 'Gemini 4 Hydrogen (Low)' },
  { id: 'gemini-4-hydrogen-medium', displayName: 'Gemini 4 Hydrogen (Medium)' },
  { id: 'gemini-4-hydrogen-high', displayName: 'Gemini 4 Hydrogen (High)' },
  { id: 'gemini-4-hydrogen-xhigh', displayName: 'Gemini 4 Hydrogen (XHigh)' },
  { id: 'claude-opus-5-5-low', displayName: 'Claude Opus 5.5 (Low)' },
  { id: 'claude-opus-5-5-medium', displayName: 'Claude Opus 5.5 (Medium)' },
  { id: 'claude-opus-5-5-high', displayName: 'Claude Opus 5.5 (High)' },
  { id: 'claude-sonnet-5-5-low', displayName: 'Claude Sonnet 5.5 (Low)' },
  { id: 'claude-sonnet-5-5-medium', displayName: 'Claude Sonnet 5.5 (Medium)' },
  { id: 'claude-sonnet-5-5-high', displayName: 'Claude Sonnet 5.5 (High)' },
];

const CLAUDE_CLI_MODELS = [
  {
    id: 'sonnet',
    displayName: 'Claude Sonnet (Recommended)',
    familyId: 'claude-sonnet',
    familyLabel: 'Claude Sonnet',
    desc: 'Fast, high-capability everyday software engineering model',
    provider: 'anthropic',
    quotaGroup: 'claude',
  },
  {
    id: 'opus',
    displayName: 'Claude Opus',
    familyId: 'claude-opus',
    familyLabel: 'Claude Opus',
    desc: 'Deepest frontier reasoning for architecture & complex debugging',
    provider: 'anthropic',
    quotaGroup: 'claude',
  },
  {
    id: 'haiku',
    displayName: 'Claude Haiku',
    familyId: 'claude-haiku',
    familyLabel: 'Claude Haiku',
    desc: 'Fastest lightweight responses for quick edits and lookups',
    provider: 'anthropic',
    quotaGroup: 'claude',
  },
];

const CODEX_CLI_MODELS = [
  {
    id: 'gpt-5.4',
    displayName: 'GPT-5.4',
    familyId: 'gpt-5.4',
    familyLabel: 'GPT-5.4',
    desc: 'Flagship coding and reasoning model',
    provider: 'openai',
    quotaGroup: 'codex',
  },
  {
    id: 'gpt-5.3-codex',
    displayName: 'GPT-5.3 Codex',
    familyId: 'gpt-5.3-codex',
    familyLabel: 'GPT-5.3 Codex',
    desc: 'Agentic software engineering specialist',
    provider: 'openai',
    quotaGroup: 'codex',
  },
  {
    id: 'o3',
    displayName: 'o3',
    familyId: 'o3',
    familyLabel: 'o3',
    desc: 'Deep analytical reasoning model',
    provider: 'openai',
    quotaGroup: 'codex',
  },
  {
    id: 'o4-mini',
    displayName: 'o4-mini',
    familyId: 'o4-mini',
    familyLabel: 'o4-mini',
    desc: 'Fast, cost-efficient reasoning model',
    provider: 'openai',
    quotaGroup: 'codex',
  },
];

const FAMILY_DESCRIPTIONS = {
  'gemini-pro-orchestrator': 'Planner + fast executor pair in one conversation',
  'gemini-4-neon': 'Frontier reasoning with Low → XHigh thinking budget',
  'gemini-4-carbon': 'Deep engineering & multi-file architecture reasoning',
  'gemini-4-hydrogen': 'Fast everyday coding with Low → XHigh thinking levels',
  'gemini-4-argon': 'Enterprise frontier Gemini 4 model',
  'claude-opus-5-5': 'Anthropic frontier reasoning (uses Partner 3P quota)',
  'claude-sonnet-5-5': 'Balanced Anthropic coding model (uses Partner 3P quota)',
};

const FAMILY_PRIORITY = {
  'gemini-pro-orchestrator': 10,
  'gemini-4-neon': 20,
  'gemini-4-carbon': 30,
  'gemini-4-hydrogen': 40,
  'gemini-4-argon': 50,
  'claude-opus-5-5': 110,
  'claude-sonnet-5-5': 120,
};

let agyCatalogMemoryCache = null;
let agyCatalogFetchInFlight = null;

// Keyed by session identifier (terminalId or convId) -> { modelId, displayName, effort, shortLabel, updatedAtMs }
const optimisticModelByKey = new Map();

function isSafeModelSlug(slug) {
  return typeof slug === 'string' && SAFE_MODEL_SLUG_RE.test(slug.trim());
}

function isSafeEffortLevel(level) {
  return SAFE_EFFORT_LEVELS.includes(String(level || '').trim().toLowerCase());
}

function stripAnsiCodes(str) {
  return String(str || '')
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b[>=]/g, '');
}

function normalizeEffortToken(raw) {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
  if (!s) return '';
  if (s === 'extra' || s === 'extrahigh' || s === 'xhigh') return 'xhigh';
  if (s === 'med' || s === 'medium') return 'medium';
  if (s === 'low') return 'low';
  if (s === 'high') return 'high';
  if (s === 'max' || s === 'maximum') return 'max';
  if (s === 'none' || s === 'off') return 'none';
  return '';
}

function titleCaseWord(w) {
  const s = String(w || '');
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

/**
 * Parses any model identifier or display string (plus optional effort hint) into normalized
 * family, effort, provider, and human-friendly short badge metadata.
 */
function parseModelMetadata(rawModel, rawEffort = '') {
  const input = String(rawModel || '').trim();
  const explicitEffort = normalizeEffortToken(rawEffort);
  if (!input) {
    return {
      modelId: '',
      displayName: '',
      familyId: '',
      familyLabel: '',
      effort: explicitEffort,
      effortLabel: EFFORT_DISPLAY_LABELS[explicitEffort] || '',
      variantKey: explicitEffort,
      variantLabel: EFFORT_SHORT_LABELS[explicitEffort] || '',
      shortLabel: '',
      provider: '',
      quotaGroup: '',
      isOrchestrator: false,
    };
  }

  const lower = input.toLowerCase();

  // 1. Antigravity Orchestrator family (Orchestrator (Neon/Carbon/Argon) or gemini-pro-orchestrator*)
  if (lower.includes('orchestrator')) {
    let planner = 'Carbon';
    let plannerKey = 'carbon';
    let slug = 'gemini-pro-orchestrator';
    const parenMatch = input.match(/\(([^)]+)\)/);
    if (parenMatch && parenMatch[1]) {
      const p = parenMatch[1].trim().toLowerCase();
      if (p.includes('neon')) {
        planner = 'Neon';
        plannerKey = 'neon';
        slug = 'gemini-pro-orchestrator-neon';
      } else if (p.includes('argon')) {
        planner = 'Argon';
        plannerKey = 'argon';
        slug = 'gemini-pro-orchestrator-argon';
      } else if (p.includes('carbon')) {
        planner = 'Carbon';
        plannerKey = 'carbon';
        slug = 'gemini-pro-orchestrator';
      } else {
        planner = titleCaseWord(parenMatch[1].trim());
        plannerKey = p.replace(/[^a-z0-9-]+/g, '');
        slug = isSafeModelSlug(input) ? input : `gemini-pro-orchestrator-${plannerKey}`;
      }
    } else if (lower.endsWith('-neon')) {
      planner = 'Neon';
      plannerKey = 'neon';
      slug = 'gemini-pro-orchestrator-neon';
    } else if (lower.endsWith('-argon')) {
      planner = 'Argon';
      plannerKey = 'argon';
      slug = 'gemini-pro-orchestrator-argon';
    } else if (isSafeModelSlug(input) && !/\s/.test(input)) {
      slug = input;
    }
    return {
      modelId: isSafeModelSlug(input) && !/\s/.test(input) ? input : slug,
      displayName: input.includes('(') ? input : `Orchestrator (${planner})`,
      familyId: 'gemini-pro-orchestrator',
      familyLabel: 'Orchestrator',
      effort: '',
      effortLabel: '',
      variantKey: plannerKey,
      variantLabel: planner,
      shortLabel: `Orch · ${planner}`,
      provider: 'google',
      quotaGroup: 'gemini',
      isOrchestrator: true,
    };
  }

  // 2. Extract trailing effort from `(High)` / `(XHigh)` display label OR `-high` / `-xhigh` slug suffix
  let detectedEffort = '';
  let baseDisplay = input;
  const parenEffortMatch = input.match(/\s*\((none|low|med|medium|high|xhigh|extra(?:\s+high)?|max)\)\s*$/i);
  if (parenEffortMatch) {
    detectedEffort = normalizeEffortToken(parenEffortMatch[1]);
    baseDisplay = input.slice(0, parenEffortMatch.index).trim();
  }

  let slugCandidate = isSafeModelSlug(input) && !/\s/.test(input) ? lower : '';
  let familyId = '';
  if (slugCandidate) {
    const slugEffortMatch = slugCandidate.match(/^(.*)-(none|low|medium|high|xhigh|max)$/);
    if (slugEffortMatch) {
      familyId = slugEffortMatch[1];
      if (!detectedEffort) detectedEffort = normalizeEffortToken(slugEffortMatch[2]);
    } else {
      familyId = slugCandidate;
    }
  }

  const effort = explicitEffort || detectedEffort;
  const effortShort = EFFORT_SHORT_LABELS[effort] || '';
  const effortFull = EFFORT_DISPLAY_LABELS[effort] || '';

  // Map well-known display names back to canonical Antigravity slugs when input came from statusLine
  if (!slugCandidate) {
    const normBase = baseDisplay
      .toLowerCase()
      .replace(/[^a-z0-9.]+/g, '-')
      .replace(/\./g, '-')
      .replace(/^-+|-+$/g, '');
    familyId = normBase;
    slugCandidate = effort ? `${normBase}-${effort}` : normBase;
  }

  const isPartner = /^(claude|gpt|o1|o3|o4|anthropic|openai)/i.test(familyId || lower);
  const provider = isPartner ? 'partner' : 'google';
  const quotaGroup = isPartner ? '3p' : 'gemini';

  // Human-readable family label
  let familyLabel = baseDisplay;
  if (!/\s/.test(baseDisplay) && familyId) {
    // Convert slug like `gemini-4-neon` or `claude-opus-5-5` into `Gemini 4 Neon` / `Claude Opus 5.5`
    if (/^claude-(opus|sonnet|haiku)-(\d+)-(\d+)$/.test(familyId)) {
      const m = familyId.match(/^claude-(opus|sonnet|haiku)-(\d+)-(\d+)$/);
      familyLabel = `Claude ${titleCaseWord(m[1])} ${m[2]}.${m[3]}`;
    } else if (/^gemini-(\d+(?:-\d+)?)-([a-z0-9]+)$/.test(familyId)) {
      const m = familyId.match(/^gemini-(\d+(?:-\d+)?)-([a-z0-9]+)$/);
      familyLabel = `Gemini ${m[1].replace('-', '.')} ${titleCaseWord(m[2])}`;
    } else {
      familyLabel = familyId
        .split('-')
        .map((p) => (/^\d+$/.test(p) ? p : p.toUpperCase() === 'GPT' ? 'GPT' : titleCaseWord(p)))
        .join(' ');
    }
  }

  const displayName =
    /\s/.test(input) && input.includes('(')
      ? input
      : effortFull
        ? `${familyLabel} (${effortFull})`
        : familyLabel;

  // Build concise, informative short badge (e.g. `Neon · High`, `Carbon · Med`, `Opus 5.5 · High`)
  let coreShort = '';
  const famLower = (familyLabel || input).toLowerCase();
  const geminiCodeMatch = famLower.match(/gemini\s+\d+(?:\.\d+)?\s+(neon|carbon|hydrogen|argon|ultra|pro|flash)/i);
  const claudeVerMatch = famLower.match(/claude\s+(opus|sonnet|haiku)(?:\s+(\d+(?:\.\d+)?))?/i);

  if (geminiCodeMatch) {
    coreShort = titleCaseWord(geminiCodeMatch[1]);
  } else if (claudeVerMatch) {
    const tier = titleCaseWord(claudeVerMatch[1]);
    const ver = claudeVerMatch[2] || '';
    coreShort = ver ? `${tier} ${ver}` : tier;
  } else if (famLower.includes('ultra')) {
    coreShort = 'Ultra';
  } else if (famLower.includes('flash')) {
    const ver = famLower.match(/(\d+\.\d+)\s*flash/);
    coreShort = ver ? `${ver[1]} Flash` : 'Flash';
  } else if (famLower.includes('pro')) {
    const ver = famLower.match(/(\d+\.\d+)\s*pro/);
    coreShort = ver ? `${ver[1]} Pro` : 'Pro';
  } else if (famLower.includes('opus')) {
    coreShort = 'Opus';
  } else if (famLower.includes('sonnet')) {
    coreShort = 'Sonnet';
  } else if (famLower.includes('haiku')) {
    coreShort = 'Haiku';
  } else if (/gpt-5(?:\.\d+)?-codex/i.test(lower)) {
    const m = lower.match(/(gpt-5(?:\.\d+)?)-codex/i);
    coreShort = `${m[1].toUpperCase()} Codex`;
  } else if (/gpt-\d+(?:\.\d+)?/i.test(lower)) {
    const m = lower.match(/gpt-\d+(?:\.\d+)?/i);
    coreShort = m[0].toUpperCase();
  } else if (/\bo3\b/i.test(lower)) {
    coreShort = 'o3';
  } else if (/\bo4(?:-mini)?\b/i.test(lower)) {
    const m = lower.match(/\bo4(?:-mini)?\b/i);
    coreShort = m[0];
  } else {
    const tokens = baseDisplay
      .replace(/[()[\]]/g, ' ')
      .trim()
      .split(/[\s/]+/)
      .filter(Boolean);
    if (tokens.length >= 2 && /^(gemini|claude|gpt)/i.test(tokens[0])) {
      const candidate = tokens.find((t, idx) => idx > 0 && !/^\d+(\.\d+)?$/.test(t));
      coreShort = (candidate || tokens[0]).slice(0, 14);
    } else {
      coreShort = (tokens[0] || input).slice(0, 14);
    }
  }

  const shortLabel = effortShort ? `${coreShort} · ${effortShort}` : coreShort;

  return {
    modelId: slugCandidate,
    displayName,
    familyId,
    familyLabel,
    effort,
    effortLabel: effortFull,
    variantKey: effort || familyId,
    variantLabel: effortShort || familyLabel,
    shortLabel,
    provider,
    quotaGroup,
    isOrchestrator: false,
  };
}

function formatShortModelLabel(rawModel, rawEffort = '') {
  return parseModelMetadata(rawModel, rawEffort).shortLabel;
}

/**
 * Parses `agy models` stdout safely, handling spinner `\r⠋ Fetching available models...`
 * carriage-return overwrites and ANSI sequences.
 */
function parseAgyModelsOutput(rawOutput) {
  const cleaned = stripAnsiCodes(rawOutput);
  const lines = cleaned.split('\n');
  const seen = new Set();
  const entries = [];

  for (const rawLine of lines) {
    if (!rawLine.trim()) continue;
    const segments = rawLine
      .split('\r')
      .map((s) => s.trim())
      .filter(Boolean);
    for (let i = segments.length - 1; i >= 0; i--) {
      const seg = segments[i];
      if (/fetching available models/i.test(seg)) continue;
      if (/^(usage:|flags:|list available models|-h\b|--help\b)/i.test(seg)) continue;
      const m = seg.match(/^([a-zA-Z0-9._:/-]{3,120})\s{2,}(.+)$/);
      if (!m) continue;
      const id = m[1].trim();
      const displayName = m[2].trim();
      if (!isSafeModelSlug(id) || seen.has(id)) break;
      seen.add(id);
      entries.push(enrichAgyModelEntry({ id, displayName }));
      break;
    }
  }

  return entries;
}

function enrichAgyModelEntry({ id, displayName }) {
  const meta = parseModelMetadata(displayName || id);
  const slugMeta = parseModelMetadata(id);
  const familyId = slugMeta.familyId || meta.familyId || id;
  const effort = slugMeta.effort || meta.effort || '';
  const isOrchestrator = slugMeta.isOrchestrator || meta.isOrchestrator;
  const variantKey = isOrchestrator ? slugMeta.variantKey || meta.variantKey : effort;
  const variantLabel = isOrchestrator
    ? slugMeta.variantLabel || meta.variantLabel
    : EFFORT_SHORT_LABELS[effort] || 'Default';

  return {
    id,
    displayName: displayName || meta.displayName || id,
    familyId,
    familyLabel: isOrchestrator ? 'Orchestrator' : meta.familyLabel || slugMeta.familyLabel || id,
    desc: FAMILY_DESCRIPTIONS[familyId] || '',
    effort,
    effortLabel: EFFORT_DISPLAY_LABELS[effort] || '',
    variantKey: variantKey || 'default',
    variantLabel,
    shortLabel: meta.shortLabel || slugMeta.shortLabel || id,
    provider: slugMeta.provider || meta.provider || 'google',
    quotaGroup: slugMeta.quotaGroup || meta.quotaGroup || 'gemini',
    isOrchestrator,
  };
}

function groupModelsIntoFamilies(models) {
  const map = new Map();
  for (const item of models || []) {
    if (!item || !item.id) continue;
    const fid = item.familyId || item.id;
    let group = map.get(fid);
    if (!group) {
      group = {
        familyId: fid,
        familyLabel: item.familyLabel || item.displayName || item.id,
        desc: item.desc || FAMILY_DESCRIPTIONS[fid] || '',
        provider: item.provider || 'google',
        quotaGroup: item.quotaGroup || 'gemini',
        isOrchestrator: Boolean(item.isOrchestrator),
        variants: [],
      };
      map.set(fid, group);
    }
    group.variants.push({
      id: item.id,
      displayName: item.displayName,
      effort: item.effort || '',
      effortLabel: item.effortLabel || '',
      variantKey: item.variantKey || item.effort || item.id,
      variantLabel: item.variantLabel || item.displayName,
      shortLabel: item.shortLabel || item.displayName,
    });
  }

  const families = Array.from(map.values());
  const orchOrder = { neon: 1, carbon: 2, argon: 3 };

  for (const fam of families) {
    fam.variants.sort((a, b) => {
      if (fam.isOrchestrator) {
        const oa = orchOrder[a.variantKey] || 99;
        const ob = orchOrder[b.variantKey] || 99;
        return oa - ob;
      }
      const ea = Object.prototype.hasOwnProperty.call(EFFORT_ORDER, a.effort)
        ? EFFORT_ORDER[a.effort]
        : 99;
      const eb = Object.prototype.hasOwnProperty.call(EFFORT_ORDER, b.effort)
        ? EFFORT_ORDER[b.effort]
        : 99;
      return ea - eb;
    });
    const preferred =
      fam.variants.find((v) => v.effort === 'high') ||
      fam.variants.find((v) => v.effort === 'medium') ||
      fam.variants[0];
    fam.defaultModelId = preferred ? preferred.id : '';
    fam.supportedEfforts = fam.variants.map((v) => v.effort).filter(Boolean);
  }

  families.sort((a, b) => {
    const pa = FAMILY_PRIORITY[a.familyId] || (a.quotaGroup === 'gemini' ? 80 : 180);
    const pb = FAMILY_PRIORITY[b.familyId] || (b.quotaGroup === 'gemini' ? 80 : 180);
    if (pa !== pb) return pa - pb;
    return a.familyLabel.localeCompare(b.familyLabel);
  });

  return families;
}

function getCatalogCachePath(homeDir = os.homedir()) {
  const baseDir =
    homeDir === os.homedir() && process.env.CLIMATES_CONFIG_DIR
      ? process.env.CLIMATES_CONFIG_DIR
      : path.join(homeDir, '.config', 'climates');
  return path.join(baseDir, 'telemetry', 'antigravity-models.json');
}

function readAgyDefaultModelSettingInfo(homeDir = os.homedir()) {
  try {
    const settingsPath = path.join(homeDir, '.gemini', 'antigravity-cli', 'settings.json');
    if (!fs.existsSync(settingsPath)) return { model: '', mtimeMs: 0 };
    const st = fs.statSync(settingsPath);
    const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    return {
      model: typeof parsed.model === 'string' ? parsed.model.trim() : '',
      mtimeMs: st ? st.mtimeMs : 0,
    };
  } catch {
    return { model: '', mtimeMs: 0 };
  }
}

function readAgyDefaultModelSetting(homeDir = os.homedir()) {
  return readAgyDefaultModelSettingInfo(homeDir).model;
}

function extractCliArgsModelAndEffort(argsList) {
  const args = Array.isArray(argsList) ? argsList : [];
  let model = '';
  let effort = '';
  for (let i = 0; i < args.length; i++) {
    const a = String(args[i] || '');
    if (a === '--model' && args[i + 1] && !String(args[i + 1]).startsWith('-')) {
      model = String(args[++i]).trim();
    } else if (a.startsWith('--model=')) {
      model = a.slice(8).trim();
    } else if (a === '--effort' && args[i + 1] && !String(args[i + 1]).startsWith('-')) {
      effort = normalizeEffortToken(args[++i]);
    } else if (a.startsWith('--effort=')) {
      effort = normalizeEffortToken(a.slice(9));
    }
  }
  return { model, effort };
}

function resolveAgyExecutable(homeDir = os.homedir()) {
  const isWin = process.platform === 'win32';
  const candidates = isWin
    ? [
        path.join(homeDir, '.local', 'bin', 'agy.exe'),
        path.join(homeDir, 'AppData', 'Local', 'Programs', 'Antigravity', 'agy.exe'),
      ]
    : [
        path.join(homeDir, '.local', 'bin', 'agy'),
        '/opt/homebrew/bin/agy',
        '/usr/local/bin/agy',
        '/usr/bin/agy',
      ];
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {
      // ignore
    }
  }
  return isWin ? 'agy.exe' : 'agy';
}

function spawnAgyModelsProbe(homeDir = os.homedir(), timeoutMs = 9000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };

    let child = null;
    try {
      child = spawn(resolveAgyExecutable(homeDir), ['models'], {
        env: buildCrossPlatformCliEnv(homeDir),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (err) {
      finish({ ok: false, error: err.message, models: [] });
      return;
    }

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      finish({ ok: false, error: 'timeout', models: [] });
    }, timeoutMs);

    if (child.stdout) {
      child.stdout.on('data', (chunk) => {
        if (stdout.length < 262144) stdout += chunk.toString('utf8');
      });
    }
    if (child.stderr) {
      child.stderr.on('data', (chunk) => {
        if (stderr.length < 65536) stderr += chunk.toString('utf8');
      });
    }
    child.on('error', (err) => {
      clearTimeout(timer);
      finish({ ok: false, error: err.message, models: [] });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const models = parseAgyModelsOutput(stdout || stderr);
      if (models.length > 0) {
        finish({ ok: true, models });
      } else {
        finish({ ok: false, error: `exit_${code}`, models: [] });
      }
    });
  });
}

function readDiskCachedAgyModels(homeDir = os.homedir()) {
  try {
    const p = getCatalogCachePath(homeDir);
    if (!fs.existsSync(p)) return null;
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (!data || !Array.isArray(data.rawModels) || data.rawModels.length === 0) return null;
    const models = data.rawModels
      .filter((m) => m && isSafeModelSlug(m.id))
      .map((m) => enrichAgyModelEntry({ id: m.id, displayName: m.displayName }));
    if (models.length === 0) return null;
    return {
      updatedAtMs: Number(data.updatedAtMs) || 0,
      source: data.source || 'disk-cache',
      models,
    };
  } catch {
    return null;
  }
}

function writeDiskCachedAgyModels(rawModels, homeDir = os.homedir()) {
  try {
    const p = getCatalogCachePath(homeDir);
    fs.mkdirSync(path.dirname(p), { recursive: true, mode: 0o700 });
    const tmp = `${p}.tmp.${process.pid}.${Date.now()}`;
    const payload = {
      updatedAtMs: Date.now(),
      source: 'agy-models-cli',
      rawModels: rawModels.map((m) => ({ id: m.id, displayName: m.displayName })),
    };
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, p);
  } catch {
    // ignore cache write failure
  }
}

function buildAgyCatalogPayload(models, source, updatedAtMs, homeDir = os.homedir()) {
  const families = groupModelsIntoFamilies(models);
  const defaultSettingModel = readAgyDefaultModelSetting(homeDir);
  return {
    ok: true,
    cliBrand: 'antigravity',
    source,
    updatedAtMs,
    defaultModel: defaultSettingModel,
    supportsEffortCommand: true,
    effortLevels: ['low', 'medium', 'high', 'xhigh'],
    models,
    families,
  };
}

async function listCliModels(
  cliBrand = 'antigravity',
  { forceRefresh = false, homeDir = os.homedir() } = {}
) {
  const brand = String(cliBrand || 'antigravity').toLowerCase();

  if (brand === 'claude') {
    const models = CLAUDE_CLI_MODELS.map((m) => ({
      ...m,
      effort: '',
      effortLabel: '',
      variantKey: m.id,
      variantLabel: m.displayName,
      shortLabel: formatShortModelLabel(m.id),
      isOrchestrator: false,
    }));
    return {
      ok: true,
      cliBrand: 'claude',
      source: 'curated',
      updatedAtMs: Date.now(),
      defaultModel: 'sonnet',
      supportsEffortCommand: true,
      effortLevels: ['low', 'medium', 'high', 'max'],
      models,
      families: groupModelsIntoFamilies(models),
    };
  }

  if (brand === 'codex') {
    const models = CODEX_CLI_MODELS.map((m) => ({
      ...m,
      effort: '',
      effortLabel: '',
      variantKey: m.id,
      variantLabel: m.displayName,
      shortLabel: formatShortModelLabel(m.id),
      isOrchestrator: false,
    }));
    return {
      ok: true,
      cliBrand: 'codex',
      source: 'curated',
      updatedAtMs: Date.now(),
      defaultModel: 'gpt-5.4',
      supportsEffortCommand: false,
      effortLevels: [],
      models,
      families: groupModelsIntoFamilies(models),
    };
  }

  // Antigravity (`agy`) live discovery + disk/memory cache + fallback
  const now = Date.now();
  if (
    !forceRefresh &&
    agyCatalogMemoryCache &&
    now - agyCatalogMemoryCache.updatedAtMs < MODEL_CACHE_TTL_MS
  ) {
    return buildAgyCatalogPayload(
      agyCatalogMemoryCache.models,
      agyCatalogMemoryCache.source,
      agyCatalogMemoryCache.updatedAtMs,
      homeDir
    );
  }

  if (!forceRefresh) {
    const disk = readDiskCachedAgyModels(homeDir);
    if (disk && now - disk.updatedAtMs < MODEL_CACHE_TTL_MS) {
      agyCatalogMemoryCache = disk;
      return buildAgyCatalogPayload(disk.models, disk.source, disk.updatedAtMs, homeDir);
    }
  }

  if (!agyCatalogFetchInFlight) {
    agyCatalogFetchInFlight = (async () => {
      try {
        const res = await spawnAgyModelsProbe(homeDir);
        if (res.ok && res.models.length > 0) {
          const entry = {
            updatedAtMs: Date.now(),
            source: 'agy-models-cli',
            models: res.models,
          };
          agyCatalogMemoryCache = entry;
          writeDiskCachedAgyModels(res.models, homeDir);
          return entry;
        }
      } catch {
        // fallback below
      } finally {
        agyCatalogFetchInFlight = null;
      }
      return null;
    })();
  }

  const liveEntry = await agyCatalogFetchInFlight;
  if (liveEntry) {
    return buildAgyCatalogPayload(
      liveEntry.models,
      liveEntry.source,
      liveEntry.updatedAtMs,
      homeDir
    );
  }

  const staleDisk = readDiskCachedAgyModels(homeDir);
  if (staleDisk) {
    agyCatalogMemoryCache = staleDisk;
    return buildAgyCatalogPayload(
      staleDisk.models,
      'disk-cache-stale',
      staleDisk.updatedAtMs,
      homeDir
    );
  }

  const fallbackModels = DEFAULT_AGY_RAW_MODELS.map((m) => enrichAgyModelEntry(m));
  return buildAgyCatalogPayload(fallbackModels, 'builtin-fallback', now, homeDir);
}

/**
 * Warms the Antigravity model catalog asynchronously in the background so opening
 * the Model Picker in Studio is instant.
 */
function warmAgyModelCatalog(homeDir = os.homedir()) {
  listCliModels('antigravity', { forceRefresh: false, homeDir }).catch(() => {});
}

/**
 * Resolves which exact `/model <slug>` or `/effort <level>` command to send for a
 * requested model and/or effort change, ensuring we never emit a bare `/model` or
 * `/effort` command that would trap the background CLI in an interactive TUI overlay.
 */
function resolveModelSwitchCommand({
  cliBrand = 'antigravity',
  modelId = '',
  effort = '',
  currentModel = '',
  catalogModels = [],
} = {}) {
  const brand = String(cliBrand || 'antigravity').toLowerCase();
  const cleanModel = String(modelId || '').trim();
  const cleanEffort = normalizeEffortToken(effort);

  if (cleanModel) {
    if (!isSafeModelSlug(cleanModel)) {
      return { ok: false, error: 'Invalid model identifier' };
    }
    // If both model family/slug and effort were requested on Antigravity, see if a combined
    // `<family>-<effort>` slug exists so switching is 1 single atomic `/model <slug>` command.
    if (brand === 'antigravity' && cleanEffort) {
      const meta = parseModelMetadata(cleanModel);
      if (!meta.isOrchestrator && meta.familyId) {
        const combinedSlug = `${meta.familyId}-${cleanEffort}`;
        const match = (catalogModels || []).find((m) => m && m.id === combinedSlug);
        if (match || cleanModel === meta.familyId) {
          return {
            ok: true,
            command: `/model ${match ? match.id : combinedSlug}`,
            targetMeta: parseModelMetadata(
              match ? match.displayName : combinedSlug,
              cleanEffort
            ),
          };
        }
      }
    }
    const found = (catalogModels || []).find(
      (m) => m && (m.id === cleanModel || m.displayName.toLowerCase() === cleanModel.toLowerCase())
    );
    const resolvedSlug = found ? found.id : cleanModel;
    return {
      ok: true,
      command: `/model ${resolvedSlug}`,
      extraCommand:
        brand === 'claude' && cleanEffort && isSafeEffortLevel(cleanEffort)
          ? `/effort ${cleanEffort}`
          : '',
      targetMeta: parseModelMetadata(
        found ? found.displayName : resolvedSlug,
        cleanEffort || (found && found.effort) || ''
      ),
    };
  }

  if (cleanEffort && isSafeEffortLevel(cleanEffort)) {
    const curMeta = parseModelMetadata(currentModel);
    if (brand === 'antigravity' && curMeta.isOrchestrator) {
      return {
        ok: false,
        error: 'Orchestrator uses fixed planner/executor models; select a specific model variant instead.',
      };
    }
    // On Antigravity, if we know the active family (`gemini-4-neon`, `claude-opus-5-5`, etc.)
    // and its `<family>-<effort>` slug is in the catalog, `/model <family>-<effort>` and `/effort <level>`
    // both switch immediately; prefer `/model <exact-slug>` when matched so it succeeds even if
    // settings/session drifted, falling back cleanly to `/effort <level>`.
    if (brand === 'antigravity' && curMeta.familyId) {
      const combinedSlug = `${curMeta.familyId}-${cleanEffort}`;
      const found = (catalogModels || []).find((m) => m && m.id === combinedSlug);
      if (found) {
        return {
          ok: true,
          command: `/model ${found.id}`,
          targetMeta: parseModelMetadata(found.displayName, cleanEffort),
        };
      }
    }
    return {
      ok: true,
      command: `/effort ${cleanEffort}`,
      targetMeta: parseModelMetadata(curMeta.familyLabel || currentModel, cleanEffort),
    };
  }

  return { ok: false, error: 'Specify a model or reasoning effort level' };
}

let sessionModelsDiskLoaded = false;

function getSessionModelsStorePath() {
  const baseDir =
    process.env.CLIMATES_CONFIG_DIR || path.join(os.homedir(), '.config', 'climates');
  return path.join(baseDir, 'telemetry', 'session-models.json');
}

function ensureSessionModelsLoaded() {
  if (sessionModelsDiskLoaded) return;
  sessionModelsDiskLoaded = true;
  try {
    const p = getSessionModelsStorePath();
    if (!fs.existsSync(p)) return;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    const now = Date.now();
    if (raw && typeof raw === 'object') {
      for (const [k, v] of Object.entries(raw)) {
        if (v && typeof v === 'object' && now - (Number(v.updatedAtMs) || 0) < SESSION_MODEL_MAX_AGE_MS) {
          optimisticModelByKey.set(k, v);
        }
      }
    }
  } catch {
    // ignore
  }
}

function persistSessionModelsToDisk() {
  try {
    const p = getSessionModelsStorePath();
    fs.mkdirSync(path.dirname(p), { recursive: true, mode: 0o700 });
    const obj = {};
    const now = Date.now();
    for (const [k, v] of optimisticModelByKey.entries()) {
      if (v && now - (Number(v.updatedAtMs) || 0) < SESSION_MODEL_MAX_AGE_MS) {
        obj[k] = v;
      }
    }
    const tmp = `${p}.tmp.${process.pid}.${now}`;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, p);
  } catch {
    // ignore
  }
}

function setOptimisticSessionModel(keys, targetMeta, explicitUpdatedAtMs = 0) {
  if (!targetMeta || (!targetMeta.displayName && !targetMeta.modelId)) return;
  ensureSessionModelsLoaded();
  const keyList = (Array.isArray(keys) ? keys : [keys]).filter(Boolean);
  const record = {
    modelId: targetMeta.modelId || '',
    displayName: targetMeta.displayName || targetMeta.modelId || '',
    effort: targetMeta.effort || '',
    shortLabel:
      targetMeta.shortLabel ||
      formatShortModelLabel(targetMeta.displayName || targetMeta.modelId, targetMeta.effort),
    updatedAtMs: Number(explicitUpdatedAtMs) || Date.now(),
  };
  let changed = false;
  for (const k of keyList) {
    const prev = optimisticModelByKey.get(String(k));
    if (
      !prev ||
      prev.modelId !== record.modelId ||
      prev.displayName !== record.displayName ||
      prev.effort !== record.effort ||
      record.updatedAtMs > prev.updatedAtMs
    ) {
      optimisticModelByKey.set(String(k), record);
      changed = true;
    }
  }
  if (changed) {
    persistSessionModelsToDisk();
  }
}

function getOptimisticSessionModel(keys, telemetryUpdatedAtMs = 0) {
  ensureSessionModelsLoaded();
  const now = Date.now();
  const keyList = (Array.isArray(keys) ? keys : [keys]).filter(Boolean);
  let mutated = false;
  let match = null;
  for (const k of keyList) {
    const rec = optimisticModelByKey.get(String(k));
    if (!rec) continue;
    if (now - (Number(rec.updatedAtMs) || 0) > SESSION_MODEL_MAX_AGE_MS) {
      optimisticModelByKey.delete(String(k));
      mutated = true;
      continue;
    }
    // Antigravity only invokes `statusLine` on turn activity (not while idle after `/model`),
    // so keep the session override until live telemetry updates AFTER the switch (+450ms).
    if (telemetryUpdatedAtMs && telemetryUpdatedAtMs > (Number(rec.updatedAtMs) || 0) + 450) {
      optimisticModelByKey.delete(String(k));
      mutated = true;
      continue;
    }
    if (!match) match = rec;
  }
  if (mutated) {
    persistSessionModelsToDisk();
  }
  return match;
}

module.exports = {
  SAFE_EFFORT_LEVELS,
  EFFORT_SHORT_LABELS,
  EFFORT_DISPLAY_LABELS,
  isSafeModelSlug,
  isSafeEffortLevel,
  normalizeEffortToken,
  parseModelMetadata,
  formatShortModelLabel,
  parseAgyModelsOutput,
  groupModelsIntoFamilies,
  readAgyDefaultModelSetting,
  readAgyDefaultModelSettingInfo,
  extractCliArgsModelAndEffort,
  listCliModels,
  warmAgyModelCatalog,
  resolveModelSwitchCommand,
  setOptimisticSessionModel,
  getOptimisticSessionModel,
};
