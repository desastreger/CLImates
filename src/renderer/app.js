'use strict';

(() => {
  const ACCENT_PALETTE = [
    { id: 'system', hex: '', label: 'System Default' },
    { id: 'blue', hex: '#3465a4', label: 'Blue' },
    { id: 'emerald', hex: '#4e9a06', label: 'Green' },
    { id: 'amber', hex: '#f57900', label: 'Orange' },
    { id: 'rose', hex: '#cc0000', label: 'Red' },
    { id: 'slate', hex: '#888a85', label: 'Neutral' },
  ];

  function escapeHtml(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  const ROLE_DEFS = {
    '': { icon: '✨', label: 'Auto-detect from CLI' },
    ai: { icon: '🤖', label: 'AI Coding CLI' },
    server: { icon: '⚡', label: 'Dev Server' },
    build: { icon: '🔨', label: 'Build / Test' },
    ops: { icon: '🛡', label: 'SSH / Ops' },
    shell: { icon: '🐚', label: 'Interactive Shell' },
  };

  const ROLE_ICONS = {
    ai: '🤖',
    server: '⚡',
    build: '🔨',
    ops: '🛡',
    cli: '▶',
    shell: '🐚',
  };

  const LAYOUT_SLOT_COUNTS = {
    '1x1': 1,
    '1x2': 2,
    '2x1': 2,
    '2x2': 4,
    '2x3': 6,
  };

  const FALLBACK_XTERM_LIGHT = {
    background: '#ffffff',
    foreground: '#1f2328',
    cursor: '#2563eb',
    cursorAccent: '#ffffff',
    selectionBackground: 'rgba(37, 99, 235, 0.22)',
    black: '#24292f',
    red: '#cf222e',
    green: '#1a7f37',
    yellow: '#9a6700',
    blue: '#0969da',
    magenta: '#8250df',
    cyan: '#1b7c83',
    white: '#57606a',
    brightBlack: '#6e7781',
    brightRed: '#a40e26',
    brightGreen: '#116329',
    brightYellow: '#7d4e00',
    brightBlue: '#0550ae',
    brightMagenta: '#6639ba',
    brightCyan: '#0e6268',
    brightWhite: '#1f2328',
  };

  const FALLBACK_XTERM_DARK = {
    background: '#18191d',
    foreground: '#e4e4e7',
    cursor: '#4f8ff7',
    cursorAccent: '#18191d',
    selectionBackground: 'rgba(79, 143, 247, 0.30)',
    black: '#27272a',
    red: '#f87171',
    green: '#4ade80',
    yellow: '#facc15',
    blue: '#60a5fa',
    magenta: '#c084fc',
    cyan: '#22d3ee',
    white: '#d4d4d8',
    brightBlack: '#71717a',
    brightRed: '#fca5a5',
    brightGreen: '#86efac',
    brightYellow: '#fde047',
    brightBlue: '#93c5fd',
    brightMagenta: '#d8b4fe',
    brightCyan: '#67e8f9',
    brightWhite: '#fafafa',
  };

  // Application State
  const state = {
    homeDir: '',
    launchCwd: '',
    themePreference: 'system',
    themeState: null,
    terminals: new Map(), // id -> native or external record
    terminalOrder: [],
    gridSlots: [],
    layoutMode: 'auto',
    windowMode: 'window', // 'window' | 'dock' | 'rail'
    dockWidth: 410,
    dockReserveSpace: true,
    dockAlwaysOnTop: true,
    dockAutoCollapse: false,
    dockSplitRatio: 0.48,
    dockConsoleOpen: true,
    dockStacked: false,
    isMaximized: false,
    isWindowFocused: true,
    doubleClickTitlebar: 'maximize',
    middleClickTitlebar: 'none',
    zoomedTermId: null,
    focusedTermId: null,
    sidebarFilter: 'all',
    searchQuery: '',
    sidebarCollapsed: false,
    desktopNotifications: true,
    soundAlerts: false,
    quotaNotifications: true,
    userSettings: null,
    resolvedAppearance: null,
    settingsModalCtrl: null,
    presets: [],
    externalCustomMeta: {}, // cwd -> { customTitle, color, note }
    quota: null,
    quotaExpanded: false,
    quotaRefreshing: false,
    remoteStatus: null,
    fleetPaneOpen: true,
    dockFleetOpen: false,
    fleetPaneWidth: 330,
    fleetPaneCtrl: null,
    nextSeq: 1,
    attentionCursor: 0,
    popoverTargetId: null,
    dragPayload: null,
    isDragging: false,
    pendingSidebarRender: false,
    paletteIndex: 0,
  };

  // DOM References
  const dom = {
    app: document.getElementById('app'),
    edgeRail: document.getElementById('edgeRail'),
    btnRailExpandDock: document.getElementById('btnRailExpandDock'),
    btnRailAttentionBadge: document.getElementById('btnRailAttentionBadge'),
    btnRailQuotaBadge: document.getElementById('btnRailQuotaBadge'),
    railQuotaVal: document.getElementById('railQuotaVal'),
    railQuotaFill: document.getElementById('railQuotaFill'),
    railTermsList: document.getElementById('railTermsList'),
    btnRailNewTerm: document.getElementById('btnRailNewTerm'),
    btnRailTailscale: document.getElementById('btnRailTailscale'),
    btnRailSettings: document.getElementById('btnRailSettings'),
    btnRailFullWindow: document.getElementById('btnRailFullWindow'),

    dockHeaderBar: document.getElementById('dockHeaderBar'),
    btnDockToRail: document.getElementById('btnDockToRail'),
    btnDockTileOs: document.getElementById('btnDockTileOs'),
    btnDockReserveSpace: document.getElementById('btnDockReserveSpace'),
    btnDockAlwaysOnTop: document.getElementById('btnDockAlwaysOnTop'),
    btnDockAutoCollapse: document.getElementById('btnDockAutoCollapse'),
    btnUndockWindow: document.getElementById('btnUndockWindow'),
    btnDockTailscale: document.getElementById('btnDockTailscale'),
    btnDockSettings: document.getElementById('btnDockSettings'),
    btnDockCloseApp: document.getElementById('btnDockCloseApp'),

    dockSplitter: document.getElementById('dockSplitter'),
    btnDockFleet: document.getElementById('btnDockFleet'),
    btnDockStackToggle: document.getElementById('btnDockStackToggle'),
    btnDockToggleConsole: document.getElementById('btnDockToggleConsole'),
    dockRightResizer: document.getElementById('dockRightResizer'),

    sidebar: document.getElementById('sidebar'),
    workspaceSummaryText: document.getElementById('workspaceSummaryText'),
    btnNewTerminalTop: document.getElementById('btnNewTerminalTop'),
    btnDockNewTermQuick: document.getElementById('btnDockNewTermQuick'),
    btnRescanExternal: document.getElementById('btnRescanExternal'),
    attentionBanner: document.getElementById('attentionBanner'),
    attentionBannerText: document.getElementById('attentionBannerText'),
    btnJumpAttention: document.getElementById('btnJumpAttention'),
    btnTileAttention: document.getElementById('btnTileAttention'),
    quotaHudCard: document.getElementById('quotaHudCard'),
    quotaHudToggle: document.getElementById('quotaHudToggle'),
    quotaPlanName: document.getElementById('quotaPlanName'),
    quotaPrimaryEstPill: document.getElementById('quotaPrimaryEstPill'),
    btnRefreshQuota: document.getElementById('btnRefreshQuota'),
    quotaFill5h: document.getElementById('quotaFill5h'),
    quotaStat5h: document.getElementById('quotaStat5h'),
    quotaFillWk: document.getElementById('quotaFillWk'),
    quotaStatWk: document.getElementById('quotaStatWk'),
    quotaRow5h: document.getElementById('quotaRow5h'),
    quotaRowWk: document.getElementById('quotaRowWk'),
    quotaDetailsDrawer: document.getElementById('quotaDetailsDrawer'),
    sidebarSearchInput: document.getElementById('sidebarSearchInput'),
    btnClearSearch: document.getElementById('btnClearSearch'),
    countAll: document.getElementById('countAll'),
    countAction: document.getElementById('countAction'),
    countRunning: document.getElementById('countRunning'),
    needsActionSection: document.getElementById('needsActionSection'),
    needsActionList: document.getElementById('needsActionList'),
    btnAckAll: document.getElementById('btnAckAll'),
    allTerminalsList: document.getElementById('allTerminalsList'),
    presetsBar: document.getElementById('presetsBar'),
    btnAddPreset: document.getElementById('btnAddPreset'),

    btnToggleSidebar: document.getElementById('btnToggleSidebar'),
    btnDockLeft: document.getElementById('btnDockLeft'),
    layoutSwitcher: document.getElementById('layoutSwitcher'),
    btnShowActionGrid: document.getElementById('btnShowActionGrid'),
    btnTopTileOs: document.getElementById('btnTopTileOs'),
    btnTopQuotaPill: document.getElementById('btnTopQuotaPill'),
    topQuotaDot: document.getElementById('topQuotaDot'),
    topQuotaText: document.getElementById('topQuotaText'),
    btnTopTailscale: document.getElementById('btnTopTailscale'),
    topTailscaleDot: document.getElementById('topTailscaleDot'),
    topTailscaleLabel: document.getElementById('topTailscaleLabel'),
    btnNewInFolder: document.getElementById('btnNewInFolder'),
    btnQuickSwitcher: document.getElementById('btnQuickSwitcher'),
    btnToggleFleetPane: document.getElementById('btnToggleFleetPane'),
    topFleetBadge: document.getElementById('topFleetBadge'),
    btnToggleNotif: document.getElementById('btnToggleNotif'),
    btnToggleSound: document.getElementById('btnToggleSound'),
    btnCycleTheme: document.getElementById('btnCycleTheme'),
    btnSettingsModal: document.getElementById('btnSettingsModal'),
    btnHelpModal: document.getElementById('btnHelpModal'),

    windowTopbar: document.getElementById('windowTopbar'),
    sidebarBrandHeader: document.getElementById('sidebarBrandHeader'),
    topbarTitleSpacer: document.getElementById('topbarTitleSpacer'),
    topbarTitleText: document.getElementById('topbarTitleText'),
    topbarRightDivider: document.getElementById('topbarRightDivider'),
    windowControlsLeft: document.getElementById('windowControlsLeft'),
    windowControlsRight: document.getElementById('windowControlsRight'),
    helpSystemProfileText: document.getElementById('helpSystemProfileText'),

    zoomBanner: document.getElementById('zoomBanner'),
    zoomBannerLabel: document.getElementById('zoomBannerLabel'),
    btnExitZoom: document.getElementById('btnExitZoom'),

    terminalGrid: document.getElementById('terminalGrid'),
    fleetPaneResizer: document.getElementById('fleetPaneResizer'),
    fleetRightPane: document.getElementById('fleetRightPane'),
    xtermParking: document.getElementById('xtermParking'),

    appearancePopover: document.getElementById('appearancePopover'),
    popoverColors: document.getElementById('popoverColors'),
    popoverRoles: document.getElementById('popoverRoles'),
    sessionContextMenu: document.getElementById('sessionContextMenu'),
    quickEditPopover: document.getElementById('quickEditPopover'),
    quickEditForm: document.getElementById('quickEditForm'),
    quickEditLabel: document.getElementById('quickEditLabel'),
    quickEditSub: document.getElementById('quickEditSub'),
    quickEditInput: document.getElementById('quickEditInput'),
    btnQuickEditReset: document.getElementById('btnQuickEditReset'),
    btnQuickEditCancel: document.getElementById('btnQuickEditCancel'),
    btnQuickEditSave: document.getElementById('btnQuickEditSave'),

    paletteOverlay: document.getElementById('paletteOverlay'),
    paletteInput: document.getElementById('paletteInput'),
    paletteResults: document.getElementById('paletteResults'),

    presetModalOverlay: document.getElementById('presetModalOverlay'),
    presetForm: document.getElementById('presetForm'),
    presetNameInput: document.getElementById('presetNameInput'),
    presetCmdInput: document.getElementById('presetCmdInput'),
    presetCwdInput: document.getElementById('presetCwdInput'),
    presetRoleInput: document.getElementById('presetRoleInput'),
    presetColorInput: document.getElementById('presetColorInput'),
    btnPickPresetDir: document.getElementById('btnPickPresetDir'),
    btnClosePresetModal: document.getElementById('btnClosePresetModal'),
    btnCancelPreset: document.getElementById('btnCancelPreset'),

    helpModalOverlay: document.getElementById('helpModalOverlay'),
    btnCloseHelpModal: document.getElementById('helpModalOverlay')
      ? document.getElementById('btnCloseHelpModal')
      : null,

    tailscaleModalOverlay: document.getElementById('tailscaleModalOverlay'),
    btnCloseTailscaleModal: document.getElementById('btnCloseTailscaleModal'),
    tsStatusBadge: document.getElementById('tsStatusBadge'),
    tsBindDetail: document.getElementById('tsBindDetail'),
    tsPortInput: document.getElementById('tsPortInput'),
    btnRefreshTailscaleNet: document.getElementById('btnRefreshTailscaleNet'),
    btnToggleTailscaleSrv: document.getElementById('btnToggleTailscaleSrv'),
    tsErrorBox: document.getElementById('tsErrorBox'),
    tsQrImage: document.getElementById('tsQrImage'),
    btnOpenDedicatedSyncWin: document.getElementById('btnOpenDedicatedSyncWin'),
    tsBookmarkUrlInput: document.getElementById('tsBookmarkUrlInput'),
    tsBookmarkUrlReadout: document.getElementById('tsBookmarkUrlReadout'),
    btnCopyBookmarkUrl: document.getElementById('btnCopyBookmarkUrl'),
    tsPairUrlInput: document.getElementById('tsPairUrlInput'),
    tsPairUrlReadout: document.getElementById('tsPairUrlReadout'),
    btnCopyPairUrl: document.getElementById('btnCopyPairUrl'),
    tsShortCodeBlocks: document.getElementById('tsShortCodeBlocks'),
    btnCopyShortSyncCode: document.getElementById('btnCopyShortSyncCode'),
    tsFullTokenBlocks: document.getElementById('tsFullTokenBlocks'),
    tsTokenInput: document.getElementById('tsTokenInput'),
    btnCopyTsToken: document.getElementById('btnCopyTsToken'),
    btnRotateTsToken: document.getElementById('btnRotateTsToken'),
  };

  function getActiveXtermTheme() {
    if (state.resolvedAppearance && state.resolvedAppearance.xtermTheme) {
      return state.resolvedAppearance.xtermTheme;
    }
    if (state.themeState && state.themeState.xtermTheme) {
      return state.themeState.xtermTheme;
    }
    const prefersDark =
      window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    return prefersDark ? FALLBACK_XTERM_DARK : FALLBACK_XTERM_LIGHT;
  }

  function getActiveXtermOptions() {
    const resolvedOpts = state.resolvedAppearance && state.resolvedAppearance.xtermOptions;
    const opts = resolvedOpts || (state.themeState && state.themeState.xtermOptions) || {};
    return {
      fontFamily: opts.fontFamily || "'DejaVu Sans Mono', 'Ubuntu Mono', monospace",
      fontSize: opts.fontSize || 13,
      cursorBlink: opts.cursorBlink !== false,
      cursorStyle: opts.cursorStyle || 'block',
      scrollback: opts.scrollback || 5000,
    };
  }

  function renderWindowControls(windowControls) {
    const wc = windowControls || { left: [], right: ['minimize', 'maximize', 'close'] };
    const leftList = Array.isArray(wc.left) ? wc.left : [];
    const rightList = Array.isArray(wc.right) ? wc.right : [];

    const buildBtn = (action) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `win-ctrl-btn${action === 'close' ? ' win-ctrl-close' : ''}`;
      btn.dataset.winAction = action;
      if (action === 'minimize') {
        btn.textContent = '—';
        btn.title = 'Minimize';
      } else if (action === 'maximize') {
        btn.textContent = state.isMaximized ? '❐' : '□';
        btn.title = 'Maximize / Restore';
      } else if (action === 'close') {
        btn.textContent = '✕';
        btn.title = 'Quit CLImates';
      }
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        window.climates.windowControl(action);
      });
      return btn;
    };

    if (dom.windowControlsLeft) {
      dom.windowControlsLeft.innerHTML = '';
      for (const act of leftList) dom.windowControlsLeft.appendChild(buildBtn(act));
      dom.windowControlsLeft.classList.toggle('hidden', leftList.length === 0);
    }
    if (dom.windowControlsRight) {
      dom.windowControlsRight.innerHTML = '';
      for (const act of rightList) dom.windowControlsRight.appendChild(buildBtn(act));
      dom.windowControlsRight.classList.toggle('hidden', rightList.length === 0);
    }
    if (dom.topbarRightDivider) {
      dom.topbarRightDivider.classList.toggle('hidden', rightList.length === 0);
    }
  }

  function applySystemTheme(themeState) {
    if (!themeState || typeof themeState !== 'object') return;
    state.themeState = themeState;
    state.themePreference = themeState.preference || state.themePreference || 'system';
    if (themeState.doubleClickTitlebar) state.doubleClickTitlebar = themeState.doubleClickTitlebar;
    if (themeState.middleClickTitlebar) state.middleClickTitlebar = themeState.middleClickTitlebar;

    const root = document.documentElement;
    root.dataset.de = themeState.de || 'gtk';
    if (window.ClimatesSettings) {
      if (!state.userSettings) {
        state.userSettings = window.ClimatesSettings.sanitizeSettings(
          {
            themeMode: state.themePreference,
            desktopNotifications: state.desktopNotifications,
            soundAlerts: state.soundAlerts,
            quotaNotifications: state.quotaNotifications,
          },
          'desktop'
        );
      }
      state.resolvedAppearance = window.ClimatesSettings.applySettingsToDocument(
        state.userSettings,
        { platform: 'desktop', baseThemeState: themeState }
      );
    } else {
      root.dataset.theme = themeState.mode === 'dark' ? 'dark' : 'light';
      if (themeState.cssVars && typeof themeState.cssVars === 'object') {
        for (const [k, v] of Object.entries(themeState.cssVars)) {
          root.style.setProperty(k, v);
        }
      }
    }

    if (dom.topbarTitleSpacer) {
      const align = themeState.titleAlignment || 'center';
      dom.topbarTitleSpacer.classList.toggle('align-left', align === 'left');
      dom.topbarTitleSpacer.classList.toggle('align-right', align === 'right');
    }

    renderWindowControls(themeState.windowControls);

    const summaryStr = themeState.profileSummary || `${themeState.mode} theme`;
    if (dom.btnCycleTheme) {
      const pref = state.themePreference;
      dom.btnCycleTheme.textContent = pref === 'light' ? '☀' : pref === 'dark' ? '☾' : '◐';
      dom.btnCycleTheme.classList.toggle('active', pref !== 'system');
      const modeName =
        pref === 'system' ? `System (${summaryStr})` : pref === 'light' ? 'Light' : 'Dark';
      dom.btnCycleTheme.title = `Appearance: ${modeName}\nClick to cycle (System / Light / Dark)`;
    }

    if (dom.helpSystemProfileText) {
      const winRad = (themeState.cssVars && themeState.cssVars['--radius-control']) || '3px';
      dom.helpSystemProfileText.textContent = `Active desktop profile: ${summaryStr} · ${winRad} widget corners · ${themeState.accent} accent.`;
    }

    const nextXterm = getActiveXtermTheme();
    const xOpts = getActiveXtermOptions();
    let needsRefit = false;
    for (const rec of state.terminals.values()) {
      if (rec.xterm) {
        try {
          rec.xterm.options.theme = nextXterm;
          if (rec.xterm.options.fontFamily !== xOpts.fontFamily) {
            rec.xterm.options.fontFamily = xOpts.fontFamily;
            needsRefit = true;
          }
          if (rec.xterm.options.fontSize !== xOpts.fontSize) {
            rec.xterm.options.fontSize = xOpts.fontSize;
            needsRefit = true;
          }
          rec.xterm.options.cursorBlink = xOpts.cursorBlink;
          rec.xterm.options.cursorStyle = xOpts.cursorStyle;
          if (xOpts.scrollback) rec.xterm.options.scrollback = xOpts.scrollback;
        } catch {
          // ignore
        }
      }
    }
    if (needsRefit) {
      setTimeout(fitAllVisible, 40);
    }
  }

  let audioCtx = null;

  function playAlertChime(forcePlay = false) {
    if (!forcePlay && !state.soundAlerts) return;
    try {
      if (!audioCtx) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume();
      }
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, now);
      osc.frequency.setValueAtTime(880, now + 0.08);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.25);
    } catch {
      // Ignore audio errors
    }
  }

  function shortenPath(fullPath) {
    if (!fullPath) return '~';
    let p = fullPath;
    if (state.homeDir && p.startsWith(state.homeDir)) {
      p = '~' + p.slice(state.homeDir.length);
      if (p === '') p = '~';
    }
    const parts = p.split('/').filter(Boolean);
    if (parts.length <= 2) return p;
    const prefix = p.startsWith('~') ? '~/' : '/';
    return `${prefix}…/${parts.slice(-2).join('/')}`;
  }

  function basenamePath(fullPath) {
    if (!fullPath) return '~';
    if (fullPath === state.homeDir) return '~';
    const clean = fullPath.replace(/\/+$/, '');
    const idx = clean.lastIndexOf('/');
    return idx >= 0 ? clean.slice(idx + 1) || '/' : clean;
  }

  const CLI_BRAND_ICONS = {
    antigravity: '✦',
    codex: '◈',
    claude: '✳',
  };

  function getBaseAutoTitle(rec) {
    const dirName = basenamePath(rec.summary.cwd);
    const cmd = rec.summary.fgCommand || 'bash';
    if (rec.summary.cliBrand) {
      return dirName;
    }
    if (rec.isExternal) {
      if (!rec.summary.isAtShellPrompt && cmd && cmd !== 'bash') {
        const shortCmd = cmd.split(/\s+/)[0];
        return `${dirName} · ${shortCmd}`;
      }
      return `${dirName} (${rec.summary.pts || 'OS'})`;
    }
    if (!rec.summary.isAtShellPrompt && cmd && cmd !== 'bash') {
      const shortCmd = cmd.length > 22 ? cmd.slice(0, 22) + '…' : cmd;
      return `${shortCmd} · ${dirName}`;
    }
    return `Term ${rec.seq} · ${dirName}`;
  }

  function getDisplayTitle(rec) {
    if (rec.customTitle && rec.customTitle.trim()) {
      return rec.customTitle.trim();
    }
    const base = getBaseAutoTitle(rec);
    if (
      window.ClimatesSessionMeta &&
      typeof window.ClimatesSessionMeta.computeAutoTitleOrdinal === 'function'
    ) {
      const ordered = state.terminalOrder.map((id) => state.terminals.get(id)).filter(Boolean);
      const ordinal = window.ClimatesSessionMeta.computeAutoTitleOrdinal(
        rec,
        ordered,
        getBaseAutoTitle
      );
      if (ordinal > 1) {
        return `${base} #${ordinal}`;
      }
    }
    return base;
  }

  function getRoleIcon(rec) {
    if (rec.summary.cliBrand && CLI_BRAND_ICONS[rec.summary.cliBrand]) {
      return CLI_BRAND_ICONS[rec.summary.cliBrand];
    }
    const cat = rec.roleOverride || rec.summary.category || 'shell';
    return ROLE_ICONS[cat] || '🐚';
  }

  function buildCliBrandPill(rec, { interactive = false } = {}) {
    const brand = rec.summary.cliBrand;
    if (!brand) return null;
    const pill = document.createElement('span');
    const canPick = Boolean(interactive && rec._studioCtrl);
    pill.className = `cli-brand-pill cli-brand-${brand}${canPick ? ' is-clickable' : ''}`;
    const shortTag = rec.summary.cliShort || brand.toUpperCase();
    pill.textContent = rec.summary.modelShort ? `${shortTag}·${rec.summary.modelShort}` : shortTag;
    const ctxPart =
      rec.summary.contextTokens > 0
        ? ` · Context: ${formatCompactTokens(rec.summary.contextTokens)} tok${
            typeof rec.summary.contextPct === 'number' ? ` (${rec.summary.contextPct}%)` : ''
          }`
        : '';
    pill.title = `${rec.summary.cliLabel || brand}${
      rec.summary.modelName ? ' · ' + rec.summary.modelName : ''
    }${ctxPart}${rec.summary.sessionId ? ' · Session ' + rec.summary.sessionId.slice(0, 8) : ''}${
      canPick ? ' — Click to switch model or effort' : ''
    }`;
    if (canPick) {
      pill.addEventListener('click', (e) => {
        e.stopPropagation();
        if (typeof rec.applyExtTab === 'function' && rec.extViewMode !== 'feed') {
          rec.applyExtTab('feed');
        }
        if (rec._studioCtrl && typeof rec._studioCtrl.openModelPicker === 'function') {
          rec._studioCtrl.openModelPicker();
        }
      });
    }
    return pill;
  }

  function buildCliContextPill(rec) {
    if (!rec.summary.cliBrand || !rec.summary.contextTokens) return null;
    const pill = document.createElement('span');
    const pct = rec.summary.contextPct;
    pill.className = `cli-ctx-pill${typeof pct === 'number' && pct >= 65 ? ' ctx-warn' : ''}`;
    pill.textContent =
      typeof pct === 'number'
        ? `Ctx ${Math.round(pct)}%`
        : `${formatCompactTokens(rec.summary.contextTokens)}`;
    pill.title = `Active conversation context: ${formatCompactTokens(
      rec.summary.contextTokens
    )} tokens${typeof pct === 'number' ? ` (${pct}% of context window)` : ''}`;
    return pill;
  }

  function formatCompactTokens(num) {
    const n = Number(num) || 0;
    if (n >= 1e9) return `${(n / 1e9).toFixed(2).replace(/\.00$/, '')}B`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 100e6 ? 0 : 1).replace(/\.0$/, '')}M`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 100e3 ? 0 : 1).replace(/\.0$/, '')}k`;
    return String(Math.round(n));
  }

  function formatResetCountdown(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    if (s <= 0) return 'ready';
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.max(1, Math.round((s % 3600) / 60));
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${Math.floor((s % 3600) / 60)}m`;
    return `${m}m`;
  }

  function formatRelativeAge(tsMs) {
    if (!tsMs) return 'pending';
    const diffSec = Math.max(0, Math.round((Date.now() - tsMs) / 1000));
    if (diffSec < 15) return 'just now';
    if (diffSec < 60) return `${diffSec}s ago`;
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `${mins}m ago`;
    return `${Math.floor(mins / 60)}h ago`;
  }

  function showQuotaAlertToast(alert) {
    if (!alert || (!alert.title && !alert.body)) return;
    let stack = document.getElementById('quotaAlertToastStack');
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'quotaAlertToastStack';
      stack.className = 'quota-toast-stack';
      document.body.appendChild(stack);
    }

    const toast = document.createElement('div');
    toast.className = `quota-toast-card kind-${alert.kind || 'info'}`;

    const icon = document.createElement('span');
    icon.className = 'quota-toast-icon';
    icon.textContent = alert.kind === 'limit_reset' ? '✦' : '⏳';

    const bodyCol = document.createElement('div');
    bodyCol.className = 'quota-toast-body';
    const titleEl = document.createElement('div');
    titleEl.className = 'quota-toast-title';
    titleEl.textContent = alert.title || 'Token Quota Notification';
    const msgEl = document.createElement('div');
    msgEl.className = 'quota-toast-msg';
    msgEl.textContent = alert.body || '';
    bodyCol.append(titleEl, msgEl);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'quota-toast-close';
    closeBtn.textContent = '×';
    closeBtn.title = 'Dismiss';
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toast.remove();
    });

    toast.addEventListener('click', () => {
      state.quotaExpanded = true;
      renderQuotaHud();
      toast.remove();
    });

    toast.append(icon, bodyCol, closeBtn);
    stack.appendChild(toast);
    setTimeout(() => {
      if (toast.isConnected) toast.remove();
    }, 12000);
  }

  function renderQuotaHud() {
    const q = state.quota;
    if (!q || !q.buckets || !dom.quotaHudCard) return;

    const g5 = q.buckets.gemini5h;
    const gw = q.buckets.geminiWeekly;
    const p5 = q.buckets.partner5h;
    const pw = q.buckets.partnerWeekly;
    const health = q.overallHealth || 'emerald';
    const bottleneck = g5.remainingPct <= gw.remainingPct ? g5 : gw;

    dom.quotaHudCard.className = `quota-hud-card health-${health}${
      state.quotaExpanded ? ' expanded' : ''
    }`;
    dom.quotaPlanName.textContent = `✦ ${q.planTier || 'Antigravity Plan'}`;

    if (g5.estRemainingTotalTokens != null) {
      dom.quotaPrimaryEstPill.textContent = `~${formatCompactTokens(
        g5.estRemainingTotalTokens
      )} tok left`;
      dom.quotaPrimaryEstPill.title = `Estimated 5-hour allowance left: ~${formatCompactTokens(
        g5.estRemainingTotalTokens
      )} total tokens (~${formatCompactTokens(g5.estRemainingNetTokens)} uncached in+out)`;
    } else if (gw.estRemainingTotalTokens != null) {
      dom.quotaPrimaryEstPill.textContent = `~${formatCompactTokens(
        gw.estRemainingTotalTokens
      )} wk left`;
      dom.quotaPrimaryEstPill.title = `Estimated weekly allowance left: ~${formatCompactTokens(
        gw.estRemainingTotalTokens
      )} total tokens`;
    } else if (q.hasLiveQuota) {
      dom.quotaPrimaryEstPill.textContent = `${g5.remainingPct}% left`;
      dom.quotaPrimaryEstPill.title = `${g5.remainingPct}% of 5-hour quota remaining`;
    } else {
      dom.quotaPrimaryEstPill.textContent = 'Syncing…';
    }

    if (dom.btnRefreshQuota) {
      dom.btnRefreshQuota.classList.toggle('spinning', Boolean(state.quotaRefreshing));
    }

    // 5-Hour Meter
    dom.quotaFill5h.className = `quota-meter-fill health-${g5.health}`;
    dom.quotaFill5h.style.width = `${Math.max(2, g5.remainingPct)}%`;
    dom.quotaStat5h.textContent = `${g5.remainingPct}%${
      g5.resetsInSec > 0 ? ` · ⟳${formatResetCountdown(g5.resetsInSec)}` : ''
    }`;
    dom.quotaRow5h.title =
      `Gemini 5-Hour Quota: ${g5.remainingPct}% left (${g5.usedPct}% used)` +
      (g5.estRemainingTotalTokens != null
        ? `\nEst. remaining: ~${formatCompactTokens(g5.estRemainingTotalTokens)} total (~${formatCompactTokens(
            g5.estRemainingNetTokens
          )} uncached)`
        : '') +
      (g5.resetsInSec > 0 ? `\nResets in ${formatResetCountdown(g5.resetsInSec)}` : '');

    // Weekly Meter
    dom.quotaFillWk.className = `quota-meter-fill health-${gw.health}`;
    dom.quotaFillWk.style.width = `${Math.max(2, gw.remainingPct)}%`;
    dom.quotaStatWk.textContent = `${gw.remainingPct}%${
      gw.estRemainingTotalTokens != null
        ? ` · ~${formatCompactTokens(gw.estRemainingTotalTokens)}`
        : gw.resetsInSec > 0
          ? ` · ⟳${formatResetCountdown(gw.resetsInSec)}`
          : ''
    }`;
    dom.quotaRowWk.title =
      `Gemini Weekly Quota: ${gw.remainingPct}% left (${gw.usedPct}% used)` +
      (gw.estRemainingTotalTokens != null
        ? `\nEst. remaining: ~${formatCompactTokens(gw.estRemainingTotalTokens)} total (~${formatCompactTokens(
            gw.estRemainingNetTokens
          )} uncached)`
        : '') +
      (gw.resetsInSec > 0 ? `\nResets in ${formatResetCountdown(gw.resetsInSec)}` : '');

    // Expanded Detailed Breakdown
    dom.quotaDetailsDrawer.classList.toggle('hidden', !state.quotaExpanded);
    if (state.quotaExpanded) {
      const renderBucketBlock = (b) => {
        const safeHealth = escapeHtml(b.health || 'emerald');
        const estStr =
          b.estRemainingTotalTokens != null
            ? `<div class="quota-detail-line">Est. left: <span class="quota-detail-highlight">~${escapeHtml(
                formatCompactTokens(b.estRemainingTotalTokens)
              )} total tok</span> (~${escapeHtml(
                formatCompactTokens(b.estRemainingNetTokens)
              )} net in+out${
                b.estRemainingTurns ? ` · ~${escapeHtml(b.estRemainingTurns)} turns` : ''
              })</div>`
            : '';
        const usedStr =
          b.usage && b.usage.totalTokens > 0
            ? `<div class="quota-detail-line">Used: ${escapeHtml(
                formatCompactTokens(b.usage.totalTokens)
              )} total (${escapeHtml(formatCompactTokens(b.usage.netTokens))} net · ${escapeHtml(
                formatCompactTokens(b.usage.cacheReadTokens)
              )} cache · ${escapeHtml(b.usage.turns)} turns)</div>`
            : `<div class="quota-detail-line">Used: 0 tokens in current window</div>`;
        const resetStr =
          b.resetsInSec > 0 ? ` · resets in ${escapeHtml(formatResetCountdown(b.resetsInSec))}` : '';
        return `
          <div class="quota-detail-block">
            <div class="quota-detail-head">
              <span>${escapeHtml(b.label)}</span>
              <span class="quota-detail-pct health-${safeHealth}">${escapeHtml(b.remainingPct)}% left</span>
            </div>
            ${estStr}
            ${usedStr}
            <div class="quota-detail-line">${escapeHtml(b.usedPct)}% consumed${resetStr}</div>
          </div>
        `;
      };

      const partnerWkReset =
        pw.resetsInSec > 0 ? ` · resets in ${escapeHtml(formatResetCountdown(pw.resetsInSec))}` : '';
      const partner5hReset =
        p5.resetsInSec > 0 ? ` · resets in ${escapeHtml(formatResetCountdown(p5.resetsInSec))}` : '';
      const partnerBlock = `
        <div class="quota-detail-block">
          <div class="quota-detail-head">
            <span>Partner 3P (Claude / GPT-OSS)</span>
            <span class="quota-detail-pct health-${escapeHtml(p5.health)}">${escapeHtml(
        p5.remainingPct
      )}% · ${escapeHtml(pw.remainingPct)}% wk</span>
          </div>
          <div class="quota-detail-line">5h: ${escapeHtml(
            p5.remainingPct
          )}% left${partner5hReset}</div>
          <div class="quota-detail-line">Weekly: ${escapeHtml(
            pw.remainingPct
          )}% left${partnerWkReset}</div>
        </div>
      `;

      const codexReset =
        q.codex && q.codex.resetsInSec > 0
          ? ` · resets in ${escapeHtml(formatResetCountdown(q.codex.resetsInSec))}`
          : '';
      const codexBlock = q.codex
        ? `
          <div class="quota-detail-block">
            <div class="quota-detail-head">
              <span>◈ ${escapeHtml(q.codex.planTier)}</span>
              <span class="quota-detail-pct health-emerald">${escapeHtml(
                q.codex.remainingPct
              )}% left</span>
            </div>
            <div class="quota-detail-line">${escapeHtml(
              q.codex.windowLabel || 'Quota window'
            )}: ${escapeHtml(q.codex.usedPct || 0)}% used${codexReset}</div>
            ${
              q.codex.creditsBalance != null
                ? `<div class="quota-detail-line">Credits balance: ${escapeHtml(
                    q.codex.creditsBalance.toLocaleString()
                  )}</div>`
                : ''
            }
          </div>
        `
        : '';

      const claudeBlock = q.claude
        ? `
          <div class="quota-detail-block">
            <div class="quota-detail-head">
              <span>✳ ${escapeHtml(q.claude.planTier || 'Claude Code')}</span>
              <span class="quota-detail-pct health-emerald">${
                q.claude.remainingPct != null
                  ? `${escapeHtml(q.claude.remainingPct)}% left`
                  : `${escapeHtml(formatCompactTokens(q.claude.tokens7d || 0))} 7d`
              }</span>
            </div>
            <div class="quota-detail-line">5h: ${escapeHtml(
              formatCompactTokens(q.claude.tokens5h || 0)
            )} tok · 7d: ${escapeHtml(formatCompactTokens(q.claude.tokens7d || 0))} tok (${escapeHtml(
            q.claude.turns7d || 0
          )} turns)</div>
          </div>
        `
        : '';

      const alertsBlock =
        Array.isArray(q.recentAlerts) && q.recentAlerts.length > 0
          ? `
            <div class="quota-detail-block quota-alerts-block">
              <div class="quota-detail-head">
                <span>🔔 Recent Limit Alerts</span>
                <span class="quota-detail-pct">${escapeHtml(q.recentAlerts.length)}</span>
              </div>
              ${q.recentAlerts
                .slice(0, 3)
                .map(
                  (a) => `
                  <div class="quota-alert-item kind-${escapeHtml(a.kind || 'info')}">
                    <span class="quota-alert-icon">${
                      a.kind === 'limit_reset' ? '✦' : '⏳'
                    }</span>
                    <span class="quota-alert-text">${escapeHtml(a.body || a.title || '')}</span>
                  </div>
                `
                )
                .join('')}
            </div>
          `
          : '';

      const probeMeta = q.hourlyProbe || null;
      const probeCount =
        probeMeta && Array.isArray(probeMeta.activeServices)
          ? probeMeta.activeServices.length
          : 1;
      const probeAge = formatRelativeAge(
        (probeMeta && probeMeta.lastProbeAtMs) || q.updatedAtMs
      );

      dom.quotaDetailsDrawer.innerHTML =
        alertsBlock +
        renderBucketBlock(g5) +
        renderBucketBlock(gw) +
        partnerBlock +
        codexBlock +
        claudeBlock +
        `<div class="quota-detail-foot">
          <span>Hourly probe (${escapeHtml(probeCount)} active svc)</span>
          <span>${escapeHtml(probeAge)}</span>
        </div>`;
    }

    // Topbar Quota Pill (Full Window mode)
    if (dom.btnTopQuotaPill) {
      dom.topQuotaDot.className = `quota-top-dot health-${health}`;
      const topTok =
        g5.estRemainingTotalTokens != null
          ? ` · ~${formatCompactTokens(g5.estRemainingTotalTokens)}`
          : '';
      dom.topQuotaText.textContent = `✦ ${g5.remainingPct}% 5h · ${gw.remainingPct}% wk${topTok}`;
      dom.btnTopQuotaPill.title = `${q.planTier} — 5h: ${g5.remainingPct}% left${
        g5.estRemainingTotalTokens != null
          ? ` (~${formatCompactTokens(g5.estRemainingTotalTokens)} tok)`
          : ''
      } · Weekly: ${gw.remainingPct}% left${
        gw.estRemainingTotalTokens != null
          ? ` (~${formatCompactTokens(gw.estRemainingTotalTokens)} tok)`
          : ''
      }\nClick to inspect full breakdown`;
    }

    // 58px Edge Rail Quota Pill
    if (dom.btnRailQuotaBadge) {
      dom.btnRailQuotaBadge.className = `rail-quota-pill health-${health}`;
      dom.railQuotaVal.textContent = `✦${Math.round(bottleneck.remainingPct)}%`;
      dom.railQuotaFill.style.width = `${Math.max(4, bottleneck.remainingPct)}%`;
      dom.btnRailQuotaBadge.title =
        `${q.planTier}\n` +
        `5h Quota: ${g5.remainingPct}% left${
          g5.estRemainingTotalTokens != null
            ? ` (~${formatCompactTokens(g5.estRemainingTotalTokens)} tok)`
            : ''
        }${g5.resetsInSec > 0 ? ` · resets in ${formatResetCountdown(g5.resetsInSec)}` : ''}\n` +
        `Weekly: ${gw.remainingPct}% left${
          gw.estRemainingTotalTokens != null
            ? ` (~${formatCompactTokens(gw.estRemainingTotalTokens)} tok)`
            : ''
        }${gw.resetsInSec > 0 ? ` · resets in ${formatResetCountdown(gw.resetsInSec)}` : ''}\n` +
        `Click to expand allowance details`;
    }
  }

  function pickNextAccent() {
    return 'system';
  }

  function focusRecordInput(rec) {
    if (!rec || state.windowMode === 'rail') return;
    if (rec.isExternal) {
      const inp = rec.hostEl && rec.hostEl.querySelector('.ext-prompt-input');
      if (inp) inp.focus();
    } else if (rec.xterm) {
      try {
        rec.xterm.focus();
      } catch {
        // ignore
      }
    }
  }

  // ResizeObserver for active native xterm pane bodies
  const fitTimers = new Map();
  const paneResizeObserver = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const termId = entry.target.dataset.termId;
      if (termId) {
        scheduleFit(termId);
      }
    }
  });

  function scheduleFit(termId) {
    if (fitTimers.has(termId)) return;
    const rafId = requestAnimationFrame(() => {
      fitTimers.delete(termId);
      if (state.windowMode === 'rail') return;
      const rec = state.terminals.get(termId);
      if (!rec || rec.isExternal || !rec.hostEl || !rec.fitAddon) return;
      if (rec.hostEl.closest('#xtermParking')) return;
      if (rec.hostEl.clientWidth < 30 || rec.hostEl.clientHeight < 20) return;
      try {
        rec.fitAddon.fit();
      } catch {
        // Ignore transient layout error
      }
    });
    fitTimers.set(termId, rafId);
  }

  function fitAllVisible() {
    if (state.windowMode === 'rail') return;
    for (const id of getVisibleSlotIds()) {
      if (id) scheduleFit(id);
    }
  }

  function getEffectiveLayoutMode() {
    if (state.windowMode === 'dock') {
      return state.dockStacked ? '2x1' : '1x1';
    }
    return state.layoutMode;
  }

  function normalizeGridSlots() {
    const seen = new Set();
    const validExisting = [];
    for (const id of state.gridSlots) {
      if (id && state.terminals.has(id) && !seen.has(id)) {
        seen.add(id);
        validExisting.push(id);
      }
    }

    // Automatically append any open terminals not yet placed so no open terminal is orphaned
    // and zero empty placeholder slots ever waste screen real estate
    for (const id of state.terminalOrder) {
      if (id && state.terminals.has(id) && !seen.has(id)) {
        seen.add(id);
        validExisting.push(id);
      }
    }

    state.gridSlots = validExisting;
  }

  function getMaxLayoutCapacity(effLayout) {
    if (effLayout === 'auto') return 9;
    return LAYOUT_SLOT_COUNTS[effLayout] || 9;
  }

  function getVisibleSlotIds() {
    if (state.windowMode === 'rail') {
      return [];
    }
    if (state.windowMode === 'dock' && !state.dockConsoleOpen) {
      return [];
    }
    if (state.zoomedTermId && state.terminals.has(state.zoomedTermId)) {
      return [state.zoomedTermId];
    }
    normalizeGridSlots();
    const effLayout = getEffectiveLayoutMode();
    const cap = getMaxLayoutCapacity(effLayout);
    return state.gridSlots.slice(0, cap);
  }

  function computeGridCssClass(slotCount) {
    if (state.zoomedTermId || slotCount <= 1) return 'layout-1x1';
    const effLayout = getEffectiveLayoutMode();
    if (slotCount === 2) {
      return effLayout === '2x1' ? 'layout-2x1' : 'layout-1x2';
    }
    if (slotCount === 3) return 'layout-3-hero';
    if (slotCount === 4) return 'layout-2x2';
    if (slotCount === 5) return 'layout-5-hero';
    if (slotCount === 6) return 'layout-2x3';
    if (slotCount === 7) return 'layout-7-fill';
    if (slotCount === 8) return 'layout-8-fill';
    return 'layout-3x3';
  }

  function syncWindowModeUi() {
    if (state.windowMode === 'rail') {
      dom.edgeRail.classList.remove('hidden');
      dom.app.classList.add('hidden');
      for (const rec of state.terminals.values()) {
        if (rec.hostEl.parentElement !== dom.xtermParking) {
          dom.xtermParking.appendChild(rec.hostEl);
        }
        stopExternalVideoStream(rec);
      }
      lastRenderedSignature = 'rail';
      renderEdgeRail();
      return;
    }

    dom.edgeRail.classList.add('hidden');
    dom.app.classList.remove('hidden');

    const isDock = state.windowMode === 'dock';
    dom.app.classList.toggle('mode-dock', isDock);
    dom.app.classList.toggle('mode-window', !isDock);
    dom.app.classList.toggle('is-maximized', Boolean(state.isMaximized && !isDock));
    dom.app.classList.toggle('is-unfocused', !state.isWindowFocused);
    dom.app.classList.toggle('dock-console-closed', Boolean(isDock && !state.dockConsoleOpen));

    dom.dockHeaderBar.classList.toggle('hidden', !isDock);
    dom.dockSplitter.classList.toggle('hidden', !isDock);
    dom.dockRightResizer.classList.toggle('hidden', !isDock);

    if (isDock) {
      dom.sidebar.classList.remove('collapsed');
      if (state.dockConsoleOpen) {
        dom.sidebar.style.height = `${Math.round(state.dockSplitRatio * 100)}%`;
      } else {
        dom.sidebar.style.height = '';
      }
      dom.btnDockReserveSpace.classList.toggle('active', state.dockReserveSpace);
      dom.btnDockReserveSpace.textContent = state.dockReserveSpace ? '🧱 Push' : '☁ Float';
      dom.btnDockAlwaysOnTop.classList.toggle('active', state.dockAlwaysOnTop);
      dom.btnDockAutoCollapse.classList.toggle('active', state.dockAutoCollapse);
      dom.btnDockStackToggle.textContent = state.dockStacked ? '2 Stack' : '1 Pane';
      dom.btnDockStackToggle.classList.toggle('hidden', !state.dockConsoleOpen);
      dom.btnDockToggleConsole.textContent = state.dockConsoleOpen ? '▾ Hide' : '▴ Console';
    } else {
      dom.sidebar.style.height = '';
      dom.sidebar.classList.toggle('collapsed', state.sidebarCollapsed);
      for (const maxBtn of document.querySelectorAll('[data-win-action="maximize"]')) {
        maxBtn.textContent = state.isMaximized ? '❐' : '□';
      }
    }

    renderGridStructureIfNeeded();
    syncFleetPaneVisibility();
    scheduleSidebarRender();
    setTimeout(fitAllVisible, 60);
  }

  function isFleetPaneVisible() {
    if (state.windowMode === 'rail') return false;
    return state.windowMode === 'dock' ? Boolean(state.dockFleetOpen) : Boolean(state.fleetPaneOpen);
  }

  function syncFleetPaneVisibility() {
    if (!dom.fleetRightPane) return;
    const isDock = state.windowMode === 'dock';
    const open = isFleetPaneVisible();

    dom.fleetRightPane.classList.toggle('hidden', !open);
    if (dom.fleetPaneResizer) {
      dom.fleetPaneResizer.classList.toggle('hidden', isDock || !open);
    }
    if (!isDock) {
      dom.fleetRightPane.style.width = `${state.fleetPaneWidth}px`;
    } else {
      dom.fleetRightPane.style.width = '';
    }
    if (dom.btnToggleFleetPane) {
      dom.btnToggleFleetPane.classList.toggle('active', Boolean(state.fleetPaneOpen));
    }
    if (dom.btnDockFleet) {
      dom.btnDockFleet.classList.toggle('active', Boolean(state.dockFleetOpen));
    }
    if (open && state.fleetPaneCtrl) {
      state.fleetPaneCtrl.refresh(true);
    }
  }

  function toggleFleetPane(forceOpen = undefined, tabName = '') {
    if (state.windowMode === 'dock') {
      const next = typeof forceOpen === 'boolean' ? forceOpen : !state.dockFleetOpen;
      if (next && !state.dockConsoleOpen) {
        state.dockConsoleOpen = true;
        window.climates.updateDockPrefs({ dockConsoleOpen: true });
        syncWindowModeUi();
      }
      state.dockFleetOpen = next;
    } else {
      state.fleetPaneOpen = typeof forceOpen === 'boolean' ? forceOpen : !state.fleetPaneOpen;
      scheduleSaveWorkspace();
    }
    syncFleetPaneVisibility();
    if (tabName && isFleetPaneVisible() && state.fleetPaneCtrl) {
      state.fleetPaneCtrl.openTab(tabName);
    }
    setTimeout(fitAllVisible, 45);
  }

  function getFleetSessionsSnapshot() {
    return state.terminalOrder
      .map((id) => state.terminals.get(id))
      .filter(Boolean)
      .map((rec) => ({
        id: rec.id,
        title: getDisplayTitle(rec),
        isExternal: Boolean(rec.isExternal),
        summary: rec.summary || {},
      }));
  }

  function refreshFleetUi(force = false) {
    if (!window.ClimatesFleetPane) return;
    const sessions = getFleetSessionsSnapshot();
    const totals = window.ClimatesFleetPane.computeWorkspaceFleetTotals(sessions);
    const badgeNum = totals.activeBadgeCount || totals.totalSubagents || 0;

    if (dom.topFleetBadge) {
      if (badgeNum > 0) {
        dom.topFleetBadge.textContent = String(badgeNum);
        dom.topFleetBadge.classList.remove('hidden');
        dom.topFleetBadge.classList.toggle(
          'pill-count-amber',
          totals.activeSubagents > 0 || totals.runningTasks > 0
        );
      } else {
        dom.topFleetBadge.classList.add('hidden');
      }
    }
    if (dom.btnDockFleet) {
      dom.btnDockFleet.textContent = badgeNum > 0 ? `🤖 Fleet (${badgeNum})` : '🤖 Fleet';
    }
    if (state.fleetPaneCtrl && isFleetPaneVisible()) {
      state.fleetPaneCtrl.refresh(force);
    }
  }

  function openConversationReaderForRecord(rec) {
    if (!rec || !rec.summary || !state.fleetPaneCtrl) return;
    const s = rec.summary;
    if (s.cliBrand && s.sessionId) {
      state.fleetPaneCtrl.openConversationReader({
        cliBrand: s.cliBrand,
        conversationId: s.sessionId,
        parentSessionId: '',
        cwd: s.cwd || '',
      });
    } else {
      toggleFleetPane(true, 'conversations');
    }
  }

  function renderEdgeRail() {
    if (state.windowMode !== 'rail') return;
    const allRecs = state.terminalOrder.map((id) => state.terminals.get(id)).filter(Boolean);
    const actionRecs = allRecs.filter((r) => r.summary.needsAttention);

    if (actionRecs.length > 0) {
      dom.btnRailAttentionBadge.className = 'rail-attention-pill has-action';
      dom.btnRailAttentionBadge.textContent = `⚡${actionRecs.length}`;
      dom.btnRailAttentionBadge.title = `${actionRecs.length} terminal(s) need action — click to open`;
    } else {
      dom.btnRailAttentionBadge.className = 'rail-attention-pill is-clear';
      dom.btnRailAttentionBadge.textContent = '✓';
      dom.btnRailAttentionBadge.title = 'All terminals clear';
    }

    dom.railTermsList.innerHTML = '';
    allRecs.forEach((rec, idx) => {
      const btn = document.createElement('button');
      btn.className = `rail-term-btn status-${rec.summary.status}${
        state.focusedTermId === rec.id ? ' is-focused' : ''
      }`;
      btn.dataset.accent = rec.color;
      btn.title = `${getDisplayTitle(rec)}${rec.isExternal ? ' [OS Window]' : ''} — ${
        rec.summary.statusReason
      }${rec.summary.lastLine ? '\n' + rec.summary.lastLine : ''}`;

      const railSub =
        rec.summary.cliBrand === 'antigravity'
          ? 'AGY'
          : rec.summary.cliBrand === 'codex'
            ? 'CDX'
            : rec.summary.cliBrand === 'claude'
              ? 'CLD'
              : `#${idx + 1}`;

      const iconSpan = document.createElement('span');
      iconSpan.className = 'rail-role-icon';
      iconSpan.textContent = getRoleIcon(rec);
      const seqSpan = document.createElement('span');
      seqSpan.className = 'rail-seq-num rail-cli-tag';
      seqSpan.textContent = railSub;
      const dotSpan = document.createElement('span');
      dotSpan.className = `rail-status-dot rail-dot-${rec.summary.status}`;
      btn.append(iconSpan, seqSpan, dotSpan);

      btn.addEventListener('click', async () => {
        if (rec.isExternal && rec.summary.xid) {
          // On the 58px left rail, focus the OS terminal window directly beside the rail!
          focusTerminal(rec.id, { ensureVisible: false, activateOsWindow: true });
          return;
        }
        if (!state.dockConsoleOpen) {
          state.dockConsoleOpen = true;
          window.climates.updateDockPrefs({ dockConsoleOpen: true });
        }
        await window.climates.setWindowMode('dock');
        focusTerminal(rec.id, { ensureVisible: true, activateOsWindow: false });
      });

      btn.addEventListener('contextmenu', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!state.dockConsoleOpen) {
          state.dockConsoleOpen = true;
          window.climates.updateDockPrefs({ dockConsoleOpen: true });
        }
        await window.climates.setWindowMode('dock');
        focusTerminal(rec.id, { ensureVisible: true, activateOsWindow: false });
        setTimeout(() => {
          openSessionContextMenu(rec.id, 14, Math.min(window.innerHeight - 40, e.clientY));
        }, 120);
      });

      dom.railTermsList.appendChild(btn);
    });
  }

  function getActiveExternalSummariesList(extraSummary = null) {
    const list = [];
    for (const r of state.terminals.values()) {
      if (r && r.isExternal && r.summary) list.push(r.summary);
    }
    if (extraSummary && extraSummary.id && !list.some((s) => s.id === extraSummary.id)) {
      list.push(extraSummary);
    }
    return list;
  }

  function applyRecordMetaPatch(termId, patch = {}) {
    const rec = state.terminals.get(termId);
    if (!rec) return;
    if (typeof patch.customTitle === 'string') {
      rec.customTitle = patch.customTitle.trim().slice(0, 120);
    }
    if (typeof patch.note === 'string') {
      rec.note = patch.note.trim().slice(0, 200);
    }
    if (typeof patch.roleOverride === 'string') {
      rec.roleOverride = patch.roleOverride.trim().slice(0, 32);
    }
    if (typeof patch.color === 'string') {
      rec.color = patch.color || 'system';
      rec.colorPinned = rec.color !== 'system';
    }

    if (rec.isExternal && rec.summary && window.ClimatesSessionMeta) {
      state.externalCustomMeta = window.ClimatesSessionMeta.writeExternalSessionMeta(
        state.externalCustomMeta,
        rec.summary,
        {
          customTitle: rec.customTitle,
          color: rec.colorPinned ? rec.color : 'system',
          colorPinned: rec.colorPinned,
          note: rec.note,
          roleOverride: rec.roleOverride,
        },
        { allSummaries: getActiveExternalSummariesList(rec.summary) }
      ).metaMap;
    }

    window.climates.updateTerminalMeta(termId, {
      title: getDisplayTitle(rec),
      customTitle: rec.customTitle,
      color: rec.colorPinned ? rec.color : 'system',
      note: rec.note,
      roleOverride: rec.roleOverride,
    });

    updatePaneHeaderInPlace(termId);
    scheduleSidebarRender();
    scheduleSaveWorkspace();
  }

  // Persistence debounce
  let saveTimer = null;
  function scheduleSaveWorkspace() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      // Only persist native embedded PTY sessions in savedTerminals;
      // external OS sessions are discovered live and store custom metadata per-session in externalCustomMeta!
      const savedTerminals = state.terminalOrder
        .map((id) => state.terminals.get(id))
        .filter((rec) => rec && !rec.isExternal)
        .map((rec) => ({
          customTitle: rec.customTitle || '',
          color: rec.colorPinned ? rec.color : 'system',
          colorPinned: Boolean(rec.colorPinned && rec.color !== 'system'),
          note: rec.note || '',
          roleOverride: rec.roleOverride || '',
          cwd: rec.summary.cwd || state.homeDir,
          resumeCommand:
            typeof rec.summary.resumeCommand === 'string' &&
            /^(?:agy|claude|codex)\b/.test(rec.summary.resumeCommand)
              ? rec.summary.resumeCommand
              : '',
          inGrid: state.gridSlots.includes(rec.id),
        }));

      if (window.ClimatesSessionMeta) {
        const allExtSummaries = getActiveExternalSummariesList();
        let nextExtMeta = { ...(state.externalCustomMeta || {}) };
        for (const rec of state.terminals.values()) {
          if (rec.isExternal && rec.summary) {
            nextExtMeta = window.ClimatesSessionMeta.writeExternalSessionMeta(
              nextExtMeta,
              rec.summary,
              {
                customTitle: rec.customTitle || '',
                color: rec.colorPinned ? rec.color : 'system',
                colorPinned: Boolean(rec.colorPinned && rec.color !== 'system'),
                note: rec.note || '',
                roleOverride: rec.roleOverride || '',
              },
              { allSummaries: allExtSummaries }
            ).metaMap;
          }
        }
        state.externalCustomMeta = nextExtMeta;
      }

      window.climates.saveWorkspace({
        layoutMode: state.layoutMode,
        desktopNotifications: state.desktopNotifications,
        soundAlerts: state.soundAlerts,
        quotaNotifications: state.quotaNotifications,
        userSettings: state.userSettings,
        fleetPaneOpen: Boolean(state.fleetPaneOpen),
        fleetPaneWidth: state.fleetPaneWidth,
        presets: state.presets,
        savedTerminals,
        externalCustomMeta: state.externalCustomMeta,
      });
    }, 350);
  }

  // ================= EXTERNAL OS TERMINAL INGESTION & VIEW =================

  function stopExternalVideoStream(rec) {
    if (!rec || !rec.mediaStream) return;
    try {
      for (const track of rec.mediaStream.getTracks()) {
        track.stop();
      }
    } catch {
      // ignore
    }
    rec.mediaStream = null;
    const vid = rec.hostEl && rec.hostEl.querySelector('video');
    if (vid) vid.srcObject = null;
  }

  async function ensureExternalVideoStream(rec) {
    if (!rec || !rec.isExternal || rec.extViewMode !== 'mirror') {
      stopExternalVideoStream(rec);
      return;
    }
    if (!rec.hostEl || rec.hostEl.closest('#xtermParking')) {
      stopExternalVideoStream(rec);
      return;
    }
    if (rec.mediaStream || !rec.summary.mediaSourceId) return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          mandatory: {
            chromeMediaSource: 'desktop',
            chromeMediaSourceId: rec.summary.mediaSourceId,
            maxFrameRate: 20,
          },
        },
      });
      // Re-check still visible in mirror mode
      if (rec.extViewMode !== 'mirror' || rec.hostEl.closest('#xtermParking')) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }
      rec.mediaStream = stream;
      const vid = rec.hostEl.querySelector('video');
      if (vid) {
        vid.srcObject = stream;
        vid.play().catch(() => {});
      }
    } catch {
      // Window may be minimized/unmapped; fallback gracefully to feed view
    }
  }

  function syncAllExternalVideoStreams() {
    const visibleSet = new Set(getVisibleSlotIds().filter(Boolean));
    for (const rec of state.terminals.values()) {
      if (!rec.isExternal) continue;
      if (visibleSet.has(rec.id) && rec.extViewMode === 'mirror') {
        ensureExternalVideoStream(rec);
      } else {
        stopExternalVideoStream(rec);
      }
    }
  }

  function buildExternalHostElement(rec) {
    const host = document.createElement('div');
    host.className = 'ext-pane-host';
    host.id = `xhost-${rec.id}`;

    host.innerHTML = `
      <div class="ext-subbar">
        <div class="ext-view-tabs">
          <button class="ext-tab-btn tab-feed" type="button">✦ Studio</button>
          <button class="ext-tab-btn tab-mirror" type="button">📺 Terminal</button>
        </div>
      </div>
      <div class="ext-content-area">
        <div class="ext-video-wrap">
          <video autoplay muted playsinline></video>
          <div class="ext-video-hint">Click to type below · Double-click to focus OS window</div>
        </div>
        <div class="ext-feed-scroll hidden"></div>
      </div>
      <form class="ext-send-bar">
        <textarea class="ext-prompt-input" rows="1" placeholder="Send prompt or command… (Enter sends · Shift+Enter newline · ↑/↓ history)" autocomplete="off"></textarea>
        <button type="button" class="ext-interrupt-btn" title="Interrupt active agent turn (Esc) · Shift+Click to send Ctrl+C">⏹ Interrupt</button>
        <button type="submit" class="btn-primary-sm ext-send-submit-btn" title="Send to terminal (Enter)">Send ↵</button>
        <button type="button" class="ext-quick-key" data-send-text="y" title="Send y + Enter">y</button>
        <button type="button" class="ext-quick-key" data-send-text="n" title="Send n + Enter">n</button>
        <button type="button" class="ext-quick-key" data-send-key="Escape" title="Send Escape">Esc</button>
        <button type="button" class="ext-quick-key" data-send-key="ctrl+c" title="Send Ctrl+C">^C</button>
      </form>
    `;

    const tabFeed = host.querySelector('.tab-feed');
    const tabMirror = host.querySelector('.tab-mirror');
    const feedScroll = host.querySelector('.ext-feed-scroll');
    const videoWrap = host.querySelector('.ext-video-wrap');
    const videoEl = host.querySelector('video');
    const form = host.querySelector('.ext-send-bar');
    const input = host.querySelector('.ext-prompt-input');
    const interruptBtn = host.querySelector('.ext-interrupt-btn');

    if (interruptBtn) {
      interruptBtn.addEventListener('click', (e) => {
        e.preventDefault();
        interruptTerminalRecord(rec, { forceSigint: Boolean(e.shiftKey) });
        input.focus();
      });
    }

    const applyTab = (mode) => {
      rec.extViewMode = mode;
      tabFeed.classList.toggle('active', mode === 'feed');
      tabMirror.classList.toggle('active', mode === 'mirror');
      feedScroll.classList.toggle('hidden', mode !== 'feed');
      videoWrap.classList.toggle('hidden', mode !== 'mirror');
      if (mode === 'mirror') {
        ensureExternalVideoStream(rec);
      } else {
        stopExternalVideoStream(rec);
        if (window.ClimatesRichTranscript) {
          window.ClimatesRichTranscript.scrollToBottom(feedScroll);
        }
      }
    };
    rec.applyExtTab = applyTab;

    tabFeed.addEventListener('click', () => applyTab('feed'));
    tabMirror.addEventListener('click', () => applyTab('mirror'));

    videoEl.addEventListener('click', () => {
      input.focus();
    });

    videoEl.addEventListener('dblclick', () => {
      window.climates.focusExternalWindow(rec.id);
    });

    host.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const sel = String(window.getSelection ? window.getSelection().toString() : '');
      const inputTarget = e.target.closest('textarea, input');
      openSessionContextMenu(rec.id, e.clientX, e.clientY, {
        selectedText: sel,
        inputEl: inputTarget || input,
      });
    });

    const autoSizeInput = () => {
      if (!input.value) {
        input.style.height = '';
        return;
      }
      input.style.height = 'auto';
      input.style.height = `${Math.min(120, input.scrollHeight)}px`;
    };

    const histState = {
      index: -1,
      draft: '',
      list: [],
      applying: false,
    };

    const collectPromptHistory = () => {
      const out = [];
      const pushPrompt = (raw) => {
        const cleaned = String(raw || '').trim();
        if (!cleaned) return;
        if (out.length === 0 || out[out.length - 1] !== cleaned) {
          out.push(cleaned);
        }
      };
      const feed = Array.isArray(rec._fullHistoryFeed)
        ? rec._fullHistoryFeed
        : rec.summary && Array.isArray(rec.summary.feed)
          ? rec.summary.feed
          : [];
      for (const item of feed) {
        if (!item || item.role !== 'user' || item.isCompaction || item.kind === 'compaction') {
          continue;
        }
        if (item.text) pushPrompt(item.text);
      }
      if (Array.isArray(rec._localSentPrompts)) {
        for (const p of rec._localSentPrompts) {
          pushPrompt(p);
        }
      }
      return out;
    };

    input.addEventListener('input', () => {
      autoSizeInput();
      if (!histState.applying) {
        histState.index = -1;
      }
    });

    const isAntigravitySession = () =>
      Boolean(
        rec.summary &&
          (rec.summary.cliBrand === 'antigravity' || rec.summary.fgCommand === 'agy')
      );

    const ensureRecPendingReconcileTimer = () => {
      if (rec._pendingReconcileTimer) return;
      rec._pendingReconcileTimer = setInterval(() => {
        if (!Array.isArray(rec._pendingMessages) || rec._pendingMessages.length === 0) {
          clearInterval(rec._pendingReconcileTimer);
          rec._pendingReconcileTimer = null;
          return;
        }
        const beforeLen = rec._pendingMessages.length;
        const curFeed = rec._fullHistoryFeed || (rec.summary && rec.summary.feed) || [];
        if (
          window.ClimatesRichTranscript &&
          typeof window.ClimatesRichTranscript.reconcilePendingMessages === 'function'
        ) {
          window.ClimatesRichTranscript.reconcilePendingMessages(
            rec._pendingMessages,
            curFeed,
            rec.summary
          );
        }
        if (rec._pendingMessages.length !== beforeLen) {
          rec._lastFeedSig = '';
          updateExternalHostContent(rec);
        }
        if (rec._pendingMessages.length === 0 && rec._pendingReconcileTimer) {
          clearInterval(rec._pendingReconcileTimer);
          rec._pendingReconcileTimer = null;
        }
      }, 900);
    };

    const clearRecOptimisticWorking = () => {
      if (rec._optimisticWorkingTimer) {
        clearTimeout(rec._optimisticWorkingTimer);
        rec._optimisticWorkingTimer = null;
      }
      rec._optimisticWorkingUntil = 0;
    };

    const armRecOptimisticWorking = (durationMs = 4200) => {
      clearRecOptimisticWorking();
      rec._interruptedUntil = 0;
      rec._interruptFeedbackUntil = 0;
      rec._optimisticWorkingUntil = Date.now() + durationMs;
      rec._optimisticBaseStep = (rec.summary && rec.summary.stepCursor) || 0;
      rec._optimisticWorkingTimer = setTimeout(() => {
        rec._optimisticWorkingTimer = null;
        if (rec._optimisticWorkingUntil && Date.now() >= rec._optimisticWorkingUntil) {
          rec._optimisticWorkingUntil = 0;
          rec._lastFeedSig = '';
          updateExternalHostContent(rec);
        }
      }, durationMs + 50);
    };

    const shouldArmWorkingForText = (txt) => {
      if (
        window.ClimatesRichTranscript &&
        typeof window.ClimatesRichTranscript.shouldTriggerOptimisticWorking === 'function'
      ) {
        return window.ClimatesRichTranscript.shouldTriggerOptimisticWorking(txt);
      }
      return Boolean(String(txt || '').trim());
    };

    const studioCtrl =
      window.ClimatesCliCommands &&
      typeof window.ClimatesCliCommands.mountStudioComposerController === 'function'
        ? window.ClimatesCliCommands.mountStudioComposerController({
            formEl: form,
            inputEl: input,
            dropTargetEl: host,
            getSummary: () => rec.summary,
            getQuota: () => state.quota,
            onListModels: (cliBrand, opts) =>
              window.climates && typeof window.climates.listCliModels === 'function'
                ? window.climates.listCliModels(cliBrand, opts)
                : Promise.resolve(null),
            onSelectModel: async ({ modelId = '', effort = '' } = {}) => {
              if (!window.climates || typeof window.climates.setSessionModel !== 'function') {
                return { ok: false, error: 'Model switcher unavailable' };
              }
              const res = await window.climates.setSessionModel(rec.id, { modelId, effort });
              if (res && res.ok && res.model && rec.summary) {
                rec.summary.modelId = res.model.modelId || rec.summary.modelId || '';
                rec.summary.modelFamily = res.model.familyId || rec.summary.modelFamily || '';
                rec.summary.modelName = res.model.displayName || rec.summary.modelName || '';
                rec.summary.modelShort = res.model.shortLabel || rec.summary.modelShort || '';
                rec.summary.reasoningEffort = res.model.effort || '';
                updatePaneHeaderInPlace(rec.id);
                renderSidebarNow();
                updateExternalHostContent(rec);
              }
              return res;
            },
            preferNativeImagePaste: (summary) =>
              Boolean(summary && summary.isExternal && summary.xid > 0 && !summary.platformApp),
            onAutoResize: autoSizeInput,
            onPickDesktopFiles: async () => {
              const paths = await window.climates.pickFiles();
              return Array.isArray(paths) ? paths : [];
            },
            onStageDesktopPaths: async (paths) => {
              if (!Array.isArray(paths) || paths.length === 0) return [];
              const stagedList = [];
              for (const sourcePath of paths) {
                const staged = await window.climates.stageSessionAttachment(rec.id, {
                  sourcePath,
                });
                if (staged && staged.ok && staged.filePath) {
                  let previewUrl = '';
                  if (staged.kind === 'image') {
                    const asset = await window.climates.readSessionAsset(rec.id, staged.filePath);
                    previewUrl = asset && asset.ok ? asset.dataUrl || '' : '';
                  }
                  stagedList.push({ ...staged, previewUrl });
                } else {
                  stagedList.push(staged || { ok: false, error: 'Could not attach file' });
                }
              }
              return stagedList;
            },
            onReadNativeClipboardMedia: () =>
              window.climates && typeof window.climates.readClipboardMedia === 'function'
                ? window.climates.readClipboardMedia()
                : Promise.resolve({ ok: false }),
            onReadNativeClipboardText: () =>
              window.climates && typeof window.climates.readClipboard === 'function'
                ? window.climates.readClipboard()
                : Promise.resolve(''),
            onStageBrowserFile: ({ fileName, dataBase64 }) =>
              window.climates.stageSessionAttachment(rec.id, { fileName, dataBase64 }),
            onExecuteCommand: ({ text = '', sendKey = '', submitKey = 'Return', autoSubmit = false }) => {
              if (sendKey) {
                if (sendKey === 'Escape' || sendKey === 'ctrl+c') {
                  clearRecOptimisticWorking();
                  rec._lastFeedSig = '';
                  updateExternalHostContent(rec);
                }
                window.climates.sendExternalInput(rec.id, { key: sendKey });
                return;
              }
              if (autoSubmit && text) {
                rec._interruptedUntil = 0;
                rec._interruptFeedbackUntil = 0;
                if (shouldArmWorkingForText(text)) {
                  armRecOptimisticWorking();
                }
                rec._lastFeedSig = '';
                updateExternalHostContent(rec);
                if (window.ClimatesRichTranscript) {
                  window.ClimatesRichTranscript.scrollToBottom(feedScroll);
                }
                window.climates.sendExternalInput(rec.id, {
                  text,
                  submit: true,
                  submitKey: submitKey || 'Return',
                });
              }
            },
          })
        : null;
    rec._studioCtrl = studioCtrl;

    let isSubmittingComposer = false;
    const submitComposer = async ({ explicitSubmitKey = '' } = {}) => {
      if (isSubmittingComposer) return;
      isSubmittingComposer = true;
      try {
        if (
          studioCtrl &&
          typeof studioCtrl.hasPendingAttachments === 'function' &&
          studioCtrl.hasPendingAttachments()
        ) {
          await studioCtrl.waitForPendingAttachments();
        }
      } finally {
        isSubmittingComposer = false;
      }
      const rawText = input.value;
      const payload = studioCtrl
        ? studioCtrl.consumeSubmissionPayload(rawText)
        : { text: rawText, imagePaths: [], hadAttachments: false, forceReturnKey: false };
      if (payload && payload.intercepted) {
        input.value = '';
        input.style.height = 'auto';
        histState.index = -1;
        histState.draft = '';
        histState.list = [];
        return;
      }
      const text = payload.text;
      const imagePaths = Array.isArray(payload.imagePaths) ? payload.imagePaths : [];
      input.value = '';
      input.style.height = 'auto';
      histState.index = -1;
      histState.draft = '';
      histState.list = [];
      if (window.ClimatesRichTranscript) {
        window.ClimatesRichTranscript.scrollToBottom(feedScroll);
      }
      if (!text.trim() && !payload.hadAttachments && imagePaths.length === 0) {
        window.climates.sendExternalInput(rec.id, { key: 'Return' });
      } else {
        if (rawText.trim()) {
          if (!Array.isArray(rec._localSentPrompts)) rec._localSentPrompts = [];
          rec._localSentPrompts.push(rawText);
          if (rec._localSentPrompts.length > 100) {
            rec._localSentPrompts.splice(0, rec._localSentPrompts.length - 100);
          }
        }
        if (
          !payload.hadAttachments &&
          imagePaths.length === 0 &&
          window.ClimatesRichTranscript &&
          typeof window.ClimatesRichTranscript.resolvePendingQuestionComposerIntercept ===
            'function'
        ) {
          const intercept = window.ClimatesRichTranscript.resolvePendingQuestionComposerIntercept(
            rec.id,
            rec.summary,
            text
          );
          if (intercept && intercept.handled) {
            if (intercept.triggersTurnResume && !intercept.isIntermediateQuestion) {
              armRecOptimisticWorking();
            } else if (intercept.rawKey === 'Escape') {
              clearRecOptimisticWorking();
            }
            rec._lastFeedSig = '';
            updateExternalHostContent(rec);
            if (window.ClimatesRichTranscript) {
              window.ClimatesRichTranscript.scrollToBottom(feedScroll);
            }
            if (intercept.rawKey) {
              window.climates.sendExternalInput(rec.id, {
                key: intercept.rawKey,
                repeatCount: intercept.repeatCount || 1,
              });
            } else {
              window.climates.sendExternalInput(rec.id, {
                text: intercept.text || '',
                submit: Boolean(intercept.submit),
                submitKey: intercept.submitKey || 'Return',
                leadChoice: intercept.leadChoice || '',
                leadKeys: intercept.leadKeys || [],
              });
            }
            return;
          }
        }
        const agyDefaultKey =
          state.userSettings && state.userSettings.agyEnterBehavior === 'return'
            ? 'Return'
            : 'alt+m';
        const submitKey = payload.forceReturnKey
          ? 'Return'
          : explicitSubmitKey ||
            (isAntigravitySession() &&
            (imagePaths.length > 0 || (text.trim() && !/^[yn]$/i.test(text.trim())))
              ? agyDefaultKey
              : 'Return');

        let pendingEntry = null;
        if (
          window.ClimatesRichTranscript &&
          typeof window.ClimatesRichTranscript.createPendingSendEntry === 'function'
        ) {
          const curFeed = rec._fullHistoryFeed || (rec.summary && rec.summary.feed) || [];
          pendingEntry = window.ClimatesRichTranscript.createPendingSendEntry({
            text,
            rawUserText: payload.rawUserText || rawText,
            attachments: payload.stagedAttachments || [],
            feedItems: curFeed,
            summary: rec.summary,
          });
          if (pendingEntry) {
            if (!Array.isArray(rec._pendingMessages)) rec._pendingMessages = [];
            rec._pendingMessages.push(pendingEntry);
            ensureRecPendingReconcileTimer();
          }
        }

        if (payload.hadAttachments || imagePaths.length > 0 || shouldArmWorkingForText(text)) {
          armRecOptimisticWorking();
        } else {
          rec._interruptedUntil = 0;
        }
        rec._lastFeedSig = '';
        updateExternalHostContent(rec);
        if (window.ClimatesRichTranscript) {
          window.ClimatesRichTranscript.scrollToBottom(feedScroll);
        }
        Promise.resolve(
          window.climates.sendExternalInput(rec.id, {
            text,
            imagePaths,
            submit: true,
            submitKey,
          })
        ).finally(() => {
          if (pendingEntry) {
            pendingEntry.transportDoneAt = Date.now();
            ensureRecPendingReconcileTimer();
            setTimeout(() => {
              if (!Array.isArray(rec._pendingMessages) || rec._pendingMessages.length === 0) {
                return;
              }
              rec._lastFeedSig = '';
              updateExternalHostContent(rec);
            }, 950);
          }
        });
      }
    };

    input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (
        (e.altKey && !e.ctrlKey) ||
        (e.ctrlKey && e.shiftKey) ||
        e.code === 'F2'
      ) {
        return;
      }

      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        // Ctrl+Enter or Meta+Enter allows plain Return (queue mode) when needed; bare Enter uses default (Alt+M instant-send for Antigravity)
        const explicitSubmitKey = e.ctrlKey || e.metaKey ? 'Return' : '';
        submitComposer({ explicitSubmitKey });
        return;
      }

      if (e.ctrlKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'c') {
        const hasSel = (input.selectionEnd || 0) > (input.selectionStart || 0);
        if (hasSel) return;
        e.preventDefault();
        input.value = '';
        input.style.height = 'auto';
        histState.index = -1;
        clearRecOptimisticWorking();
        if (Array.isArray(rec._pendingMessages)) rec._pendingMessages.length = 0;
        rec._lastFeedSig = '';
        updateExternalHostContent(rec);
        window.climates.sendExternalInput(rec.id, { key: 'ctrl+c' });
        return;
      }

      if (!e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
        if (e.key === 'ArrowUp') {
          const onFirstLine = !input.value.slice(0, input.selectionStart || 0).includes('\n');
          if (onFirstLine) {
            const list = histState.index !== -1 ? histState.list : collectPromptHistory();
            if (list.length > 0) {
              e.preventDefault();
              if (histState.index === -1) {
                histState.draft = input.value;
                histState.list = list;
                histState.index = list.length - 1;
              } else if (histState.index > 0) {
                histState.index -= 1;
              }
              histState.applying = true;
              input.value = histState.list[histState.index] || '';
              autoSizeInput();
              input.setSelectionRange(input.value.length, input.value.length);
              histState.applying = false;
              return;
            }
            if (!input.value) {
              e.preventDefault();
              window.climates.sendExternalInput(rec.id, { key: 'Up' });
              return;
            }
          }
        } else if (e.key === 'ArrowDown') {
          const onLastLine = !input.value.slice(input.selectionEnd || 0).includes('\n');
          if (histState.index !== -1 && onLastLine) {
            e.preventDefault();
            histState.applying = true;
            if (histState.index < histState.list.length - 1) {
              histState.index += 1;
              input.value = histState.list[histState.index] || '';
            } else {
              histState.index = -1;
              input.value = histState.draft;
            }
            autoSizeInput();
            input.setSelectionRange(input.value.length, input.value.length);
            histState.applying = false;
            return;
          }
          if (!input.value && collectPromptHistory().length === 0) {
            e.preventDefault();
            window.climates.sendExternalInput(rec.id, { key: 'Down' });
            return;
          }
        } else if (e.key === 'Escape' && !input.value) {
          e.preventDefault();
          clearRecOptimisticWorking();
          rec._lastFeedSig = '';
          updateExternalHostContent(rec);
          window.climates.sendExternalInput(rec.id, { key: 'Escape' });
          return;
        }
      }
    });

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      submitComposer();
    });

    for (const qBtn of host.querySelectorAll('.ext-quick-key')) {
      qBtn.addEventListener('click', () => {
        const key = qBtn.dataset.sendKey || '';
        const txt = qBtn.dataset.sendText || '';
        if (key === 'ctrl+c') {
          input.value = '';
          input.style.height = 'auto';
          histState.index = -1;
        }
        if (key === 'ctrl+c' || key === 'Escape') {
          clearRecOptimisticWorking();
          if (key === 'ctrl+c' && Array.isArray(rec._pendingMessages)) {
            rec._pendingMessages.length = 0;
          }
          rec._lastFeedSig = '';
          updateExternalHostContent(rec);
        }
        if (txt) {
          window.climates.sendExternalInput(rec.id, {
            text: txt,
            submit: true,
            submitKey: 'Return',
          });
        } else if (key) {
          window.climates.sendExternalInput(rec.id, { key });
        }
        input.focus();
      });
    }

    host.addEventListener('mousedown', () => {
      focusTerminal(rec.id, {
        ensureVisible: false,
        activateOsWindow: false,
        fromPaneClick: true,
      });
    });

    applyTab(rec.extViewMode);
    updateExternalHostContent(rec, host);
    return host;
  }

  async function loadFullDesktopTranscript(rec) {
    if (!rec || rec._loadingFullHistory) return;
    rec._loadingFullHistory = true;
    rec._lastFeedSig = '';
    updateExternalHostContent(rec);
    try {
      const res = await window.climates.readSessionTranscript(rec.id);
      if (res && res.ok && Array.isArray(res.feed)) {
        rec._fullHistoryFeed = res.feed;
        rec._fullHistoryArtifacts = Array.isArray(res.artifacts) ? res.artifacts : null;
        rec._fullHistoryStepCursor = rec.summary.stepCursor || 0;
      }
    } catch {
      // ignore
    } finally {
      rec._loadingFullHistory = false;
      rec._lastFeedSig = '';
      updateExternalHostContent(rec, null, { preserveTopAnchor: true });
    }
  }

  function updateExternalHostContent(rec, explicitHost = null, { preserveTopAnchor = false } = {}) {
    const host = explicitHost || rec.hostEl;
    if (!host) return;
    const feedScroll = host.querySelector('.ext-feed-scroll');
    const tabMirror = host.querySelector('.tab-mirror');
    if (tabMirror) {
      tabMirror.disabled = !rec.summary.mediaSourceId;
    }
    if (rec._studioCtrl) {
      rec._studioCtrl.syncSessionButtons();
    }
    const promptInput = host.querySelector('.ext-prompt-input');
    const submitBtn = host.querySelector('.ext-send-submit-btn');
    const isAgy =
      rec.summary &&
      (rec.summary.cliBrand === 'antigravity' || rec.summary.fgCommand === 'agy');
    const useInstantAgy =
      !state.userSettings || state.userSettings.agyEnterBehavior !== 'return';
    if (promptInput) {
      promptInput.placeholder =
        isAgy && useInstantAgy
          ? 'Send prompt or /command… (Enter = Alt+M · 📎 attach/paste · ↑/↓ history)'
          : 'Send prompt or /command… (Enter sends · 📎 attach/paste · ↑/↓ history)';
    }
    if (submitBtn) {
      submitBtn.textContent = isAgy && useInstantAgy ? 'Send ⚡' : 'Send ↵';
      submitBtn.title =
        isAgy && useInstantAgy
          ? 'Instant Send via Alt+M (Enter) · Ctrl+Enter queues via Return'
          : 'Send to terminal (Enter)';
    }
    if (!feedScroll) return;

    if (
      rec._fullHistoryFeed &&
      rec._fullHistoryStepCursor !== (rec.summary.stepCursor || 0)
    ) {
      rec._fullHistoryFeed = null;
      rec._fullHistoryArtifacts = null;
    }

    const prevScrollHeight = feedScroll.scrollHeight;
    const prevScrollTop = feedScroll.scrollTop;
    const wasNearBottom =
      !preserveTopAnchor &&
      (prevScrollHeight === 0 ||
        prevScrollHeight - prevScrollTop - feedScroll.clientHeight < 75);

    const activeFeed = rec._fullHistoryFeed || rec.summary.feed || [];
    const activeArtifacts = rec._fullHistoryArtifacts || rec.summary.artifacts || [];
    if (
      rec._optimisticWorkingUntil &&
      (rec.summary.isMidTurn ||
        rec.summary.status === 'needs_action' ||
        rec.summary.status === 'error' ||
        (rec.summary.stepCursor || 0) > (rec._optimisticBaseStep || 0))
    ) {
      if (rec._optimisticWorkingTimer) {
        clearTimeout(rec._optimisticWorkingTimer);
        rec._optimisticWorkingTimer = null;
      }
      rec._optimisticWorkingUntil = 0;
    }
    const isOptimisticWorking = Boolean(
      rec._optimisticWorkingUntil && Date.now() < rec._optimisticWorkingUntil
    );
    const isWorkingRaw =
      window.ClimatesRichTranscript &&
      typeof window.ClimatesRichTranscript.computeIsSessionWorking === 'function'
        ? window.ClimatesRichTranscript.computeIsSessionWorking(rec.summary, isOptimisticWorking)
        : Boolean(
            isOptimisticWorking ||
              rec.summary.isMidTurn ||
              (!rec.summary.cliBrand &&
                rec.summary.status === 'running' &&
                rec.summary.category !== 'server')
          );

    const interruptSuppressed = Boolean(
      rec._interruptedUntil &&
        Date.now() < rec._interruptedUntil &&
        !isOptimisticWorking &&
        (rec.summary.stepCursor || 0) <= (rec._interruptedBaseStep || 0)
    );
    const isWorking = !interruptSuppressed && isWorkingRaw;

    if (
      Array.isArray(rec._pendingMessages) &&
      rec._pendingMessages.length > 0 &&
      window.ClimatesRichTranscript &&
      typeof window.ClimatesRichTranscript.reconcilePendingMessages === 'function'
    ) {
      window.ClimatesRichTranscript.reconcilePendingMessages(
        rec._pendingMessages,
        activeFeed,
        rec.summary
      );
    }

    const interruptBtn = host.querySelector('.ext-interrupt-btn');
    if (interruptBtn) {
      const actMeta = resolveInterruptMetaForRecord(rec);
      const sentFeedback = Boolean(rec._interruptFeedbackUntil && Date.now() < rec._interruptFeedbackUntil);
      const activeWork = isWorking || (!rec.summary.isAtShellPrompt && rec.summary.status === 'running');
      interruptBtn.classList.toggle('is-active-work', Boolean(activeWork && !sentFeedback));
      interruptBtn.classList.toggle('is-sent', sentFeedback);
      interruptBtn.textContent = sentFeedback ? '✓ Interrupted' : '⏹ Interrupt';
      interruptBtn.title = actMeta.title;
    }

    const feedSig = JSON.stringify({
      cwd: rec.summary.cwd,
      cmd: rec.summary.fgCommand,
      status: rec.summary.status,
      reason: rec.summary.statusReason,
      model: rec.summary.modelName,
      effort: rec.summary.reasoningEffort,
      isWorking,
      pts: rec.summary.pts,
      loadingFull: Boolean(rec._loadingFullHistory),
      isFull: Boolean(rec._fullHistoryFeed),
      feed: activeFeed,
      pendingIds: (rec._pendingMessages || []).map((p) => p.id),
      artifacts: activeArtifacts,
      lastLine: rec.summary.lastLine,
    });
    if (rec._lastFeedSig === feedSig) return;
    rec._lastFeedSig = feedSig;

    if (window.ClimatesRichTranscript) {
      window.ClimatesRichTranscript.renderSessionTranscript(feedScroll, {
        sessionId: rec.id,
        summary: rec.summary,
        isWorking,
        onInterrupt: ({ forceSigint = false } = {}) =>
          interruptTerminalRecord(rec, { forceSigint }),
        pendingMessages: rec._pendingMessages || [],
        fullFeedOverride: rec._fullHistoryFeed || null,
        artifactsOverride: activeArtifacts,
        loadingFullHistory: Boolean(rec._loadingFullHistory),
        onRequestFullHistory: () => loadFullDesktopTranscript(rec),
        headerBannerText: `OS Session: ${rec.summary.pts || 'tty'}  ·  CLI: ${
          rec.summary.fgCommand
        }  ·  Dir: ${shortenPath(rec.summary.cwd)}`,
        loadAssetUrl: async (sid, filePath) => {
          const res = await window.climates.readSessionAsset(sid, filePath);
          return res && res.ok ? res.dataUrl || '' : '';
        },
        readArtifact: (sid, filePath) => window.climates.readSessionArtifact(sid, filePath),
        onCopyText: (text) => window.climates.copyText(text),
        onOpenExternalUrl: (url) => window.climates.openExternal(url),
        onSendInput: (choiceText, submit = true, submitKey = 'Return', meta = {}) => {
          const shouldShowWorking =
            !(meta && meta.isIntermediateQuestion) &&
            Boolean(submit || (meta && meta.triggersTurnResume));
          if (shouldShowWorking) {
            if (rec._optimisticWorkingTimer) clearTimeout(rec._optimisticWorkingTimer);
            rec._interruptedUntil = 0;
            rec._interruptFeedbackUntil = 0;
            rec._optimisticWorkingUntil = Date.now() + 4200;
            rec._optimisticBaseStep = (rec.summary && rec.summary.stepCursor) || 0;
            rec._optimisticWorkingTimer = setTimeout(() => {
              rec._optimisticWorkingTimer = null;
              if (rec._optimisticWorkingUntil && Date.now() >= rec._optimisticWorkingUntil) {
                rec._optimisticWorkingUntil = 0;
                rec._lastFeedSig = '';
                updateExternalHostContent(rec);
              }
            }, 4250);
            rec._lastFeedSig = '';
            updateExternalHostContent(rec);
          }
          if (meta && meta.rawKey) {
            window.climates.sendExternalInput(rec.id, {
              key: meta.rawKey,
              repeatCount: meta.repeatCount || 1,
            });
            return;
          }
          window.climates.sendExternalInput(rec.id, {
            text: choiceText,
            submit,
            submitKey,
            leadChoice: (meta && meta.leadChoice) || '',
            leadKeys: (meta && meta.leadKeys) || [],
          });
        },
        emptyFallbackTitle: 'Live OS Terminal',
        emptyFallbackText:
          rec.summary.lastLine ||
          'Switch to "📺 Terminal" above to view the real-time terminal screen, or click "↗ Focus OS Window".',
      });
    }

    if (preserveTopAnchor) {
      requestAnimationFrame(() => {
        const delta = feedScroll.scrollHeight - prevScrollHeight;
        feedScroll.scrollTop = Math.max(0, prevScrollTop + delta);
      });
    } else if (wasNearBottom && window.ClimatesRichTranscript) {
      window.ClimatesRichTranscript.scrollToBottom(feedScroll);
    }
  }

  async function adoptExternalTerminalIntoCLImates(extId) {
    const rec = state.terminals.get(extId);
    if (!rec || !rec.isExternal) return;

    if (rec.summary.isMidTurn) {
      const ok = window.confirm(
        `"${getDisplayTitle(rec)}" is currently active (${rec.summary.statusReason}).\nInterrupt its current step and resume the session inside CLImates?`
      );
      if (!ok) return;
    }

    const slotIdx = state.gridSlots.indexOf(extId);
    const orderIdx = state.terminalOrder.indexOf(extId);
    const savedColor = rec.color;
    const savedTitle = rec.customTitle;
    const savedNote = rec.note;

    const launchParams = await window.climates.adoptExternalTerminal(extId);
    if (!launchParams) return;

    removeTerminalCleanup(extId, false);

    const created = await createNewTerminal({
      customTitle: savedTitle,
      color: savedColor,
      note: savedNote,
      cwd: launchParams.cwd,
      roleOverride: launchParams.roleOverride,
      initialCommand: launchParams.initialCommand,
      targetSlotIndex: slotIdx >= 0 ? slotIdx : undefined,
      autoFocus: true,
    });

    if (created && orderIdx >= 0) {
      const curIdx = state.terminalOrder.indexOf(created.id);
      if (curIdx >= 0) {
        state.terminalOrder.splice(curIdx, 1);
        state.terminalOrder.splice(Math.min(orderIdx, state.terminalOrder.length), 0, created.id);
        scheduleSidebarRender();
      }
    }
  }

  function upsertExternalTerminals(changedList = [], removedIds = []) {
    let structureChanged = false;

    for (const remId of removedIds) {
      if (state.terminals.has(remId)) {
        removeTerminalCleanup(remId, false);
        structureChanged = true;
      }
    }

    const batchSummaries = [
      ...getActiveExternalSummariesList(),
      ...changedList.filter((c) => c && c.id),
    ];

    for (const ext of changedList) {
      const existing = state.terminals.get(ext.id);
      if (existing) {
        const hadFeed = existing.summary.feed && existing.summary.feed.length > 0;
        existing.summary = { ...existing.summary, ...ext };
        if (window.ClimatesSessionMeta) {
          const promoted = window.ClimatesSessionMeta.lookupExternalSessionMeta(
            state.externalCustomMeta,
            existing.summary,
            { allSummaries: batchSummaries, mutate: true }
          );
          if (!existing.customTitle && (ext.customTitle || promoted.customTitle)) {
            existing.customTitle = ext.customTitle || promoted.customTitle || '';
          }
          if (!existing.note && (ext.note || promoted.note)) {
            existing.note = ext.note || promoted.note || '';
          }
        }
        if (!hadFeed && ext.feed && ext.feed.length > 0 && existing.extViewMode === 'mirror') {
          // Keep user's selected tab if already chosen
        }
        updateExternalHostContent(existing);
        if (state.windowMode !== 'rail') {
          updatePaneHeaderInPlace(ext.id);
        }
      } else {
        const savedMeta = window.ClimatesSessionMeta
          ? window.ClimatesSessionMeta.lookupExternalSessionMeta(state.externalCustomMeta, ext, {
              allSummaries: batchSummaries,
              mutate: true,
            })
          : {};
        const seq = state.nextSeq++;
        const defaultMode =
          state.userSettings && state.userSettings.defaultSessionView === 'term'
            ? 'mirror'
            : 'feed';
        const resolvedColor =
          ext.color && ext.color !== 'system'
            ? ext.color
            : savedMeta.colorPinned
              ? savedMeta.color || 'system'
              : 'system';

        const rec = {
          id: ext.id,
          seq,
          isExternal: true,
          extViewMode: defaultMode,
          mediaStream: null,
          customTitle: ext.customTitle || savedMeta.customTitle || '',
          color: resolvedColor,
          colorPinned: Boolean(resolvedColor !== 'system'),
          note: ext.note || savedMeta.note || '',
          roleOverride: ext.roleOverride || savedMeta.roleOverride || '',
          searchOpen: false,
          xterm: null,
          fitAddon: null,
          searchAddon: null,
          hostEl: null,
          summary: ext,
        };

        rec.hostEl = buildExternalHostElement(rec);
        dom.xtermParking.appendChild(rec.hostEl);

        state.terminals.set(rec.id, rec);
        state.terminalOrder.push(rec.id);

        if (!state.focusedTermId) {
          state.focusedTermId = rec.id;
          window.climates.setFocusedTerminal(rec.id);
        }
        structureChanged = true;
      }
    }

    if (structureChanged) {
      renderGridStructureIfNeeded();
    }
    scheduleSidebarRender();
  }

  // ================= NATIVE XTERM TERMINAL CREATION =================

  async function createNewTerminal(opts = {}) {
    const focusedRec = state.focusedTermId ? state.terminals.get(state.focusedTermId) : null;
    const cwd =
      opts.cwd ||
      (focusedRec && focusedRec.summary.cwd) ||
      state.launchCwd ||
      state.homeDir;
    const color = opts.color || pickNextAccent();
    const colorPinned = Boolean(opts.colorPinned && color !== 'system');
    const customTitle = opts.customTitle || '';
    const note = opts.note || '';
    const roleOverride = opts.roleOverride || '';
    const initialCommand = opts.initialCommand || '';

    // Always launch new sessions as dedicated, independent OS system terminal windows
    // so they never depend on CLImates staying open!
    if (!opts.existingRemoteId && !opts.forceInternalPty) {
      const spawnedExt = await window.climates.spawnExternalTerminal({
        cwd,
        initialCommand,
        title: customTitle,
        color: colorPinned ? color : 'system',
        note,
      });
      if (spawnedExt && spawnedExt.id) {
        upsertExternalTerminals([spawnedExt], []);
        if (opts.placeInGrid !== false) {
          placeTerminalIntoGrid(spawnedExt.id, opts.targetSlotIndex);
        }
        if (opts.autoFocus !== false) {
          focusTerminal(spawnedExt.id, { ensureVisible: opts.placeInGrid !== false });
        } else {
          renderGridStructureIfNeeded();
          scheduleSidebarRender();
        }
        scheduleSaveWorkspace();
        return state.terminals.get(spawnedExt.id) || null;
      }
    }

    const id =
      opts.existingRemoteId || `term-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    if (state.terminals.has(id)) return state.terminals.get(id);
    const seq = state.nextSeq++;

    const hostEl = document.createElement('div');
    hostEl.className = 'xterm-host';
    hostEl.id = `xhost-${id}`;
    dom.xtermParking.appendChild(hostEl);

    const xOpts = getActiveXtermOptions();
    const xterm = new window.Terminal({
      cursorBlink: xOpts.cursorBlink,
      cursorStyle: xOpts.cursorStyle,
      fontSize: xOpts.fontSize,
      lineHeight: 1.2,
      fontFamily: xOpts.fontFamily,
      scrollback: 6000,
      allowProposedApi: true,
      theme: getActiveXtermTheme(),
    });

    const fitAddon = new window.FitAddon.FitAddon();
    const searchAddon = new window.SearchAddon.SearchAddon();
    const webLinksAddon = new window.WebLinksAddon.WebLinksAddon((_event, uri) => {
      window.climates.openExternal(uri);
    });

    xterm.loadAddon(fitAddon);
    xterm.loadAddon(searchAddon);
    xterm.loadAddon(webLinksAddon);
    xterm.open(hostEl);

    hostEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const sel = xterm.getSelection ? xterm.getSelection() : '';
      openSessionContextMenu(id, e.clientX, e.clientY, {
        selectedText: sel,
        onPasteText: (txt) => {
          if (txt) xterm.paste(txt);
        },
      });
    });

    if (xterm.parser && typeof xterm.parser.registerOscHandler === 'function') {
      xterm.parser.registerOscHandler(777, () => true);
    }

    xterm.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== 'keydown') return true;

      if (ev.ctrlKey && ev.shiftKey && ev.code === 'KeyC') {
        const sel = xterm.getSelection();
        if (sel) window.climates.copyText(sel);
        return false;
      }
      if (ev.ctrlKey && ev.shiftKey && ev.code === 'KeyV') {
        const clip = window.climates.readClipboard();
        if (clip) xterm.paste(clip);
        return false;
      }

      if (
        (ev.altKey && !ev.ctrlKey && (ev.code === 'KeyN' || /^Digit[1-9]$/.test(ev.code))) ||
        (ev.altKey &&
          ev.shiftKey &&
          (ev.code === 'KeyA' || ev.code === 'ArrowLeft' || ev.code === 'ArrowRight')) ||
        (ev.ctrlKey &&
          ev.shiftKey &&
          ['KeyT', 'KeyD', 'KeyP', 'KeyF', 'KeyB', 'KeyL', 'BracketLeft', 'Enter'].includes(
            ev.code
          )) ||
        ev.code === 'F2'
      ) {
        return false;
      }

      return true;
    });

    xterm.onData((data) => {
      window.climates.writeTerminal(id, data);
    });

    xterm.onResize(({ cols, rows }) => {
      window.climates.resizeTerminal(id, cols, rows);
    });

    hostEl.addEventListener('mousedown', () => {
      focusTerminal(id, { ensureVisible: false });
    });

    const rec = {
      id,
      seq,
      isExternal: false,
      customTitle,
      color,
      colorPinned,
      note,
      roleOverride,
      searchOpen: false,
      xterm,
      fitAddon,
      searchAddon,
      hostEl,
      summary: {
        id,
        cwd,
        oscTitle: '',
        status: 'idle',
        statusReason: 'Starting...',
        needsAttention: false,
        fgCommand: 'bash',
        fgComm: 'bash',
        isAtShellPrompt: true,
        category: roleOverride || 'shell',
        roleOverride,
        localUrl: '',
        lastLine: '',
        lastExitCode: 0,
      },
    };

    state.terminals.set(id, rec);
    state.terminalOrder.push(id);

    if (opts.placeInGrid !== false) {
      placeTerminalIntoGrid(id, opts.targetSlotIndex);
    }

    if (!opts.existingRemoteId) {
      const summary = await window.climates.createTerminal({
        id,
        title: getDisplayTitle(rec),
        customTitle,
        color,
        note,
        cols: xterm.cols || 90,
        rows: xterm.rows || 28,
        cwd,
        roleOverride,
        initialCommand,
      });

      if (summary) {
        rec.summary = { ...rec.summary, ...summary };
      }
    } else if (opts.initialSummary) {
      rec.summary = { ...rec.summary, ...opts.initialSummary };
    }

    if (opts.autoFocus !== false) {
      focusTerminal(id, { ensureVisible: opts.placeInGrid !== false });
    } else {
      renderGridStructureIfNeeded();
      scheduleSidebarRender();
    }

    scheduleSaveWorkspace();
    return rec;
  }

  function placeTerminalIntoGrid(termId, preferredSlot = undefined) {
    const effLayout = getEffectiveLayoutMode();
    if (effLayout === 'auto') {
      if (!state.gridSlots.includes(termId)) {
        if (typeof preferredSlot === 'number' && preferredSlot >= 0) {
          state.gridSlots.splice(preferredSlot, 0, termId);
        } else {
          state.gridSlots.push(termId);
        }
      }
      return;
    }

    const visibleCount = LAYOUT_SLOT_COUNTS[effLayout] || 2;
    normalizeGridSlots();

    const existingIdx = state.gridSlots.indexOf(termId);
    if (existingIdx >= 0 && existingIdx < visibleCount) {
      return;
    }
    if (existingIdx >= visibleCount) {
      state.gridSlots.splice(existingIdx, 1);
    }

    if (typeof preferredSlot === 'number' && preferredSlot >= 0 && preferredSlot < visibleCount) {
      state.gridSlots[preferredSlot] = termId;
      return;
    }

    for (let i = 0; i < visibleCount; i++) {
      if (!state.gridSlots[i]) {
        state.gridSlots[i] = termId;
        return;
      }
    }

    if (visibleCount === 1) {
      const prevZero = state.gridSlots[0];
      state.gridSlots[0] = termId;
      if (prevZero && prevZero !== termId && !state.gridSlots.slice(1).includes(prevZero)) {
        state.gridSlots.splice(1, 0, prevZero);
      }
      return;
    }

    const focusedIdx = state.focusedTermId ? state.gridSlots.indexOf(state.focusedTermId) : -1;
    const insertIdx =
      focusedIdx >= 0 && focusedIdx < visibleCount
        ? focusedIdx
        : Math.min(visibleCount - 1, state.gridSlots.length);
    state.gridSlots.splice(insertIdx, 0, termId);
  }

  function focusTerminal(
    termId,
    {
      ensureVisible = true,
      activateOsWindow = false,
      fromSelection = false,
      fromPaneClick = false,
    } = {}
  ) {
    const rec = state.terminals.get(termId);
    if (!rec) return;

    if (fromSelection && rec.isExternal && typeof rec.applyExtTab === 'function') {
      const prefTab =
        state.userSettings && state.userSettings.defaultSessionView === 'term'
          ? 'mirror'
          : 'feed';
      rec.applyExtTab(prefTab);
    }

    if (ensureVisible) {
      if (state.windowMode === 'dock' && !state.dockConsoleOpen) {
        state.dockConsoleOpen = true;
        window.climates.updateDockPrefs({ dockConsoleOpen: true });
        syncWindowModeUi();
      }
      if (state.zoomedTermId && state.zoomedTermId !== termId) {
        state.zoomedTermId = termId;
      } else {
        placeTerminalIntoGrid(termId);
      }
    }

    const prevFocused = state.focusedTermId;
    state.focusedTermId = termId;
    window.climates.setFocusedTerminal(termId);

    if (rec.summary.needsAttention) {
      rec.summary.needsAttention = false;
      if (rec.summary.status === 'needs_action' || rec.summary.status === 'completed') {
        rec.summary.status = rec.isExternal ? 'idle' : 'running';
      }
      window.climates.acknowledgeTerminal(termId);
    }

    renderGridStructureIfNeeded();
    updateFocusHighlights(prevFocused, termId);
    scheduleSidebarRender();

    // Only pop the external OS window on the 58px collapsed rail where no Transcript pane is visible
    if (activateOsWindow && state.windowMode === 'rail' && rec.isExternal && rec.summary.xid) {
      window.climates.focusExternalWindow(rec.id);
      return;
    }

    if (rec.isExternal && rec.extViewMode === 'feed' && rec.hostEl && window.ClimatesRichTranscript) {
      const feedScroll = rec.hostEl.querySelector('.ext-feed-scroll');
      if (fromSelection && feedScroll) {
        window.ClimatesRichTranscript.scrollToBottom(feedScroll);
      }
    }

    if (!fromPaneClick) {
      requestAnimationFrame(() => {
        focusRecordInput(rec);
      });
    }
  }

  let lastRenderedSignature = '';

  function computeGridSignature() {
    if (state.windowMode === 'rail') return 'rail';
    if (state.windowMode === 'dock' && !state.dockConsoleOpen) return 'dock-closed';
    const visibleSlots = getVisibleSlotIds();
    const cssClass = computeGridCssClass(visibleSlots.length);
    const searchFlags = visibleSlots
      .map((id) => {
        const r = id ? state.terminals.get(id) : null;
        return r && r.searchOpen ? 'S' : '0';
      })
      .join('');
    return `${state.windowMode}|${cssClass}|${state.zoomedTermId || ''}|${visibleSlots
      .map((x) => x || '_')
      .join(',')}|${searchFlags}`;
  }

  function renderGridStructureIfNeeded() {
    const sig = computeGridSignature();
    if (sig !== lastRenderedSignature) {
      renderGridStructure();
    }
  }

  function renderGridStructure() {
    if (state.windowMode === 'rail') {
      lastRenderedSignature = 'rail';
      return;
    }

    paneResizeObserver.disconnect();

    const visibleSlots = getVisibleSlotIds();
    const cssClass = computeGridCssClass(visibleSlots.length);
    lastRenderedSignature = computeGridSignature();

    for (const btn of dom.layoutSwitcher.querySelectorAll('.layout-btn')) {
      btn.classList.toggle('active', btn.dataset.layout === state.layoutMode);
    }

    if (state.zoomedTermId && state.terminals.has(state.zoomedTermId)) {
      const zRec = state.terminals.get(state.zoomedTermId);
      dom.zoomBanner.classList.remove('hidden');
      dom.zoomBannerLabel.textContent = `⤢ Maximized: ${getDisplayTitle(zRec)}`;
    } else {
      state.zoomedTermId = null;
      dom.zoomBanner.classList.add('hidden');
    }

    const visibleSet = new Set(visibleSlots.filter(Boolean));
    for (const [id, rec] of state.terminals.entries()) {
      if (!visibleSet.has(id) && rec.hostEl.parentElement !== dom.xtermParking) {
        dom.xtermParking.appendChild(rec.hostEl);
      }
    }

    dom.terminalGrid.className = `terminal-grid ${cssClass}`;
    dom.terminalGrid.innerHTML = '';

    if (visibleSlots.length === 0) {
      dom.terminalGrid.appendChild(buildEmptySlotElement(0));
      syncAllExternalVideoStreams();
      return;
    }

    visibleSlots.forEach((termId, slotIndex) => {
      const rec = termId ? state.terminals.get(termId) : null;
      if (!rec) return;

      const paneEl = buildPaneElement(rec, slotIndex, visibleSlots.length);
      dom.terminalGrid.appendChild(paneEl);

      const bodyEl = paneEl.querySelector('.pane-body');
      bodyEl.appendChild(rec.hostEl);

      if (rec._studioCtrl && typeof rec._studioCtrl.syncSessionButtons === 'function') {
        rec._studioCtrl.syncSessionButtons();
      }

      if (rec.isExternal && rec.extViewMode === 'feed' && window.ClimatesRichTranscript) {
        const feedScroll = rec.hostEl.querySelector('.ext-feed-scroll');
        if (feedScroll) window.ClimatesRichTranscript.scrollToBottom(feedScroll);
      }

      if (!rec.isExternal) {
        paneResizeObserver.observe(bodyEl);
        requestAnimationFrame(() => {
          try {
            rec.fitAddon.fit();
            rec.xterm.refresh(0, rec.xterm.rows - 1);
          } catch {
            // Ignore
          }
        });
      }
    });

    syncAllExternalVideoStreams();
  }

  function buildEmptySlotElement(slotIndex) {
    const el = document.createElement('div');
    el.className = 'empty-slot';
    el.dataset.slotIndex = String(slotIndex);
    el.innerHTML = `
      <div class="empty-slot-title">Empty Slot #${Number(slotIndex) + 1}</div>
      <div class="empty-slot-sub">Click any terminal card or drag one here</div>
      <button class="btn-primary-sm empty-slot-new-btn">+ New Terminal</button>
    `;
    el.querySelector('.empty-slot-new-btn').addEventListener('click', () => {
      createNewTerminal({ targetSlotIndex: slotIndex });
    });
    attachSlotDropEvents(el, slotIndex);
    return el;
  }

  function buildPaneElement(rec, slotIndex, totalVisible) {
    const pane = document.createElement('div');
    pane.className = `term-pane status-${rec.summary.status}${
      state.focusedTermId === rec.id ? ' is-focused' : ''
    }`;
    pane.dataset.termId = rec.id;
    pane.dataset.slotIndex = String(slotIndex);
    pane.dataset.accent = rec.color;

    const header = document.createElement('div');
    header.className = 'pane-header';

    const left = document.createElement('div');
    left.className = 'pane-header-left';

    const slotNum = document.createElement('span');
    slotNum.className = 'pane-slot-num is-draggable-slot';
    slotNum.textContent = `#${slotIndex + 1}`;
    slotNum.title = 'Drag to swap pane slot · Right-click header for session actions';
    slotNum.draggable = true;
    slotNum.addEventListener('dragstart', (e) => {
      state.isDragging = true;
      state.dragPayload = { source: 'pane', termId: rec.id, slotIndex };
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', rec.id);
    });
    slotNum.addEventListener('dragend', () => {
      state.isDragging = false;
      state.dragPayload = null;
      clearDragHighlights();
      if (state.pendingSidebarRender) scheduleSidebarRender();
    });

    const titleEl = document.createElement('span');
    titleEl.className = 'pane-title';
    titleEl.title = `${rec.summary.cwd || ''}\nDouble-click or press F2 to rename · Right-click for actions`;
    titleEl.textContent = `${getRoleIcon(rec)} ${getDisplayTitle(rec)}`;
    titleEl.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      openQuickFieldDialog(rec.id, 'customTitle', titleEl);
    });

    left.append(slotNum, titleEl);

    const brandHolder = document.createElement('span');
    brandHolder.className = 'pane-brand-holder';
    const bPill = buildCliBrandPill(rec, { interactive: true });
    if (bPill) brandHolder.appendChild(bPill);
    const ctxPill = buildCliContextPill(rec);
    if (ctxPill) brandHolder.appendChild(ctxPill);
    left.appendChild(brandHolder);

    const noteEl = document.createElement('span');
    noteEl.className = `pane-note-pill${rec.note ? '' : ' is-empty'}`;
    noteEl.textContent = rec.note ? `📝 ${rec.note}` : '';
    noteEl.title = 'Click to edit note';
    noteEl.addEventListener('click', (e) => {
      e.stopPropagation();
      openQuickFieldDialog(rec.id, 'note', noteEl);
    });

    const urlEl = document.createElement('span');
    urlEl.className = `pane-url-pill${rec.summary.localUrl ? '' : ' hidden'}`;
    urlEl.textContent = rec.summary.localUrl
      ? `🌐 ${rec.summary.localUrl.replace(/^https?:\/\//, '')}`
      : '';
    urlEl.title = 'Open local server in browser';
    urlEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (rec.summary.localUrl) window.climates.openExternal(rec.summary.localUrl);
    });

    left.append(noteEl, urlEl);

    const right = document.createElement('div');
    right.className = 'pane-header-right';

    const statusWrap = document.createElement('span');
    statusWrap.className = 'pane-status-wrap';
    renderPaneStatusChip(statusWrap, rec);
    right.appendChild(statusWrap);

    const btnInterruptPane = document.createElement('button');
    btnInterruptPane.type = 'button';
    btnInterruptPane.className = 'pane-btn pane-interrupt-btn hidden';
    btnInterruptPane.addEventListener('click', (e) => {
      e.stopPropagation();
      interruptTerminalRecord(rec, { forceSigint: Boolean(e.shiftKey) });
    });
    syncPaneInterruptButton(btnInterruptPane, rec);
    right.appendChild(btnInterruptPane);

    if (state.windowMode === 'window' && (totalVisible > 1 || state.zoomedTermId === rec.id)) {
      const btnZoom = document.createElement('button');
      btnZoom.className = 'pane-btn';
      btnZoom.textContent = state.zoomedTermId === rec.id ? '❐' : '⤢';
      btnZoom.title = 'Maximize / Restore pane (Ctrl+Shift+Enter)';
      btnZoom.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleZoomTerminal(rec.id);
      });
      right.appendChild(btnZoom);
    }

    const btnMore = document.createElement('button');
    btnMore.type = 'button';
    btnMore.className = 'pane-btn pane-more-btn';
    btnMore.textContent = '⋯';
    btnMore.title = 'Session actions (or right-click header)';
    btnMore.addEventListener('click', (e) => {
      e.stopPropagation();
      const r = btnMore.getBoundingClientRect();
      openSessionContextMenu(rec.id, r.right - 8, r.bottom + 4);
    });
    right.appendChild(btnMore);

    if (state.windowMode === 'window') {
      const btnHide = document.createElement('button');
      btnHide.className = 'pane-btn';
      btnHide.textContent = '—';
      btnHide.title = 'Park to sidebar';
      btnHide.addEventListener('click', (e) => {
        e.stopPropagation();
        hideTerminalFromGrid(rec.id);
      });
      right.appendChild(btnHide);
    }

    header.append(left, right);
    header.addEventListener('mousedown', () => {
      focusTerminal(rec.id, { ensureVisible: false });
    });
    header.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openSessionContextMenu(rec.id, e.clientX, e.clientY);
    });

    pane.appendChild(header);

    if (!rec.isExternal && rec.searchOpen) {
      const searchBar = document.createElement('div');
      searchBar.className = 'pane-search-bar';
      searchBar.innerHTML = `
        <input type="text" placeholder="Search scrollback... (Enter next, Esc close)" />
        <button class="pane-btn search-prev" title="Previous">↑</button>
        <button class="pane-btn search-next" title="Next">↓</button>
        <button class="pane-btn search-close" title="Close">✕</button>
      `;
      const input = searchBar.querySelector('input');
      input.addEventListener('input', () => {
        rec.searchAddon.findNext(input.value);
      });
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          if (ev.shiftKey) rec.searchAddon.findPrevious(input.value);
          else rec.searchAddon.findNext(input.value);
        } else if (ev.key === 'Escape') {
          togglePaneSearch(rec.id, false);
        }
      });
      searchBar.querySelector('.search-prev').addEventListener('click', () => {
        rec.searchAddon.findPrevious(input.value);
      });
      searchBar.querySelector('.search-next').addEventListener('click', () => {
        rec.searchAddon.findNext(input.value);
      });
      searchBar.querySelector('.search-close').addEventListener('click', () => {
        togglePaneSearch(rec.id, false);
      });
      pane.appendChild(searchBar);
      requestAnimationFrame(() => input.focus());
    }

    const body = document.createElement('div');
    body.className = 'pane-body';
    body.dataset.termId = rec.id;
    pane.appendChild(body);

    attachSlotDropEvents(pane, slotIndex);
    return pane;
  }

  function formatPaneContextText(rec) {
    const dir = shortenPath(rec.summary.cwd);
    const cmd = rec.summary.fgCommand || 'bash';
    if (!rec.summary.isAtShellPrompt && cmd && cmd !== 'bash') {
      const c = cmd.length > 18 ? cmd.slice(0, 18) + '…' : cmd;
      return `${c} · ${dir}`;
    }
    return dir;
  }

  function resolveInterruptMetaForRecord(rec, { forceSigint = false } = {}) {
    const s = (rec && rec.summary) || {};
    if (
      window.ClimatesRichTranscript &&
      typeof window.ClimatesRichTranscript.resolveInterruptAction === 'function'
    ) {
      return window.ClimatesRichTranscript.resolveInterruptAction(s, { forceSigint });
    }
    const isAi = Boolean(s.cliBrand);
    const useEsc = isAi && !forceSigint;
    return {
      isAiCli: isAi,
      key: useEsc ? 'Escape' : 'ctrl+c',
      ptyData: useEsc ? '\x1b' : '\x03',
      signal: useEsc ? '' : 'SIGINT',
      keyLabel: useEsc ? 'Esc' : 'Ctrl+C',
      title: isAi
        ? 'Interrupt active agent turn (Esc) · Shift+Click to send Ctrl+C'
        : 'Interrupt running command (Ctrl+C / SIGINT)',
    };
  }

  function isRecordWorkingOrRunning(rec) {
    if (!rec || !rec.summary) return false;
    const s = rec.summary;
    const isOpt = Boolean(rec._optimisticWorkingUntil && Date.now() < rec._optimisticWorkingUntil);
    const suppressed = Boolean(
      rec._interruptedUntil &&
        Date.now() < rec._interruptedUntil &&
        !isOpt &&
        (s.stepCursor || 0) <= (rec._interruptedBaseStep || 0)
    );
    if (suppressed) return false;
    if (
      window.ClimatesRichTranscript &&
      typeof window.ClimatesRichTranscript.computeIsSessionWorking === 'function'
    ) {
      if (window.ClimatesRichTranscript.computeIsSessionWorking(s, isOpt)) return true;
    } else if (isOpt || s.isMidTurn || s.cliPhase === 'thinking' || s.cliPhase === 'tool_running') {
      return true;
    }
    if (Array.isArray(rec._pendingMessages) && rec._pendingMessages.length > 0) return true;
    if (!rec.isExternal && !s.isAtShellPrompt) return true;
    if (!s.isAtShellPrompt && s.status === 'running') return true;
    return false;
  }

  function syncPaneInterruptButton(btn, rec) {
    if (!btn || !rec) return;
    const sentFeedback = Boolean(rec._interruptFeedbackUntil && Date.now() < rec._interruptFeedbackUntil);
    const activeWork = isRecordWorkingOrRunning(rec);
    const show = activeWork || sentFeedback;
    btn.classList.toggle('hidden', !show);
    btn.classList.toggle('is-sent', sentFeedback);
    const isDock = state.windowMode === 'dock';
    btn.textContent = sentFeedback ? (isDock ? '✓' : '✓ Stopped') : isDock ? '⏹' : '⏹ Stop';
    btn.title = resolveInterruptMetaForRecord(rec).title;
  }

  function interruptTerminalRecord(rec, { forceSigint = false } = {}) {
    if (!rec) return;
    const action = resolveInterruptMetaForRecord(rec, { forceSigint });
    if (rec._optimisticWorkingTimer) {
      clearTimeout(rec._optimisticWorkingTimer);
      rec._optimisticWorkingTimer = null;
    }
    rec._optimisticWorkingUntil = 0;
    rec._interruptedBaseStep = (rec.summary && rec.summary.stepCursor) || 0;
    rec._interruptedUntil = Date.now() + 2500;
    rec._interruptFeedbackUntil = Date.now() + 900;
    if (action.key === 'ctrl+c' && Array.isArray(rec._pendingMessages)) {
      rec._pendingMessages.length = 0;
    }

    if (rec.isExternal) {
      window.climates.sendExternalInput(rec.id, { key: action.key, repeatCount: 1 });
    } else if (action.signal) {
      window.climates.signalTerminal(rec.id, action.signal);
    } else {
      window.climates.writeTerminal(rec.id, action.ptyData);
    }

    rec._lastFeedSig = '';
    if (rec.isExternal) updateExternalHostContent(rec);
    updatePaneHeaderInPlace(rec.id);

    setTimeout(() => {
      updatePaneHeaderInPlace(rec.id);
      if (rec.isExternal) updateExternalHostContent(rec);
    }, 930);
    setTimeout(() => {
      updatePaneHeaderInPlace(rec.id);
      if (rec.isExternal) {
        rec._lastFeedSig = '';
        updateExternalHostContent(rec);
      }
    }, 2550);
  }

  function renderPaneStatusChip(container, rec) {
    container.innerHTML = '';
    const chip = document.createElement('span');
    chip.className = `status-chip chip-${rec.summary.status}`;
    const dot =
      rec.summary.status === 'needs_action'
        ? '⚡'
        : rec.summary.status === 'error'
          ? '✕'
          : rec.summary.status === 'completed'
            ? '✓'
            : rec.summary.status === 'running'
              ? '●'
              : '○';
    chip.textContent = `${dot} ${rec.summary.statusReason}`;

    if (rec.summary.needsAttention) {
      const ackBtn = document.createElement('button');
      ackBtn.className = 'card-ack-btn';
      ackBtn.textContent = '✓';
      ackBtn.title = 'Acknowledge / dismiss alert';
      ackBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        window.climates.acknowledgeTerminal(rec.id);
      });
      chip.appendChild(ackBtn);
    }
    container.appendChild(chip);
  }

  function updatePaneHeaderInPlace(termId) {
    const rec = state.terminals.get(termId);
    if (!rec) return;
    const pane = dom.terminalGrid.querySelector(`.term-pane[data-term-id="${termId}"]`);
    if (!pane) return;

    pane.dataset.accent = rec.color;
    pane.className = `term-pane status-${rec.summary.status}${
      state.focusedTermId === rec.id ? ' is-focused' : ''
    }`;

    const titleEl = pane.querySelector('.pane-title');
    if (titleEl && !titleEl.querySelector('input')) {
      titleEl.textContent = `${getRoleIcon(rec)} ${getDisplayTitle(rec)}`;
      titleEl.title = `${rec.summary.cwd || ''}\nDouble-click or press F2 to rename · Right-click for actions`;
    }

    const brandHolder = pane.querySelector('.pane-brand-holder');
    if (brandHolder) {
      brandHolder.innerHTML = '';
      const bPill = buildCliBrandPill(rec, { interactive: true });
      if (bPill) brandHolder.appendChild(bPill);
      const ctxPill = buildCliContextPill(rec);
      if (ctxPill) brandHolder.appendChild(ctxPill);
    }

    const noteEl = pane.querySelector('.pane-note-pill');
    if (noteEl && !noteEl.querySelector('input')) {
      noteEl.className = `pane-note-pill${rec.note ? '' : ' is-empty'}`;
      noteEl.textContent = rec.note ? `📝 ${rec.note}` : '';
    }

    const contextEl = pane.querySelector('.pane-context-pill');
    if (contextEl) {
      contextEl.textContent = formatPaneContextText(rec);
      contextEl.title = `${rec.summary.fgCommand} — ${rec.summary.cwd}\n(Click to copy directory path)`;
    }

    const urlEl = pane.querySelector('.pane-url-pill');
    if (urlEl) {
      if (rec.summary.localUrl) {
        urlEl.classList.remove('hidden');
        urlEl.textContent = `🌐 ${rec.summary.localUrl.replace(/^https?:\/\//, '')}`;
      } else {
        urlEl.classList.add('hidden');
      }
    }

    const statusWrap = pane.querySelector('.pane-status-wrap');
    if (statusWrap) {
      renderPaneStatusChip(statusWrap, rec);
    }

    const btnInterruptPane = pane.querySelector('.pane-interrupt-btn');
    if (btnInterruptPane) {
      syncPaneInterruptButton(btnInterruptPane, rec);
    }
  }

  function updateFocusHighlights(prevId, nextId) {
    if (prevId) {
      const prevPane = dom.terminalGrid.querySelector(`.term-pane[data-term-id="${prevId}"]`);
      if (prevPane) prevPane.classList.remove('is-focused');
    }
    if (nextId) {
      const nextPane = dom.terminalGrid.querySelector(`.term-pane[data-term-id="${nextId}"]`);
      if (nextPane) nextPane.classList.add('is-focused');
    }
  }

  let activeQuickEdit = null; // { termId, field }

  function resolveAnchorRect(anchorElOrRect) {
    if (anchorElOrRect && typeof anchorElOrRect.getBoundingClientRect === 'function') {
      return anchorElOrRect.getBoundingClientRect();
    }
    if (anchorElOrRect && typeof anchorElOrRect.left === 'number') {
      return {
        left: anchorElOrRect.left,
        top: anchorElOrRect.top,
        right: anchorElOrRect.right || anchorElOrRect.left,
        bottom: anchorElOrRect.bottom || anchorElOrRect.top,
      };
    }
    return {
      left: Math.max(12, Math.round(window.innerWidth * 0.25)),
      top: Math.max(48, Math.round(window.innerHeight * 0.2)),
      right: Math.max(12, Math.round(window.innerWidth * 0.25)),
      bottom: Math.max(48, Math.round(window.innerHeight * 0.2)),
    };
  }

  function closeQuickFieldDialog({ restoreFocus = true } = {}) {
    if (!dom.quickEditPopover || dom.quickEditPopover.classList.contains('hidden')) return;
    const prevTermId = activeQuickEdit ? activeQuickEdit.termId : null;
    dom.quickEditPopover.classList.add('hidden');
    activeQuickEdit = null;
    if (restoreFocus && prevTermId && state.windowMode !== 'rail') {
      const rec = state.terminals.get(prevTermId);
      if (rec) focusRecordInput(rec);
    }
  }

  function openQuickFieldDialog(termId, field = 'customTitle', anchorElOrRect = null) {
    const rec = state.terminals.get(termId);
    if (!rec || !dom.quickEditPopover) return;
    closeSessionContextMenu();
    closeAppearancePopover();

    const fallbackEl =
      anchorElOrRect ||
      dom.terminalGrid.querySelector(`.term-pane[data-term-id="${termId}"] .pane-title`) ||
      document.querySelector(`.term-card[data-term-id="${termId}"] .card-title`);
    const rect = resolveAnchorRect(fallbackEl);

    activeQuickEdit = { termId, field };
    const isRename = field === 'customTitle';
    const autoName = getBaseAutoTitle(rec);
    dom.quickEditLabel.textContent = isRename ? '✎ Rename Session' : '📝 Session Note';
    dom.quickEditSub.textContent = shortenPath(rec.summary.cwd);
    dom.quickEditInput.value = isRename ? rec.customTitle || '' : rec.note || '';
    dom.quickEditInput.placeholder = isRename
      ? `Auto: ${autoName}`
      : 'Short context note (e.g. PR #42, Staging)…';
    dom.btnQuickEditReset.textContent = isRename ? '↺ Auto' : 'Clear';
    dom.btnQuickEditReset.title = isRename
      ? `Reset to automatic folder/CLI name (${autoName})`
      : 'Remove note';

    dom.quickEditPopover.classList.remove('hidden');
    const popW = dom.quickEditPopover.offsetWidth || 280;
    const popH = dom.quickEditPopover.offsetHeight || 118;
    const left = Math.max(6, Math.min(window.innerWidth - popW - 6, rect.left));
    const top = Math.max(6, Math.min(window.innerHeight - popH - 6, rect.bottom + 6));
    dom.quickEditPopover.style.left = `${left}px`;
    dom.quickEditPopover.style.top = `${top}px`;

    requestAnimationFrame(() => {
      dom.quickEditInput.focus();
      if (!dom.quickEditInput.value && isRename) {
        dom.quickEditInput.value = getDisplayTitle(rec);
      }
      dom.quickEditInput.select();
    });
  }

  function startInlineRename(termId, anchorEl) {
    openQuickFieldDialog(termId, 'customTitle', anchorEl);
  }

  function startInlineNoteEdit(termId, noteSpan) {
    openQuickFieldDialog(termId, 'note', noteSpan);
  }

  async function openNewSessionInSameFolder(sourceRec, overrideBrand = '') {
    const rec =
      sourceRec || (state.focusedTermId ? state.terminals.get(state.focusedTermId) : null);
    const spec =
      window.ClimatesSessionMeta &&
      typeof window.ClimatesSessionMeta.buildSameFolderLaunchSpec === 'function'
        ? window.ClimatesSessionMeta.buildSameFolderLaunchSpec(rec, overrideBrand)
        : {
            cwd: (rec && rec.summary && rec.summary.cwd) || state.homeDir,
            initialCommand: '',
            roleOverride: '',
          };
    return createNewTerminal({
      cwd: spec.cwd || state.homeDir,
      initialCommand: spec.initialCommand || '',
      roleOverride: spec.roleOverride || '',
      placeInGrid: true,
      autoFocus: true,
    });
  }

  function closeSessionContextMenu() {
    if (!dom.sessionContextMenu || dom.sessionContextMenu.classList.contains('hidden')) return;
    dom.sessionContextMenu.classList.add('hidden');
    dom.sessionContextMenu.innerHTML = '';
  }

  function openSessionContextMenu(termId, clientX, clientY, extraOpts = {}) {
    const rec = state.terminals.get(termId);
    if (!rec || !dom.sessionContextMenu) return;
    closeQuickFieldDialog({ restoreFocus: false });
    closeAppearancePopover();

    const menu = dom.sessionContextMenu;
    menu.innerHTML = '';

    const anchorPoint = {
      left: clientX,
      top: clientY,
      right: clientX,
      bottom: clientY,
    };

    const addItem = ({ icon = '', label = '', kbd = '', primary = false, danger = false, onClick }) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.role = 'menuitem';
      btn.className = `ctx-menu-item${primary ? ' is-primary-action' : ''}${
        danger ? ' is-danger' : ''
      }`;
      const leftWrap = document.createElement('span');
      leftWrap.className = 'ctx-item-left';
      const iconSpan = document.createElement('span');
      iconSpan.className = 'ctx-item-icon';
      iconSpan.textContent = icon;
      const labelSpan = document.createElement('span');
      labelSpan.className = 'ctx-item-label';
      labelSpan.textContent = label;
      leftWrap.append(iconSpan, labelSpan);
      btn.appendChild(leftWrap);
      if (kbd) {
        const kbdSpan = document.createElement('span');
        kbdSpan.className = 'ctx-item-kbd';
        kbdSpan.textContent = kbd;
        btn.appendChild(kbdSpan);
      }
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        closeSessionContextMenu();
        if (typeof onClick === 'function') onClick();
      });
      menu.appendChild(btn);
      return btn;
    };

    const addSep = () => {
      const sep = document.createElement('div');
      sep.className = 'ctx-menu-sep';
      menu.appendChild(sep);
    };

    // Context Header
    const hdr = document.createElement('div');
    hdr.className = 'ctx-menu-header';
    const hdrTitle = document.createElement('div');
    hdrTitle.className = 'ctx-menu-title';
    hdrTitle.textContent = `${getRoleIcon(rec)} ${getDisplayTitle(rec)}`;
    const hdrCwd = document.createElement('div');
    hdrCwd.className = 'ctx-menu-cwd';
    hdrCwd.textContent = shortenPath(rec.summary.cwd);
    hdr.append(hdrTitle, hdrCwd);
    menu.appendChild(hdr);

    // Optional Text Selection / Input Clipboard Actions
    const selectedText = typeof extraOpts.selectedText === 'string' ? extraOpts.selectedText : '';
    if (selectedText) {
      addItem({
        icon: '📋',
        label: 'Copy Selected Text',
        kbd: 'Ctrl+Shift+C',
        onClick: () => window.climates.copyText(selectedText),
      });
    }
    if (extraOpts.inputEl || typeof extraOpts.onPasteText === 'function') {
      addItem({
        icon: '📥',
        label: extraOpts.onPasteText ? 'Paste into Terminal' : 'Paste into Prompt',
        kbd: extraOpts.onPasteText ? 'Ctrl+Shift+V' : 'Ctrl+V',
        onClick: async () => {
          if (
            !extraOpts.onPasteText &&
            rec._studioCtrl &&
            typeof rec._studioCtrl.pasteClipboardMedia === 'function' &&
            window.climates &&
            typeof window.climates.readClipboardMedia === 'function'
          ) {
            const media = await window.climates.readClipboardMedia();
            if (media && media.ok) {
              await rec._studioCtrl.pasteClipboardMedia({
                preloadedMedia: media,
                silentIfEmpty: true,
              });
              return;
            }
          }
          const clip = await window.climates.readClipboard();
          if (!clip) return;
          if (typeof extraOpts.onPasteText === 'function') {
            extraOpts.onPasteText(clip);
          } else if (extraOpts.inputEl) {
            const inp = extraOpts.inputEl;
            const start = typeof inp.selectionStart === 'number' ? inp.selectionStart : inp.value.length;
            const end = typeof inp.selectionEnd === 'number' ? inp.selectionEnd : inp.value.length;
            inp.value = inp.value.slice(0, start) + clip + inp.value.slice(end);
            inp.dispatchEvent(new Event('input', { bubbles: true }));
            inp.focus();
          }
        },
      });
    }
    if (selectedText || extraOpts.inputEl || typeof extraOpts.onPasteText === 'function') {
      addSep();
    }

    // 1. Same-Folder Multi-Session Launcher
    const cliSpec =
      window.ClimatesSessionMeta &&
      typeof window.ClimatesSessionMeta.detectCliSpecForRecord === 'function'
        ? window.ClimatesSessionMeta.detectCliSpecForRecord(rec)
        : { brand: '', label: 'Shell', icon: '🐚' };
    const folderShort = basenamePath(rec.summary.cwd);
    addItem({
      icon: '＋',
      label: `New ${cliSpec.label} in ${folderShort}`,
      kbd: 'Ctrl+Shift+D',
      primary: true,
      onClick: () => openNewSessionInSameFolder(rec),
    });

    if (window.ClimatesSessionMeta && window.ClimatesSessionMeta.CLI_BRAND_SPECS) {
      const alsoRow = document.createElement('div');
      alsoRow.className = 'ctx-also-row';
      const alsoLbl = document.createElement('span');
      alsoLbl.className = 'ctx-also-label';
      alsoLbl.textContent = 'Also here:';
      alsoRow.appendChild(alsoLbl);

      for (const [key, spec] of Object.entries(window.ClimatesSessionMeta.CLI_BRAND_SPECS)) {
        const isCurrent = (cliSpec.brand || 'shell') === (spec.brand || 'shell');
        if (isCurrent) continue;
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'ctx-cli-chip';
        chip.textContent = `${spec.icon} ${spec.shortLabel}`;
        chip.title = `Open new ${spec.label} session in ${rec.summary.cwd}`;
        chip.addEventListener('click', (ev) => {
          ev.stopPropagation();
          closeSessionContextMenu();
          openNewSessionInSameFolder(rec, key);
        });
        alsoRow.appendChild(chip);
      }
      menu.appendChild(alsoRow);
    }

    addSep();

    // 2. Rename, Note, Color/Role, & Model Switcher
    addItem({
      icon: '✎',
      label: 'Rename Session…',
      kbd: 'F2',
      onClick: () => openQuickFieldDialog(rec.id, 'customTitle', anchorPoint),
    });
    addItem({
      icon: '📝',
      label: rec.note ? 'Edit Session Note…' : 'Add Session Note…',
      onClick: () => openQuickFieldDialog(rec.id, 'note', anchorPoint),
    });
    addItem({
      icon: '🎨',
      label: 'Accent Color & Role…',
      onClick: () => openAppearancePopover(rec.id, anchorPoint),
    });
    if (rec.summary.cliBrand && rec._studioCtrl && typeof rec._studioCtrl.openModelPicker === 'function') {
      addItem({
        icon: '✦',
        label: 'Switch Model / Effort…',
        onClick: () => {
          focusTerminal(rec.id, { ensureVisible: true, activateOsWindow: false });
          if (typeof rec.applyExtTab === 'function' && rec.extViewMode !== 'feed') {
            rec.applyExtTab('feed');
          }
          setTimeout(() => {
            if (rec._studioCtrl && typeof rec._studioCtrl.openModelPicker === 'function') {
              rec._studioCtrl.openModelPicker();
            }
          }, 40);
        },
      });
    }

    if (rec.summary && rec.summary.cliBrand && rec.summary.sessionId) {
      const subCnt =
        (rec.summary.fleet &&
          rec.summary.fleet.counts &&
          Number(rec.summary.fleet.counts.subagentsTotal)) ||
        0;
      addItem({
        icon: '👁',
        label:
          subCnt > 0
            ? `Peek Conversation & ${subCnt} Subagent${subCnt === 1 ? '' : 's'}…`
            : 'Peek Conversation Reader…',
        onClick: () => openConversationReaderForRecord(rec),
      });
    }
    addItem({
      icon: '🤖',
      label: 'Agent Fleet & Tracked Processes',
      kbd: 'Alt+F',
      onClick: () => {
        focusTerminal(rec.id, { ensureVisible: true, activateOsWindow: false });
        toggleFleetPane(true, 'fleet');
      },
    });
    addItem({
      icon: '📖',
      label: 'Browse All Conversations…',
      onClick: () => toggleFleetPane(true, 'conversations'),
    });

    addSep();

    const interruptAct = resolveInterruptMetaForRecord(rec);
    addItem({
      icon: '⏹',
      label: 'Interrupt Active Work',
      kbd: interruptAct.keyLabel,
      danger: isRecordWorkingOrRunning(rec),
      onClick: () => interruptTerminalRecord(rec, { forceSigint: false }),
    });
    if (interruptAct.isAiCli) {
      addItem({
        icon: '⏹',
        label: 'Send Ctrl+C (SIGINT)',
        kbd: 'Shift+Click',
        onClick: () => interruptTerminalRecord(rec, { forceSigint: true }),
      });
    }

    // 3. Layout, OS Window, Search, & Path Actions
    if (rec.summary.needsAttention) {
      addItem({
        icon: '⚡',
        label: 'Dismiss Alert',
        onClick: () => window.climates.acknowledgeTerminal(rec.id),
      });
    }

    const visibleSlots = getVisibleSlotIds();
    const slotIdx = visibleSlots.indexOf(rec.id);
    if (state.windowMode === 'window') {
      if (slotIdx >= 0) {
        addItem({
          icon: state.zoomedTermId === rec.id ? '❐' : '⤢',
          label: state.zoomedTermId === rec.id ? 'Restore Grid Size' : 'Maximize Pane',
          kbd: 'Ctrl+Shift+↵',
          onClick: () => toggleZoomTerminal(rec.id),
        });
        if (visibleSlots.length > 1 && !state.zoomedTermId) {
          if (slotIdx > 0) {
            addItem({
              icon: '←',
              label: 'Move Pane Earlier',
              kbd: 'Alt+Shift+←',
              onClick: () => shuffleSlotDelta(slotIdx, -1),
            });
          }
          if (slotIdx < visibleSlots.length - 1) {
            addItem({
              icon: '→',
              label: 'Move Pane Later',
              kbd: 'Alt+Shift+→',
              onClick: () => shuffleSlotDelta(slotIdx, 1),
            });
          }
        }
        addItem({
          icon: '—',
          label: 'Park to Sidebar',
          onClick: () => hideTerminalFromGrid(rec.id),
        });
      } else {
        addItem({
          icon: '⊞',
          label: 'Open in Workspace Grid',
          onClick: () => focusTerminal(rec.id, { ensureVisible: true, activateOsWindow: false }),
        });
      }
    }

    if (rec.isExternal && (rec.summary.xid || rec.summary.platformApp)) {
      addItem({
        icon: '↗',
        label: 'Focus OS Terminal Window',
        kbd: 'Alt+Click',
        onClick: () => window.climates.focusExternalWindow(rec.id),
      });
    }

    const hasAnyExtWindows = Array.from(state.terminals.values()).some(
      (r) => r && r.isExternal && (r.summary.xid || r.summary.platformApp)
    );
    if (hasAnyExtWindows) {
      addItem({
        icon: '⊞',
        label: 'Tile All OS Windows on Screen',
        onClick: () => tileExternalOsWindowsOrdered(),
      });
    }

    if (!rec.isExternal) {
      addItem({
        icon: '⌕',
        label: 'Find in Terminal…',
        kbd: 'Ctrl+Shift+F',
        onClick: () => togglePaneSearch(rec.id),
      });
    }

    if (rec.summary.localUrl) {
      addItem({
        icon: '🌐',
        label: `Open ${rec.summary.localUrl.replace(/^https?:\/\//, '')}`,
        onClick: () => window.climates.openExternal(rec.summary.localUrl),
      });
    }

    if (rec.summary.cwd) {
      addItem({
        icon: '📋',
        label: 'Copy Folder Path',
        onClick: () => window.climates.copyText(rec.summary.cwd),
      });
    }

    addSep();

    addItem({
      icon: '✕',
      label: rec.isExternal ? 'Close OS Terminal Session' : 'Terminate & Close Session',
      danger: true,
      onClick: () => confirmAndCloseTerminal(rec.id),
    });

    menu.classList.remove('hidden');
    const mw = menu.offsetWidth || 260;
    const mh = menu.offsetHeight || 320;
    const clampedX = Math.max(6, Math.min(window.innerWidth - mw - 6, clientX));
    const clampedY = Math.max(6, Math.min(window.innerHeight - mh - 6, clientY));
    menu.style.left = `${clampedX}px`;
    menu.style.top = `${clampedY}px`;
  }

  function clearDragHighlights() {
    for (const el of document.querySelectorAll('.drag-over-pane, .drag-over-card')) {
      el.classList.remove('drag-over-pane', 'drag-over-card');
    }
  }

  function attachSlotDropEvents(slotEl, targetSlotIndex) {
    slotEl.addEventListener('dragover', (e) => {
      if (!state.dragPayload) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      slotEl.classList.add('drag-over-pane');
    });

    slotEl.addEventListener('dragleave', (e) => {
      if (!slotEl.contains(e.relatedTarget)) {
        slotEl.classList.remove('drag-over-pane');
      }
    });

    slotEl.addEventListener('drop', (e) => {
      e.preventDefault();
      slotEl.classList.remove('drag-over-pane');
      const payload = state.dragPayload;
      state.dragPayload = null;
      state.isDragging = false;
      if (!payload || !payload.termId) return;

      if (state.zoomedTermId) {
        state.zoomedTermId = payload.termId;
        focusTerminal(payload.termId);
        return;
      }

      normalizeGridSlots();
      const draggedId = payload.termId;
      const existingSlotIdx = state.gridSlots.indexOf(draggedId);

      if (existingSlotIdx === targetSlotIndex) return;

      const occupantId = state.gridSlots[targetSlotIndex] || null;
      if (existingSlotIdx >= 0) {
        state.gridSlots[existingSlotIdx] = occupantId;
        state.gridSlots[targetSlotIndex] = draggedId;
      } else {
        state.gridSlots[targetSlotIndex] = draggedId;
      }

      renderGridStructure();
      focusTerminal(draggedId, { ensureVisible: false });
      scheduleSidebarRender();
      scheduleSaveWorkspace();
    });
  }

  function shuffleSlotDelta(slotIndex, delta) {
    if (state.zoomedTermId) return;
    const visible = getVisibleSlotIds();
    const nextIdx = slotIndex + delta;
    if (nextIdx < 0 || nextIdx >= visible.length) return;

    normalizeGridSlots();
    const tmp = state.gridSlots[slotIndex];
    state.gridSlots[slotIndex] = state.gridSlots[nextIdx];
    state.gridSlots[nextIdx] = tmp;

    renderGridStructure();
    if (tmp) focusTerminal(tmp, { ensureVisible: false });
    scheduleSidebarRender();
    scheduleSaveWorkspace();
  }

  function toggleZoomTerminal(termId) {
    if (state.zoomedTermId === termId) {
      state.zoomedTermId = null;
    } else {
      state.zoomedTermId = termId;
    }
    renderGridStructure();
    focusTerminal(termId, { ensureVisible: false });
  }

  function togglePaneSearch(termId, forceState = undefined) {
    const rec = state.terminals.get(termId);
    if (!rec || rec.isExternal) return;
    rec.searchOpen = typeof forceState === 'boolean' ? forceState : !rec.searchOpen;
    renderGridStructure();
    if (!rec.searchOpen) {
      focusRecordInput(rec);
    }
  }

  function hideTerminalFromGrid(termId) {
    if (state.zoomedTermId === termId) {
      state.zoomedTermId = null;
    }
    const idx = state.gridSlots.indexOf(termId);
    if (idx >= 0) {
      if (state.layoutMode === 'auto') {
        state.gridSlots.splice(idx, 1);
      } else {
        const replacement = state.terminalOrder.find(
          (id) => id !== termId && !state.gridSlots.includes(id)
        );
        state.gridSlots[idx] = replacement || null;
      }
    }
    renderGridStructure();
    scheduleSidebarRender();
    scheduleSaveWorkspace();
  }

  function confirmAndCloseTerminal(termId) {
    const rec = state.terminals.get(termId);
    if (!rec) return;

    const isBusy = Boolean(
      rec.summary && (!rec.summary.isAtShellPrompt || rec.summary.cliBrand)
    );
    if (isBusy) {
      const runningDesc = rec.summary.cliLabel || rec.summary.fgCommand || 'an active process';
      const ok = window.confirm(
        `"${getDisplayTitle(rec)}" is running ${runningDesc}.\nClose and terminate this session?`
      );
      if (!ok) return;
    }

    if (rec.isExternal) {
      if (typeof window.climates.closeExternalTerminal === 'function') {
        window.climates.closeExternalTerminal(termId);
      }
      removeTerminalCleanup(termId, false);
      return;
    }

    removeTerminalCleanup(termId, true);
  }

  function removeTerminalCleanup(termId, killBackend = false) {
    const rec = state.terminals.get(termId);
    if (!rec) return;

    if (killBackend && !rec.isExternal) {
      window.climates.killTerminal(termId);
    }

    stopExternalVideoStream(rec);

    if (rec.xterm) {
      try {
        rec.xterm.dispose();
      } catch {
        // Ignore
      }
    }
    if (rec.hostEl && rec.hostEl.parentElement) {
      rec.hostEl.parentElement.removeChild(rec.hostEl);
    }

    state.terminals.delete(termId);
    state.terminalOrder = state.terminalOrder.filter((id) => id !== termId);
    state.gridSlots = state.gridSlots.map((id) => (id === termId ? null : id));

    if (state.zoomedTermId === termId) {
      state.zoomedTermId = null;
    }

    if (state.focusedTermId === termId) {
      const visible = getVisibleSlotIds().filter(Boolean);
      state.focusedTermId = visible[0] || state.terminalOrder[0] || null;
      window.climates.setFocusedTerminal(state.focusedTermId);
    }

    renderGridStructureIfNeeded();
    scheduleSidebarRender();
    scheduleSaveWorkspace();

    if (state.focusedTermId && state.windowMode !== 'rail') {
      const nextRec = state.terminals.get(state.focusedTermId);
      focusRecordInput(nextRec);
    }
  }

  // Attention Navigation & Tiling
  function getAttentionTerminalIds() {
    return state.terminalOrder.filter((id) => {
      const rec = state.terminals.get(id);
      return rec && rec.summary.needsAttention;
    });
  }

  function jumpToNextAttention() {
    const list = getAttentionTerminalIds();
    if (list.length === 0) return;
    const idx = state.attentionCursor % list.length;
    state.attentionCursor = (idx + 1) % list.length;
    const targetId = list[idx];
    focusTerminal(targetId, { ensureVisible: true, activateOsWindow: true, fromSelection: true });
  }

  function tileAllAttentionTerminals() {
    const actionIds = getAttentionTerminalIds();
    if (actionIds.length === 0) return;

    state.zoomedTermId = null;
    if (state.windowMode === 'dock') {
      state.dockConsoleOpen = true;
      if (actionIds.length >= 2) state.dockStacked = true;
      const rest = state.gridSlots.filter((id) => id && !actionIds.includes(id));
      state.gridSlots = [...actionIds, ...rest];
      syncWindowModeUi();
      renderGridStructure();
      focusTerminal(actionIds[0], { ensureVisible: false });
      return;
    }

    if (actionIds.length === 1) {
      placeTerminalIntoGrid(actionIds[0], 0);
    } else {
      if (actionIds.length === 2) state.layoutMode = '1x2';
      else if (actionIds.length <= 4) state.layoutMode = '2x2';
      else if (actionIds.length <= 6) state.layoutMode = '2x3';
      else state.layoutMode = 'auto';

      const rest = state.gridSlots.filter((id) => id && !actionIds.includes(id));
      state.gridSlots = [...actionIds, ...rest];
    }

    renderGridStructure();
    focusTerminal(actionIds[0], { ensureVisible: false });
    scheduleSidebarRender();
    scheduleSaveWorkspace();
  }

  // Sidebar & Rail Rendering
  let sidebarRaf = null;
  function scheduleSidebarRender() {
    if (state.isDragging) {
      state.pendingSidebarRender = true;
      return;
    }
    state.pendingSidebarRender = false;
    if (sidebarRaf) return;
    sidebarRaf = requestAnimationFrame(() => {
      sidebarRaf = null;
      if (state.windowMode === 'rail') {
        renderEdgeRail();
      } else {
        renderSidebarNow();
      }
    });
  }

  function matchesFilterAndSearch(rec) {
    if (state.sidebarFilter === 'action' && !rec.summary.needsAttention) return false;
    if (state.sidebarFilter === 'running' && rec.summary.isAtShellPrompt) return false;

    const q = state.searchQuery.trim().toLowerCase();
    if (!q) return true;

    const hay = [
      getDisplayTitle(rec),
      rec.customTitle,
      rec.note,
      rec.summary.fgCommand,
      rec.summary.cliBrand,
      rec.summary.cliLabel,
      rec.summary.cwd,
      rec.summary.statusReason,
      rec.summary.lastLine,
      rec.isExternal ? 'ext os cosmic' : 'local',
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    return hay.includes(q);
  }

  function renderSidebarNow() {
    const allRecs = state.terminalOrder.map((id) => state.terminals.get(id)).filter(Boolean);
    const actionRecs = allRecs.filter((r) => r.summary.needsAttention);
    const runningRecs = allRecs.filter((r) => !r.summary.isAtShellPrompt);
    const extRecs = allRecs.filter((r) => r.isExternal && r.summary.xid);

    dom.countAll.textContent = String(allRecs.length);
    dom.countAction.textContent = String(actionRecs.length);
    dom.countRunning.textContent = String(runningRecs.length);
    dom.workspaceSummaryText.textContent = `${allRecs.length} terminal${
      allRecs.length === 1 ? '' : 's'
    }${extRecs.length > 0 ? ` (${extRecs.length} OS)` : ''}`;

    // Show OS Window Tiling buttons whenever external X11 terminal windows exist
    dom.btnDockTileOs.classList.toggle('hidden', extRecs.length === 0);
    dom.btnTopTileOs.classList.toggle('hidden', extRecs.length === 0);

    if (actionRecs.length > 0) {
      dom.attentionBanner.className = 'attention-banner has-action';
      dom.attentionBannerText.textContent = `${actionRecs.length} terminal${
        actionRecs.length === 1 ? ' needs' : 's need'
      } action`;
      dom.btnJumpAttention.classList.remove('hidden');
      dom.btnTileAttention.classList.toggle('hidden', actionRecs.length < 2);
      dom.btnShowActionGrid.classList.remove('hidden');
      dom.btnShowActionGrid.textContent = `⚡ Show Action (${actionRecs.length})`;
    } else {
      dom.attentionBanner.className = 'attention-banner is-clear';
      dom.attentionBannerText.textContent = 'All clear — nothing waiting';
      dom.btnJumpAttention.classList.add('hidden');
      dom.btnTileAttention.classList.add('hidden');
      dom.btnShowActionGrid.classList.add('hidden');
    }

    if (actionRecs.length > 0 && state.sidebarFilter !== 'running') {
      dom.needsActionSection.classList.remove('hidden');
      dom.needsActionList.innerHTML = '';
      for (const rec of actionRecs) {
        if (state.searchQuery && !matchesFilterAndSearch(rec)) continue;
        dom.needsActionList.appendChild(buildSidebarCard(rec, { allowReorder: false }));
      }
    } else {
      dom.needsActionSection.classList.add('hidden');
      dom.needsActionList.innerHTML = '';
    }

    const visibleSlots = getVisibleSlotIds();
    dom.allTerminalsList.innerHTML = '';
    for (const rec of allRecs) {
      if (!matchesFilterAndSearch(rec)) continue;
      dom.allTerminalsList.appendChild(
        buildSidebarCard(rec, { allowReorder: true, visibleSlots })
      );
    }
    refreshFleetUi(false);
  }

  function buildSidebarCard(rec, { allowReorder = true, visibleSlots = getVisibleSlotIds() } = {}) {
    const card = document.createElement('div');
    card.className = `term-card status-${rec.summary.status}${
      state.focusedTermId === rec.id ? ' is-focused' : ''
    }${rec.isExternal ? ' is-external' : ''}${
      rec.summary.isOsWindowFocused ? ' is-os-focused' : ''
    }`;
    card.dataset.termId = rec.id;
    card.dataset.accent = rec.color;
    card.draggable = true;

    const slotIdx = visibleSlots.indexOf(rec.id);
    const slotText =
      slotIdx >= 0
        ? state.windowMode === 'dock' && !state.dockStacked
          ? 'Live'
          : `#${slotIdx + 1}`
        : 'Parked';

    const topRow = document.createElement('div');
    topRow.className = 'card-top-row';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'card-title-group';
    const roleIconEl = document.createElement('span');
    roleIconEl.className = 'card-role-icon';
    roleIconEl.textContent = getRoleIcon(rec);
    const cardTitleEl = document.createElement('span');
    cardTitleEl.className = 'card-title';
    cardTitleEl.textContent = getDisplayTitle(rec);
    titleGroup.append(roleIconEl, cardTitleEl);
    const cardBrandPill = buildCliBrandPill(rec);
    if (cardBrandPill) titleGroup.appendChild(cardBrandPill);

    const flCounts = rec.summary && rec.summary.fleet && rec.summary.fleet.counts;
    if (flCounts && (flCounts.subagentsTotal > 0 || flCounts.tasksRunning > 0)) {
      const fpPill = document.createElement('button');
      fpPill.type = 'button';
      fpPill.className = 'card-fleet-pill';
      const parts = [];
      if (flCounts.subagentsTotal > 0) {
        parts.push(
          flCounts.subagentsActive > 0
            ? `🤖${flCounts.subagentsActive}/${flCounts.subagentsTotal}`
            : `🤖${flCounts.subagentsTotal}`
        );
      }
      if (flCounts.tasksRunning > 0) {
        parts.push(`⚙${flCounts.tasksRunning}`);
      }
      fpPill.textContent = parts.join(' ');
      fpPill.title = 'Inspect Agent Fleet, Subagents & Tracked Processes';
      fpPill.addEventListener('click', (ev) => {
        ev.stopPropagation();
        focusTerminal(rec.id, { ensureVisible: true, activateOsWindow: false });
        toggleFleetPane(true, 'fleet');
      });
      titleGroup.appendChild(fpPill);
    }

    const rightBadges = document.createElement('div');
    rightBadges.style.display = 'flex';
    rightBadges.style.alignItems = 'center';
    rightBadges.style.gap = '4px';

    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'card-more-btn';
    moreBtn.textContent = '⋯';
    moreBtn.title = 'Session actions (or right-click card)';
    moreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const r = moreBtn.getBoundingClientRect();
      openSessionContextMenu(rec.id, r.left, r.bottom + 4);
    });
    rightBadges.appendChild(moreBtn);

    const slotPill = document.createElement('span');
    slotPill.className = `card-slot-pill${slotIdx >= 0 ? ' in-grid' : ''}`;
    slotPill.textContent = slotText;
    rightBadges.appendChild(slotPill);

    topRow.append(titleGroup, rightBadges);

    const metaRow = document.createElement('div');
    metaRow.className = 'card-meta-row';

    const cmdCwd = document.createElement('span');
    cmdCwd.className = 'card-cmd-cwd';
    cmdCwd.textContent = formatPaneContextText(rec);

    const chipWrap = document.createElement('span');
    renderPaneStatusChip(chipWrap, rec);

    metaRow.append(cmdCwd, chipWrap);
    card.append(topRow, metaRow);

    if (rec.note) {
      const noteLine = document.createElement('div');
      noteLine.className = 'card-note-line';
      noteLine.textContent = `📝 ${rec.note}`;
      card.appendChild(noteLine);
    }

    if (rec.summary.lastLine) {
      const preview = document.createElement('div');
      preview.className = 'card-preview-line';
      preview.textContent = rec.summary.lastLine;
      card.appendChild(preview);
    }

    card.addEventListener('click', (e) => {
      const raiseOsDirectly = Boolean(
        e.altKey || (state.windowMode === 'dock' && !state.dockConsoleOpen)
      );
      focusTerminal(rec.id, {
        ensureVisible: true,
        activateOsWindow: raiseOsDirectly,
        fromSelection: true,
      });
    });

    card.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      openQuickFieldDialog(rec.id, 'customTitle', cardTitleEl);
    });

    card.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openSessionContextMenu(rec.id, e.clientX, e.clientY);
    });

    card.addEventListener('dragstart', (e) => {
      state.isDragging = true;
      state.dragPayload = { source: 'sidebar', termId: rec.id };
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', rec.id);
    });

    card.addEventListener('dragend', () => {
      state.isDragging = false;
      state.dragPayload = null;
      clearDragHighlights();
      if (state.pendingSidebarRender) scheduleSidebarRender();
    });

    if (allowReorder) {
      card.addEventListener('dragover', (e) => {
        if (!state.dragPayload || state.dragPayload.termId === rec.id) return;
        e.preventDefault();
        card.classList.add('drag-over-card');
      });
      card.addEventListener('dragleave', () => {
        card.classList.remove('drag-over-card');
      });
      card.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        card.classList.remove('drag-over-card');
        const payload = state.dragPayload;
        state.dragPayload = null;
        state.isDragging = false;
        if (!payload || !payload.termId || payload.termId === rec.id) return;

        const fromIdx = state.terminalOrder.indexOf(payload.termId);
        const toIdx = state.terminalOrder.indexOf(rec.id);
        if (fromIdx >= 0 && toIdx >= 0) {
          state.terminalOrder.splice(fromIdx, 1);
          state.terminalOrder.splice(toIdx, 0, payload.termId);
          scheduleSidebarRender();
          scheduleSaveWorkspace();
        }
      });
    }

    return card;
  }

  function renderPresetsBar() {
    dom.presetsBar.innerHTML = '';
    for (const p of state.presets) {
      const chip = document.createElement('button');
      chip.className = 'preset-chip';
      chip.title = p.command
        ? `Launch "${p.command}"${p.cwd ? ' in ' + p.cwd : ''}`
        : `Open shell${p.cwd ? ' in ' + p.cwd : ''}`;
      const iconSpan = document.createElement('span');
      iconSpan.textContent = p.icon || ROLE_ICONS[p.role] || '▶';
      const labelSpan = document.createElement('span');
      labelSpan.className = 'preset-label';
      labelSpan.textContent = p.name;
      chip.append(iconSpan, labelSpan);

      if (String(p.id).startsWith('custom-')) {
        const del = document.createElement('span');
        del.className = 'preset-delete';
        del.textContent = '✕';
        del.title = 'Delete preset';
        del.addEventListener('click', (e) => {
          e.stopPropagation();
          state.presets = state.presets.filter((item) => item.id !== p.id);
          renderPresetsBar();
          scheduleSaveWorkspace();
        });
        chip.appendChild(del);
      }

      chip.addEventListener('click', () => {
        createNewTerminal({
          customTitle: p.command ? p.name : '',
          color: p.color || pickNextAccent(),
          roleOverride: p.role || '',
          cwd: p.cwd || undefined,
          initialCommand: p.command || '',
        });
      });

      dom.presetsBar.appendChild(chip);
    }
  }

  function openAppearancePopover(termId, anchorBtn) {
    const rec = state.terminals.get(termId);
    if (!rec) return;
    state.popoverTargetId = termId;

    dom.popoverColors.innerHTML = '';
    for (const c of ACCENT_PALETTE) {
      const sw = document.createElement('button');
      sw.className = `swatch-btn${(rec.color || 'system') === c.id ? ' active' : ''}`;
      if (c.id === 'system') {
        sw.style.background = 'var(--bg-subtle)';
        sw.textContent = 'Auto';
      } else {
        sw.style.background = c.hex;
      }
      sw.title = c.label;
      sw.addEventListener('click', () => {
        applyRecordMetaPatch(termId, { color: c.id });
        closeAppearancePopover();
      });
      dom.popoverColors.appendChild(sw);
    }

    dom.popoverRoles.innerHTML = '';
    for (const [roleKey, def] of Object.entries(ROLE_DEFS)) {
      const opt = document.createElement('button');
      opt.className = `role-opt-btn${rec.roleOverride === roleKey ? ' active' : ''}`;
      opt.textContent = `${def.icon} ${def.label}`;
      opt.addEventListener('click', () => {
        applyRecordMetaPatch(termId, { roleOverride: roleKey });
        closeAppearancePopover();
      });
      dom.popoverRoles.appendChild(opt);
    }

    const rect = resolveAnchorRect(anchorBtn);
    dom.appearancePopover.style.left = `${Math.max(6, Math.min(window.innerWidth - 222, rect.left))}px`;
    dom.appearancePopover.style.top = `${Math.min(window.innerHeight - 250, rect.bottom + 6)}px`;
    dom.appearancePopover.classList.remove('hidden');
  }

  function closeAppearancePopover() {
    dom.appearancePopover.classList.add('hidden');
    state.popoverTargetId = null;
  }

  function openPalette() {
    dom.paletteOverlay.classList.remove('hidden');
    dom.paletteInput.value = '';
    state.paletteIndex = 0;
    renderPaletteResults();
    dom.paletteInput.focus();
  }

  function closePalette() {
    dom.paletteOverlay.classList.add('hidden');
    if (state.focusedTermId && state.windowMode !== 'rail') {
      const rec = state.terminals.get(state.focusedTermId);
      focusRecordInput(rec);
    }
  }

  function getPaletteMatches() {
    const q = dom.paletteInput.value.trim().toLowerCase();
    const all = state.terminalOrder.map((id) => state.terminals.get(id)).filter(Boolean);
    all.sort((a, b) => Number(b.summary.needsAttention) - Number(a.summary.needsAttention));

    if (!q) return all;
    return all.filter((rec) => {
      const hay = [
        getDisplayTitle(rec),
        rec.note,
        rec.summary.fgCommand,
        rec.summary.cwd,
        rec.summary.statusReason,
        rec.isExternal ? 'os external' : 'local',
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }

  function renderPaletteResults() {
    const matches = getPaletteMatches();
    dom.paletteResults.innerHTML = '';
    if (state.paletteIndex >= matches.length) state.paletteIndex = 0;

    matches.forEach((rec, idx) => {
      const item = document.createElement('div');
      item.className = `palette-item${idx === state.paletteIndex ? ' selected' : ''}`;
      item.innerHTML = `
        <div class="palette-item-main">
          <div class="palette-item-title"><span class="p-icon"></span> <span class="p-title"></span></div>
          <div class="palette-item-sub"></div>
        </div>
        <span class="status-chip chip-${escapeHtml(rec.summary.status)}"></span>
      `;
      item.querySelector('.p-icon').textContent = getRoleIcon(rec);
      item.querySelector('.p-title').textContent =
        getDisplayTitle(rec) +
        (rec.isExternal ? ' [OS]' : '') +
        (rec.note ? ` — 📝 ${rec.note}` : '');
      item.querySelector('.palette-item-sub').textContent =
        `${rec.summary.fgCommand} · ${shortenPath(rec.summary.cwd)}`;
      item.querySelector('.status-chip').textContent = rec.summary.statusReason;

      item.addEventListener('click', () => {
        closePalette();
        focusTerminal(rec.id, { ensureVisible: true, activateOsWindow: true });
      });

      dom.paletteResults.appendChild(item);
    });
  }

  function wireInteractiveResizers() {
    dom.dockRightResizer.addEventListener('mousedown', (e) => {
      if (state.windowMode !== 'dock') return;
      e.preventDefault();
      const startX = e.screenX;
      const startWidth = state.dockWidth || window.innerWidth;
      dom.dockRightResizer.classList.add('dragging');

      let latestWidth = startWidth;
      const onMove = (ev) => {
        latestWidth = Math.min(720, Math.max(310, startWidth + (ev.screenX - startX)));
        state.dockWidth = latestWidth;
        window.climates.updateDockPrefs({ dockWidth: latestWidth, commitStrut: false });
      };
      const onUp = () => {
        dom.dockRightResizer.classList.remove('dragging');
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        window.climates.updateDockPrefs({ dockWidth: latestWidth, commitStrut: true });
        fitAllVisible();
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });

    dom.dockSplitter.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      if (state.windowMode !== 'dock' || !state.dockConsoleOpen) return;
      e.preventDefault();
      const totalH = window.innerHeight;

      const onMove = (ev) => {
        const ratio = Math.min(
          0.76,
          Math.max(0.22, (ev.clientY - 38) / Math.max(200, totalH - 38))
        );
        state.dockSplitRatio = ratio;
        dom.sidebar.style.height = `${Math.round(ratio * 100)}%`;
        fitAllVisible();
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        window.climates.updateDockPrefs({ dockSplitRatio: state.dockSplitRatio });
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });

    if (dom.fleetPaneResizer && dom.fleetRightPane) {
      dom.fleetPaneResizer.addEventListener('mousedown', (e) => {
        if (state.windowMode !== 'window' || !state.fleetPaneOpen) return;
        e.preventDefault();
        dom.fleetPaneResizer.classList.add('dragging');
        const startX = e.clientX;
        const startW = dom.fleetRightPane.getBoundingClientRect().width || state.fleetPaneWidth;

        const onMove = (ev) => {
          const maxW = Math.min(560, Math.max(280, Math.floor(window.innerWidth * 0.46)));
          const nextW = Math.min(maxW, Math.max(250, Math.round(startW - (ev.clientX - startX))));
          state.fleetPaneWidth = nextW;
          dom.fleetRightPane.style.width = `${nextW}px`;
          fitAllVisible();
        };
        const onUp = () => {
          dom.fleetPaneResizer.classList.remove('dragging');
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          fitAllVisible();
          scheduleSaveWorkspace();
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    }

    for (const handle of document.querySelectorAll('.win-resize-handle')) {
      handle.addEventListener('mousedown', async (e) => {
        if (state.windowMode !== 'window' || state.isMaximized) return;
        e.preventDefault();
        const edge = handle.dataset.edge;
        const startX = e.screenX;
        const startY = e.screenY;
        const initial = await window.climates.getWindowBounds();
        if (!initial) return;

        const onMove = (ev) => {
          const dx = ev.screenX - startX;
          const dy = ev.screenY - startY;
          let { x, y, width, height } = initial;

          if (edge.includes('e')) width = Math.max(760, initial.width + dx);
          if (edge.includes('s')) height = Math.max(480, initial.height + dy);
          if (edge.includes('w')) {
            const nextW = Math.max(760, initial.width - dx);
            x = initial.x + (initial.width - nextW);
            width = nextW;
          }
          if (edge.includes('n')) {
            const nextH = Math.max(480, initial.height - dy);
            y = initial.y + (initial.height - nextH);
            height = nextH;
          }

          window.climates.setWindowBounds({ x, y, width, height });
        };

        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          fitAllVisible();
          scheduleSaveWorkspace();
        };

        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    }
  }

  function tileExternalOsWindowsOrdered() {
    const orderedExtIds = state.terminalOrder.filter((id) => {
      const r = state.terminals.get(id);
      return r && r.isExternal && r.summary.xid;
    });
    window.climates.tileExternalWindows(orderedExtIds);
  }

  function wireUiEvents() {
    dom.btnNewTerminalTop.addEventListener('click', () => createNewTerminal());
    dom.btnDockNewTermQuick.addEventListener('click', () => createNewTerminal());
    dom.btnJumpAttention.addEventListener('click', () => jumpToNextAttention());
    dom.btnTileAttention.addEventListener('click', () => tileAllAttentionTerminals());
    dom.btnShowActionGrid.addEventListener('click', () => tileAllAttentionTerminals());

    dom.btnRescanExternal.addEventListener('click', async () => {
      const list = await window.climates.scanExternalTerminals();
      upsertExternalTerminals(list, []);
    });

    if (dom.quotaHudToggle) {
      dom.quotaHudToggle.addEventListener('click', (e) => {
        if (e.target.closest('#btnRefreshQuota')) return;
        state.quotaExpanded = !state.quotaExpanded;
        renderQuotaHud();
      });
    }

    if (dom.btnRefreshQuota) {
      dom.btnRefreshQuota.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (state.quotaRefreshing) return;
        state.quotaRefreshing = true;
        renderQuotaHud();
        try {
          const fresh = await window.climates.refreshQuotaAllowance();
          if (fresh) state.quota = fresh;
        } finally {
          state.quotaRefreshing = false;
          renderQuotaHud();
        }
      });
    }

    if (dom.btnTopQuotaPill) {
      dom.btnTopQuotaPill.addEventListener('click', () => {
        if (state.sidebarCollapsed) {
          state.sidebarCollapsed = false;
          dom.sidebar.classList.remove('collapsed');
          setTimeout(fitAllVisible, 200);
        }
        state.quotaExpanded = !state.quotaExpanded;
        renderQuotaHud();
      });
    }

    if (dom.btnRailQuotaBadge) {
      dom.btnRailQuotaBadge.addEventListener('click', async () => {
        state.quotaExpanded = true;
        await window.climates.setWindowMode('dock');
        renderQuotaHud();
      });
    }

    dom.btnDockTileOs.addEventListener('click', tileExternalOsWindowsOrdered);
    dom.btnTopTileOs.addEventListener('click', tileExternalOsWindowsOrdered);

    dom.btnAckAll.addEventListener('click', () => {
      window.climates.acknowledgeAll();
    });

    dom.btnDockLeft.addEventListener('click', () => {
      window.climates.setWindowMode('dock');
    });
    dom.btnUndockWindow.addEventListener('click', () => {
      window.climates.setWindowMode('window');
    });
    dom.btnDockToRail.addEventListener('click', () => {
      window.climates.setWindowMode('rail');
    });
    dom.btnDockCloseApp.addEventListener('click', () => {
      window.climates.windowControl('close');
    });

    dom.btnDockReserveSpace.addEventListener('click', () => {
      window.climates.updateDockPrefs({ dockReserveSpace: !state.dockReserveSpace });
    });
    dom.btnDockAlwaysOnTop.addEventListener('click', () => {
      window.climates.updateDockPrefs({ dockAlwaysOnTop: !state.dockAlwaysOnTop });
    });
    dom.btnDockAutoCollapse.addEventListener('click', () => {
      window.climates.updateDockPrefs({ dockAutoCollapse: !state.dockAutoCollapse });
    });

    dom.btnDockStackToggle.addEventListener('click', () => {
      state.dockStacked = !state.dockStacked;
      syncWindowModeUi();
      renderGridStructure();
    });

    dom.btnDockToggleConsole.addEventListener('click', () => {
      state.dockConsoleOpen = !state.dockConsoleOpen;
      window.climates.updateDockPrefs({ dockConsoleOpen: state.dockConsoleOpen });
      syncWindowModeUi();
      renderGridStructure();
    });

    dom.btnRailExpandDock.addEventListener('click', () => {
      window.climates.setWindowMode('dock');
    });
    dom.btnRailAttentionBadge.addEventListener('click', async () => {
      await window.climates.setWindowMode('dock');
      jumpToNextAttention();
    });
    dom.btnRailNewTerm.addEventListener('click', async () => {
      await window.climates.setWindowMode('dock');
      createNewTerminal();
    });
    dom.btnRailFullWindow.addEventListener('click', () => {
      window.climates.setWindowMode('window');
    });

    renderWindowControls(
      (state.themeState && state.themeState.windowControls) || {
        left: [],
        right: ['minimize', 'maximize', 'close'],
      }
    );

    const handleTitlebarGesture = (actionName) => {
      if (!actionName || actionName === 'none' || state.windowMode !== 'window') return;
      if (actionName === 'maximize' || actionName === 'minimize' || actionName === 'lower') {
        window.climates.windowControl(actionName);
      }
    };

    for (const dragZone of [dom.windowTopbar, dom.sidebarBrandHeader]) {
      if (!dragZone) continue;
      dragZone.addEventListener('dblclick', (e) => {
        if (e.target.closest('button, input, select, .no-drag')) return;
        handleTitlebarGesture(state.doubleClickTitlebar);
      });
      dragZone.addEventListener('auxclick', (e) => {
        if (e.button !== 1) return;
        if (e.target.closest('button, input, select, .no-drag')) return;
        e.preventDefault();
        handleTitlebarGesture(state.middleClickTitlebar);
      });
    }

    for (const pill of document.querySelectorAll('.filter-pill')) {
      pill.addEventListener('click', () => {
        for (const p of document.querySelectorAll('.filter-pill')) p.classList.remove('active');
        pill.classList.add('active');
        state.sidebarFilter = pill.dataset.filter;
        scheduleSidebarRender();
      });
    }

    dom.sidebarSearchInput.addEventListener('input', () => {
      state.searchQuery = dom.sidebarSearchInput.value;
      dom.btnClearSearch.classList.toggle('hidden', !state.searchQuery);
      scheduleSidebarRender();
    });

    dom.btnClearSearch.addEventListener('click', () => {
      state.searchQuery = '';
      dom.sidebarSearchInput.value = '';
      dom.btnClearSearch.classList.add('hidden');
      scheduleSidebarRender();
    });

    dom.layoutSwitcher.addEventListener('click', (e) => {
      const btn = e.target.closest('.layout-btn');
      if (!btn) return;
      state.layoutMode = btn.dataset.layout;
      state.zoomedTermId = null;
      renderGridStructure();
      scheduleSidebarRender();
      scheduleSaveWorkspace();
    });

    dom.btnToggleSidebar.addEventListener('click', () => {
      state.sidebarCollapsed = !state.sidebarCollapsed;
      dom.sidebar.classList.toggle('collapsed', state.sidebarCollapsed);
      setTimeout(fitAllVisible, 200);
    });

    dom.btnExitZoom.addEventListener('click', () => {
      state.zoomedTermId = null;
      renderGridStructure();
    });

    dom.btnNewInFolder.addEventListener('click', async () => {
      const focused = state.focusedTermId ? state.terminals.get(state.focusedTermId) : null;
      const chosen = await window.climates.pickDirectory(
        (focused && focused.summary.cwd) || state.homeDir
      );
      if (chosen) {
        createNewTerminal({ cwd: chosen });
      }
    });

    dom.btnQuickSwitcher.addEventListener('click', () => openPalette());

    dom.btnToggleNotif.addEventListener('click', () => {
      state.desktopNotifications = !state.desktopNotifications;
      if (state.userSettings) state.userSettings.desktopNotifications = state.desktopNotifications;
      dom.btnToggleNotif.classList.toggle('active', state.desktopNotifications);
      dom.btnToggleNotif.textContent = state.desktopNotifications ? '🔔' : '🔕';
      scheduleSaveWorkspace();
    });

    dom.btnToggleSound.addEventListener('click', () => {
      state.soundAlerts = !state.soundAlerts;
      if (state.userSettings) state.userSettings.soundAlerts = state.soundAlerts;
      dom.btnToggleSound.classList.toggle('active', state.soundAlerts);
      dom.btnToggleSound.textContent = state.soundAlerts ? '🔊' : '🔈';
      if (state.soundAlerts) playAlertChime(true);
      scheduleSaveWorkspace();
    });

    if (dom.btnCycleTheme) {
      dom.btnCycleTheme.addEventListener('click', async () => {
        const order = ['system', 'light', 'dark'];
        const nextPref = order[(order.indexOf(state.themePreference) + 1) % order.length];
        state.themePreference = nextPref;
        if (state.userSettings) state.userSettings.themeMode = nextPref;
        const updated = await window.climates.setThemePreference(nextPref);
        if (updated) applySystemTheme(updated);
        scheduleSaveWorkspace();
      });
    }

    const openDesktopSettings = () => {
      if (state.settingsModalCtrl) state.settingsModalCtrl.open();
    };
    if (dom.btnSettingsModal) {
      dom.btnSettingsModal.addEventListener('click', openDesktopSettings);
    }
    if (dom.btnDockSettings) {
      dom.btnDockSettings.addEventListener('click', openDesktopSettings);
    }
    if (dom.btnRailSettings) {
      dom.btnRailSettings.addEventListener('click', async () => {
        await window.climates.setWindowMode('dock');
        openDesktopSettings();
      });
    }

    dom.btnHelpModal.addEventListener('click', () => {
      dom.helpModalOverlay.classList.remove('hidden');
    });
    if (dom.btnCloseHelpModal) {
      dom.btnCloseHelpModal.addEventListener('click', () => {
        dom.helpModalOverlay.classList.add('hidden');
      });
    }
    dom.helpModalOverlay.addEventListener('click', (e) => {
      if (e.target === dom.helpModalOverlay) dom.helpModalOverlay.classList.add('hidden');
    });

    // Tailscale Remote Add-on Modal & Controls
    const openTailscaleModal = async () => {
      if (!dom.tailscaleModalOverlay) return;
      dom.tailscaleModalOverlay.classList.remove('hidden');
      const st = await window.climates.getRemoteStatus();
      if (st) renderTailscaleStatus(st);
    };

    if (dom.btnToggleFleetPane) {
      dom.btnToggleFleetPane.addEventListener('click', () => toggleFleetPane());
    }
    if (dom.btnDockFleet) {
      dom.btnDockFleet.addEventListener('click', () => toggleFleetPane());
    }

    if (dom.btnTopTailscale) {
      dom.btnTopTailscale.addEventListener('click', openTailscaleModal);
    }
    if (dom.btnDockTailscale) {
      dom.btnDockTailscale.addEventListener('click', openTailscaleModal);
    }
    if (dom.btnRailTailscale) {
      dom.btnRailTailscale.addEventListener('click', async () => {
        await window.climates.setWindowMode('dock');
        openTailscaleModal();
      });
    }
    if (dom.btnCloseTailscaleModal) {
      dom.btnCloseTailscaleModal.addEventListener('click', () => {
        dom.tailscaleModalOverlay.classList.add('hidden');
      });
    }
    if (dom.tailscaleModalOverlay) {
      dom.tailscaleModalOverlay.addEventListener('click', (e) => {
        if (e.target === dom.tailscaleModalOverlay) {
          dom.tailscaleModalOverlay.classList.add('hidden');
        }
      });
    }
    if (dom.btnToggleTailscaleSrv) {
      dom.btnToggleTailscaleSrv.addEventListener('click', async () => {
        const curRunning = Boolean(state.remoteStatus && state.remoteStatus.running);
        const port = Number(dom.tsPortInput.value) || 7780;
        dom.btnToggleTailscaleSrv.disabled = true;
        try {
          const next = await window.climates.setRemoteEnabled({
            enabled: !curRunning,
            port,
          });
          if (next) renderTailscaleStatus(next);
        } finally {
          dom.btnToggleTailscaleSrv.disabled = false;
        }
      });
    }
    if (dom.btnRefreshTailscaleNet) {
      dom.btnRefreshTailscaleNet.addEventListener('click', async () => {
        const next = await window.climates.refreshRemoteTailscale();
        if (next) renderTailscaleStatus(next);
      });
    }
    if (dom.btnOpenDedicatedSyncWin) {
      dom.btnOpenDedicatedSyncWin.addEventListener('click', () => {
        if (window.climates && typeof window.climates.openSyncWindow === 'function') {
          window.climates.openSyncWindow();
        }
      });
    }
    if (dom.btnCopyShortSyncCode) {
      dom.btnCopyShortSyncCode.addEventListener('click', () => {
        const sc = state.remoteStatus && state.remoteStatus.shortCode;
        if (!sc) return;
        window.climates.copyText(sc);
        const prev = dom.btnCopyShortSyncCode.textContent;
        dom.btnCopyShortSyncCode.textContent = '✓ Copied';
        setTimeout(() => {
          dom.btnCopyShortSyncCode.textContent = prev;
        }, 1100);
      });
    }
    if (dom.btnCopyBookmarkUrl) {
      dom.btnCopyBookmarkUrl.addEventListener('click', () => {
        if (!dom.tsBookmarkUrlInput.value) return;
        window.climates.copyText(dom.tsBookmarkUrlInput.value);
        const prev = dom.btnCopyBookmarkUrl.textContent;
        dom.btnCopyBookmarkUrl.textContent = '✓ Copied';
        setTimeout(() => {
          dom.btnCopyBookmarkUrl.textContent = prev;
        }, 1100);
      });
    }
    if (dom.btnCopyPairUrl) {
      dom.btnCopyPairUrl.addEventListener('click', () => {
        if (!dom.tsPairUrlInput.value) return;
        window.climates.copyText(dom.tsPairUrlInput.value);
        const prev = dom.btnCopyPairUrl.textContent;
        dom.btnCopyPairUrl.textContent = '✓ Copied';
        setTimeout(() => {
          dom.btnCopyPairUrl.textContent = prev;
        }, 1100);
      });
    }
    if (dom.btnCopyTsToken) {
      dom.btnCopyTsToken.addEventListener('click', () => {
        if (!dom.tsTokenInput.value) return;
        window.climates.copyText(dom.tsTokenInput.value);
        const prev = dom.btnCopyTsToken.textContent;
        dom.btnCopyTsToken.textContent = '✓ Copied';
        setTimeout(() => {
          dom.btnCopyTsToken.textContent = prev;
        }, 1100);
      });
    }
    if (dom.btnRotateTsToken) {
      dom.btnRotateTsToken.addEventListener('click', async () => {
        const ok = window.confirm(
          'Generate a new Tailscale access token and disconnect any currently paired remote browsers?'
        );
        if (!ok) return;
        const next = await window.climates.rotateRemoteToken();
        if (next) renderTailscaleStatus(next);
      });
    }

    dom.btnAddPreset.addEventListener('click', () => {
      dom.presetForm.reset();
      dom.presetModalOverlay.classList.remove('hidden');
      dom.presetNameInput.focus();
    });
    const closePreset = () => dom.presetModalOverlay.classList.add('hidden');
    dom.btnClosePresetModal.addEventListener('click', closePreset);
    dom.btnCancelPreset.addEventListener('click', closePreset);
    dom.presetModalOverlay.addEventListener('click', (e) => {
      if (e.target === dom.presetModalOverlay) closePreset();
    });
    dom.btnPickPresetDir.addEventListener('click', async () => {
      const dir = await window.climates.pickDirectory(state.homeDir);
      if (dir) dom.presetCwdInput.value = dir;
    });
    dom.presetForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = dom.presetNameInput.value.trim();
      if (!name) return;
      const role = dom.presetRoleInput.value;
      const newPreset = {
        id: `custom-${Date.now()}`,
        name,
        icon: ROLE_ICONS[role] || '🚀',
        command: dom.presetCmdInput.value.trim(),
        cwd: dom.presetCwdInput.value.trim(),
        role,
        color: dom.presetColorInput.value || 'system',
      };
      state.presets.push(newPreset);
      renderPresetsBar();
      scheduleSaveWorkspace();
      closePreset();
    });

    dom.paletteInput.addEventListener('input', () => {
      state.paletteIndex = 0;
      renderPaletteResults();
    });
    dom.paletteInput.addEventListener('keydown', (e) => {
      const matches = getPaletteMatches();
      if (e.key === 'Escape') {
        closePalette();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (matches.length) state.paletteIndex = (state.paletteIndex + 1) % matches.length;
        renderPaletteResults();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (matches.length) {
          state.paletteIndex = (state.paletteIndex - 1 + matches.length) % matches.length;
        }
        renderPaletteResults();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = matches[state.paletteIndex];
        closePalette();
        if (chosen) {
          focusTerminal(chosen.id, {
            ensureVisible: true,
            activateOsWindow: true,
            fromSelection: true,
          });
        }
      }
    });
    dom.paletteOverlay.addEventListener('click', (e) => {
      if (e.target === dom.paletteOverlay) closePalette();
    });

    if (dom.quickEditForm) {
      dom.quickEditForm.addEventListener('submit', (e) => {
        e.preventDefault();
        if (!activeQuickEdit) return;
        const { termId, field } = activeQuickEdit;
        const val = dom.quickEditInput.value.trim();
        const rec = state.terminals.get(termId);
        if (rec) {
          // If user left the auto-generated display title untouched and had no customTitle, keep it auto unless modified
          applyRecordMetaPatch(termId, { [field]: val });
        }
        closeQuickFieldDialog({ restoreFocus: true });
      });
      dom.btnQuickEditReset.addEventListener('click', () => {
        if (!activeQuickEdit) return;
        const { termId, field } = activeQuickEdit;
        applyRecordMetaPatch(termId, { [field]: '' });
        closeQuickFieldDialog({ restoreFocus: true });
      });
      dom.btnQuickEditCancel.addEventListener('click', () => {
        closeQuickFieldDialog({ restoreFocus: true });
      });
      dom.quickEditInput.addEventListener('keydown', (ev) => {
        ev.stopPropagation();
        if (ev.key === 'Escape') {
          ev.preventDefault();
          closeQuickFieldDialog({ restoreFocus: true });
        }
      });
    }

    document.addEventListener('mousedown', (e) => {
      if (
        !dom.appearancePopover.classList.contains('hidden') &&
        !dom.appearancePopover.contains(e.target) &&
        !e.target.closest('.pane-color-btn')
      ) {
        closeAppearancePopover();
      }
      if (
        dom.sessionContextMenu &&
        !dom.sessionContextMenu.classList.contains('hidden') &&
        !dom.sessionContextMenu.contains(e.target) &&
        !e.target.closest('.pane-more-btn') &&
        !e.target.closest('.card-more-btn')
      ) {
        closeSessionContextMenu();
      }
      if (
        dom.quickEditPopover &&
        !dom.quickEditPopover.classList.contains('hidden') &&
        !dom.quickEditPopover.contains(e.target)
      ) {
        closeQuickFieldDialog({ restoreFocus: false });
      }
    });

    window.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        if (dom.sessionContextMenu && !dom.sessionContextMenu.classList.contains('hidden')) {
          ev.preventDefault();
          closeSessionContextMenu();
          return;
        }
        if (dom.quickEditPopover && !dom.quickEditPopover.classList.contains('hidden')) {
          ev.preventDefault();
          closeQuickFieldDialog({ restoreFocus: true });
          return;
        }
      }
      if (
        dom.sessionContextMenu &&
        !dom.sessionContextMenu.classList.contains('hidden') &&
        (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')
      ) {
        ev.preventDefault();
        const items = Array.from(
          dom.sessionContextMenu.querySelectorAll('.ctx-menu-item, .ctx-cli-chip')
        );
        if (items.length > 0) {
          const curIdx = items.indexOf(document.activeElement);
          const nextIdx =
            ev.key === 'ArrowDown'
              ? (curIdx + 1) % items.length
              : (curIdx - 1 + items.length) % items.length;
          items[nextIdx].focus();
        }
        return;
      }
      if (ev.ctrlKey && ev.shiftKey && ev.code === 'KeyL') {
        ev.preventDefault();
        window.climates.setWindowMode(state.windowMode === 'window' ? 'dock' : 'window');
        return;
      }
      if (ev.ctrlKey && ev.shiftKey && ev.code === 'BracketLeft') {
        ev.preventDefault();
        window.climates.setWindowMode(state.windowMode === 'rail' ? 'dock' : 'rail');
        return;
      }
      if (ev.altKey && !ev.ctrlKey && !ev.shiftKey && ev.code === 'KeyN') {
        ev.preventDefault();
        if (state.windowMode === 'rail') {
          window.climates.setWindowMode('dock').then(() => jumpToNextAttention());
        } else {
          jumpToNextAttention();
        }
        return;
      }
      if (ev.altKey && ev.shiftKey && ev.code === 'KeyA') {
        ev.preventDefault();
        tileAllAttentionTerminals();
        return;
      }
      if (ev.ctrlKey && ev.shiftKey && ev.code === 'KeyP') {
        ev.preventDefault();
        if (state.windowMode === 'rail') {
          window.climates.setWindowMode('dock').then(() => openPalette());
          return;
        }
        if (dom.paletteOverlay.classList.contains('hidden')) openPalette();
        else closePalette();
        return;
      }
      if (ev.ctrlKey && ev.shiftKey && ev.code === 'KeyT') {
        ev.preventDefault();
        createNewTerminal();
        return;
      }
      if (ev.ctrlKey && ev.shiftKey && ev.code === 'KeyD') {
        ev.preventDefault();
        const cur = state.focusedTermId ? state.terminals.get(state.focusedTermId) : null;
        openNewSessionInSameFolder(cur);
        return;
      }
      if (ev.ctrlKey && ev.shiftKey && ev.code === 'Enter') {
        ev.preventDefault();
        if (state.focusedTermId && state.windowMode === 'window') {
          toggleZoomTerminal(state.focusedTermId);
        }
        return;
      }
      if (ev.ctrlKey && ev.shiftKey && ev.code === 'KeyF') {
        ev.preventDefault();
        if (state.focusedTermId) togglePaneSearch(state.focusedTermId);
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && ev.code === 'KeyV') {
        const active = document.activeElement;
        const tag = active && active.tagName ? active.tagName.toLowerCase() : '';
        const isEditable =
          tag === 'input' ||
          tag === 'textarea' ||
          Boolean(active && active.isContentEditable) ||
          Boolean(active && active.classList && active.classList.contains('xterm-helper-textarea'));
        if (!isEditable && state.focusedTermId && state.windowMode !== 'rail') {
          const cur = state.terminals.get(state.focusedTermId);
          if (
            cur &&
            cur.isExternal &&
            cur.extViewMode === 'feed' &&
            cur._studioCtrl &&
            typeof cur._studioCtrl.pasteClipboardMedia === 'function'
          ) {
            const sel = String(window.getSelection ? window.getSelection().toString() : '');
            if (!sel) {
              ev.preventDefault();
              cur._studioCtrl.pasteClipboardMedia({
                allowTextFallback: true,
                silentIfEmpty: false,
              });
              return;
            }
          }
        }
      }
      if (ev.ctrlKey && ev.shiftKey && ev.code === 'KeyB') {
        ev.preventDefault();
        if (state.windowMode === 'window') dom.btnToggleSidebar.click();
        return;
      }
      if (ev.code === 'F2' && state.focusedTermId) {
        ev.preventDefault();
        openQuickFieldDialog(state.focusedTermId, 'customTitle', null);
        return;
      }
      if (ev.altKey && ev.shiftKey && (ev.code === 'ArrowLeft' || ev.code === 'ArrowRight')) {
        ev.preventDefault();
        if (!state.focusedTermId) return;
        const visible = getVisibleSlotIds();
        const idx = visible.indexOf(state.focusedTermId);
        if (idx >= 0) {
          shuffleSlotDelta(idx, ev.code === 'ArrowLeft' ? -1 : 1);
        }
        return;
      }
      if (ev.altKey && !ev.ctrlKey && !ev.shiftKey && ev.code === 'KeyF') {
        ev.preventDefault();
        toggleFleetPane();
        return;
      }
      if (ev.altKey && !ev.ctrlKey && !ev.shiftKey && /^Digit([1-9])$/.test(ev.code)) {
        ev.preventDefault();
        const n = Number(ev.code.slice(5)) - 1;
        const visible = getVisibleSlotIds();
        const id = visible[n] || state.terminalOrder[n];
        if (id) focusTerminal(id, { ensureVisible: true, activateOsWindow: true });
      }
    });

    window.addEventListener('resize', () => {
      fitAllVisible();
    });
  }

  function wireBackendSubscriptions() {
    window.climates.onWindowState((ws) => {
      state.windowMode = ws.windowMode || state.windowMode;
      state.dockWidth = ws.dockWidth || state.dockWidth;
      state.dockReserveSpace = ws.dockReserveSpace !== false;
      state.dockAlwaysOnTop = ws.dockAlwaysOnTop !== false;
      state.dockAutoCollapse = Boolean(ws.dockAutoCollapse);
      if (typeof ws.dockSplitRatio === 'number') state.dockSplitRatio = ws.dockSplitRatio;
      if (typeof ws.dockConsoleOpen === 'boolean') state.dockConsoleOpen = ws.dockConsoleOpen;
      state.isMaximized = Boolean(ws.isMaximized);
      if (typeof ws.isFocused === 'boolean') state.isWindowFocused = ws.isFocused;
      syncWindowModeUi();
    });

    window.climates.onThemeUpdate((themeState) => {
      applySystemTheme(themeState);
    });

    window.climates.onExternalSync(({ changed = [], removedIds = [] }) => {
      upsertExternalTerminals(changed, removedIds);
    });

    window.climates.onQuotaUpdate((snap) => {
      if (snap) {
        state.quota = snap;
        renderQuotaHud();
      }
    });

    if (typeof window.climates.onQuotaAlert === 'function') {
      window.climates.onQuotaAlert((payload) => {
        const alert = payload && payload.alert ? payload.alert : payload;
        if (payload && payload.quota) {
          state.quota = payload.quota;
          renderQuotaHud();
        }
        if (payload && payload.openPopover) {
          state.quotaExpanded = true;
          renderQuotaHud();
        }
        if (alert && alert.body) {
          showQuotaAlertToast(alert);
        }
      });
    }

    window.climates.onData(({ id, data }) => {
      const rec = state.terminals.get(id);
      if (rec && rec.xterm) {
        rec.xterm.write(data);
      }
    });

    window.climates.onStatusBatch((summaries) => {
      let shouldPersist = false;
      for (const s of summaries) {
        const rec = state.terminals.get(s.id);
        if (!rec) continue;
        if (
          !rec.isExternal &&
          ((s.resumeCommand || '') !== (rec.summary.resumeCommand || '') ||
            (s.cwd && s.cwd !== rec.summary.cwd))
        ) {
          shouldPersist = true;
        }
        rec.summary = { ...rec.summary, ...s };
        if (state.windowMode !== 'rail') {
          updatePaneHeaderInPlace(s.id);
        }
      }
      scheduleSidebarRender();
      if (shouldPersist) scheduleSaveWorkspace();
    });

    window.climates.onAttentionAlert(() => {
      playAlertChime();
    });

    window.climates.onFocusRequest(({ id }) => {
      if (id && state.terminals.has(id)) {
        focusTerminal(id, { ensureVisible: true, activateOsWindow: true });
      }
    });

    window.climates.onJumpAttentionRequest(() => {
      jumpToNextAttention();
    });

    window.climates.onExit(({ id }) => {
      removeTerminalCleanup(id, false);
    });

    window.climates.onRemoteState((st) => {
      if (st) renderTailscaleStatus(st);
    });

    window.climates.onRemoteCreated((desc) => {
      if (!desc || !desc.id || state.terminals.has(desc.id)) return;
      createNewTerminal({
        existingRemoteId: desc.id,
        customTitle: desc.customTitle || desc.title || '',
        color: desc.color || 'system',
        note: desc.note || '',
        roleOverride: desc.roleOverride || '',
        cwd: (desc.summary && desc.summary.cwd) || state.homeDir,
        initialSummary: desc.summary || null,
        placeInGrid: true,
        autoFocus: false,
      });
    });

    window.climates.onRemoteMeta((payload) => {
      if (!payload || !payload.id) return;
      const rec = state.terminals.get(payload.id);
      if (!rec) return;
      if (typeof payload.customTitle === 'string') rec.customTitle = payload.customTitle;
      if (typeof payload.color === 'string') {
        rec.color = payload.color;
        rec.colorPinned = payload.color !== 'system';
      }
      if (typeof payload.note === 'string') rec.note = payload.note;
      if (typeof payload.roleOverride === 'string') rec.roleOverride = payload.roleOverride;
      if (rec.isExternal && rec.summary && window.ClimatesSessionMeta) {
        state.externalCustomMeta = window.ClimatesSessionMeta.writeExternalSessionMeta(
          state.externalCustomMeta,
          rec.summary,
          {
            customTitle: rec.customTitle,
            color: rec.colorPinned ? rec.color : 'system',
            colorPinned: rec.colorPinned,
            note: rec.note,
            roleOverride: rec.roleOverride,
          },
          { allSummaries: getActiveExternalSummariesList(rec.summary) }
        ).metaMap;
      }
      updatePaneHeaderInPlace(rec.id);
      scheduleSidebarRender();
    });
  }

  function renderTailscaleStatus(st) {
    state.remoteStatus = st;
    if (
      state.settingsModalCtrl &&
      typeof state.settingsModalCtrl.updateSyncInfo === 'function'
    ) {
      state.settingsModalCtrl.updateSyncInfo(st);
    }
    const running = Boolean(st && st.running);
    const clients = Number((st && st.connectedClients) || 0);

    if (dom.btnToggleFleetPane) {
      dom.btnToggleFleetPane.addEventListener('click', () => toggleFleetPane());
    }
    if (dom.btnDockFleet) {
      dom.btnDockFleet.addEventListener('click', () => toggleFleetPane());
    }

    if (dom.btnTopTailscale) {
      dom.btnTopTailscale.classList.toggle('is-running', running);
      if (dom.topTailscaleLabel) {
        dom.topTailscaleLabel.textContent =
          running && clients > 0 ? `📡 Tailscale (${clients})` : '📡 Tailscale';
      }
    }
    if (dom.btnDockTailscale) {
      dom.btnDockTailscale.classList.toggle('active', running);
    }
    if (dom.btnRailTailscale) {
      dom.btnRailTailscale.classList.toggle('active', running);
    }
    if (dom.tsLinksCol) {
      // keep responsive in narrow dock
    }

    if (!dom.tailscaleModalOverlay) return;

    if (st.port && document.activeElement !== dom.tsPortInput) {
      dom.tsPortInput.value = String(st.port);
    }

    if (dom.btnToggleTailscaleSrv) {
      dom.btnToggleTailscaleSrv.textContent = running ? 'Stop Server' : 'Start Server';
    }

    if (dom.tsStatusBadge) {
      if (running && st.tailscaleBound) {
        dom.tsStatusBadge.className = 'ts-status-pill is-live';
        dom.tsStatusBadge.textContent = `● Live on Tailscale (${clients} connected)`;
      } else if (running) {
        dom.tsStatusBadge.className = 'ts-status-pill is-warn';
        dom.tsStatusBadge.textContent = `● Running on 127.0.0.1 only (Waiting for Tailscale)`;
      } else {
        dom.tsStatusBadge.className = 'ts-status-pill is-stopped';
        dom.tsStatusBadge.textContent = '○ Stopped';
      }
    }

    if (dom.tsBindDetail) {
      const ts = (st && st.tailscale) || {};
      if (ts.ipv4) {
        const dnsPart = ts.dnsName ? ` · ${ts.dnsName}` : '';
        dom.tsBindDetail.textContent = `Tailscale IP: ${ts.ipv4}${dnsPart}`;
      } else {
        dom.tsBindDetail.textContent =
          'Tailscale interface not detected — connect Tailscale to expose over 100.x';
      }
    }

    if (dom.tsErrorBox) {
      if (st.lastError) {
        dom.tsErrorBox.textContent = st.lastError;
        dom.tsErrorBox.classList.remove('hidden');
      } else {
        dom.tsErrorBox.classList.add('hidden');
      }
    }

    if (st.baseUrl) {
      const fullBase = `${st.baseUrl}/`;
      if (dom.tsBookmarkUrlInput) dom.tsBookmarkUrlInput.value = fullBase;
      if (dom.tsBookmarkUrlReadout) {
        dom.tsBookmarkUrlReadout.innerHTML = '';
        if (window.ClimatesSettings && window.ClimatesSettings.buildTranscribableUrlEl) {
          dom.tsBookmarkUrlReadout.replaceWith(
            Object.assign(
              window.ClimatesSettings.buildTranscribableUrlEl(fullBase, { large: true }),
              { id: 'tsBookmarkUrlReadout' }
            )
          );
          dom.tsBookmarkUrlReadout = document.getElementById('tsBookmarkUrlReadout');
        } else {
          dom.tsBookmarkUrlReadout.textContent = fullBase;
        }
      }
    }
    if (st.shortCode && dom.tsShortCodeBlocks) {
      dom.tsShortCodeBlocks.innerHTML = '';
      if (window.ClimatesSettings && window.ClimatesSettings.buildTranscriptionBlocks) {
        dom.tsShortCodeBlocks.appendChild(
          window.ClimatesSettings.buildTranscriptionBlocks(st.shortCode, {
            large: true,
            showLegend: false,
          })
        );
      } else {
        dom.tsShortCodeBlocks.textContent = st.shortCode;
      }
    }
    if (st.pairUrl) {
      if (dom.tsPairUrlInput) dom.tsPairUrlInput.value = st.pairUrl;
      if (dom.tsPairUrlReadout) {
        if (window.ClimatesSettings && window.ClimatesSettings.buildTranscribableUrlEl) {
          dom.tsPairUrlReadout.replaceWith(
            Object.assign(
              window.ClimatesSettings.buildTranscribableUrlEl(st.pairUrl, { large: false }),
              { id: 'tsPairUrlReadout' }
            )
          );
          dom.tsPairUrlReadout = document.getElementById('tsPairUrlReadout');
        } else {
          dom.tsPairUrlReadout.textContent = st.pairUrl;
        }
      }
    }
    if (st.accessToken) {
      if (dom.tsTokenInput) dom.tsTokenInput.value = st.accessToken;
      if (dom.tsFullTokenBlocks) {
        dom.tsFullTokenBlocks.innerHTML = '';
        if (window.ClimatesSettings && window.ClimatesSettings.buildTranscriptionBlocks) {
          dom.tsFullTokenBlocks.appendChild(
            window.ClimatesSettings.buildTranscriptionBlocks(st.accessToken, {
              large: false,
              showLegend: true,
            })
          );
        } else {
          dom.tsFullTokenBlocks.textContent = st.accessToken;
        }
      }
    }
    if (st.qrSvg && dom.tsQrImage) {
      dom.tsQrImage.src = `data:image/svg+xml;base64,${window.btoa(st.qrSvg)}`;
    }
  }

  async function boot() {
    wireUiEvents();
    wireInteractiveResizers();
    wireBackendSubscriptions();

    const [cfg, initialTheme] = await Promise.all([
      window.climates.loadWorkspace(),
      window.climates.getThemeState(),
    ]);
    if (initialTheme) {
      applySystemTheme(initialTheme);
    }
    state.homeDir = cfg.homeDir || '';
    state.launchCwd = cfg.launchCwd || state.homeDir;
    state.layoutMode = cfg.layoutMode || '1x2';
    state.themePreference = cfg.themePreference || state.themePreference || 'system';
    state.windowMode = cfg.windowMode || 'window';
    state.dockWidth = cfg.dockWidth || 410;
    state.dockReserveSpace = cfg.dockReserveSpace !== false;
    state.dockAlwaysOnTop = cfg.dockAlwaysOnTop !== false;
    state.dockAutoCollapse = Boolean(cfg.dockAutoCollapse);
    state.dockSplitRatio = Number(cfg.dockSplitRatio) || 0.48;
    state.dockConsoleOpen = cfg.dockConsoleOpen !== false;
    state.isMaximized = Boolean(cfg.isMaximized);
    state.desktopNotifications = cfg.desktopNotifications !== false;
    state.soundAlerts = Boolean(cfg.soundAlerts);
    state.quotaNotifications = cfg.quotaNotifications !== false;
    state.fleetPaneOpen = cfg.fleetPaneOpen !== false;
    state.fleetPaneWidth = Math.min(560, Math.max(250, Number(cfg.fleetPaneWidth) || 330));

    if (window.ClimatesFleetPane && dom.fleetRightPane && !state.fleetPaneCtrl) {
      state.fleetPaneCtrl = window.ClimatesFleetPane.mountFleetPane({
        containerEl: dom.fleetRightPane,
        getSessions: () => getFleetSessionsSnapshot(),
        getFocusedSessionId: () => state.focusedTermId,
        onSelectSession: (id) =>
          focusTerminal(id, { ensureVisible: true, activateOsWindow: false, fromSelection: true }),
        onClosePane: () => toggleFleetPane(false),
        onListConversations: () => window.climates.listConversations({ limit: 100 }),
        onReadConversation: (req) => window.climates.readConversationReader(req),
        onReadConversationArtifact: (req) =>
          window.climates.readConversationReaderMedia({ ...(req || {}), mode: 'artifact' }),
        onLoadConversationAssetUrl: async (req) => {
          const res = await window.climates.readConversationReaderMedia({
            ...(req || {}),
            mode: 'asset',
          });
          return res && res.ok ? res.dataUrl || '' : '';
        },
        onReadFleetTaskLog: (sessionId, taskId) =>
          window.climates.readSessionFleetItem(sessionId, { itemType: 'task', itemId: taskId }),
        onOpenExternalUrl: (url) => window.climates.openExternal(url),
        onCopyText: (txt) => window.climates.copyText(txt),
      });
    }
    if (window.ClimatesSettings) {
      const baseToolsPref = window.ClimatesRichTranscript
        ? window.ClimatesRichTranscript.getShowToolsPref()
        : true;
      state.userSettings = window.ClimatesSettings.sanitizeSettings(
        {
          showToolsByDefault: baseToolsPref,
          ...(cfg.userSettings && typeof cfg.userSettings === 'object' ? cfg.userSettings : {}),
          themeMode:
            (cfg.userSettings && cfg.userSettings.themeMode) || state.themePreference || 'system',
          desktopNotifications: state.desktopNotifications,
          soundAlerts: state.soundAlerts,
          quotaNotifications: state.quotaNotifications,
        },
        'desktop'
      );
      if (initialTheme) {
        applySystemTheme(initialTheme);
      } else {
        state.resolvedAppearance = window.ClimatesSettings.applySettingsToDocument(
          state.userSettings,
          { platform: 'desktop' }
        );
      }
      state.settingsModalCtrl = window.ClimatesSettings.mountSettingsModal({
        platform: 'desktop',
        getSettings: () => state.userSettings,
        onTestSound: () => playAlertChime(true),
        getSyncInfo: () => state.remoteStatus,
        onFetchSyncInfo: async ({ forceRefresh = false } = {}) => {
          const st = forceRefresh
            ? await window.climates.refreshRemoteTailscale()
            : await window.climates.getRemoteStatus();
          if (st) renderTailscaleStatus(st);
          return st;
        },
        onToggleSyncServer: async ({ enabled, port } = {}) => {
          const st = await window.climates.setRemoteEnabled({ enabled, port });
          if (st) renderTailscaleStatus(st);
          return st;
        },
        onRotateSyncToken: async () => {
          const st = await window.climates.rotateRemoteToken();
          if (st) renderTailscaleStatus(st);
          return st;
        },
        onOpenDedicatedSyncWindow: () => {
          if (window.climates && typeof window.climates.openSyncWindow === 'function') {
            window.climates.openSyncWindow();
          }
        },
        onCopyText: (txt) => window.climates.copyText(txt),
        getActiveSessionInfo: () => {
          const rec =
            (state.focusedTermId && state.terminals.get(state.focusedTermId)) ||
            Array.from(state.terminals.values())[0] ||
            null;
          if (!rec) return null;
          const s = rec.summary || {};
          return {
            id: rec.id,
            title: getDisplayTitle(rec),
            cwd: s.cwd || '',
            cliBrand: s.cliBrand || '',
            fgCommand: s.fgCommand || '',
            sessionId: s.sessionId || '',
            resumeCommand: s.resumeCommand || '',
          };
        },
        onUpdateSettings: async (nextSettings, patch = {}) => {
          state.userSettings = nextSettings;
          state.desktopNotifications = nextSettings.desktopNotifications;
          state.soundAlerts = nextSettings.soundAlerts;
          state.quotaNotifications = nextSettings.quotaNotifications;
          dom.btnToggleNotif.classList.toggle('active', state.desktopNotifications);
          dom.btnToggleNotif.textContent = state.desktopNotifications ? '🔔' : '🔕';
          dom.btnToggleSound.classList.toggle('active', state.soundAlerts);
          dom.btnToggleSound.textContent = state.soundAlerts ? '🔊' : '🔈';

          if ('themeMode' in patch && nextSettings.themeMode !== state.themePreference) {
            state.themePreference = nextSettings.themeMode;
            const updated = await window.climates.setThemePreference(nextSettings.themeMode);
            if (updated) {
              applySystemTheme(updated);
            }
          } else if (state.themeState) {
            applySystemTheme(state.themeState);
          } else {
            state.resolvedAppearance = window.ClimatesSettings.applySettingsToDocument(
              state.userSettings,
              { platform: 'desktop' }
            );
          }

          for (const rec of state.terminals.values()) {
            if (rec.isExternal) {
              rec._lastFeedSig = '';
              updateExternalHostContent(rec);
            }
          }
          setTimeout(fitAllVisible, 40);
          scheduleSaveWorkspace();
        },
      });
    }
    state.presets = Array.isArray(cfg.presets) ? cfg.presets : [];
    state.externalCustomMeta =
      cfg.externalCustomMeta && typeof cfg.externalCustomMeta === 'object'
        ? cfg.externalCustomMeta
        : {};

    dom.btnToggleNotif.classList.toggle('active', state.desktopNotifications);
    dom.btnToggleNotif.textContent = state.desktopNotifications ? '🔔' : '🔕';
    dom.btnToggleSound.classList.toggle('active', state.soundAlerts);
    dom.btnToggleSound.textContent = state.soundAlerts ? '🔊' : '🔈';

    renderPresetsBar();
    syncWindowModeUi();

    // Load initial Plan Quota & Tailscale Remote status immediately
    window.climates.getQuotaAllowance().then((snap) => {
      if (snap) {
        state.quota = snap;
        renderQuotaHud();
      }
    });
    window.climates.getRemoteStatus().then((st) => {
      if (st) renderTailscaleStatus(st);
    });

    // 1. Ingest all existing open OS terminals immediately!
    const existingExternals = await window.climates.scanExternalTerminals();
    if (Array.isArray(existingExternals) && existingExternals.length > 0) {
      upsertExternalTerminals(existingExternals, []);
    }

    // 2. Migrate any legacy saved native terminals out to dedicated OS system windows!
    const saved = Array.isArray(cfg.savedTerminals) ? cfg.savedTerminals : [];
    if (saved.length > 0) {
      for (let i = 0; i < saved.length; i++) {
        const item = saved[i];
        await createNewTerminal({
          customTitle: item.customTitle || '',
          color: item.colorPinned ? item.color || 'system' : 'system',
          colorPinned: Boolean(item.colorPinned),
          note: item.note || '',
          roleOverride: item.roleOverride || '',
          cwd: item.cwd || state.homeDir,
          initialCommand:
            typeof item.resumeCommand === 'string' &&
            /^(?:agy|claude|codex)\b/.test(item.resumeCommand)
              ? item.resumeCommand
              : '',
          placeInGrid: item.inGrid !== false,
          autoFocus: state.terminals.size === 0 && i === 0,
        });
      }
      scheduleSaveWorkspace();
    } else if (cfg.isSmokeTest && state.terminals.size === 0) {
      await createNewTerminal({
        forceInternalPty: true,
        color: 'system',
        cwd: state.homeDir,
        targetSlotIndex: 0,
        autoFocus: true,
      });
    }

    syncWindowModeUi();
    renderGridStructure();
    scheduleSidebarRender();

    // Active background poll to ensure every session's current model, effort, mode, & status
    // button stays accurately synchronized even when idle or switched directly in the terminal.
    if (!cfg.isSmokeTest) {
      let modelSyncInFlight = false;
      setInterval(async () => {
        if (modelSyncInFlight || document.hidden) return;
        modelSyncInFlight = true;
        try {
          const list = await window.climates.scanExternalTerminals();
          if (Array.isArray(list) && list.length > 0) {
            upsertExternalTerminals(list, []);
          }
          for (const rec of state.terminals.values()) {
            if (rec._studioCtrl && typeof rec._studioCtrl.syncSessionButtons === 'function') {
              rec._studioCtrl.syncSessionButtons();
            }
          }
        } catch {
          // ignore transient IPC error
        } finally {
          modelSyncInFlight = false;
        }
      }, 2500);
    }
  }

  boot();
})();
