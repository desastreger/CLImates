/* global window, document, FileReader */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ClimatesCliCommands = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const FS_PATH_PREFIX_RE =
    /^\/(?:home|usr|etc|tmp|var|opt|mnt|proc|dev|srv|root|lib|bin|sbin|Users|Applications|System|Volumes|private)\//;

  const EFFORT_LABELS = {
    none: 'None',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'XHigh',
    max: 'Max',
  };

  const DEFAULT_FALLBACK_CATALOGS = {
    antigravity: {
      cliBrand: 'antigravity',
      supportsEffortCommand: true,
      effortLevels: ['low', 'medium', 'high', 'xhigh'],
      models: [
        {
          id: 'gemini-pro-orchestrator-neon',
          displayName: 'Orchestrator (Neon)',
          familyId: 'gemini-pro-orchestrator',
          familyLabel: 'Orchestrator',
          desc: 'Planner + fast executor pair in one conversation',
          variantKey: 'neon',
          variantLabel: 'Neon',
          shortLabel: 'Orch · Neon',
          provider: 'google',
          quotaGroup: 'gemini',
          isOrchestrator: true,
        },
        {
          id: 'gemini-pro-orchestrator',
          displayName: 'Orchestrator (Carbon)',
          familyId: 'gemini-pro-orchestrator',
          familyLabel: 'Orchestrator',
          desc: 'Planner + fast executor pair in one conversation',
          variantKey: 'carbon',
          variantLabel: 'Carbon',
          shortLabel: 'Orch · Carbon',
          provider: 'google',
          quotaGroup: 'gemini',
          isOrchestrator: true,
        },
        {
          id: 'gemini-pro-orchestrator-argon',
          displayName: 'Orchestrator (Argon)',
          familyId: 'gemini-pro-orchestrator',
          familyLabel: 'Orchestrator',
          desc: 'Planner + fast executor pair in one conversation',
          variantKey: 'argon',
          variantLabel: 'Argon',
          shortLabel: 'Orch · Argon',
          provider: 'google',
          quotaGroup: 'gemini',
          isOrchestrator: true,
        },
        {
          id: 'gemini-4-neon-low',
          displayName: 'Gemini 4 Neon (Low)',
          familyId: 'gemini-4-neon',
          familyLabel: 'Gemini 4 Neon',
          desc: 'Frontier reasoning with Low → XHigh thinking budget',
          effort: 'low',
          variantKey: 'low',
          variantLabel: 'Low',
          shortLabel: 'Neon · Low',
          provider: 'google',
          quotaGroup: 'gemini',
        },
        {
          id: 'gemini-4-neon-medium',
          displayName: 'Gemini 4 Neon (Medium)',
          familyId: 'gemini-4-neon',
          familyLabel: 'Gemini 4 Neon',
          desc: 'Frontier reasoning with Low → XHigh thinking budget',
          effort: 'medium',
          variantKey: 'medium',
          variantLabel: 'Med',
          shortLabel: 'Neon · Med',
          provider: 'google',
          quotaGroup: 'gemini',
        },
        {
          id: 'gemini-4-neon-high',
          displayName: 'Gemini 4 Neon (High)',
          familyId: 'gemini-4-neon',
          familyLabel: 'Gemini 4 Neon',
          desc: 'Frontier reasoning with Low → XHigh thinking budget',
          effort: 'high',
          variantKey: 'high',
          variantLabel: 'High',
          shortLabel: 'Neon · High',
          provider: 'google',
          quotaGroup: 'gemini',
        },
        {
          id: 'gemini-4-neon-xhigh',
          displayName: 'Gemini 4 Neon (XHigh)',
          familyId: 'gemini-4-neon',
          familyLabel: 'Gemini 4 Neon',
          desc: 'Frontier reasoning with Low → XHigh thinking budget',
          effort: 'xhigh',
          variantKey: 'xhigh',
          variantLabel: 'XHigh',
          shortLabel: 'Neon · XHigh',
          provider: 'google',
          quotaGroup: 'gemini',
        },
        {
          id: 'gemini-4-carbon-low',
          displayName: 'Gemini 4 Carbon (Low)',
          familyId: 'gemini-4-carbon',
          familyLabel: 'Gemini 4 Carbon',
          desc: 'Deep engineering & multi-file architecture reasoning',
          effort: 'low',
          variantKey: 'low',
          variantLabel: 'Low',
          shortLabel: 'Carbon · Low',
          provider: 'google',
          quotaGroup: 'gemini',
        },
        {
          id: 'gemini-4-carbon-medium',
          displayName: 'Gemini 4 Carbon (Medium)',
          familyId: 'gemini-4-carbon',
          familyLabel: 'Gemini 4 Carbon',
          desc: 'Deep engineering & multi-file architecture reasoning',
          effort: 'medium',
          variantKey: 'medium',
          variantLabel: 'Med',
          shortLabel: 'Carbon · Med',
          provider: 'google',
          quotaGroup: 'gemini',
        },
        {
          id: 'gemini-4-carbon-high',
          displayName: 'Gemini 4 Carbon (High)',
          familyId: 'gemini-4-carbon',
          familyLabel: 'Gemini 4 Carbon',
          desc: 'Deep engineering & multi-file architecture reasoning',
          effort: 'high',
          variantKey: 'high',
          variantLabel: 'High',
          shortLabel: 'Carbon · High',
          provider: 'google',
          quotaGroup: 'gemini',
        },
        {
          id: 'gemini-4-hydrogen-low',
          displayName: 'Gemini 4 Hydrogen (Low)',
          familyId: 'gemini-4-hydrogen',
          familyLabel: 'Gemini 4 Hydrogen',
          desc: 'Fast everyday coding with Low → XHigh thinking levels',
          effort: 'low',
          variantKey: 'low',
          variantLabel: 'Low',
          shortLabel: 'Hydrogen · Low',
          provider: 'google',
          quotaGroup: 'gemini',
        },
        {
          id: 'gemini-4-hydrogen-medium',
          displayName: 'Gemini 4 Hydrogen (Medium)',
          familyId: 'gemini-4-hydrogen',
          familyLabel: 'Gemini 4 Hydrogen',
          desc: 'Fast everyday coding with Low → XHigh thinking levels',
          effort: 'medium',
          variantKey: 'medium',
          variantLabel: 'Med',
          shortLabel: 'Hydrogen · Med',
          provider: 'google',
          quotaGroup: 'gemini',
        },
        {
          id: 'gemini-4-hydrogen-high',
          displayName: 'Gemini 4 Hydrogen (High)',
          familyId: 'gemini-4-hydrogen',
          familyLabel: 'Gemini 4 Hydrogen',
          desc: 'Fast everyday coding with Low → XHigh thinking levels',
          effort: 'high',
          variantKey: 'high',
          variantLabel: 'High',
          shortLabel: 'Hydrogen · High',
          provider: 'google',
          quotaGroup: 'gemini',
        },
        {
          id: 'gemini-4-hydrogen-xhigh',
          displayName: 'Gemini 4 Hydrogen (XHigh)',
          familyId: 'gemini-4-hydrogen',
          familyLabel: 'Gemini 4 Hydrogen',
          desc: 'Fast everyday coding with Low → XHigh thinking levels',
          effort: 'xhigh',
          variantKey: 'xhigh',
          variantLabel: 'XHigh',
          shortLabel: 'Hydrogen · XHigh',
          provider: 'google',
          quotaGroup: 'gemini',
        },
        {
          id: 'claude-opus-5-5-low',
          displayName: 'Claude Opus 5.5 (Low)',
          familyId: 'claude-opus-5-5',
          familyLabel: 'Claude Opus 5.5',
          desc: 'Anthropic frontier reasoning (uses Partner 3P quota)',
          effort: 'low',
          variantKey: 'low',
          variantLabel: 'Low',
          shortLabel: 'Opus 5.5 · Low',
          provider: 'partner',
          quotaGroup: '3p',
        },
        {
          id: 'claude-opus-5-5-medium',
          displayName: 'Claude Opus 5.5 (Medium)',
          familyId: 'claude-opus-5-5',
          familyLabel: 'Claude Opus 5.5',
          desc: 'Anthropic frontier reasoning (uses Partner 3P quota)',
          effort: 'medium',
          variantKey: 'medium',
          variantLabel: 'Med',
          shortLabel: 'Opus 5.5 · Med',
          provider: 'partner',
          quotaGroup: '3p',
        },
        {
          id: 'claude-opus-5-5-high',
          displayName: 'Claude Opus 5.5 (High)',
          familyId: 'claude-opus-5-5',
          familyLabel: 'Claude Opus 5.5',
          desc: 'Anthropic frontier reasoning (uses Partner 3P quota)',
          effort: 'high',
          variantKey: 'high',
          variantLabel: 'High',
          shortLabel: 'Opus 5.5 · High',
          provider: 'partner',
          quotaGroup: '3p',
        },
        {
          id: 'claude-sonnet-5-5-low',
          displayName: 'Claude Sonnet 5.5 (Low)',
          familyId: 'claude-sonnet-5-5',
          familyLabel: 'Claude Sonnet 5.5',
          desc: 'Balanced Anthropic coding model (uses Partner 3P quota)',
          effort: 'low',
          variantKey: 'low',
          variantLabel: 'Low',
          shortLabel: 'Sonnet 5.5 · Low',
          provider: 'partner',
          quotaGroup: '3p',
        },
        {
          id: 'claude-sonnet-5-5-medium',
          displayName: 'Claude Sonnet 5.5 (Medium)',
          familyId: 'claude-sonnet-5-5',
          familyLabel: 'Claude Sonnet 5.5',
          desc: 'Balanced Anthropic coding model (uses Partner 3P quota)',
          effort: 'medium',
          variantKey: 'medium',
          variantLabel: 'Med',
          shortLabel: 'Sonnet 5.5 · Med',
          provider: 'partner',
          quotaGroup: '3p',
        },
        {
          id: 'claude-sonnet-5-5-high',
          displayName: 'Claude Sonnet 5.5 (High)',
          familyId: 'claude-sonnet-5-5',
          familyLabel: 'Claude Sonnet 5.5',
          desc: 'Balanced Anthropic coding model (uses Partner 3P quota)',
          effort: 'high',
          variantKey: 'high',
          variantLabel: 'High',
          shortLabel: 'Sonnet 5.5 · High',
          provider: 'partner',
          quotaGroup: '3p',
        },
      ],
    },
    claude: {
      cliBrand: 'claude',
      supportsEffortCommand: true,
      effortLevels: ['low', 'medium', 'high', 'max'],
      models: [
        {
          id: 'sonnet',
          displayName: 'Claude Sonnet (Recommended)',
          familyId: 'claude-sonnet',
          familyLabel: 'Claude Sonnet',
          desc: 'Fast, high-capability everyday software engineering model',
          variantKey: 'sonnet',
          variantLabel: 'Sonnet',
          shortLabel: 'Sonnet',
          provider: 'anthropic',
          quotaGroup: 'claude',
        },
        {
          id: 'opus',
          displayName: 'Claude Opus',
          familyId: 'claude-opus',
          familyLabel: 'Claude Opus',
          desc: 'Deepest frontier reasoning for architecture & complex debugging',
          variantKey: 'opus',
          variantLabel: 'Opus',
          shortLabel: 'Opus',
          provider: 'anthropic',
          quotaGroup: 'claude',
        },
        {
          id: 'haiku',
          displayName: 'Claude Haiku',
          familyId: 'claude-haiku',
          familyLabel: 'Claude Haiku',
          desc: 'Fastest lightweight responses for quick edits and lookups',
          variantKey: 'haiku',
          variantLabel: 'Haiku',
          shortLabel: 'Haiku',
          provider: 'anthropic',
          quotaGroup: 'claude',
        },
      ],
    },
    codex: {
      cliBrand: 'codex',
      supportsEffortCommand: false,
      effortLevels: [],
      models: [
        {
          id: 'gpt-5.4',
          displayName: 'GPT-5.4',
          familyId: 'gpt-5.4',
          familyLabel: 'GPT-5.4',
          desc: 'Flagship coding and reasoning model',
          variantKey: 'gpt-5.4',
          variantLabel: 'GPT-5.4',
          shortLabel: 'GPT-5.4',
          provider: 'openai',
          quotaGroup: 'codex',
        },
        {
          id: 'gpt-5.3-codex',
          displayName: 'GPT-5.3 Codex',
          familyId: 'gpt-5.3-codex',
          familyLabel: 'GPT-5.3 Codex',
          desc: 'Agentic software engineering specialist',
          variantKey: 'gpt-5.3-codex',
          variantLabel: 'GPT-5.3 Codex',
          shortLabel: 'GPT-5.3 Codex',
          provider: 'openai',
          quotaGroup: 'codex',
        },
        {
          id: 'o3',
          displayName: 'o3',
          familyId: 'o3',
          familyLabel: 'o3',
          desc: 'Deep analytical reasoning model',
          variantKey: 'o3',
          variantLabel: 'o3',
          shortLabel: 'o3',
          provider: 'openai',
          quotaGroup: 'codex',
        },
        {
          id: 'o4-mini',
          displayName: 'o4-mini',
          familyId: 'o4-mini',
          familyLabel: 'o4-mini',
          desc: 'Fast, cost-efficient reasoning model',
          variantKey: 'o4-mini',
          variantLabel: 'o4-mini',
          shortLabel: 'o4-mini',
          provider: 'openai',
          quotaGroup: 'codex',
        },
      ],
    },
  };

  function buildFamiliesClientSide(models) {
    const map = new Map();
    for (const m of models || []) {
      if (!m || !m.id) continue;
      const fid = m.familyId || m.id;
      let fam = map.get(fid);
      if (!fam) {
        fam = {
          familyId: fid,
          familyLabel: m.familyLabel || m.displayName || m.id,
          desc: m.desc || '',
          provider: m.provider || 'google',
          quotaGroup: m.quotaGroup || 'gemini',
          isOrchestrator: Boolean(m.isOrchestrator),
          variants: [],
        };
        map.set(fid, fam);
      }
      fam.variants.push({
        id: m.id,
        displayName: m.displayName || m.id,
        effort: m.effort || '',
        variantKey: m.variantKey || m.effort || m.id,
        variantLabel: m.variantLabel || m.displayName || m.id,
        shortLabel: m.shortLabel || m.displayName || m.id,
      });
    }
    const families = Array.from(map.values());
    for (const fam of families) {
      const preferred =
        fam.variants.find((v) => v.effort === 'high') ||
        fam.variants.find((v) => v.effort === 'medium') ||
        fam.variants[0];
      fam.defaultModelId = preferred ? preferred.id : '';
      fam.supportedEfforts = fam.variants.map((v) => v.effort).filter(Boolean);
    }
    return families;
  }

  for (const key of Object.keys(DEFAULT_FALLBACK_CATALOGS)) {
    const cat = DEFAULT_FALLBACK_CATALOGS[key];
    cat.families = buildFamiliesClientSide(cat.models);
  }

  const COMMAND_CATALOG = {
    antigravity: [
      {
        cmd: '/model',
        label: '/model',
        argsHint: '[model]',
        desc: 'Choose reasoning model & thinking effort (opens visual selector)',
        openModelPicker: true,
        category: 'Model',
      },
      {
        cmd: '/effort',
        label: '/effort',
        argsHint: '<low|medium|high|xhigh>',
        desc: 'Adjust reasoning effort budget for active model',
        openModelPicker: true,
        focusEffort: true,
        category: 'Model',
      },
      {
        cmd: '/plan',
        label: '/plan',
        argsHint: '[task]',
        desc: 'Plan step-by-step before execution',
        insertText: '/plan ',
        category: 'Planning',
      },
      {
        cmd: '/goal',
        label: '/goal',
        argsHint: '<objective>',
        desc: 'Run autonomously until goal is verified complete',
        insertText: '/goal ',
        category: 'Reasoning',
      },
      {
        cmd: '/grill-me',
        label: '/grill-me',
        argsHint: '[task]',
        desc: 'Interactive design interview to align on decisions first',
        insertText: '/grill-me ',
        category: 'Planning',
      },
      {
        cmd: '/boost',
        label: '/boost',
        argsHint: '<task>',
        desc: 'Deep multi-perspective thinking, planning & verification',
        insertText: '/boost ',
        category: 'Reasoning',
      },
      {
        cmd: '/teamwork',
        label: '/teamwork',
        argsHint: '<task>',
        desc: 'Launch collaborative autonomous multi-agent team',
        insertText: '/teamwork ',
        category: 'Reasoning',
      },
      {
        cmd: '/compact',
        label: '/compact',
        argsHint: '',
        desc: 'Compact & summarize conversation context',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Context',
      },
      {
        cmd: '/learn',
        label: '/learn',
        argsHint: '[instruction]',
        desc: 'Persist correction or setup as a reusable rule/skill',
        insertText: '/learn ',
        category: 'Memory',
      },
      {
        cmd: '/fork',
        label: '/fork',
        argsHint: '[project]',
        desc: 'Branch conversation into a new parallel session',
        insertText: '/fork ',
        category: 'Session',
      },
      {
        cmd: '/usage',
        label: '/usage',
        argsHint: '',
        desc: 'Display model quota & plan allowance',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Info',
      },
      {
        cmd: '/clear',
        label: '/clear',
        argsHint: '',
        desc: 'Clear & start a fresh conversation',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Session',
      },
      {
        cmd: '/help',
        label: '/help',
        argsHint: '',
        desc: 'Show CLI commands and keyboard shortcuts',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Info',
      },
      {
        cmd: 'mode:cycle',
        label: '⇄ Cycle Execution Mode',
        argsHint: 'Shift+Tab',
        desc: 'Cycle mode (default → accept-edits → auto → plan)',
        sendKey: 'shift+Tab',
        category: 'Mode',
      },
    ],

    claude: [
      {
        cmd: '/model',
        label: '/model',
        argsHint: '[model]',
        desc: 'Select or switch Claude model & thinking effort',
        openModelPicker: true,
        category: 'Model',
      },
      {
        cmd: '/effort',
        label: '/effort',
        argsHint: '<low|medium|high|max>',
        desc: 'Adjust extended thinking effort',
        openModelPicker: true,
        focusEffort: true,
        category: 'Model',
      },
      {
        cmd: '/compact',
        label: '/compact',
        argsHint: '[instructions]',
        desc: 'Compact conversation context to free token space',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Context',
      },
      {
        cmd: '/plan',
        label: '/plan',
        argsHint: '[task]',
        desc: 'Enter plan mode before making edits',
        insertText: '/plan ',
        category: 'Planning',
      },
      {
        cmd: '/review',
        label: '/review',
        argsHint: '',
        desc: 'Review active git changes or pull request',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Tools',
      },
      {
        cmd: '/cost',
        label: '/cost',
        argsHint: '',
        desc: 'Display session token usage & API cost',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Info',
      },
      {
        cmd: '/memory',
        label: '/memory',
        argsHint: '',
        desc: 'Inspect or edit CLAUDE.md project memory',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Memory',
      },
      {
        cmd: '/init',
        label: '/init',
        argsHint: '',
        desc: 'Generate CLAUDE.md codebase guide',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Setup',
      },
      {
        cmd: '/doctor',
        label: '/doctor',
        argsHint: '',
        desc: 'Diagnose Claude Code installation & config',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Info',
      },
      {
        cmd: '/clear',
        label: '/clear',
        argsHint: '',
        desc: 'Clear conversation history',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Session',
      },
      {
        cmd: 'mode:cycle',
        label: '⇄ Cycle Permission Mode',
        argsHint: 'Shift+Tab',
        desc: 'Cycle normal → auto-accept edits → plan mode',
        sendKey: 'shift+Tab',
        category: 'Mode',
      },
    ],

    codex: [
      {
        cmd: '/model',
        label: '/model',
        argsHint: '[model]',
        desc: 'Choose Codex model',
        openModelPicker: true,
        category: 'Model',
      },
      {
        cmd: '/compact',
        label: '/compact',
        argsHint: '',
        desc: 'Compact conversation history to free context',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Context',
      },
      {
        cmd: '/review',
        label: '/review',
        argsHint: '',
        desc: 'Review working tree changes',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Tools',
      },
      {
        cmd: '/diff',
        label: '/diff',
        argsHint: '',
        desc: 'Show git diff including untracked files',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Tools',
      },
      {
        cmd: '/approval',
        label: '/approval',
        argsHint: '',
        desc: 'Switch approval policy (Suggest / Auto Edit / Full Auto)',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Mode',
      },
      {
        cmd: '/status',
        label: '/status',
        argsHint: '',
        desc: 'Display session configuration and token usage',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Info',
      },
      {
        cmd: '/new',
        label: '/new',
        argsHint: '',
        desc: 'Start a fresh Codex conversation',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Session',
      },
      {
        cmd: '/clear',
        label: '/clear',
        argsHint: '',
        desc: 'Clear screen and reset conversation',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Session',
      },
    ],

    shell: [
      {
        cmd: 'git status',
        label: 'git status',
        argsHint: '',
        desc: 'Check working tree status',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Git',
      },
      {
        cmd: 'git diff',
        label: 'git diff',
        argsHint: '',
        desc: 'Inspect unstaged changes',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Git',
      },
      {
        cmd: 'npm test',
        label: 'npm test',
        argsHint: '',
        desc: 'Run project test suite',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Build',
      },
      {
        cmd: 'ctrl+l',
        label: 'Clear Screen',
        argsHint: 'Ctrl+L',
        desc: 'Clear terminal display',
        sendKey: 'ctrl+l',
        category: 'Shell',
      },
    ],
  };

  function detectCliProfile(summary) {
    const s = summary || {};
    const brand = String(s.cliBrand || '').toLowerCase();
    const cmd = String(s.fgCommand || '').toLowerCase();
    if (brand === 'antigravity' || cmd === 'agy' || cmd.startsWith('agy ')) return 'antigravity';
    if (brand === 'claude' || cmd === 'claude' || cmd.startsWith('claude ')) return 'claude';
    if (brand === 'codex' || cmd === 'codex' || cmd.startsWith('codex ')) return 'codex';
    return 'shell';
  }

  function supportsModeCycle(summary) {
    const profile = detectCliProfile(summary);
    return profile === 'antigravity' || profile === 'claude';
  }

  function supportsModelSelection(summary) {
    const profile = detectCliProfile(summary);
    return profile === 'antigravity' || profile === 'claude' || profile === 'codex';
  }

  function getCommandsForSession(summary) {
    const profile = detectCliProfile(summary);
    return COMMAND_CATALOG[profile] || COMMAND_CATALOG.shell;
  }

  function getFallbackCatalog(profile) {
    return DEFAULT_FALLBACK_CATALOGS[profile] || DEFAULT_FALLBACK_CATALOGS.antigravity;
  }

  /**
   * Matches either `/cmd` command tokens OR `/model <filter>` and `/effort <filter>`
   * live model/effort choices right inside the slash autocomplete menu.
   */
  function matchSlashAutocomplete(summary, rawText, catalogOverride = null) {
    const txt = String(rawText || '');
    if (!txt.startsWith('/')) return null;
    if (FS_PATH_PREFIX_RE.test(txt)) return null;
    if (txt.includes('\n')) return null;

    const profile = detectCliProfile(summary);
    const catalog = catalogOverride || getFallbackCatalog(profile);

    // 1. Live `/model <query>` argument completion
    const modelArgMatch = txt.match(/^\/model\s+(.*)$/i);
    if (modelArgMatch && supportsModelSelection(summary)) {
      const qTokens = modelArgMatch[1]
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);
      const models = (catalog && Array.isArray(catalog.models) ? catalog.models : []).filter(
        (m) => {
          if (qTokens.length === 0) return true;
          const hay = `${m.id} ${m.displayName} ${m.familyLabel || ''} ${m.effort || ''}`.toLowerCase();
          return qTokens.every((tok) => hay.includes(tok));
        }
      );
      if (models.length > 0) {
        return models.slice(0, 14).map((m) => ({
          cmd: `/model ${m.id}`,
          label: m.displayName || m.id,
          argsHint: m.id,
          desc: m.desc || `Switch session model to ${m.displayName || m.id}`,
          category: m.quotaGroup === '3p' ? 'Partner 3P' : 'Model',
          selectModelId: m.id,
          selectEffort: '',
        }));
      }
      return null;
    }

    // 2. Live `/effort <query>` argument completion
    const effortArgMatch = txt.match(/^\/effort\s+(.*)$/i);
    if (
      effortArgMatch &&
      catalog &&
      catalog.supportsEffortCommand &&
      Array.isArray(catalog.effortLevels)
    ) {
      const q = effortArgMatch[1].trim().toLowerCase();
      const levels = catalog.effortLevels.filter((lvl) => !q || lvl.startsWith(q));
      if (levels.length > 0) {
        return levels.map((lvl) => ({
          cmd: `/effort ${lvl}`,
          label: `/effort ${lvl}`,
          argsHint: EFFORT_LABELS[lvl] || lvl,
          desc: `Switch active model reasoning effort to ${EFFORT_LABELS[lvl] || lvl}`,
          category: 'Effort',
          selectModelId: '',
          selectEffort: lvl,
        }));
      }
      return null;
    }

    if (/\s/.test(txt)) return null;
    const query = txt.toLowerCase();
    const all = getCommandsForSession(summary);
    const matches = all.filter((item) => {
      if (item.cmd.startsWith('/')) {
        return item.cmd.toLowerCase().startsWith(query);
      }
      return query === '/' || item.label.toLowerCase().includes(query.slice(1));
    });
    return matches.length > 0 ? matches : null;
  }

  /**
   * Parses manual `/model` or `/effort` commands typed into Studio so bare `/model`
   * never traps the background CLI in an unseen TUI picker, and exact `/model <slug>`
   * switches route cleanly through `setSessionModel`.
   */
  function classifyModelSlashInput(summary, rawText, catalogOverride = null) {
    if (!supportsModelSelection(summary)) return null;
    const trimmed = String(rawText || '').trim();
    if (!trimmed.startsWith('/') || trimmed.includes('\n')) return null;

    if (/^\/model$/i.test(trimmed)) {
      return { kind: 'open-picker', focusEffort: false };
    }
    if (/^\/effort$/i.test(trimmed)) {
      return { kind: 'open-picker', focusEffort: true };
    }

    const effortMatch = trimmed.match(/^\/effort\s+([A-Za-z0-9_-]+)$/i);
    if (effortMatch) {
      const lvl = effortMatch[1].toLowerCase();
      if (['none', 'low', 'medium', 'high', 'xhigh', 'max'].includes(lvl)) {
        return { kind: 'switch-model', modelId: '', effort: lvl };
      }
    }

    const modelOnlyMatch = trimmed.match(/^\/model\s+([A-Za-z0-9._:/-]+)$/i);
    if (modelOnlyMatch) {
      return { kind: 'switch-model', modelId: modelOnlyMatch[1], effort: '' };
    }

    // Check exact display name match (e.g. `/model Gemini 4 Neon (High)`) without trailing prompt
    const modelRestMatch = trimmed.match(/^\/model\s+(.+)$/i);
    if (modelRestMatch) {
      const rest = modelRestMatch[1].trim().replace(/^["']+|["']+$/g, '');
      const profile = detectCliProfile(summary);
      const catalog = catalogOverride || getFallbackCatalog(profile);
      const exactDisplay = ((catalog && catalog.models) || []).find(
        (m) => m && m.displayName && m.displayName.toLowerCase() === rest.toLowerCase()
      );
      if (exactDisplay) {
        return { kind: 'switch-model', modelId: exactDisplay.id, effort: '' };
      }
    }

    return null;
  }

  function resolveActiveSelectionState(summary, catalog) {
    const s = summary || {};
    const rawId = String(s.modelId || '').trim().toLowerCase();
    const rawName = String(s.modelName || '').trim().toLowerCase();
    const rawFamily = String(s.modelFamily || '').trim().toLowerCase();
    const rawEffort = String(s.reasoningEffort || '').trim().toLowerCase();
    const models = (catalog && Array.isArray(catalog.models) && catalog.models) || [];

    let matched =
      models.find((m) => m.id.toLowerCase() === rawId) ||
      models.find((m) => (m.displayName || '').toLowerCase() === rawName) ||
      models.find((m) => m.id.toLowerCase() === rawName);

    if (!matched && rawFamily) {
      matched =
        models.find(
          (m) =>
            (m.familyId || '').toLowerCase() === rawFamily &&
            (!rawEffort || (m.effort || '').toLowerCase() === rawEffort)
        ) || models.find((m) => (m.familyId || '').toLowerCase() === rawFamily);
    }

    if (!matched && rawName) {
      if (rawName.includes('orchestrator')) {
        const key = rawName.includes('neon')
          ? 'neon'
          : rawName.includes('argon')
            ? 'argon'
            : 'carbon';
        matched = models.find((m) => m.isOrchestrator && m.variantKey === key);
      } else {
        matched = models.find((m) => rawName.includes((m.familyLabel || '').toLowerCase()));
      }
    }

    return {
      activeModelId: matched ? matched.id : s.modelId || '',
      activeFamilyId: matched ? matched.familyId : s.modelFamily || '',
      activeEffort: (matched && matched.effort) || rawEffort || '',
      activeDisplay:
        s.modelName || (matched && matched.displayName) || (catalog && catalog.defaultModel) || '',
      activeShort: s.modelShort || (matched && matched.shortLabel) || '',
      isOrchestrator: Boolean(
        (matched && matched.isOrchestrator) || rawName.includes('orchestrator')
      ),
    };
  }

  function formatMentionToken(filePath, isAiCli) {
    const p = String(filePath || '').trim();
    if (!p) return '';
    if (!isAiCli) {
      return /\s/.test(p) ? `"${p.replace(/"/g, '\\"')}"` : p;
    }
    return /\s/.test(p) ? `@"${p.replace(/"/g, '\\"')}"` : `@${p}`;
  }

  /**
   * Build the text + optional native X11 image paste payload for staged Studio attachments.
   */
  function buildSubmissionWithAttachments(
    summary,
    attachments,
    userText,
    { preferNativeImagePaste = false } = {}
  ) {
    const list = Array.isArray(attachments) ? attachments.filter((a) => a && a.filePath) : [];
    const profile = detectCliProfile(summary);
    const isAi = profile !== 'shell';
    const useNativePaste =
      typeof preferNativeImagePaste === 'function'
        ? Boolean(preferNativeImagePaste(summary))
        : Boolean(preferNativeImagePaste);
    const imagePaths = [];
    const mentionTokens = [];

    for (const att of list) {
      const ext = String(att.ext || att.filePath || '').toLowerCase();
      const isNativePasteImg =
        useNativePaste &&
        (profile === 'antigravity' || profile === 'claude' || profile === 'codex') &&
        att.kind === 'image' &&
        /\.(png|jpe?g|webp|gif|bmp)$/.test(ext);
      if (isNativePasteImg) {
        imagePaths.push(att.filePath);
      } else {
        const tok = formatMentionToken(att.filePath, isAi);
        if (tok) mentionTokens.push(tok);
      }
    }

    const trimmedUser = String(userText || '').trim();
    let finalText = String(userText || '');
    if (mentionTokens.length > 0) {
      const prefix = mentionTokens.join(' ');
      finalText = trimmedUser ? `${prefix}\n${userText}` : prefix;
    }
    return {
      text: finalText,
      imagePaths,
    };
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        const comma = res.indexOf(',');
        resolve({
          dataUrl: res,
          base64: comma !== -1 ? res.slice(comma + 1) : res,
        });
      };
      reader.onerror = () => reject(new Error('Failed to read file'));
      reader.readAsDataURL(file);
    });
  }

  function transcodeDataUrlToPng(dataUrl) {
    return new Promise((resolve) => {
      if (
        typeof document === 'undefined' ||
        typeof Image === 'undefined' ||
        !dataUrl ||
        !dataUrl.startsWith('data:image/')
      ) {
        resolve(null);
        return;
      }
      const img = new Image();
      img.onload = () => {
        try {
          const w = img.naturalWidth || img.width;
          const h = img.naturalHeight || img.height;
          if (!w || !h) {
            resolve(null);
            return;
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.drawImage(img, 0, 0);
          const pngUrl = canvas.toDataURL('image/png');
          const comma = pngUrl.indexOf(',');
          if (comma === -1 || !pngUrl.startsWith('data:image/png;base64,')) {
            resolve(null);
            return;
          }
          resolve({
            dataUrl: pngUrl,
            base64: pngUrl.slice(comma + 1),
          });
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = dataUrl;
    });
  }

  async function normalizeBrowserFilePayload(file) {
    const rawName = (file && file.name ? String(file.name).trim() : '') || `screenshot-${Date.now()}.png`;
    const mime = String((file && file.type) || '').toLowerCase();
    const { dataUrl, base64 } = await readFileAsBase64(file);
    const isDirectWebImage = /^image\/(png|jpe?g|webp|gif)$/i.test(mime);
    const looksNonStandardImage =
      (mime.startsWith('image/') && !isDirectWebImage) ||
      /\.(bmp|dib|tiff?|avif|heic|heif)$/i.test(rawName);
    if (looksNonStandardImage) {
      const png = await transcodeDataUrlToPng(dataUrl);
      if (png && png.base64) {
        const cleanPngName = rawName.replace(/\.[a-z0-9]+$/i, '') + '.png';
        return {
          fileName: cleanPngName,
          dataUrl: png.dataUrl,
          base64: png.base64,
        };
      }
    }
    return {
      fileName: rawName,
      dataUrl,
      base64,
    };
  }

  function formatBytesShort(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`;
    if (n >= 1024) return `${Math.round(n / 1024)} KB`;
    return `${n} B`;
  }

  /**
   * Attaches Studio Composer capabilities (`/` Command Palette, `⇄ Mode` cycler,
   * `✦ Model & Effort` interactive selector, `📎` File/Image Picker, Clipboard
   * Screenshot Paste, & Drag-and-Drop attachments) to any Studio composer `<form>`.
   */
  function mountStudioComposerController(opts) {
    const {
      formEl,
      inputEl,
      dropTargetEl,
      getSummary,
      getQuota, // optional () => quotaSnapshot
      onListModels, // optional async (cliBrand, { forceRefresh }) => catalog
      onSelectModel, // optional async ({ modelId, effort }) => { ok, model, error }
      onPickDesktopFiles,
      onStageDesktopPaths, // optional async (paths[]) => stagedItems[]
      onReadNativeClipboardMedia, // optional async () => { ok, kind: 'image'|'files', ... }
      onReadNativeClipboardText, // optional async () => string
      onStageBrowserFile,
      onExecuteCommand,
      onAutoResize,
      preferNativeImagePaste = false,
    } = opts;

    if (!formEl || !inputEl) return null;

    const state = {
      attachments: [],
      pendingTasks: new Set(),
      noticeText: '',
      noticeTone: 'info',
      noticeTimer: null,
      menuOpen: false,
      menuPinnedByBtn: false,
      menuItems: [],
      menuIndex: 0,
      suppressedSlashPrefix: '',
      modelPickerOpen: false,
      modelCatalogByBrand: {},
      modelLoading: false,
      modelStatusNote: '',
      modelStatusTone: 'ok',
    };

    formEl.classList.add('studio-composer-form');

    // 1. Staged Attachments Strip (above form controls)
    const attachStrip = document.createElement('div');
    attachStrip.className = 'studio-attach-strip hidden';
    formEl.parentNode.insertBefore(attachStrip, formEl);

    // 2. Floating `/` Command Palette Popover (above composer)
    const cmdPopover = document.createElement('div');
    cmdPopover.className = 'studio-cmd-popover hidden';
    cmdPopover.setAttribute('role', 'listbox');
    formEl.parentNode.insertBefore(cmdPopover, formEl);

    // 3. Floating `✦ Model & Effort` Visual Selector Popover (above composer)
    const modelPopover = document.createElement('div');
    modelPopover.className = 'studio-model-popover hidden';
    modelPopover.setAttribute('role', 'dialog');
    modelPopover.setAttribute('aria-label', 'Model and reasoning effort selector');
    formEl.parentNode.insertBefore(modelPopover, formEl);

    // 4. Hidden `<input type="file" multiple>`
    const hiddenFileInput = document.createElement('input');
    hiddenFileInput.type = 'file';
    hiddenFileInput.multiple = true;
    hiddenFileInput.className = 'hidden';
    hiddenFileInput.style.display = 'none';
    formEl.appendChild(hiddenFileInput);

    // 5. Left Tool Buttons inside form (`📎` Attach, `/` Commands, `⇄ Mode`, `✦ Model ▾`)
    const toolsCluster = document.createElement('div');
    toolsCluster.className = 'studio-composer-tools';

    const btnAttach = document.createElement('button');
    btnAttach.type = 'button';
    btnAttach.className = 'studio-tool-btn btn-studio-attach';
    btnAttach.textContent = '📎';
    btnAttach.title = 'Attach files or screenshots from disk';

    const btnPaste = document.createElement('button');
    btnPaste.type = 'button';
    btnPaste.className = 'studio-tool-btn btn-studio-paste';
    btnPaste.textContent = '📋';
    btnPaste.title = 'Paste screenshot or copied file from clipboard (Ctrl+V)';

    const btnSlash = document.createElement('button');
    btnSlash.type = 'button';
    btnSlash.className = 'studio-tool-btn btn-studio-slash';
    btnSlash.textContent = '/';
    btnSlash.title = 'Browse CLI slash commands & actions';

    const btnMode = document.createElement('button');
    btnMode.type = 'button';
    btnMode.className = 'studio-tool-btn btn-studio-mode hidden';
    btnMode.textContent = '⇄';
    btnMode.title = 'Cycle CLI execution mode (Shift+Tab)';

    const btnModel = document.createElement('button');
    btnModel.type = 'button';
    btnModel.className = 'studio-tool-btn btn-studio-model hidden';
    btnModel.textContent = '✦ Model ▾';
    btnModel.title = 'Switch active model & reasoning effort';

    toolsCluster.append(btnAttach, btnPaste, btnSlash, btnMode, btnModel);
    formEl.insertBefore(toolsCluster, inputEl);

    function getActiveCatalog(profile) {
      const cached = state.modelCatalogByBrand[profile];
      if (cached && Array.isArray(cached.models) && cached.models.length > 0) {
        if (!Array.isArray(cached.families) || cached.families.length === 0) {
          cached.families = buildFamiliesClientSide(cached.models);
        }
        return cached;
      }
      return getFallbackCatalog(profile);
    }

    async function ensureCatalogLoaded(profile, { forceRefresh = false } = {}) {
      if (typeof onListModels !== 'function') return getActiveCatalog(profile);
      if (!forceRefresh && state.modelCatalogByBrand[profile]) {
        return state.modelCatalogByBrand[profile];
      }
      state.modelLoading = true;
      if (state.modelPickerOpen) renderModelPicker();
      try {
        const res = await onListModels(profile, { forceRefresh });
        if (res && Array.isArray(res.models) && res.models.length > 0) {
          if (!Array.isArray(res.families) || res.families.length === 0) {
            res.families = buildFamiliesClientSide(res.models);
          }
          state.modelCatalogByBrand[profile] = res;
        }
      } catch {
        // fallback catalog stays active
      } finally {
        state.modelLoading = false;
        if (state.modelPickerOpen) renderModelPicker();
      }
      return getActiveCatalog(profile);
    }

    function syncSessionButtons() {
      const summary = typeof getSummary === 'function' ? getSummary() : null;
      const profile = detectCliProfile(summary);

      const canCycle = supportsModeCycle(summary);
      btnMode.classList.toggle('hidden', !canCycle);
      if (canCycle) {
        const modeName = summary && summary.cycleMode ? summary.cycleMode : '';
        btnMode.textContent = modeName ? `⇄ ${modeName}` : '⇄ Mode';
        btnMode.title = `Cycle CLI execution mode (Shift+Tab)${
          modeName ? ` — active: ${modeName}` : ''
        }`;
      }

      const canPickModel = supportsModelSelection(summary);
      btnModel.classList.toggle('hidden', !canPickModel);
      if (canPickModel) {
        const cat = getActiveCatalog(profile);
        const sel = resolveActiveSelectionState(summary, cat);
        const icon = profile === 'antigravity' ? '✦' : profile === 'claude' ? '✳' : '◈';
        const shortText = sel.activeShort || 'Model';
        btnModel.textContent = `${icon} ${shortText} ▾`;
        btnModel.title = sel.activeDisplay
          ? `Active model: ${sel.activeDisplay} — click to switch model or reasoning effort`
          : 'Choose reasoning model & thinking effort';
      } else if (state.modelPickerOpen) {
        closeModelPicker();
      }

      btnSlash.title =
        profile === 'antigravity'
          ? 'Antigravity CLI commands (/model, /effort, /plan, /goal, /compact…)'
          : profile === 'claude'
            ? 'Claude Code commands (/model, /effort, /compact, /plan, /review…)'
            : profile === 'codex'
              ? 'Codex CLI commands (/model, /compact, /review, /diff…)'
              : 'Quick shell commands';

      if (state.modelPickerOpen) {
        renderModelPicker();
      }
    }

    async function executeModelOrEffortSelection({ modelId = '', effort = '' } = {}) {
      const summary = typeof getSummary === 'function' ? getSummary() : null;
      const profile = detectCliProfile(summary);
      state.modelStatusNote = 'Switching…';
      state.modelStatusTone = 'ok';
      if (state.modelPickerOpen) renderModelPicker();

      if (typeof onSelectModel === 'function') {
        try {
          const res = await onSelectModel({ modelId, effort });
          if (res && res.ok) {
            const label =
              (res.model && (res.model.displayName || res.model.shortLabel || res.model.modelId)) ||
              modelId ||
              effort;
            state.modelStatusNote = `✓ Set to ${label}`;
            state.modelStatusTone = 'ok';
            syncSessionButtons();
            setTimeout(() => {
              closeModelPicker();
              inputEl.focus();
            }, 220);
            return res;
          }
          state.modelStatusNote = (res && res.error) || 'Failed to switch model';
          state.modelStatusTone = 'err';
          if (state.modelPickerOpen) renderModelPicker();
          return res;
        } catch (err) {
          state.modelStatusNote = (err && err.message) || 'Failed to switch model';
          state.modelStatusTone = 'err';
          if (state.modelPickerOpen) renderModelPicker();
          return { ok: false };
        }
      }

      // Fallback if onSelectModel isn't wired: send `/model <id>` or `/effort <lvl>` via Return
      const cmdText = modelId ? `/model ${modelId}` : effort ? `/effort ${effort}` : '';
      if (cmdText && typeof onExecuteCommand === 'function') {
        closeModelPicker();
        onExecuteCommand({
          text: cmdText,
          autoSubmit: true,
          submitKey: 'Return',
          isConfigCommand: true,
           profile,
        });
        inputEl.focus();
      }
      return { ok: true };
    }

    function closeModelPicker() {
      state.modelPickerOpen = false;
      state.modelStatusNote = '';
      modelPopover.classList.add('hidden');
      modelPopover.innerHTML = '';
      btnModel.classList.remove('active');
    }

    function openModelPicker({ focusEffort = false } = {}) {
      const summary = typeof getSummary === 'function' ? getSummary() : null;
      if (!supportsModelSelection(summary)) return;
      closeCommandMenu();
      const profile = detectCliProfile(summary);
      state.modelPickerOpen = true;
      state.modelStatusNote = '';
      btnModel.classList.add('active');
      renderModelPicker({ focusEffort });
      ensureCatalogLoaded(profile, { forceRefresh: false });
    }

    function formatQuotaHint(quotaGroup) {
      if (typeof getQuota !== 'function') return '';
      const q = getQuota();
      if (!q || !q.buckets) return '';
      if (quotaGroup === 'gemini' && q.buckets.gemini5h) {
        return `5h ${q.buckets.gemini5h.remainingPct}% left`;
      }
      if (quotaGroup === '3p' && q.buckets.partner5h) {
        return `3P 5h ${q.buckets.partner5h.remainingPct}% left`;
      }
      return '';
    }

    function renderModelPicker({ focusEffort = false } = {}) {
      if (!state.modelPickerOpen) return;
      const summary = typeof getSummary === 'function' ? getSummary() : null;
      const profile = detectCliProfile(summary);
      const catalog = getActiveCatalog(profile);
      const sel = resolveActiveSelectionState(summary, catalog);
      const families = Array.isArray(catalog.families)
        ? catalog.families
        : buildFamiliesClientSide(catalog.models);

      modelPopover.innerHTML = '';
      modelPopover.classList.remove('hidden');

      // 1. Header
      const head = document.createElement('div');
      head.className = 'studio-model-head';

      const titleWrap = document.createElement('div');
      titleWrap.className = 'studio-model-title-wrap';

      const titleEl = document.createElement('span');
      titleEl.className = 'studio-model-title';
      titleEl.textContent =
        profile === 'antigravity'
          ? '✦ Antigravity Model & Effort'
          : profile === 'claude'
            ? '✳ Claude Code Model & Effort'
            : '◈ OpenAI Codex Model';
      titleWrap.appendChild(titleEl);

      if (sel.activeDisplay) {
        const curBadge = document.createElement('span');
        curBadge.className = 'studio-model-active-pill';
        curBadge.textContent = sel.activeDisplay;
        titleWrap.appendChild(curBadge);
      }
      head.appendChild(titleWrap);

      const headActions = document.createElement('div');
      headActions.className = 'studio-model-head-actions';

      if (state.modelStatusNote) {
        const statusEl = document.createElement('span');
        statusEl.className = `studio-model-status is-${state.modelStatusTone}`;
        statusEl.textContent = state.modelStatusNote;
        headActions.appendChild(statusEl);
      }

      if (profile === 'antigravity' && typeof onListModels === 'function') {
        const refreshBtn = document.createElement('button');
        refreshBtn.type = 'button';
        refreshBtn.className = 'studio-model-refresh-btn';
        refreshBtn.disabled = state.modelLoading;
        refreshBtn.textContent = state.modelLoading ? '↻ Syncing…' : '↻ Refresh';
        refreshBtn.title = 'Query live account models from `agy models`';
        refreshBtn.addEventListener('click', () => {
          ensureCatalogLoaded(profile, { forceRefresh: true });
        });
        headActions.appendChild(refreshBtn);
      }

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'studio-model-close-btn';
      closeBtn.textContent = '×';
      closeBtn.title = 'Close (Esc)';
      closeBtn.addEventListener('click', () => {
        closeModelPicker();
        inputEl.focus();
      });
      headActions.appendChild(closeBtn);
      head.appendChild(headActions);
      modelPopover.appendChild(head);

      // 2. Active Reasoning Effort Quick Bar (when active model supports adjustable effort)
      const activeFamily = families.find((f) => f.familyId === sel.activeFamilyId);
      const quickEfforts =
        activeFamily && activeFamily.supportedEfforts && activeFamily.supportedEfforts.length > 1
          ? activeFamily.supportedEfforts
          : !sel.isOrchestrator && catalog.supportsEffortCommand && Array.isArray(catalog.effortLevels)
            ? catalog.effortLevels
            : [];

      if (quickEfforts.length > 0) {
        const effortBar = document.createElement('div');
        effortBar.className = `studio-effort-bar${focusEffort ? ' is-highlighted' : ''}`;

        const effLabel = document.createElement('span');
        effLabel.className = 'studio-effort-bar-label';
        effLabel.textContent = 'Reasoning Effort:';
        effortBar.appendChild(effLabel);

        const effPills = document.createElement('div');
        effPills.className = 'studio-effort-bar-pills';

        for (const lvl of quickEfforts) {
          const btn = document.createElement('button');
          btn.type = 'button';
          const isCur = sel.activeEffort === lvl;
          btn.className = `studio-effort-pill${isCur ? ' is-current' : ''}`;
          btn.textContent = EFFORT_LABELS[lvl] || lvl;
          btn.addEventListener('click', () => {
            if (activeFamily) {
              const exactVariant = activeFamily.variants.find((v) => v.effort === lvl);
              if (exactVariant) {
                executeModelOrEffortSelection({ modelId: exactVariant.id });
                return;
              }
            }
            executeModelOrEffortSelection({ effort: lvl });
          });
          effPills.appendChild(btn);
        }
        effortBar.appendChild(effPills);
        modelPopover.appendChild(effortBar);
      }

      // 3. Scrollable Model Families List (grouped by quota group on Antigravity)
      const body = document.createElement('div');
      body.className = 'studio-model-body';

      const renderFamilySection = (sectionTitle, quotaGroup, list) => {
        if (!list || list.length === 0) return;
        if (sectionTitle) {
          const secHead = document.createElement('div');
          secHead.className = 'studio-model-sec-head';
          const secName = document.createElement('span');
          secName.textContent = sectionTitle;
          secHead.appendChild(secName);

          const quotaHint = formatQuotaHint(quotaGroup);
          if (quotaHint) {
            const qEl = document.createElement('span');
            qEl.className = 'studio-model-quota-hint';
            qEl.textContent = quotaHint;
            secHead.appendChild(qEl);
          }
          body.appendChild(secHead);
        }

        for (const fam of list) {
          const isFamActive =
            fam.familyId === sel.activeFamilyId ||
            fam.variants.some((v) => v.id === sel.activeModelId);
          const card = document.createElement('div');
          card.className = `studio-model-family-card${isFamActive ? ' is-active' : ''}`;

          // Clicking main info area selects this model family (preserving effort if available)
          const mainBtn = document.createElement('button');
          mainBtn.type = 'button';
          mainBtn.className = 'studio-model-family-main';

          const nameRow = document.createElement('div');
          nameRow.className = 'studio-model-family-name-row';

          const check = document.createElement('span');
          check.className = 'studio-model-check';
          check.textContent = isFamActive ? '✓' : '○';
          nameRow.appendChild(check);

          const nameEl = document.createElement('span');
          nameEl.className = 'studio-model-family-name';
          nameEl.textContent = fam.familyLabel;
          nameRow.appendChild(nameEl);

          mainBtn.appendChild(nameRow);

          if (fam.desc) {
            const descEl = document.createElement('div');
            descEl.className = 'studio-model-family-desc';
            descEl.textContent = fam.desc;
            mainBtn.appendChild(descEl);
          }

          mainBtn.addEventListener('click', () => {
            let targetVariant = null;
            if (!fam.isOrchestrator && sel.activeEffort) {
              targetVariant = fam.variants.find((v) => v.effort === sel.activeEffort);
            }
            if (!targetVariant) {
              targetVariant =
                fam.variants.find((v) => v.id === fam.defaultModelId) || fam.variants[0];
            }
            if (targetVariant) {
              executeModelOrEffortSelection({ modelId: targetVariant.id });
            }
          });
          card.appendChild(mainBtn);

          if (fam.variants.length > 1) {
            const variantsWrap = document.createElement('div');
            variantsWrap.className = 'studio-model-variants';

            for (const v of fam.variants) {
              const vBtn = document.createElement('button');
              vBtn.type = 'button';
              const isExact =
                v.id === sel.activeModelId ||
                (isFamActive &&
                  ((!fam.isOrchestrator && v.effort && v.effort === sel.activeEffort) ||
                    (fam.isOrchestrator &&
                      sel.activeDisplay.toLowerCase().includes(v.variantKey.toLowerCase()))));
              vBtn.className = `studio-variant-pill${isExact ? ' is-current' : ''}`;
              vBtn.textContent = v.variantLabel;
              vBtn.title = `Switch to ${v.displayName} (${v.id})`;
              vBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                executeModelOrEffortSelection({ modelId: v.id });
              });
              variantsWrap.appendChild(vBtn);
            }
            card.appendChild(variantsWrap);
          }

          body.appendChild(card);
        }
      };

      if (profile === 'antigravity') {
        const geminiFams = families.filter((f) => f.quotaGroup !== '3p');
        const partnerFams = families.filter((f) => f.quotaGroup === '3p');
        renderFamilySection('Google DeepMind · Gemini', 'gemini', geminiFams);
        renderFamilySection('Partner Models · 3P Quota', '3p', partnerFams);
      } else {
        renderFamilySection('', '', families);
      }

      modelPopover.appendChild(body);

      // 4. Custom model slug footer (for Enterprise / custom API key models)
      const foot = document.createElement('div');
      foot.className = 'studio-model-foot';

      const customInput = document.createElement('input');
      customInput.type = 'text';
      customInput.className = 'studio-model-custom-input';
      customInput.placeholder =
        profile === 'antigravity'
          ? 'Custom model ID (e.g. gemini-4-argon-high)…'
          : 'Custom model ID…';
      customInput.autocomplete = 'off';

      const customBtn = document.createElement('button');
      customBtn.type = 'button';
      customBtn.className = 'studio-model-custom-btn';
      customBtn.textContent = 'Apply';

      const submitCustom = () => {
        const slug = customInput.value.trim();
        if (!slug) return;
        executeModelOrEffortSelection({ modelId: slug });
      };
      customBtn.addEventListener('click', submitCustom);
      customInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          submitCustom();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closeModelPicker();
          inputEl.focus();
        }
      });

      foot.append(customInput, customBtn);
      modelPopover.appendChild(foot);
    }

    function setAttachNotice(text, tone = 'info', durationMs = 3600) {
      if (state.noticeTimer) {
        clearTimeout(state.noticeTimer);
        state.noticeTimer = null;
      }
      state.noticeText = String(text || '').trim();
      state.noticeTone = tone;
      renderAttachments();
      if (state.noticeText && durationMs > 0) {
        state.noticeTimer = setTimeout(() => {
          state.noticeTimer = null;
          state.noticeText = '';
          renderAttachments();
        }, durationMs);
      }
    }

    function trackStagingTask(promise) {
      state.pendingTasks.add(promise);
      promise.finally(() => {
        state.pendingTasks.delete(promise);
      });
      return promise;
    }

    function renderAttachments() {
      attachStrip.innerHTML = '';
      if (state.attachments.length === 0 && !state.noticeText) {
        attachStrip.classList.add('hidden');
        btnAttach.classList.remove('has-items');
        return;
      }
      attachStrip.classList.remove('hidden');
      btnAttach.classList.toggle(
        'has-items',
        state.attachments.some((a) => a && !a.error)
      );

      state.attachments.forEach((att, idx) => {
        const chip = document.createElement('div');
        chip.className =
          `studio-attach-chip kind-${att.kind || 'document'}` +
          (att.pending ? ' is-pending' : '') +
          (att.error ? ' is-error' : '');

        if (att.kind === 'image' && att.previewUrl) {
          const thumb = document.createElement('img');
          thumb.className = 'studio-attach-thumb';
          thumb.src = att.previewUrl;
          thumb.alt = att.displayName || att.fileName || 'image';
          chip.appendChild(thumb);
        } else {
          const icon = document.createElement('span');
          icon.className = 'studio-attach-icon';
          icon.textContent = att.error
            ? '⚠'
            : att.pending
              ? '⏳'
              : att.kind === 'image'
                ? '🖼'
                : att.kind === 'pdf'
                  ? '📕'
                  : '📄';
          chip.appendChild(icon);
        }

        const meta = document.createElement('div');
        meta.className = 'studio-attach-meta';
        const nameEl = document.createElement('span');
        nameEl.className = 'studio-attach-name';
        nameEl.textContent = att.displayName || att.fileName || 'screenshot.png';
        meta.appendChild(nameEl);

        const subText = att.error
          ? att.error
          : att.pending
            ? 'Attaching…'
            : att.size
              ? formatBytesShort(att.size)
              : '';
        if (subText) {
          const sizeEl = document.createElement('span');
          sizeEl.className = 'studio-attach-size';
          sizeEl.textContent = subText;
          meta.appendChild(sizeEl);
        }
        chip.appendChild(meta);

        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'studio-attach-remove';
        rmBtn.textContent = '×';
        rmBtn.title = 'Remove attachment';
        rmBtn.addEventListener('click', () => {
          att.cancelled = true;
          const curIdx = state.attachments.indexOf(att);
          if (curIdx !== -1) {
            state.attachments.splice(curIdx, 1);
          } else {
            state.attachments.splice(idx, 1);
          }
          renderAttachments();
          inputEl.focus();
        });
        chip.appendChild(rmBtn);
        attachStrip.appendChild(chip);
      });

      if (state.noticeText) {
        const note = document.createElement('div');
        note.className = `studio-attach-notice tone-${state.noticeTone || 'info'}`;
        note.textContent = state.noticeText;
        attachStrip.appendChild(note);
      }
    }

    function closeCommandMenu() {
      state.menuOpen = false;
      state.menuPinnedByBtn = false;
      state.menuItems = [];
      state.menuIndex = 0;
      cmdPopover.classList.add('hidden');
      cmdPopover.innerHTML = '';
      btnSlash.classList.remove('active');
    }

    function applyCommandItem(item) {
      if (!item) return;
      closeCommandMenu();
      if (item.openModelPicker) {
        if (/^\/(model|effort)\s*$/i.test(inputEl.value.trim()) || inputEl.value.startsWith('/')) {
          inputEl.value = '';
          if (typeof onAutoResize === 'function') onAutoResize();
        }
        openModelPicker({ focusEffort: Boolean(item.focusEffort) });
        return;
      }
      if (item.selectModelId || item.selectEffort) {
        inputEl.value = '';
        if (typeof onAutoResize === 'function') onAutoResize();
        executeModelOrEffortSelection({
          modelId: item.selectModelId || '',
          effort: item.selectEffort || '',
        });
        inputEl.focus();
        return;
      }
      if (item.sendKey) {
        if (typeof onExecuteCommand === 'function') {
          onExecuteCommand({ sendKey: item.sendKey });
        }
        inputEl.focus();
        return;
      }
      if (item.insertText) {
        inputEl.value = item.insertText;
        if (typeof onAutoResize === 'function') onAutoResize();
        inputEl.focus();
        inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
        return;
      }
      if (item.autoSubmit) {
        inputEl.value = '';
        if (typeof onAutoResize === 'function') onAutoResize();
        if (typeof onExecuteCommand === 'function') {
          onExecuteCommand({
            text: item.cmd,
            autoSubmit: true,
            submitKey: item.submitKey || 'Return',
          });
        }
        inputEl.focus();
      }
    }

    function renderCommandMenu() {
      if (!state.menuOpen || state.menuItems.length === 0) {
        closeCommandMenu();
        return;
      }
      cmdPopover.innerHTML = '';
      cmdPopover.classList.remove('hidden');
      btnSlash.classList.toggle('active', true);

      const summary = typeof getSummary === 'function' ? getSummary() : null;
      const profile = detectCliProfile(summary);
      const head = document.createElement('div');
      head.className = 'studio-cmd-head';
      const headLabel =
        profile === 'antigravity'
          ? '✦ Antigravity CLI Commands'
          : profile === 'claude'
            ? '✳ Claude Code Commands'
            : profile === 'codex'
              ? '◈ OpenAI Codex Commands'
              : '›_ Quick Shell Actions';
      head.textContent = `${headLabel}  ·  ↑/↓ select · Enter run · Esc close`;
      cmdPopover.appendChild(head);

      const listEl = document.createElement('div');
      listEl.className = 'studio-cmd-list';

      state.menuItems.forEach((item, idx) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = `studio-cmd-row${idx === state.menuIndex ? ' is-active' : ''}`;

        const top = document.createElement('div');
        top.className = 'studio-cmd-row-main';

        const cmdSpan = document.createElement('span');
        cmdSpan.className = 'studio-cmd-name';
        cmdSpan.textContent = item.label;
        top.appendChild(cmdSpan);

        if (item.argsHint) {
          const hint = document.createElement('span');
          hint.className = 'studio-cmd-args';
          hint.textContent = item.argsHint;
          top.appendChild(hint);
        }

        const cat = document.createElement('span');
        cat.className = 'studio-cmd-cat';
        cat.textContent = item.category || '';
        top.appendChild(cat);

        const desc = document.createElement('div');
        desc.className = 'studio-cmd-desc';
        desc.textContent = item.desc || '';

        row.append(top, desc);
        row.addEventListener('mouseenter', () => {
          state.menuIndex = idx;
          for (const [i, child] of Array.from(listEl.children).entries()) {
            child.classList.toggle('is-active', i === idx);
          }
        });
        row.addEventListener('mousedown', (e) => {
          e.preventDefault();
        });
        row.addEventListener('click', () => {
          applyCommandItem(item);
        });
        listEl.appendChild(row);
      });

      cmdPopover.appendChild(listEl);
      const activeRow = listEl.children[state.menuIndex];
      if (activeRow && typeof activeRow.scrollIntoView === 'function') {
        activeRow.scrollIntoView({ block: 'nearest' });
      }
    }

    function updateAutocompleteFromInput() {
      const val = inputEl.value;
      if (state.suppressedSlashPrefix && val === state.suppressedSlashPrefix) {
        return;
      }
      state.suppressedSlashPrefix = '';
      const summary = typeof getSummary === 'function' ? getSummary() : null;
      const profile = detectCliProfile(summary);
      if (/^\/(model|effort)\b/i.test(val) && !state.modelCatalogByBrand[profile]) {
        ensureCatalogLoaded(profile, { forceRefresh: false }).then(() => {
          if (inputEl.value === val) updateAutocompleteFromInput();
        });
      }
      const matches = matchSlashAutocomplete(summary, val, getActiveCatalog(profile));
      if (matches && matches.length > 0) {
        if (state.modelPickerOpen) closeModelPicker();
        state.menuOpen = true;
        state.menuPinnedByBtn = false;
        state.menuItems = matches;
        state.menuIndex = Math.min(state.menuIndex, matches.length - 1);
        renderCommandMenu();
      } else if (!state.menuPinnedByBtn) {
        closeCommandMenu();
      }
    }

    function insertPlainTextIntoInput(text) {
      if (!text) return;
      const start = typeof inputEl.selectionStart === 'number' ? inputEl.selectionStart : inputEl.value.length;
      const end = typeof inputEl.selectionEnd === 'number' ? inputEl.selectionEnd : inputEl.value.length;
      inputEl.value = inputEl.value.slice(0, start) + text + inputEl.value.slice(end);
      const caret = start + text.length;
      inputEl.setSelectionRange(caret, caret);
      if (typeof onAutoResize === 'function') onAutoResize();
      updateAutocompleteFromInput();
      inputEl.focus();
    }

    function stageBase64Payload({
      fileName = '',
      dataBase64 = '',
      mimeType = 'image/png',
      size = 0,
      previewDataUrl = '',
    } = {}) {
      if (!dataBase64 || typeof onStageBrowserFile !== 'function') return Promise.resolve(false);
      const resolvedName = fileName || `screenshot-${Date.now()}.png`;
      const isImg = /^image\//i.test(mimeType) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(resolvedName);
      const localPreview =
        previewDataUrl || (isImg ? `data:${mimeType || 'image/png'};base64,${dataBase64}` : '');
      const slot = {
        pending: true,
        cancelled: false,
        kind: isImg ? 'image' : /\.pdf$/i.test(resolvedName) ? 'pdf' : 'document',
        displayName: resolvedName,
        fileName: resolvedName,
        size: size || Math.round((dataBase64.length * 3) / 4),
        previewUrl: localPreview,
      };
      state.noticeText = '';
      state.attachments.push(slot);
      renderAttachments();

      return trackStagingTask(
        (async () => {
          try {
            const staged = await onStageBrowserFile({
              fileName: resolvedName,
              dataBase64,
            });
            if (slot.cancelled) return false;
            if (staged && staged.ok && staged.filePath) {
              Object.assign(slot, staged, {
                pending: false,
                error: '',
                previewUrl:
                  staged.kind === 'image' ? localPreview || staged.assetUrl || '' : '',
              });
              renderAttachments();
              return true;
            }
            slot.pending = false;
            slot.error = (staged && staged.error) || 'Upload failed';
            renderAttachments();
            return false;
          } catch (err) {
            if (!slot.cancelled) {
              slot.pending = false;
              slot.error = (err && err.message) || 'Upload failed';
              renderAttachments();
            }
            return false;
          }
        })()
      );
    }

    async function stageDesktopPathList(paths) {
      if (!Array.isArray(paths) || paths.length === 0 || typeof onStageDesktopPaths !== 'function') {
        return false;
      }
      const slots = paths.map((p) => {
        const base = String(p || '').split(/[\\/]/).pop() || 'attachment';
        const isImg = /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(base);
        const slot = {
          pending: true,
          cancelled: false,
          kind: isImg ? 'image' : /\.pdf$/i.test(base) ? 'pdf' : 'document',
          displayName: base,
          fileName: base,
          size: 0,
          previewUrl: '',
          _sourcePath: p,
        };
        state.attachments.push(slot);
        return slot;
      });
      state.noticeText = '';
      renderAttachments();

      return trackStagingTask(
        (async () => {
          let anyOk = false;
          for (const slot of slots) {
            if (slot.cancelled) continue;
            try {
              const resList = await onStageDesktopPaths([slot._sourcePath]);
              if (slot.cancelled) continue;
              const staged = Array.isArray(resList) ? resList[0] : null;
              if (staged && staged.ok && staged.filePath) {
                Object.assign(slot, staged, { pending: false, error: '' });
                anyOk = true;
              } else {
                slot.pending = false;
                slot.error = (staged && staged.error) || 'Could not attach file';
              }
            } catch (err) {
              if (!slot.cancelled) {
                slot.pending = false;
                slot.error = (err && err.message) || 'Could not attach file';
              }
            }
            renderAttachments();
          }
          inputEl.focus();
          return anyOk;
        })()
      );
    }

    async function stageBrowserFileList(fileList) {
      if (!fileList || fileList.length === 0 || typeof onStageBrowserFile !== 'function') return;
      state.noticeText = '';
      const tasks = [];
      for (const file of Array.from(fileList)) {
        if (!file) continue;
        const rawName = (file.name && String(file.name).trim()) || `screenshot-${Date.now()}.png`;
        const isImg =
          String(file.type || '').startsWith('image/') ||
          /\.(png|jpe?g|webp|gif|bmp|avif|heic|tiff?)$/i.test(rawName);
        if (file.size > 25 * 1024 * 1024) {
          state.attachments.push({
            pending: false,
            error: 'Exceeds 25 MiB limit',
            kind: isImg ? 'image' : 'document',
            displayName: rawName,
            fileName: rawName,
            size: file.size,
          });
          renderAttachments();
          continue;
        }

        const slot = {
          pending: true,
          cancelled: false,
          kind: isImg ? 'image' : /\.pdf$/i.test(rawName) ? 'pdf' : 'document',
          displayName: rawName,
          fileName: rawName,
          size: file.size || 0,
          previewUrl: '',
        };
        state.attachments.push(slot);
        renderAttachments();

        const task = trackStagingTask(
          (async () => {
            try {
              const norm = await normalizeBrowserFilePayload(file);
              if (slot.cancelled) return;
              slot.fileName = norm.fileName;
              slot.displayName = norm.fileName;
              if (slot.kind === 'image' && norm.dataUrl && norm.dataUrl.startsWith('data:image/')) {
                slot.previewUrl = norm.dataUrl;
                renderAttachments();
              }
              const staged = await onStageBrowserFile({
                fileName: norm.fileName,
                dataBase64: norm.base64,
              });
              if (slot.cancelled) return;
              if (staged && staged.ok && staged.filePath) {
                Object.assign(slot, staged, {
                  pending: false,
                  error: '',
                  previewUrl:
                    staged.kind === 'image'
                      ? norm.dataUrl || staged.assetUrl || ''
                      : '',
                });
              } else {
                slot.pending = false;
                slot.error = (staged && staged.error) || 'Upload failed';
              }
              renderAttachments();
            } catch (err) {
              if (!slot.cancelled) {
                slot.pending = false;
                slot.error = (err && err.message) || 'Failed to read screenshot';
                renderAttachments();
              }
            }
          })()
        );
        tasks.push(task);
      }
      inputEl.focus();
      await Promise.allSettled(tasks);
    }

    async function pasteClipboardMedia({
      preloadedMedia = null,
      allowTextFallback = false,
      fallbackPlainText = '',
      silentIfEmpty = false,
    } = {}) {
      btnPaste.classList.add('active');
      try {
        if (preloadedMedia || typeof onReadNativeClipboardMedia === 'function') {
          const media = preloadedMedia || (await onReadNativeClipboardMedia());
          if (media && media.ok) {
            if (media.kind === 'files' && Array.isArray(media.filePaths) && media.filePaths.length > 0) {
              await stageDesktopPathList(media.filePaths);
              inputEl.focus();
              return { ok: true, kind: 'files' };
            }
            if (media.kind === 'image' && media.dataBase64) {
              await stageBase64Payload({
                fileName: media.fileName || `screenshot-${Date.now()}.png`,
                dataBase64: media.dataBase64,
                mimeType: media.mimeType || 'image/png',
                size: media.size || 0,
              });
              inputEl.focus();
              return { ok: true, kind: 'image' };
            }
          }
          if (fallbackPlainText) {
            insertPlainTextIntoInput(fallbackPlainText);
            return { ok: true, kind: 'text' };
          }
          if (allowTextFallback && typeof onReadNativeClipboardText === 'function') {
            const txt = await onReadNativeClipboardText();
            if (txt) {
              insertPlainTextIntoInput(txt);
              return { ok: true, kind: 'text' };
            }
          }
          if (!silentIfEmpty) {
            setAttachNotice('No screenshot or file on clipboard — copy an image first or click 📎');
          }
          inputEl.focus();
          return { ok: false };
        }

        // Browser / Tailscale Web Clipboard API (HTTPS or localhost)
        if (
          typeof navigator !== 'undefined' &&
          navigator.clipboard &&
          typeof navigator.clipboard.read === 'function'
        ) {
          try {
            const clipItems = await navigator.clipboard.read();
            const imageBlobs = [];
            for (const item of clipItems) {
              const imgType = (item.types || []).find((t) => t.startsWith('image/'));
              if (imgType) {
                const blob = await item.getType(imgType);
                if (blob) {
                  const ext = (imgType.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '');
                  blob.name = `screenshot-${Date.now()}.${ext}`;
                  imageBlobs.push(blob);
                }
              }
            }
            if (imageBlobs.length > 0) {
              await stageBrowserFileList(imageBlobs);
              return { ok: true, kind: 'image' };
            }
            if (allowTextFallback && typeof navigator.clipboard.readText === 'function') {
              const txt = await navigator.clipboard.readText();
              if (txt) {
                insertPlainTextIntoInput(txt);
                return { ok: true, kind: 'text' };
              }
            }
            if (!silentIfEmpty) {
              setAttachNotice('No screenshot found on clipboard — copy an image or tap 📎');
            }
            inputEl.focus();
            return { ok: false };
          } catch {
            // Browser blocked programmatic clipboard.read (e.g. plain HTTP Tailscale IP)
          }
        }

        if (!silentIfEmpty) {
          setAttachNotice('Press Ctrl+V (or long-press prompt → Paste), or tap 📎 to attach screenshot');
        }
        inputEl.focus();
        return { ok: false };
      } finally {
        btnPaste.classList.remove('active');
      }
    }

    btnAttach.addEventListener('click', async () => {
      if (typeof onPickDesktopFiles === 'function') {
        const picked = await onPickDesktopFiles();
        if (Array.isArray(picked) && picked.length > 0) {
          if (typeof picked[0] === 'string' && typeof onStageDesktopPaths === 'function') {
            await stageDesktopPathList(picked);
            return;
          }
          for (const item of picked) {
            if (item && item.ok && item.filePath) {
              state.attachments.push(item);
            }
          }
          renderAttachments();
          inputEl.focus();
        }
        return;
      }
      hiddenFileInput.value = '';
      hiddenFileInput.click();
    });

    btnPaste.addEventListener('click', () => {
      pasteClipboardMedia({ allowTextFallback: false, silentIfEmpty: false });
    });

    hiddenFileInput.addEventListener('change', () => {
      if (hiddenFileInput.files && hiddenFileInput.files.length > 0) {
        stageBrowserFileList(hiddenFileInput.files);
      }
    });

    btnSlash.addEventListener('click', () => {
      if (state.menuOpen && state.menuPinnedByBtn) {
        closeCommandMenu();
        inputEl.focus();
        return;
      }
      closeModelPicker();
      const summary = typeof getSummary === 'function' ? getSummary() : null;
      state.menuItems = getCommandsForSession(summary);
      state.menuIndex = 0;
      state.menuOpen = true;
      state.menuPinnedByBtn = true;
      renderCommandMenu();
      inputEl.focus();
    });

    btnMode.addEventListener('click', () => {
      if (typeof onExecuteCommand === 'function') {
        onExecuteCommand({ sendKey: 'shift+Tab' });
      }
      inputEl.focus();
    });

    btnModel.addEventListener('click', () => {
      if (state.modelPickerOpen) {
        closeModelPicker();
        inputEl.focus();
      } else {
        openModelPicker();
      }
    });

    const handlePasteEvent = (e) => {
      if (e._climatesPasteHandled) return;
      const cd = e.clipboardData;
      if (!cd) return;
      const files = [];
      if (cd.items) {
        for (const item of Array.from(cd.items)) {
          if (item.kind === 'file') {
            const f = item.getAsFile();
            if (f) files.push(f);
          }
        }
      }
      if (files.length === 0 && cd.files && cd.files.length > 0) {
        files.push(...Array.from(cd.files));
      }
      if (files.length > 0) {
        e._climatesPasteHandled = true;
        e.preventDefault();
        stageBrowserFileList(files);
        return;
      }

      const types = Array.from(cd.types || []);
      const plain = cd.getData ? cd.getData('text/plain') : '';
      const hasFileUriType =
        types.includes('text/uri-list') ||
        types.includes('x-special/gnome-copied-files') ||
        /^file:\/\/\//i.test(plain.trim());

      // When pasting over XRDP (`image/bmp`), GTK `PIXMAP`, or file-manager copied files (`file://`),
      // Chromium leaves `cd.items` without `kind === 'file'`; fall back to Electron native clipboard media!
      if (typeof onReadNativeClipboardMedia === 'function' && (!plain || hasFileUriType)) {
        e._climatesPasteHandled = true;
        e.preventDefault();
        pasteClipboardMedia({
          silentIfEmpty: true,
          fallbackPlainText: plain,
        });
        return;
      }

      // If user pressed Ctrl+V while focused on the Studio pane outside `<textarea>`, route plain text into `<textarea>`
      if (plain && e.target !== inputEl && !inputEl.contains(e.target)) {
        const activeTag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
        if (activeTag !== 'input' && activeTag !== 'textarea') {
          e._climatesPasteHandled = true;
          e.preventDefault();
          insertPlainTextIntoInput(plain);
        }
      }
    };

    inputEl.addEventListener('paste', handlePasteEvent);
    const dropEl = dropTargetEl || formEl;
    if (dropEl !== inputEl) {
      dropEl.addEventListener('paste', handlePasteEvent);
    }
    dropEl.addEventListener('dragover', (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) {
        e.preventDefault();
        formEl.classList.add('is-drag-over');
      }
    });
    dropEl.addEventListener('dragleave', (e) => {
      if (!dropEl.contains(e.relatedTarget)) {
        formEl.classList.remove('is-drag-over');
      }
    });
    dropEl.addEventListener('drop', (e) => {
      formEl.classList.remove('is-drag-over');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        e.preventDefault();
        stageBrowserFileList(e.dataTransfer.files);
      }
    });

    inputEl.addEventListener('input', () => {
      updateAutocompleteFromInput();
    });

    inputEl.addEventListener(
      'keydown',
      (e) => {
        if (state.modelPickerOpen && e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          closeModelPicker();
          return;
        }
        if (!state.menuOpen || state.menuItems.length === 0) return;
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopImmediatePropagation();
          state.menuIndex = (state.menuIndex + 1) % state.menuItems.length;
          renderCommandMenu();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopImmediatePropagation();
          state.menuIndex =
            (state.menuIndex - 1 + state.menuItems.length) % state.menuItems.length;
          renderCommandMenu();
        } else if (e.key === 'Tab') {
          e.preventDefault();
          e.stopImmediatePropagation();
          applyCommandItem(state.menuItems[state.menuIndex]);
        } else if (e.key === 'Enter' && !e.shiftKey) {
          const chosen = state.menuItems[state.menuIndex];
          if (
            chosen &&
            (state.menuPinnedByBtn ||
              chosen.openModelPicker ||
              chosen.selectModelId ||
              chosen.selectEffort ||
              inputEl.value.trim() !== chosen.cmd ||
              chosen.autoSubmit ||
              chosen.insertText)
          ) {
            e.preventDefault();
            e.stopImmediatePropagation();
            applyCommandItem(chosen);
          }
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          state.suppressedSlashPrefix = inputEl.value;
          closeCommandMenu();
        }
      },
      true
    );

    document.addEventListener('mousedown', (e) => {
      if (
        state.menuOpen &&
        !cmdPopover.contains(e.target) &&
        !btnSlash.contains(e.target) &&
        e.target !== inputEl
      ) {
        closeCommandMenu();
      }
      if (
        state.modelPickerOpen &&
        !modelPopover.contains(e.target) &&
        !btnModel.contains(e.target)
      ) {
        closeModelPicker();
      }
    });

    syncSessionButtons();
    const initialSummary = typeof getSummary === 'function' ? getSummary() : null;
    if (supportsModelSelection(initialSummary)) {
      ensureCatalogLoaded(detectCliProfile(initialSummary), { forceRefresh: false });
    }

    return {
      syncSessionButtons,
      openModelPicker,
      closeModelPicker,
      pasteClipboardMedia,
      stageDesktopPathList,
      hasAttachments: () => state.attachments.some((a) => a && !a.error),
      hasPendingAttachments: () => state.pendingTasks.size > 0,
      waitForPendingAttachments: async () => {
        while (state.pendingTasks.size > 0) {
          await Promise.allSettled(Array.from(state.pendingTasks));
        }
      },
      consumeSubmissionPayload: (userText) => {
        const summary = typeof getSummary === 'function' ? getSummary() : null;
        const profile = detectCliProfile(summary);
        const readyList = state.attachments.filter(
          (a) => a && a.filePath && !a.pending && !a.error
        );

        // Guard against bare `/model` or `/effort` trapping background TUI, and route
        // `/model <slug>` / `/effort <lvl>` through clean deterministic model switching!
        if (readyList.length === 0) {
          const modelCmd = classifyModelSlashInput(summary, userText, getActiveCatalog(profile));
          if (modelCmd && modelCmd.kind === 'open-picker') {
            closeCommandMenu();
            openModelPicker({ focusEffort: modelCmd.focusEffort });
            return {
              text: '',
              imagePaths: [],
              hadAttachments: false,
              forceReturnKey: false,
              intercepted: true,
            };
          }
          if (modelCmd && modelCmd.kind === 'switch-model') {
            closeCommandMenu();
            executeModelOrEffortSelection({
              modelId: modelCmd.modelId,
              effort: modelCmd.effort,
            });
            return {
              text: '',
              imagePaths: [],
              hadAttachments: false,
              forceReturnKey: false,
              intercepted: true,
            };
          }
        }

        const stagedSnapshot = readyList.map((a) => ({
          kind: a.kind || 'document',
          name: a.displayName || a.fileName || 'attachment',
          fileName: a.displayName || a.fileName || 'attachment',
          path: a.filePath || '',
          previewUrl: a.previewUrl || '',
          size: a.size || 0,
        }));
        state.attachments = state.attachments.filter((a) => a && a.pending);
        state.noticeText = '';
        renderAttachments();
        closeCommandMenu();
        closeModelPicker();
        const payload = buildSubmissionWithAttachments(summary, readyList, userText, {
          preferNativeImagePaste,
        });
        const trimmedText = String(userText || '').trim();
        const isSlashCommand =
          /^\/[a-zA-Z0-9_-]+(?:\s|$)/.test(trimmedText) && !FS_PATH_PREFIX_RE.test(trimmedText);
        return {
          ...payload,
          rawUserText: String(userText || ''),
          stagedAttachments: stagedSnapshot,
          hadAttachments: readyList.length > 0,
          forceReturnKey: isSlashCommand,
          isSlashCommand,
        };
      },
      closeCommandMenu,
    };
  }

  return {
    COMMAND_CATALOG,
    DEFAULT_FALLBACK_CATALOGS,
    detectCliProfile,
    supportsModeCycle,
    supportsModelSelection,
    getCommandsForSession,
    matchSlashAutocomplete,
    classifyModelSlashInput,
    resolveActiveSelectionState,
    buildSubmissionWithAttachments,
    mountStudioComposerController,
  };
});
