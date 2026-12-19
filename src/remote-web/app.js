'use strict';

(() => {
  const XTERM_DARK = {
    background: '#121317',
    foreground: '#e5e7eb',
    cursor: '#4f8ff7',
    cursorAccent: '#121317',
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

  const XTERM_LIGHT = {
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

  const ROLE_ICONS = {
    ai: '🤖',
    server: '⚡',
    build: '🔨',
    ops: '🛡',
    cli: '▶',
    shell: '🐚',
  };

  const ANSI_STRIP_RE =
    /[\u001b\u009b][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d/#&.:=?%@~_]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g;

  const state = {
    theme: localStorage.getItem('climates_remote_theme') || 'dark',
    homeDir: '',
    hostName: '',
    serverMode: 'integrated',
    ws: null,
    wsConnected: false,
    reconnectTimer: null,
    sessions: new Map(), // id -> unified record { id, isExternal, customTitle, color, note, summary, scrollbackText }
    selectedId: null,
    mobileView: 'roster', // 'roster' | 'session'
    viewModeBySession: new Map(), // id -> 'feed' | 'term'
    fitPtyToScreen: localStorage.getItem('climates_fit_pty') !== 'false',
    filter: 'all', // 'all' | 'action' | 'running'
    search: '',
    presets: [],
    quota: null,
    ctrlArmed: false,
    altArmed: false,
    xterm: null,
    fitAddon: null,
    activeXtermSessionId: null,
    studioCtrl: null,
    settings: null,
    resolvedAppearance: null,
    settingsModalCtrl: null,
    syncInfo: null,
    hashDeepLinkApplied: false,
    fleetOpen: (() => {
      const saved = localStorage.getItem('climates_remote_fleet_open');
      if (saved === 'true') return true;
      if (saved === 'false') return false;
      return typeof window !== 'undefined' && window.innerWidth >= 1240;
    })(),
    fleetPaneCtrl: null,
  };

  const dom = {
    authGate: document.getElementById('authGate'),
    authHostLabel: document.getElementById('authHostLabel'),
    authForm: document.getElementById('authForm'),
    authTokenInput: document.getElementById('authTokenInput'),
    btnToggleAuthMask: document.getElementById('btnToggleAuthMask'),
    authErrorMsg: document.getElementById('authErrorMsg'),

    remoteApp: document.getElementById('remoteApp'),
    connBadge: document.getElementById('connBadge'),
    hostSubtitle: document.getElementById('hostSubtitle'),
    btnRosterFleet: document.getElementById('btnRosterFleet'),
    btnThemeToggle: document.getElementById('btnThemeToggle'),
    btnSettingsModal: document.getElementById('btnSettingsModal'),
    btnOpenNewModal: document.getElementById('btnOpenNewModal'),

    rosterAttentionBar: document.getElementById('rosterAttentionBar'),
    rosterAttentionText: document.getElementById('rosterAttentionText'),
    btnJumpNextRoster: document.getElementById('btnJumpNextRoster'),
    btnAckAllRoster: document.getElementById('btnAckAllRoster'),

    quotaStrip: document.getElementById('quotaStrip'),
    quotaTierLabel: document.getElementById('quotaTierLabel'),
    quotaTokEst: document.getElementById('quotaTokEst'),
    quota5hFill: document.getElementById('quota5hFill'),
    quota5hVal: document.getElementById('quota5hVal'),
    quotaWkFill: document.getElementById('quotaWkFill'),
    quotaWkVal: document.getElementById('quotaWkVal'),
    btnRefreshQuota: document.getElementById('btnRefreshQuota'),

    searchInput: document.getElementById('searchInput'),
    countAll: document.getElementById('countAll'),
    countAction: document.getElementById('countAction'),
    countRunning: document.getElementById('countRunning'),
    rosterList: document.getElementById('rosterList'),
    presetsStrip: document.getElementById('presetsStrip'),
    btnRescanOs: document.getElementById('btnRescanOs'),

    emptySessionState: document.getElementById('emptySessionState'),
    btnEmptyNewTerm: document.getElementById('btnEmptyNewTerm'),
    activeSessionWrap: document.getElementById('activeSessionWrap'),

    btnBackToMenu: document.getElementById('btnBackToMenu'),
    backActionCount: document.getElementById('backActionCount'),
    sessionTitleText: document.getElementById('sessionTitleText'),
    sessionExtBadge: document.getElementById('sessionExtBadge'),
    sessionBrandBadge: document.getElementById('sessionBrandBadge'),
    sessionSubMeta: document.getElementById('sessionSubMeta'),
    btnNextAttentionTop: document.getElementById('btnNextAttentionTop'),
    sessionStatusChip: document.getElementById('sessionStatusChip'),
    btnAckCurrent: document.getElementById('btnAckCurrent'),
    btnInterruptTop: document.getElementById('btnInterruptTop'),
    tabViewFeed: document.getElementById('tabViewFeed'),
    tabViewTerm: document.getElementById('tabViewTerm'),
    btnRemoteFleet: document.getElementById('btnRemoteFleet'),
    remoteFleetBadge: document.getElementById('remoteFleetBadge'),

    btnSessionMenu: document.getElementById('btnSessionMenu'),
    sessionDropdown: document.getElementById('sessionDropdown'),
    menuNewSameFolder: document.getElementById('menuNewSameFolder'),
    menuNewShellSameFolder: document.getElementById('menuNewShellSameFolder'),
    menuPeekConversation: document.getElementById('menuPeekConversation'),
    menuFleetPane: document.getElementById('menuFleetPane'),
    menuSettings: document.getElementById('menuSettings'),
    menuFitPty: document.getElementById('menuFitPty'),
    menuRename: document.getElementById('menuRename'),
    menuInterrupt: document.getElementById('menuInterrupt'),
    menuCtrlC: document.getElementById('menuCtrlC'),
    menuKill: document.getElementById('menuKill'),
    menuLogout: document.getElementById('menuLogout'),
    remoteContextMenu: document.getElementById('remoteContextMenu'),
    remoteFleetBackdrop: document.getElementById('remoteFleetBackdrop'),
    remoteFleetPane: document.getElementById('remoteFleetPane'),

    feedView: document.getElementById('feedView'),
    feedScroll: document.getElementById('feedScroll'),
    btnQuickInterrupt: document.getElementById('btnQuickInterrupt'),
    btnComposerInterrupt: document.getElementById('btnComposerInterrupt'),
    feedComposerForm: document.getElementById('feedComposerForm'),
    feedComposerInput: document.getElementById('feedComposerInput'),

    termView: document.getElementById('termView'),
    extMirrorBox: document.getElementById('extMirrorBox'),
    extMirrorImg: document.getElementById('extMirrorImg'),
    extMirrorPlaceholder: document.getElementById('extMirrorPlaceholder'),
    xtermMount: document.getElementById('xtermMount'),
    termQuickLineForm: document.getElementById('termQuickLineForm'),
    termQuickLineInput: document.getElementById('termQuickLineInput'),
    btnToggleLineInput: document.getElementById('btnToggleLineInput'),
    modCtrlBtn: document.getElementById('modCtrlBtn'),
    modAltBtn: document.getElementById('modAltBtn'),

    newTermModal: document.getElementById('newTermModal'),
    btnCloseNewModal: document.getElementById('btnCloseNewModal'),
    btnCancelNewModal: document.getElementById('btnCancelNewModal'),
    newTermForm: document.getElementById('newTermForm'),
    modalPresetsGrid: document.getElementById('modalPresetsGrid'),
    newTermCmd: document.getElementById('newTermCmd'),
    newTermCwd: document.getElementById('newTermCwd'),
    newTermTitle: document.getElementById('newTermTitle'),
  };

  // ================= HELPERS =================

  function shortenPath(p) {
    if (!p) return '~';
    if (state.homeDir && p === state.homeDir) return '~';
    if (state.homeDir && p.startsWith(state.homeDir + '/')) {
      return '~' + p.slice(state.homeDir.length);
    }
    return p;
  }

  function folderBaseName(p) {
    if (!p || p === '/' || p === state.homeDir) return '~';
    const parts = p.replace(/\/+$/, '').split('/');
    return parts[parts.length - 1] || p;
  }

  function getRoleIcon(rec) {
    const cat = (rec.summary && rec.summary.category) || 'shell';
    if (rec.summary && rec.summary.cliBrand === 'antigravity') return '✦';
    if (rec.summary && rec.summary.cliBrand === 'codex') return '◈';
    if (rec.summary && rec.summary.cliBrand === 'claude') return '✳';
    return ROLE_ICONS[cat] || '🐚';
  }

  function getBaseAutoTitle(rec) {
    const s = (rec && rec.summary) || {};
    if (s.sessionTitle) return s.sessionTitle;
    const dir = folderBaseName(s.cwd);
    if (s.cliShort) return `${s.cliShort} · ${dir}`;
    if (!s.isAtShellPrompt && s.fgCommand && s.fgCommand !== 'bash' && s.fgCommand !== 'zsh') {
      const cmd = s.fgCommand.split(/\s+/)[0];
      return `${cmd} · ${dir}`;
    }
    return dir || 'Terminal';
  }

  function getDisplayTitle(rec) {
    if (rec && rec.customTitle && rec.customTitle.trim()) return rec.customTitle.trim();
    const base = getBaseAutoTitle(rec);
    if (
      window.ClimatesSessionMeta &&
      typeof window.ClimatesSessionMeta.computeAutoTitleOrdinal === 'function'
    ) {
      const ordered = Array.from(state.sessions.values());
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

  function stripAnsiPlain(raw) {
    if (!raw) return '';
    return raw.replace(ANSI_STRIP_RE, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  }

  async function apiFetch(urlPath, opts = {}) {
    const res = await fetch(urlPath, {
      method: opts.method || 'GET',
      headers: {
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.headers || {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      showAuthGate();
      throw new Error(data.error || 'Authentication required');
    }
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  function sendWs(payload) {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  function loadSavedRemoteSettings() {
    let raw = {};
    try {
      const stored = localStorage.getItem('climates_remote_settings');
      if (stored) {
        raw = JSON.parse(stored) || {};
      } else {
        // Migrate legacy keys on first load
        const legacyTheme = localStorage.getItem('climates_remote_theme');
        if (legacyTheme === 'light' || legacyTheme === 'dark') {
          raw.themeMode = legacyTheme;
        }
        if (localStorage.getItem('climates_fit_pty') === 'false') {
          raw.fitRemotePty = false;
        }
      }
      if (
        !('showToolsByDefault' in raw) &&
        window.ClimatesRichTranscript &&
        typeof window.ClimatesRichTranscript.getShowToolsPref === 'function'
      ) {
        raw.showToolsByDefault = window.ClimatesRichTranscript.getShowToolsPref();
      }
    } catch {
      raw = {};
    }
    return window.ClimatesSettings
      ? window.ClimatesSettings.sanitizeSettings(raw, 'remote')
      : {
          themeMode: state.theme || 'dark',
          fitRemotePty: state.fitPtyToScreen,
          agyEnterBehavior: 'instant',
          defaultSessionView: 'feed',
          hapticFeedback: true,
          desktopNotifications: true,
        };
  }

  function applyRemoteSettings(nextSettings, { persist = true } = {}) {
    state.settings = window.ClimatesSettings
      ? window.ClimatesSettings.sanitizeSettings(nextSettings, 'remote')
      : nextSettings;
    state.fitPtyToScreen = state.settings.fitRemotePty !== false;

    if (persist) {
      try {
        localStorage.setItem('climates_remote_settings', JSON.stringify(state.settings));
        localStorage.setItem('climates_fit_pty', String(state.fitPtyToScreen));
      } catch {
        // ignore storage quota errors
      }
    }

    if (window.ClimatesSettings) {
      state.resolvedAppearance = window.ClimatesSettings.applySettingsToDocument(state.settings, {
        platform: 'remote',
      });
      state.theme = state.resolvedAppearance.effectiveMode;
      localStorage.setItem('climates_remote_theme', state.theme);
    } else {
      state.theme = state.settings.themeMode === 'light' ? 'light' : 'dark';
      document.documentElement.dataset.theme = state.theme;
    }

    if (dom.btnThemeToggle) {
      const tm = state.settings.themeMode || 'system';
      dom.btnThemeToggle.textContent = tm === 'light' ? '☀' : tm === 'dark' ? '☾' : '◐';
    }

    if (state.xterm) {
      const resolvedTheme =
        (state.resolvedAppearance && state.resolvedAppearance.xtermTheme) ||
        (state.theme === 'light' ? XTERM_LIGHT : XTERM_DARK);
      const xOpts = (state.resolvedAppearance && state.resolvedAppearance.xtermOptions) || {};
      let needsFit = false;
      state.xterm.options.theme = resolvedTheme;
      if (xOpts.fontFamily && state.xterm.options.fontFamily !== xOpts.fontFamily) {
        state.xterm.options.fontFamily = xOpts.fontFamily;
        needsFit = true;
      }
      if (xOpts.fontSize && state.xterm.options.fontSize !== xOpts.fontSize) {
        state.xterm.options.fontSize = xOpts.fontSize;
        needsFit = true;
      }
      if (typeof xOpts.cursorBlink === 'boolean') {
        state.xterm.options.cursorBlink = xOpts.cursorBlink;
      }
      if (xOpts.cursorStyle) {
        state.xterm.options.cursorStyle = xOpts.cursorStyle;
      }
      if (xOpts.scrollback) {
        state.xterm.options.scrollback = xOpts.scrollback;
      }
      if (needsFit || state.fitPtyToScreen) {
        requestAnimationFrame(() => fitXtermIfNeeded());
      }
    }
  }

  function applyTheme(nextTheme) {
    const cur = state.settings || loadSavedRemoteSettings();
    applyRemoteSettings({ ...cur, themeMode: nextTheme }, { persist: true });
  }

  function setMobileView(view) {
    state.mobileView = view;
    dom.remoteApp.dataset.mobileView = view;
    if (view === 'session') {
      requestAnimationFrame(() => fitXtermIfNeeded());
    }
  }

  // ================= XTERM.JS ENGINE =================

  function ensureXtermInstance() {
    if (state.xterm) return;
    const xOpts = (state.resolvedAppearance && state.resolvedAppearance.xtermOptions) || {};
    const resolvedTheme =
      (state.resolvedAppearance && state.resolvedAppearance.xtermTheme) ||
      (state.theme === 'light' ? XTERM_LIGHT : XTERM_DARK);
    const xterm = new window.Terminal({
      cursorBlink: xOpts.cursorBlink !== false,
      cursorStyle: xOpts.cursorStyle || 'block',
      fontSize: xOpts.fontSize || (window.innerWidth < 600 ? 12.5 : 13.5),
      fontFamily:
        xOpts.fontFamily || "'JetBrains Mono', 'DejaVu Sans Mono', 'Ubuntu Mono', monospace",
      scrollback: xOpts.scrollback || 5000,
      convertEol: false,
      theme: resolvedTheme,
      allowProposedApi: true,
    });

    const fitAddon = new window.FitAddon.FitAddon();
    xterm.loadAddon(fitAddon);

    if (window.WebLinksAddon) {
      xterm.loadAddon(
        new window.WebLinksAddon.WebLinksAddon((_ev, uri) => {
          window.open(uri, '_blank', 'noopener,noreferrer');
        })
      );
    }

    if (xterm.parser && typeof xterm.parser.registerOscHandler === 'function') {
      xterm.parser.registerOscHandler(777, () => true);
    }

    xterm.open(dom.xtermMount);

    xterm.onData((raw) => {
      if (!state.selectedId) return;
      const rec = state.sessions.get(state.selectedId);
      if (!rec || rec.isExternal) return;

      let out = raw;
      if (state.ctrlArmed && out.length === 1) {
        const code = out.toLowerCase().charCodeAt(0);
        if (code >= 97 && code <= 122) {
          out = String.fromCharCode(code - 96);
        }
        setModifiers(false, state.altArmed);
      }
      if (state.altArmed) {
        out = `\x1b${out}`;
        setModifiers(state.ctrlArmed, false);
      }

      sendInputToSession(rec, { rawPtyData: out });
    });

    xterm.onResize(({ cols, rows }) => {
      if (!state.fitPtyToScreen || !state.selectedId) return;
      const rec = state.sessions.get(state.selectedId);
      if (rec && !rec.isExternal) {
        sendWs({ type: 'pty:resize', id: rec.id, cols, rows });
      }
    });

    state.xterm = xterm;
    state.fitAddon = fitAddon;

    let resizeDebounce = null;
    const ro = new ResizeObserver(() => {
      if (resizeDebounce) clearTimeout(resizeDebounce);
      resizeDebounce = setTimeout(() => {
        resizeDebounce = null;
        fitXtermIfNeeded();
      }, 75);
    });
    ro.observe(dom.xtermMount);
  }

  function fitXtermIfNeeded() {
    if (!state.xterm || !state.fitAddon) return;
    if (dom.termView.classList.contains('hidden')) return;
    if (window.innerWidth < 820 && state.mobileView !== 'session') return;
    try {
      state.fitAddon.fit();
      if (state.fitPtyToScreen && state.selectedId) {
        const rec = state.sessions.get(state.selectedId);
        if (rec && !rec.isExternal && state.xterm.cols && state.xterm.rows) {
          sendWs({
            type: 'pty:resize',
            id: rec.id,
            cols: state.xterm.cols,
            rows: state.xterm.rows,
          });
        }
      }
    } catch {
      // ignore layout transition races
    }
  }

  function setModifiers(ctrl, alt) {
    state.ctrlArmed = Boolean(ctrl);
    state.altArmed = Boolean(alt);
    dom.modCtrlBtn.classList.toggle('active', state.ctrlArmed);
    dom.modAltBtn.classList.toggle('active', state.altArmed);
  }

  // ================= STATE & SORTING =================

  function statusPriority(rec) {
    const s = (rec.summary && rec.summary.status) || 'idle';
    if (rec.summary && rec.summary.needsAttention) {
      if (s === 'error') return 0;
      return 1;
    }
    if (s === 'running') return 2;
    return 3;
  }

  function getSortedSessions() {
    const list = Array.from(state.sessions.values());
    list.sort((a, b) => {
      const pa = statusPriority(a);
      const pb = statusPriority(b);
      if (pa !== pb) return pa - pb;
      if (a.isExternal !== b.isExternal) return a.isExternal ? 1 : -1;
      return String(a.id).localeCompare(String(b.id), undefined, { numeric: true });
    });
    return list;
  }

  function getAttentionList() {
    return getSortedSessions().filter((r) => r.summary && r.summary.needsAttention);
  }

  function getEffectiveViewMode(rec) {
    if (!rec) return 'feed';
    const saved = state.viewModeBySession.get(rec.id);
    return saved || 'feed';
  }

  function upsertNativeDescriptor(desc) {
    if (!desc || !desc.id) return;
    const prev = state.sessions.get(desc.id);
    const nextSummary =
      desc.summary || (prev && prev.summary) || { id: desc.id, status: 'idle', statusReason: 'Idle' };
    const keepFull =
      prev &&
      prev.fullHistoryFeed &&
      prev.fullHistoryStepCursor === (nextSummary.stepCursor || 0);
    state.sessions.set(desc.id, {
      id: desc.id,
      isExternal: false,
      customTitle: desc.customTitle || desc.title || '',
      color: desc.color || 'system',
      note: desc.note || '',
      summary: nextSummary,
      fullHistoryFeed: keepFull ? prev.fullHistoryFeed : null,
      fullHistoryArtifacts: keepFull ? prev.fullHistoryArtifacts : null,
      fullHistoryStepCursor: keepFull ? prev.fullHistoryStepCursor : 0,
      loadingFullHistory: prev ? Boolean(prev.loadingFullHistory) : false,
      pendingMessages: prev && Array.isArray(prev.pendingMessages) ? prev.pendingMessages : [],
      localSentPrompts: prev && Array.isArray(prev.localSentPrompts) ? prev.localSentPrompts : [],
      optimisticWorkingUntil: prev ? prev.optimisticWorkingUntil || 0 : 0,
      optimisticBaseStep: prev ? prev.optimisticBaseStep || 0 : 0,
      optimisticWorkingTimer: prev ? prev.optimisticWorkingTimer || null : null,
      pendingReconcileTimer: prev ? prev.pendingReconcileTimer || null : null,
      scrollbackText: prev ? prev.scrollbackText : '',
      scrollbackLoaded: prev ? prev.scrollbackLoaded : false,
    });
  }

  function upsertExternalDescriptor(ext) {
    if (!ext || !ext.id) return;
    const prev = state.sessions.get(ext.id);
    const keepFull =
      prev &&
      prev.fullHistoryFeed &&
      prev.fullHistoryStepCursor === (ext.stepCursor || 0);
    state.sessions.set(ext.id, {
      id: ext.id,
      isExternal: true,
      customTitle: ext.customTitle || '',
      color: ext.color || 'system',
      note: ext.note || '',
      summary: ext,
      fullHistoryFeed: keepFull ? prev.fullHistoryFeed : null,
      fullHistoryArtifacts: keepFull ? prev.fullHistoryArtifacts : null,
      fullHistoryStepCursor: keepFull ? prev.fullHistoryStepCursor : 0,
      loadingFullHistory: prev ? Boolean(prev.loadingFullHistory) : false,
      pendingMessages: prev && Array.isArray(prev.pendingMessages) ? prev.pendingMessages : [],
      localSentPrompts: prev && Array.isArray(prev.localSentPrompts) ? prev.localSentPrompts : [],
      optimisticWorkingUntil: prev ? prev.optimisticWorkingUntil || 0 : 0,
      optimisticBaseStep: prev ? prev.optimisticBaseStep || 0 : 0,
      optimisticWorkingTimer: prev ? prev.optimisticWorkingTimer || null : null,
      pendingReconcileTimer: prev ? prev.pendingReconcileTimer || null : null,
      lastFrameUrl: prev ? prev.lastFrameUrl || '' : '',
      scrollbackText: '',
      scrollbackLoaded: true,
    });
  }

  // ================= RENDERING =================

  function renderRoster() {
    const all = getSortedSessions();
    const attention = all.filter((r) => r.summary && r.summary.needsAttention);
    const running = all.filter((r) => r.summary && r.summary.status === 'running');

    dom.countAll.textContent = String(all.length);
    dom.countAction.textContent = String(attention.length);
    dom.countRunning.textContent = String(running.length);

    dom.rosterAttentionBar.classList.toggle('hidden', attention.length === 0);
    if (attention.length > 0) {
      dom.rosterAttentionText.textContent = `⚡ ${attention.length} CLI${
        attention.length === 1 ? ' needs' : 's need'
      } action`;
    }

    // Update mobile header badges for other sessions needing attention
    const otherAttention = attention.filter((r) => r.id !== state.selectedId);
    dom.backActionCount.textContent = String(otherAttention.length);
    dom.backActionCount.classList.toggle('hidden', otherAttention.length === 0);
    dom.btnNextAttentionTop.classList.toggle('hidden', otherAttention.length === 0);

    const q = state.search.trim().toLowerCase();
    const filtered = all.filter((rec) => {
      if (state.filter === 'action' && !(rec.summary && rec.summary.needsAttention)) return false;
      if (state.filter === 'running' && rec.summary.status !== 'running') return false;
      if (!q) return true;
      const hay = [
        getDisplayTitle(rec),
        rec.summary.cwd,
        rec.summary.fgCommand,
        rec.summary.cliLabel,
        rec.summary.statusReason,
        rec.summary.lastLine,
        rec.note,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });

    dom.rosterList.innerHTML = '';

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.style.padding = '24px 12px';
      empty.style.textAlign = 'center';
      empty.style.color = 'var(--text-muted)';
      empty.textContent = all.length === 0 ? 'No active CLIs yet. Tap "+ New" to launch one.' : 'No matching CLIs.';
      dom.rosterList.appendChild(empty);
      refreshRemoteFleetUi(false);
      return;
    }

    const pinnedAction = state.filter === 'all' && !q ? filtered.filter((r) => r.summary.needsAttention) : [];
    const rest = state.filter === 'all' && !q ? filtered.filter((r) => !r.summary.needsAttention) : filtered;

    if (pinnedAction.length > 0) {
      const hdr = document.createElement('div');
      hdr.className = 'roster-section-label is-amber';
      hdr.textContent = `⚡ NEEDS ACTION (${pinnedAction.length})`;
      dom.rosterList.appendChild(hdr);
      for (const rec of pinnedAction) {
        dom.rosterList.appendChild(buildCliCard(rec));
      }
    }

    if (rest.length > 0) {
      if (pinnedAction.length > 0) {
        const hdr = document.createElement('div');
        hdr.className = 'roster-section-label';
        hdr.style.marginTop = '6px';
        hdr.textContent = `ALL SESSIONS (${rest.length})`;
        dom.rosterList.appendChild(hdr);
      }
      for (const rec of rest) {
        dom.rosterList.appendChild(buildCliCard(rec));
      }
    }
    refreshRemoteFleetUi(false);
  }

  function getRemoteFleetSessionsSnapshot() {
    return getSortedSessions().map((rec) => ({
      id: rec.id,
      title: getDisplayTitle(rec),
      isExternal: Boolean(rec.isExternal),
      summary: rec.summary || {},
    }));
  }

  function setRemoteFleetOpen(nextOpen, tabName = '') {
    state.fleetOpen = Boolean(nextOpen);
    localStorage.setItem('climates_remote_fleet_open', String(state.fleetOpen));
    syncRemoteFleetVisibility();
    if (tabName && state.fleetOpen && state.fleetPaneCtrl) {
      state.fleetPaneCtrl.openTab(tabName);
    }
    setTimeout(fitXtermIfNeeded, 45);
  }

  function syncRemoteFleetVisibility() {
    if (!dom.remoteFleetPane) return;
    dom.remoteFleetPane.classList.toggle('hidden', !state.fleetOpen);
    if (dom.remoteFleetBackdrop) {
      dom.remoteFleetBackdrop.classList.toggle('hidden', !state.fleetOpen);
    }
    if (dom.btnRemoteFleet) {
      dom.btnRemoteFleet.classList.toggle('is-active', Boolean(state.fleetOpen));
    }
    if (dom.btnRosterFleet) {
      dom.btnRosterFleet.classList.toggle('is-active', Boolean(state.fleetOpen));
    }
    if (state.fleetOpen && state.fleetPaneCtrl) {
      state.fleetPaneCtrl.refresh(true);
    }
  }

  function refreshRemoteFleetUi(force = false) {
    if (!window.ClimatesFleetPane) return;
    const totals = window.ClimatesFleetPane.computeWorkspaceFleetTotals(
      getRemoteFleetSessionsSnapshot()
    );
    const badgeNum = totals.activeBadgeCount || totals.totalSubagents || 0;
    if (dom.remoteFleetBadge) {
      if (badgeNum > 0) {
        dom.remoteFleetBadge.textContent = String(badgeNum);
        dom.remoteFleetBadge.classList.remove('hidden');
        dom.remoteFleetBadge.classList.toggle(
          'badge-amber',
          totals.activeSubagents > 0 || totals.runningTasks > 0
        );
      } else {
        dom.remoteFleetBadge.classList.add('hidden');
      }
    }
    if (state.fleetPaneCtrl && state.fleetOpen) {
      state.fleetPaneCtrl.refresh(force);
    }
  }

  function openRemoteConversationReaderForRecord(rec) {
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
      setRemoteFleetOpen(true, 'conversations');
    }
  }

  function buildCliCard(rec) {
    const s = rec.summary || {};
    const card = document.createElement('div');
    card.className = [
      'cli-card',
      state.selectedId === rec.id ? 'is-selected' : '',
      s.needsAttention ? 'needs-attention' : '',
      s.status === 'error' ? 'is-error' : '',
    ]
      .filter(Boolean)
      .join(' ');

    const top = document.createElement('div');
    top.className = 'card-row-top';

    const nameWrap = document.createElement('div');
    nameWrap.className = 'card-name-wrap';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'card-name-text';
    nameSpan.textContent = `${getRoleIcon(rec)} ${getDisplayTitle(rec)}`;
    nameWrap.appendChild(nameSpan);

    const statusWrap = document.createElement('div');
    statusWrap.className = 'card-status-wrap';

    const pill = document.createElement('span');
    pill.className = `status-pill status-${s.status || 'idle'}`;
    const dot =
      s.status === 'needs_action'
        ? '⚡'
        : s.status === 'error'
          ? '✕'
          : s.status === 'completed'
            ? '✓'
            : s.status === 'running'
              ? '●'
              : '○';
    pill.textContent = `${dot} ${s.statusReason || 'Idle'}`;
    statusWrap.appendChild(pill);

    if (s.needsAttention) {
      const ackBtn = document.createElement('button');
      ackBtn.type = 'button';
      ackBtn.className = 'ack-pill-btn';
      ackBtn.textContent = '✓';
      ackBtn.title = 'Dismiss alert';
      ackBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        acknowledgeSession(rec.id);
      });
      statusWrap.appendChild(ackBtn);
    }

    top.append(nameWrap, statusWrap);

    const meta = document.createElement('div');
    meta.className = 'card-meta-row';

    if (s.cliShort) {
      const brand = document.createElement('span');
      brand.className = 'brand-pill';
      const ctxPart = typeof s.contextPct === 'number' ? ` · ${s.contextPct}%` : '';
      brand.textContent = `${s.cliShort}${s.modelShort ? ' · ' + s.modelShort : ''}${ctxPart}`;
      meta.appendChild(brand);
    }

    if (rec.isExternal) {
      const osTag = document.createElement('span');
      osTag.className = 'os-pill';
      osTag.textContent = 'OS';
      meta.appendChild(osTag);
    }

    if (Array.isArray(s.artifacts) && s.artifacts.length > 0) {
      const artTag = document.createElement('span');
      artTag.className = 'os-pill';
      artTag.textContent = `📎 ${s.artifacts.length}`;
      artTag.title = `${s.artifacts.length} artifact(s) / picture(s)`;
      meta.appendChild(artTag);
    }

    const flCounts = s.fleet && s.fleet.counts;
    if (flCounts && (flCounts.subagentsTotal > 0 || flCounts.tasksRunning > 0)) {
      const fpTag = document.createElement('button');
      fpTag.type = 'button';
      fpTag.className = 'remote-fleet-pill';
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
      fpTag.textContent = parts.join(' ');
      fpTag.title = 'Open Agent Fleet & Subagents';
      fpTag.addEventListener('click', (ev) => {
        ev.stopPropagation();
        selectSession(rec.id, { switchMobileToSession: true });
        setRemoteFleetOpen(true, 'fleet');
      });
      meta.appendChild(fpTag);
    }

    const dirSpan = document.createElement('span');
    dirSpan.className = 'card-dir-text';
    dirSpan.textContent = shortenPath(s.cwd);
    meta.appendChild(dirSpan);

    card.append(top, meta);

    if (s.lastLine) {
      const prev = document.createElement('div');
      prev.className = 'card-preview-line';
      prev.textContent = s.lastLine;
      card.appendChild(prev);
    }

    card.addEventListener('click', () => {
      selectSession(rec.id, { switchMobileToSession: true });
    });

    card.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openRemoteSessionContextMenu(rec, e.clientX, e.clientY);
    });

    return card;
  }

  function renderPresets() {
    dom.presetsStrip.innerHTML = '';
    dom.modalPresetsGrid.innerHTML = '';

    for (const p of state.presets) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'preset-chip';
      chip.textContent = `${p.icon || '▶'} ${p.name}`;
      chip.addEventListener('click', () => {
        launchFromPreset(p);
      });
      dom.presetsStrip.appendChild(chip);

      const modalChip = chip.cloneNode(true);
      modalChip.addEventListener('click', () => {
        dom.newTermCmd.value = p.command || '';
        if (p.cwd) dom.newTermCwd.value = p.cwd;
        dom.newTermTitle.value = p.name || '';
      });
      dom.modalPresetsGrid.appendChild(modalChip);
    }
  }

  function formatCompactTokens(num) {
    const n = Number(num);
    if (!Number.isFinite(n) || n <= 0) return '';
    if (n >= 1e9) return `${(n / 1e9).toFixed(1).replace(/\.0$/, '')}B`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
    if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
    return String(Math.round(n));
  }

  function showRemoteQuotaToast(alert) {
    if (!alert || (!alert.title && !alert.body)) return;
    let stack = document.getElementById('remoteQuotaToastStack');
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'remoteQuotaToastStack';
      stack.className = 'remote-quota-toast-stack';
      document.body.appendChild(stack);
    }

    const toast = document.createElement('div');
    toast.className = `remote-quota-toast kind-${alert.kind || 'info'}`;

    const icon = document.createElement('span');
    icon.className = 'remote-quota-toast-icon';
    icon.textContent = alert.kind === 'limit_reset' ? '✦' : '⏳';

    const col = document.createElement('div');
    col.className = 'remote-quota-toast-col';
    const t = document.createElement('div');
    t.className = 'remote-quota-toast-title';
    t.textContent = alert.title || 'Token Quota Alert';
    const b = document.createElement('div');
    b.className = 'remote-quota-toast-body';
    b.textContent = alert.body || '';
    col.append(t, b);

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'remote-quota-toast-close';
    close.textContent = '×';
    close.addEventListener('click', () => toast.remove());

    toast.append(icon, col, close);
    stack.appendChild(toast);
    setTimeout(() => {
      if (toast.isConnected) toast.remove();
    }, 11000);
  }

  function renderQuota() {
    const q = state.quota;
    const g5 = q && q.buckets ? q.buckets.gemini5h : null;
    const gw = q && q.buckets ? q.buckets.geminiWeekly : null;
    if (!g5 || !gw) {
      dom.quotaStrip.classList.add('hidden');
      return;
    }
    dom.quotaStrip.classList.remove('hidden');
    dom.quotaTierLabel.textContent = `✦ ${q.planTier || 'Quota'}`;

    const estTok =
      g5.estRemainingTotalTokens != null
        ? formatCompactTokens(g5.estRemainingTotalTokens)
        : gw.estRemainingTotalTokens != null
          ? formatCompactTokens(gw.estRemainingTotalTokens)
          : '';
    if (dom.quotaTokEst) {
      if (estTok) {
        dom.quotaTokEst.textContent = `~${estTok} tok left`;
        dom.quotaTokEst.classList.remove('hidden');
      } else {
        dom.quotaTokEst.classList.add('hidden');
      }
    }

    const applyBar = (fillEl, valEl, bucket) => {
      const pct = Math.max(0, Math.min(100, Number(bucket.remainingPct) || 0));
      if (valEl) valEl.textContent = `${bucket.remainingPct}%`;
      if (fillEl) {
        fillEl.style.width = `${pct}%`;
        fillEl.classList.toggle('is-warn', pct <= 25 && pct > 10);
        fillEl.classList.toggle('is-err', pct <= 10);
      }
    };

    applyBar(dom.quota5hFill, dom.quota5hVal, g5);
    applyBar(dom.quotaWkFill, dom.quotaWkVal, gw);
  }

  function syncWatchedExternalWindow(targetExtId) {
    if (state.watchedExtId === targetExtId) return;
    state.watchedExtId = targetExtId || null;
    sendWs({ type: 'external:watch', id: state.watchedExtId });
  }

  function renderSelectedSession() {
    const rec = state.selectedId ? state.sessions.get(state.selectedId) : null;
    if (!rec) {
      syncWatchedExternalWindow(null);
      dom.emptySessionState.classList.remove('hidden');
      dom.activeSessionWrap.classList.add('hidden');
      return;
    }

    dom.emptySessionState.classList.add('hidden');
    dom.activeSessionWrap.classList.remove('hidden');

    const s = rec.summary || {};
    dom.sessionTitleText.textContent = `${getRoleIcon(rec)} ${getDisplayTitle(rec)}`;
    dom.sessionExtBadge.classList.toggle('hidden', !rec.isExternal);

    if (s.cliShort) {
      dom.sessionBrandBadge.classList.remove('hidden');
      const canPickModel = Boolean(
        s.cliBrand === 'antigravity' || s.cliBrand === 'claude' || s.cliBrand === 'codex'
      );
      dom.sessionBrandBadge.classList.toggle('is-clickable', canPickModel);
      dom.sessionBrandBadge.title = canPickModel
        ? `${s.cliLabel || s.cliShort}${s.modelName ? ' · ' + s.modelName : ''} — Tap to switch model or effort`
        : s.modelName || s.cliLabel || s.cliShort;
      const ctxPart = typeof s.contextPct === 'number' ? ` · ${s.contextPct}%` : '';
      dom.sessionBrandBadge.textContent = `${s.cliShort}${s.modelShort ? ' ' + s.modelShort : ''}${ctxPart}`;
    } else {
      dom.sessionBrandBadge.classList.add('hidden');
      dom.sessionBrandBadge.classList.remove('is-clickable');
    }

    const cmdPart = !s.isAtShellPrompt && s.fgCommand ? `${s.fgCommand} · ` : '';
    dom.sessionSubMeta.textContent = `${cmdPart}${shortenPath(s.cwd)}`;

    const dot =
      s.status === 'needs_action'
        ? '⚡'
        : s.status === 'error'
          ? '✕'
          : s.status === 'completed'
            ? '✓'
            : s.status === 'running'
              ? '●'
              : '○';
    dom.sessionStatusChip.className = `status-pill status-${s.status || 'idle'}`;
    dom.sessionStatusChip.textContent = `${dot} ${s.statusReason || 'Idle'}`;
    dom.btnAckCurrent.classList.toggle('hidden', !s.needsAttention);
    syncRemoteInterruptButtons(rec);

    dom.menuFitPty.classList.toggle('hidden', rec.isExternal);
    dom.menuKill.classList.remove('hidden');
    dom.menuKill.textContent = rec.isExternal ? '✕ Close OS Session' : '✕ Terminate Session';
    if (dom.menuNewSameFolder) {
      const cliSpec =
        window.ClimatesSessionMeta &&
        typeof window.ClimatesSessionMeta.detectCliSpecForRecord === 'function'
          ? window.ClimatesSessionMeta.detectCliSpecForRecord(rec)
          : { label: 'Session', brand: '' };
      const dir = folderBaseName(s.cwd);
      dom.menuNewSameFolder.textContent = `＋ New ${cliSpec.label} in ${dir}`;
      if (dom.menuNewShellSameFolder) {
        dom.menuNewShellSameFolder.classList.toggle('hidden', !cliSpec.brand);
      }
    }
    dom.menuFitPty.textContent = `⇄ Fit PTY to My Screen: ${state.fitPtyToScreen ? 'ON' : 'OFF'}`;
    dom.tabViewTerm.textContent = rec.isExternal ? '📺 Terminal' : '🖥 PTY';
    dom.modCtrlBtn.classList.toggle('hidden', rec.isExternal);
    dom.modAltBtn.classList.toggle('hidden', rec.isExternal);

    if (state.studioCtrl) {
      state.studioCtrl.syncSessionButtons();
    }

    const mode = getEffectiveViewMode(rec);
    const isAgy = Boolean(s.cliBrand === 'antigravity' || s.fgCommand === 'agy');
    const useInstantAgy = !state.settings || state.settings.agyEnterBehavior !== 'return';
    if (dom.feedComposerInput) {
      const isCompactViewport = typeof window !== 'undefined' && window.innerWidth <= 820;
      dom.feedComposerInput.placeholder = isCompactViewport
        ? isAgy && useInstantAgy
          ? 'Send prompt or /command… (Enter = Alt+M)'
          : 'Send prompt or /command…'
        : isAgy && useInstantAgy
          ? 'Send prompt or /command… (Enter = Alt+M · 📎 attach · ↑/↓ history)'
          : 'Send prompt or /command… (Enter sends · 📎 attach · ↑/↓ history)';
      if (!dom.feedComposerInput.value) {
        dom.feedComposerInput.style.height = '';
      }
    }
    const sendBtn =
      dom.feedComposerForm && dom.feedComposerForm.querySelector('.composer-send-btn');
    if (sendBtn) {
      sendBtn.textContent = isAgy && useInstantAgy ? 'Send ⚡' : 'Send ↵';
      sendBtn.title =
        isAgy && useInstantAgy
          ? 'Instant Send via Alt+M (Enter) · Ctrl+Enter queues'
          : 'Send (Enter)';
    }
    dom.tabViewFeed.classList.toggle('active', mode === 'feed');
    dom.tabViewTerm.classList.toggle('active', mode === 'term');

    if (mode === 'feed') {
      syncWatchedExternalWindow(null);
      dom.feedView.classList.remove('hidden');
      dom.termView.classList.add('hidden');
      renderFeedContent(rec);
    } else {
      dom.feedView.classList.add('hidden');
      dom.termView.classList.remove('hidden');
      if (rec.isExternal) {
        dom.xtermMount.classList.add('hidden');
        dom.extMirrorBox.classList.remove('hidden');
        dom.termQuickLineForm.classList.remove('hidden');
        dom.btnToggleLineInput.classList.add('active');
        dom.termQuickLineInput.placeholder = 'Type or voice-dictate command for OS window…';
        if (rec.lastFrameUrl) {
          dom.extMirrorImg.src = rec.lastFrameUrl;
          dom.extMirrorImg.classList.remove('hidden');
          dom.extMirrorPlaceholder.classList.add('hidden');
        } else {
          dom.extMirrorImg.classList.add('hidden');
          dom.extMirrorPlaceholder.classList.remove('hidden');
          dom.extMirrorPlaceholder.textContent = s.xid
            ? 'Streaming live OS terminal window…'
            : 'Headless OS session (no window capture) — use ✦ Studio or type below.';
        }
        syncWatchedExternalWindow(s.xid ? rec.id : null);
      } else {
        syncWatchedExternalWindow(null);
        dom.extMirrorBox.classList.add('hidden');
        dom.xtermMount.classList.remove('hidden');
        dom.termQuickLineInput.placeholder = 'Type or voice-dictate full line, Enter sends to PTY…';
        mountXtermForSession(rec);
      }
    }
  }

  async function loadFullTranscriptForSession(rec) {
    if (!rec || rec.loadingFullHistory) return;
    rec.loadingFullHistory = true;
    dom.feedScroll.dataset.sig = '';
    renderFeedContent(rec);
    try {
      const res = await apiFetch(`/api/v1/sessions/${encodeURIComponent(rec.id)}/transcript`);
      if (res && Array.isArray(res.feed)) {
        rec.fullHistoryFeed = res.feed;
        rec.fullHistoryArtifacts = Array.isArray(res.artifacts) ? res.artifacts : null;
        rec.fullHistoryStepCursor = (rec.summary && rec.summary.stepCursor) || 0;
      }
    } catch {
      // ignore transient error
    } finally {
      rec.loadingFullHistory = false;
      dom.feedScroll.dataset.sig = '';
      if (state.selectedId === rec.id) {
        renderFeedContent(rec, { preserveTopAnchor: true });
      }
    }
  }

  function ensureRemotePendingReconcileTimer(rec) {
    if (!rec || rec.pendingReconcileTimer) return;
    rec.pendingReconcileTimer = setInterval(() => {
      const latest = state.sessions.get(rec.id) || rec;
      if (!Array.isArray(latest.pendingMessages) || latest.pendingMessages.length === 0) {
        clearInterval(rec.pendingReconcileTimer);
        rec.pendingReconcileTimer = null;
        latest.pendingReconcileTimer = null;
        return;
      }
      const beforeLen = latest.pendingMessages.length;
      const curFeed =
        latest.fullHistoryFeed || (latest.summary && latest.summary.feed) || [];
      if (
        window.ClimatesRichTranscript &&
        typeof window.ClimatesRichTranscript.reconcilePendingMessages === 'function'
      ) {
        window.ClimatesRichTranscript.reconcilePendingMessages(
          latest.pendingMessages,
          curFeed,
          latest.summary
        );
      }
      if (latest.pendingMessages.length !== beforeLen && state.selectedId === latest.id && dom.feedScroll) {
        dom.feedScroll.dataset.sig = '';
        renderFeedContent(latest);
      }
      if (latest.pendingMessages.length === 0) {
        clearInterval(rec.pendingReconcileTimer);
        rec.pendingReconcileTimer = null;
        latest.pendingReconcileTimer = null;
      }
    }, 900);
  }

  function clearRemoteOptimisticWorking(rec) {
    if (!rec) return;
    if (rec.optimisticWorkingTimer) {
      clearTimeout(rec.optimisticWorkingTimer);
      rec.optimisticWorkingTimer = null;
    }
    rec.optimisticWorkingUntil = 0;
  }

  function resolveRemoteInterruptMeta(rec, { forceSigint = false } = {}) {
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

  function isRemoteRecordWorkingOrRunning(rec) {
    if (!rec || !rec.summary) return false;
    const s = rec.summary;
    const isOpt = Boolean(rec.optimisticWorkingUntil && Date.now() < rec.optimisticWorkingUntil);
    const suppressed = Boolean(
      rec.interruptedUntil &&
        Date.now() < rec.interruptedUntil &&
        !isOpt &&
        (s.stepCursor || 0) <= (rec.interruptedBaseStep || 0)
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
    if (Array.isArray(rec.pendingMessages) && rec.pendingMessages.length > 0) return true;
    if (!rec.isExternal && !s.isAtShellPrompt) return true;
    if (!s.isAtShellPrompt && s.status === 'running') return true;
    return false;
  }

  function syncRemoteInterruptButtons(rec) {
    const activeWork = Boolean(rec && isRemoteRecordWorkingOrRunning(rec));
    const sentFeedback = Boolean(
      rec && rec.interruptFeedbackUntil && Date.now() < rec.interruptFeedbackUntil
    );
    const meta = resolveRemoteInterruptMeta(rec);

    if (dom.btnInterruptTop) {
      dom.btnInterruptTop.classList.toggle('hidden', !rec || (!activeWork && !sentFeedback));
      dom.btnInterruptTop.classList.toggle('is-sent', sentFeedback);
      dom.btnInterruptTop.textContent = sentFeedback ? '✓ Interrupted' : '⏹ Interrupt';
      dom.btnInterruptTop.title = meta.title;
    }
    if (dom.btnComposerInterrupt) {
      dom.btnComposerInterrupt.classList.toggle('is-active-work', Boolean(activeWork && !sentFeedback));
      dom.btnComposerInterrupt.classList.toggle('is-sent', sentFeedback);
      dom.btnComposerInterrupt.textContent = sentFeedback ? '✓ Interrupted' : '⏹ Interrupt';
      dom.btnComposerInterrupt.title = meta.title;
    }
    if (dom.btnQuickInterrupt) {
      dom.btnQuickInterrupt.classList.toggle('is-active-work', Boolean(activeWork && !sentFeedback));
      dom.btnQuickInterrupt.classList.toggle('is-sent', sentFeedback);
      dom.btnQuickInterrupt.textContent = sentFeedback ? '✓ Interrupted' : '⏹ Interrupt';
      dom.btnQuickInterrupt.title = meta.title;
    }
    if (dom.menuInterrupt) {
      dom.menuInterrupt.textContent = `⏹ Interrupt Active Work (${meta.keyLabel})`;
    }
  }

  async function interruptRemoteSession(rec, { forceSigint = false } = {}) {
    if (!rec) return;
    const action = resolveRemoteInterruptMeta(rec, { forceSigint });
    clearRemoteOptimisticWorking(rec);
    rec.interruptedBaseStep = (rec.summary && rec.summary.stepCursor) || 0;
    rec.interruptedUntil = Date.now() + 2500;
    rec.interruptFeedbackUntil = Date.now() + 900;
    if (action.key === 'ctrl+c' && Array.isArray(rec.pendingMessages)) {
      rec.pendingMessages.length = 0;
    }

    syncRemoteInterruptButtons(rec);
    if (state.selectedId === rec.id && dom.feedScroll) {
      dom.feedScroll.dataset.sig = '';
      renderFeedContent(rec);
    }

    if (rec.isExternal) {
      await sendInputToSession(rec, { key: action.key, repeatCount: 1 });
    } else if (action.signal) {
      if (!sendWs({ type: 'pty:signal', id: rec.id, signal: action.signal })) {
        await apiFetch(`/api/v1/terminals/${encodeURIComponent(rec.id)}/signal`, {
          method: 'POST',
          body: { signal: action.signal },
        });
      }
    } else {
      await sendInputToSession(rec, { rawPtyData: action.ptyData });
    }

    setTimeout(() => pollRemoteStateSnapshot(), 320);
    setTimeout(() => {
      if (state.selectedId === rec.id) syncRemoteInterruptButtons(rec);
    }, 930);
    setTimeout(() => {
      if (state.selectedId === rec.id) {
        syncRemoteInterruptButtons(rec);
        if (dom.feedScroll) {
          dom.feedScroll.dataset.sig = '';
          renderFeedContent(rec);
        }
      }
    }, 2550);
  }

  function armRemoteOptimisticWorking(rec, durationMs = 4200) {
    if (!rec) return;
    clearRemoteOptimisticWorking(rec);
    rec.interruptedUntil = 0;
    rec.interruptFeedbackUntil = 0;
    rec.optimisticWorkingUntil = Date.now() + durationMs;
    rec.optimisticBaseStep = (rec.summary && rec.summary.stepCursor) || 0;
    rec.optimisticWorkingTimer = setTimeout(() => {
      rec.optimisticWorkingTimer = null;
      if (rec.optimisticWorkingUntil && Date.now() >= rec.optimisticWorkingUntil) {
        rec.optimisticWorkingUntil = 0;
        if (state.selectedId === rec.id && dom.feedScroll) {
          dom.feedScroll.dataset.sig = '';
          renderFeedContent(rec);
        }
      }
    }, durationMs + 50);
  }

  function shouldArmRemoteWorking(txt) {
    if (
      window.ClimatesRichTranscript &&
      typeof window.ClimatesRichTranscript.shouldTriggerOptimisticWorking === 'function'
    ) {
      return window.ClimatesRichTranscript.shouldTriggerOptimisticWorking(txt);
    }
    return Boolean(String(txt || '').trim());
  }

  function renderFeedContent(rec, { preserveTopAnchor = false } = {}) {
    const s = rec.summary || {};
    const feedItems = Array.isArray(rec.fullHistoryFeed)
      ? rec.fullHistoryFeed
      : Array.isArray(s.feed)
        ? s.feed
        : [];
    const artifacts = Array.isArray(rec.fullHistoryArtifacts)
      ? rec.fullHistoryArtifacts
      : Array.isArray(s.artifacts)
        ? s.artifacts
        : [];
    const plainTail = !rec.isExternal
      ? stripAnsiPlain(rec.scrollbackText || '').slice(-8000).trim()
      : '';
    if (
      rec.optimisticWorkingUntil &&
      (s.isMidTurn ||
        s.status === 'needs_action' ||
        s.status === 'error' ||
        (s.stepCursor || 0) > (rec.optimisticBaseStep || 0))
    ) {
      clearRemoteOptimisticWorking(rec);
    }
    const isOptimisticWorking = Boolean(
      rec.optimisticWorkingUntil && Date.now() < rec.optimisticWorkingUntil
    );
    const isWorkingRaw =
      window.ClimatesRichTranscript &&
      typeof window.ClimatesRichTranscript.computeIsSessionWorking === 'function'
        ? window.ClimatesRichTranscript.computeIsSessionWorking(s, isOptimisticWorking)
        : Boolean(
            isOptimisticWorking ||
              s.isMidTurn ||
              (!s.cliBrand && s.status === 'running' && s.category !== 'server')
          );

    const interruptSuppressed = Boolean(
      rec.interruptedUntil &&
        Date.now() < rec.interruptedUntil &&
        !isOptimisticWorking &&
        (s.stepCursor || 0) <= (rec.interruptedBaseStep || 0)
    );
    const isWorking = !interruptSuppressed && isWorkingRaw;

    if (state.selectedId === rec.id) {
      syncRemoteInterruptButtons(rec);
    }

    if (
      Array.isArray(rec.pendingMessages) &&
      rec.pendingMessages.length > 0 &&
      window.ClimatesRichTranscript &&
      typeof window.ClimatesRichTranscript.reconcilePendingMessages === 'function'
    ) {
      window.ClimatesRichTranscript.reconcilePendingMessages(
        rec.pendingMessages,
        feedItems,
        s
      );
    }

    const sig = JSON.stringify({
      id: rec.id,
      status: s.status,
      reason: s.statusReason,
      model: s.modelName,
      effort: s.reasoningEffort,
      isWorking,
      lastLine: s.lastLine,
      loadingFull: Boolean(rec.loadingFullHistory),
      isFull: Boolean(rec.fullHistoryFeed),
      feed: feedItems,
      pendingIds: (rec.pendingMessages || []).map((p) => p.id),
      artifacts,
      tailLen: plainTail.length,
      tailEnd: plainTail.slice(-200),
    });
    if (dom.feedScroll.dataset.sig === sig) return;

    const prevScrollHeight = dom.feedScroll.scrollHeight;
    const prevScrollTop = dom.feedScroll.scrollTop;
    const nearBottom =
      !preserveTopAnchor &&
      (prevScrollHeight === 0 ||
        prevScrollHeight - prevScrollTop - dom.feedScroll.clientHeight < 90);
    dom.feedScroll.dataset.sig = sig;

    if (window.ClimatesRichTranscript) {
      window.ClimatesRichTranscript.renderSessionTranscript(dom.feedScroll, {
        sessionId: rec.id,
        summary: s,
        remoteHost: window.location && window.location.hostname ? window.location.hostname : '',
        isWorking,
        onInterrupt: ({ forceSigint = false } = {}) =>
          interruptRemoteSession(rec, { forceSigint }),
        pendingMessages: rec.pendingMessages || [],
        fullFeedOverride: rec.fullHistoryFeed || null,
        artifactsOverride: artifacts,
        loadingFullHistory: rec.loadingFullHistory,
        onRequestFullHistory: () => loadFullTranscriptForSession(rec),
        loadAssetUrl: (sid, filePath) =>
          `/api/v1/sessions/${encodeURIComponent(sid)}/asset?path=${encodeURIComponent(filePath)}`,
        readArtifact: (sid, filePath) =>
          apiFetch(
            `/api/v1/sessions/${encodeURIComponent(sid)}/artifact?path=${encodeURIComponent(filePath)}`
          ),
        onCopyText: (text) => {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).catch(() => {});
          }
        },
        onSendInput: (choiceText, submit = true, submitKey = 'Return', meta = {}) => {
          const shouldShowWorking =
            !(meta && meta.isIntermediateQuestion) &&
            Boolean(submit || (meta && meta.triggersTurnResume));
          if (shouldShowWorking) {
            armRemoteOptimisticWorking(rec);
            dom.feedScroll.dataset.sig = '';
            renderFeedContent(rec);
          }
          if (meta && meta.rawKey) {
            sendInputToSession(rec, {
              key: meta.rawKey,
              repeatCount: meta.repeatCount || 1,
            });
            return;
          }
          sendInputToSession(rec, {
            text: choiceText,
            submit,
            submitKey,
            leadChoice: (meta && meta.leadChoice) || '',
            leadKeys: (meta && meta.leadKeys) || [],
          });
        },
        plainTailText: plainTail,
        emptyFallbackTitle: rec.isExternal ? `OS Session (${s.pts || 'tty'})` : 'Session Status',
        emptyFallbackText:
          s.lastLine ||
          (rec.isExternal
            ? 'Dedicated OS terminal ready. Send a prompt or /command below or switch to "📺 Terminal" for live screen view.'
            : 'Session ready. Switch to "🖥 PTY" for full terminal screen or send a command below.'),
      });
    }

    if (preserveTopAnchor) {
      requestAnimationFrame(() => {
        const delta = dom.feedScroll.scrollHeight - prevScrollHeight;
        dom.feedScroll.scrollTop = Math.max(0, prevScrollTop + delta);
      });
    } else if (nearBottom && window.ClimatesRichTranscript) {
      window.ClimatesRichTranscript.scrollToBottom(dom.feedScroll);
    }
  }

  function mountXtermForSession(rec) {
    ensureXtermInstance();
    if (state.activeXtermSessionId !== rec.id) {
      state.activeXtermSessionId = rec.id;
      state.xterm.reset();
      if (rec.scrollbackText) {
        state.xterm.write(rec.scrollbackText);
      }
      if (!rec.scrollbackLoaded) {
        sendWs({ type: 'pty:subscribe', id: rec.id, replay: true });
      }
    }
    requestAnimationFrame(() => {
      fitXtermIfNeeded();
    });
  }

  // ================= ACTIONS =================

  function selectSession(id, { switchMobileToSession = false, preserveViewMode = false } = {}) {
    const rec = state.sessions.get(id);
    if (!rec) return;
    state.selectedId = id;
    if (!preserveViewMode) {
      const defaultView =
        state.settings && state.settings.defaultSessionView === 'term' ? 'term' : 'feed';
      state.viewModeBySession.set(id, defaultView);
    }

    if (switchMobileToSession) {
      setMobileView('session');
    }

    sendWs({ type: 'terminal:focus', id });
    if (!rec.isExternal && !rec.scrollbackLoaded) {
      sendWs({ type: 'pty:subscribe', id, replay: true });
    }

    if (rec.summary && rec.summary.needsAttention) {
      if (rec.summary.status === 'needs_action' || rec.summary.status === 'completed') {
        rec.summary.status = rec.isExternal ? 'idle' : 'running';
      }
      acknowledgeSession(id);
    }

    renderRoster();
    renderSelectedSession();

    if (getEffectiveViewMode(rec) === 'feed' && window.ClimatesRichTranscript) {
      window.ClimatesRichTranscript.scrollToBottom(dom.feedScroll);
    }
  }

  function acknowledgeSession(id) {
    sendWs({ type: 'terminal:ack', id });
    const rec = state.sessions.get(id);
    if (rec && rec.summary) {
      rec.summary.needsAttention = false;
      renderRoster();
      if (state.selectedId === id) renderSelectedSession();
    }
  }

  function jumpToNextAttention() {
    const list = getAttentionList();
    if (list.length === 0) return;
    const next = list.find((r) => r.id !== state.selectedId) || list[0];
    selectSession(next.id, { switchMobileToSession: true });
  }

  async function sendInputToSession(
    rec,
    {
      text = '',
      key = '',
      submit = false,
      submitKey = '',
      imagePaths = [],
      leadChoice = '',
      leadKeys = [],
      repeatCount = 1,
      rawPtyData = null,
    } = {}
  ) {
    if (!rec) return;
    const s = rec.summary || {};
    const isAgy = Boolean(s.cliBrand === 'antigravity' || s.fgCommand === 'agy');
    const agyDefaultKey =
      state.settings && state.settings.agyEnterBehavior === 'return' ? 'Return' : 'alt+m';
    const trimmedInput = String(text || '').trim();
    const hasImgs = Array.isArray(imagePaths) && imagePaths.length > 0;
    const resolvedSubmitKey =
      submitKey === 'Return' || submitKey === 'alt+m'
        ? submitKey
        : isAgy && (hasImgs || (trimmedInput && !/^[yn]$/i.test(trimmedInput)))
          ? agyDefaultKey
          : 'Return';
    const safeRepeat = Math.max(1, Math.min(12, Number(repeatCount) || 1));
    if (key === 'Escape' || key === 'ctrl+c') {
      clearRemoteOptimisticWorking(rec);
      if (key === 'ctrl+c' && Array.isArray(rec.pendingMessages)) {
        rec.pendingMessages.length = 0;
      }
      if (state.selectedId === rec.id && dom.feedScroll) {
        dom.feedScroll.dataset.sig = '';
        renderFeedContent(rec);
      }
    }

    if (!rec.isExternal) {
      const writePtyChunk = async (chunk) => {
        if (!chunk) return;
        if (!sendWs({ type: 'pty:write', id: rec.id, data: chunk })) {
          await apiFetch(`/api/v1/terminals/${encodeURIComponent(rec.id)}/input`, {
            method: 'POST',
            body: { data: chunk },
          });
        }
      };

      const ptyKeyMap = {
        Return: '\r',
        'alt+m': '\x1bm',
        'shift+Tab': '\x1b[Z',
        'ctrl+l': '\x0c',
        Escape: '\x1b',
        'ctrl+c': '\x03',
        Up: '\x1b[A',
        Down: '\x1b[B',
        Left: '\x1b[D',
        Right: '\x1b[C',
      };

      if (rawPtyData !== null) {
        await writePtyChunk(rawPtyData);
        return;
      }

      if (key) {
        const kSeq = ptyKeyMap[key] || '';
        if (!kSeq) return;
        for (let i = 0; i < safeRepeat; i++) {
          await writePtyChunk(kSeq);
          if (i + 1 < safeRepeat) {
            await new Promise((r) => setTimeout(r, 75));
          }
        }
        return;
      }

      if (/^[1-9]$/.test(String(leadChoice || '').trim())) {
        await writePtyChunk(String(leadChoice).trim());
        await new Promise((r) => setTimeout(r, 85));
      } else if (Array.isArray(leadKeys) && leadKeys.length > 0) {
        for (const lk of leadKeys.slice(0, 20)) {
          const seq = ptyKeyMap[lk] || '';
          if (seq) {
            await writePtyChunk(seq);
            await new Promise((r) => setTimeout(r, 35));
          }
        }
        await new Promise((r) => setTimeout(r, 65));
      }

      const payload =
        submit && resolvedSubmitKey === 'alt+m'
          ? `${text}\x1bm`
          : submit
            ? `${text}\r`
            : text;
      await writePtyChunk(payload);
      return;
    }

    // External OS desktop terminal
    if (
      !sendWs({
        type: 'external:input',
        id: rec.id,
        inputType: key ? 'key' : 'text',
        text,
        key,
        imagePaths,
        leadChoice,
        leadKeys,
        repeatCount: safeRepeat,
        submit,
        submitKey: resolvedSubmitKey,
      })
    ) {
      await apiFetch(`/api/v1/external/${encodeURIComponent(rec.id)}/input`, {
        method: 'POST',
        body: {
          type: key ? 'key' : 'text',
          text,
          key,
          imagePaths,
          leadChoice,
          leadKeys,
          repeatCount: safeRepeat,
          submit,
          submitKey: resolvedSubmitKey,
        },
      });
    }
  }

  async function launchFromPreset(preset) {
    const cur = state.selectedId ? state.sessions.get(state.selectedId) : null;
    const cwd = preset.cwd || (cur && cur.summary && cur.summary.cwd) || state.homeDir;
    await createRemoteTerminal({
      title: '',
      cwd,
      roleOverride: preset.role || '',
      initialCommand: preset.command || '',
      color: preset.color || 'system',
    });
  }

  async function launchSameFolderSession(sourceRec, overrideBrand = '') {
    const rec =
      sourceRec || (state.selectedId ? state.sessions.get(state.selectedId) : null);
    const spec =
      window.ClimatesSessionMeta &&
      typeof window.ClimatesSessionMeta.buildSameFolderLaunchSpec === 'function'
        ? window.ClimatesSessionMeta.buildSameFolderLaunchSpec(rec, overrideBrand)
        : {
            cwd: (rec && rec.summary && rec.summary.cwd) || state.homeDir,
            initialCommand: '',
            roleOverride: '',
          };
    await createRemoteTerminal({
      title: '',
      cwd: spec.cwd || state.homeDir,
      roleOverride: spec.roleOverride || '',
      initialCommand: spec.initialCommand || '',
    });
  }

  async function promptRenameRemoteSession(rec) {
    if (!rec) return;
    const next = window.prompt(
      'Rename session (leave blank to reset to auto):',
      rec.customTitle || getDisplayTitle(rec)
    );
    if (next === null) return;
    const trimmed = next.trim();
    rec.customTitle = trimmed;
    renderRoster();
    if (state.selectedId === rec.id) renderSelectedSession();
    await apiFetch(`/api/v1/terminals/${encodeURIComponent(rec.id)}`, {
      method: 'PATCH',
      body: { title: trimmed, customTitle: trimmed },
    });
  }

  function closeRemoteContextMenu() {
    if (!dom.remoteContextMenu) return;
    dom.remoteContextMenu.classList.add('hidden');
    dom.remoteContextMenu.innerHTML = '';
  }

  function openRemoteSessionContextMenu(rec, clientX, clientY) {
    if (!rec || !dom.remoteContextMenu) return;
    const menu = dom.remoteContextMenu;
    menu.innerHTML = '';

    const addBtn = (text, cls, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `dropdown-item${cls ? ' ' + cls : ''}`;
      b.textContent = text;
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        closeRemoteContextMenu();
        fn();
      });
      menu.appendChild(b);
    };
    const addSep = () => {
      const sep = document.createElement('div');
      sep.className = 'dropdown-sep';
      menu.appendChild(sep);
    };

    const cliSpec =
      window.ClimatesSessionMeta &&
      typeof window.ClimatesSessionMeta.detectCliSpecForRecord === 'function'
        ? window.ClimatesSessionMeta.detectCliSpecForRecord(rec)
        : { label: 'Session', brand: '' };
    const dir = folderBaseName(rec.summary && rec.summary.cwd);

    addBtn(`＋ New ${cliSpec.label} in ${dir}`, '', () => launchSameFolderSession(rec));
    if (cliSpec.brand) {
      addBtn(`🐚 New Shell in ${dir}`, '', () => launchSameFolderSession(rec, 'shell'));
    }
    addSep();
    addBtn('✎ Rename Session…', '', () => promptRenameRemoteSession(rec));
    if (rec.summary && rec.summary.cliBrand && rec.summary.sessionId) {
      const subCnt =
        (rec.summary.fleet &&
          rec.summary.fleet.counts &&
          Number(rec.summary.fleet.counts.subagentsTotal)) ||
        0;
      addBtn(
        subCnt > 0
          ? `👁 Peek Conversation & ${subCnt} Subagent${subCnt === 1 ? '' : 's'}…`
          : '👁 Peek Conversation Reader…',
        '',
        () => openRemoteConversationReaderForRecord(rec)
      );
    }
    addBtn('🤖 Agent Fleet & Processes', '', () => {
      selectSession(rec.id, { switchMobileToSession: true });
      setRemoteFleetOpen(true, 'fleet');
    });
    addBtn('📖 Browse All Conversations…', '', () => setRemoteFleetOpen(true, 'conversations'));
    if (rec.summary && rec.summary.needsAttention) {
      addBtn('⚡ Dismiss Alert', '', () => acknowledgeSession(rec.id));
    }
    const intAct = resolveRemoteInterruptMeta(rec);
    addBtn(`⏹ Interrupt Active Work (${intAct.keyLabel})`, '', () =>
      interruptRemoteSession(rec, { forceSigint: false })
    );
    addBtn('⏹ Send Ctrl+C (SIGINT)', '', () =>
      interruptRemoteSession(rec, { forceSigint: true })
    );
    addSep();
    addBtn(rec.isExternal ? '✕ Close OS Session' : '✕ Terminate Session', 'item-danger', async () => {
      if (!window.confirm(`Close "${getDisplayTitle(rec)}"?`)) return;
      await apiFetch(`/api/v1/terminals/${encodeURIComponent(rec.id)}`, { method: 'DELETE' });
    });

    menu.classList.remove('hidden');
    const mw = menu.offsetWidth || 240;
    const mh = menu.offsetHeight || 220;
    menu.style.left = `${Math.max(8, Math.min(window.innerWidth - mw - 8, clientX))}px`;
    menu.style.top = `${Math.max(8, Math.min(window.innerHeight - mh - 8, clientY))}px`;
  }

  async function createRemoteTerminal(opts = {}) {
    const cols = state.xterm && state.xterm.cols ? state.xterm.cols : 90;
    const rows = state.xterm && state.xterm.rows ? state.xterm.rows : 28;
    const res = await apiFetch('/api/v1/terminals', {
      method: 'POST',
      body: { ...opts, cols, rows },
    });
    if (res && res.terminal) {
      if (res.isExternal) {
        upsertExternalDescriptor(res.terminal);
        selectSession(res.terminal.id, { switchMobileToSession: true });
      } else {
        upsertNativeDescriptor(res.terminal);
        state.viewModeBySession.set(res.terminal.id, 'term');
        selectSession(res.terminal.id, { switchMobileToSession: true });
      }
    }
  }

  // ================= WEBSOCKET CONNECTION =================

  function connectWebSocket() {
    if (state.reconnectTimer) {
      clearTimeout(state.reconnectTimer);
      state.reconnectTimer = null;
    }
    if (state.ws) {
      try {
        state.ws.close();
      } catch {
        // ignore
      }
      state.ws = null;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    state.ws = ws;

    ws.addEventListener('open', () => {
      state.wsConnected = true;
      state.watchedExtId = null;
      dom.connBadge.textContent = 'Live';
      dom.connBadge.className = 'conn-badge is-live';
      if (state.selectedId) {
        const rec = state.sessions.get(state.selectedId);
        if (rec && !rec.isExternal) {
          sendWs({ type: 'pty:subscribe', id: rec.id, replay: !rec.scrollbackLoaded });
        } else if (rec && rec.isExternal && getEffectiveViewMode(rec) === 'term' && rec.summary.xid) {
          syncWatchedExternalWindow(rec.id);
        }
      }
    });

    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      handleServerEvent(msg);
    });

    ws.addEventListener('close', (ev) => {
      state.wsConnected = false;
      dom.connBadge.textContent = 'Reconnecting…';
      dom.connBadge.className = 'conn-badge is-offline';
      if (ev.code === 4001) {
        showAuthGate('Access token was rotated. Please re-pair.');
        return;
      }
      state.reconnectTimer = setTimeout(connectWebSocket, 1800);
    });
  }

  function handleServerEvent(msg) {
    if (!msg || typeof msg !== 'object') return;

    switch (msg.type) {
      case 'init': {
        state.homeDir = msg.homeDir || state.homeDir;
        if (msg.server && msg.server.tailscale) {
          state.hostName = msg.server.tailscale.hostName || '';
          state.serverMode = msg.server.mode || 'integrated';
          const tsLabel = msg.server.tailscale.dnsName || msg.server.tailscale.ipv4 || 'Local';
          dom.hostSubtitle.textContent = `📡 ${state.hostName} · ${tsLabel}`;
        }
        state.presets = Array.isArray(msg.presets) ? msg.presets : [];
        state.quota = msg.quota || null;

        const seenInitIds = new Set();
        for (const t of msg.terminals || []) {
          if (t && t.id) seenInitIds.add(t.id);
          upsertNativeDescriptor(t);
        }
        for (const ext of msg.externalTerminals || []) {
          if (ext && ext.id) seenInitIds.add(ext.id);
          upsertExternalDescriptor(ext);
        }
        for (const oldId of Array.from(state.sessions.keys())) {
          if (!seenInitIds.has(oldId)) state.sessions.delete(oldId);
        }

        renderPresets();
        renderQuota();

        const hashSid = !state.hashDeepLinkApplied ? resolveHashSessionId() : '';
        if (hashSid && state.sessions.has(hashSid)) {
          state.hashDeepLinkApplied = true;
          state.selectedId = hashSid;
          state.mobileView = 'session';
          state.viewModeBySession.set(hashSid, 'feed');
        } else if (!state.selectedId || !state.sessions.has(state.selectedId)) {
          const sorted = getSortedSessions();
          state.selectedId = sorted[0] ? sorted[0].id : null;
          if (state.selectedId) {
            state.viewModeBySession.set(state.selectedId, 'feed');
          }
        }
        if (state.selectedId) {
          const cur = state.sessions.get(state.selectedId);
          if (cur && !cur.isExternal && !cur.scrollbackLoaded) {
            sendWs({ type: 'pty:subscribe', id: cur.id, replay: true });
          }
        }

        renderRoster();
        renderSelectedSession();
        if (state.selectedId && window.ClimatesRichTranscript) {
          window.ClimatesRichTranscript.scrollToBottom(dom.feedScroll);
        }
        break;
      }

      case 'pty:scrollback': {
        const rec = state.sessions.get(msg.id);
        if (!rec) break;
        rec.scrollbackText = msg.data || '';
        rec.scrollbackLoaded = true;
        if (state.selectedId === msg.id) {
          if (getEffectiveViewMode(rec) === 'term' && state.xterm) {
            state.activeXtermSessionId = rec.id;
            state.xterm.reset();
            if (rec.scrollbackText) state.xterm.write(rec.scrollbackText);
            fitXtermIfNeeded();
          } else {
            renderFeedContent(rec);
          }
        }
        break;
      }

      case 'pty:data': {
        const rec = state.sessions.get(msg.id);
        if (!rec || !msg.data) break;
        rec.scrollbackText = (rec.scrollbackText + msg.data).slice(-98304);
        if (state.selectedId === msg.id) {
          if (state.activeXtermSessionId === msg.id && state.xterm && getEffectiveViewMode(rec) === 'term') {
            state.xterm.write(msg.data);
          } else if (getEffectiveViewMode(rec) === 'feed') {
            renderFeedContent(rec);
          }
        }
        break;
      }

      case 'terminals:created': {
        if (msg.terminal) {
          upsertNativeDescriptor(msg.terminal);
          if (!state.selectedId) {
            selectSession(msg.terminal.id);
          } else {
            renderRoster();
          }
        }
        break;
      }

      case 'terminals:status': {
        for (const t of msg.terminals || []) {
          upsertNativeDescriptor(t);
        }
        renderRoster();
        if (state.selectedId && (msg.terminals || []).some((t) => t.id === state.selectedId)) {
          renderSelectedSession();
        }
        break;
      }

      case 'pty:exit': {
        state.sessions.delete(msg.id);
        if (state.selectedId === msg.id) {
          const sorted = getSortedSessions();
          state.selectedId = sorted[0] ? sorted[0].id : null;
          state.activeXtermSessionId = null;
        }
        renderRoster();
        renderSelectedSession();
        break;
      }

      case 'external:sync': {
        for (const remId of msg.removedIds || []) {
          state.sessions.delete(remId);
          if (state.selectedId === remId) {
            const sorted = getSortedSessions();
            state.selectedId = sorted[0] ? sorted[0].id : null;
          }
        }
        for (const ext of msg.changed || []) {
          upsertExternalDescriptor(ext);
        }
        renderRoster();
        renderSelectedSession();
        break;
      }

      case 'external:frame': {
        const rec = state.sessions.get(msg.id);
        if (rec && msg.dataUrl) {
          rec.lastFrameUrl = msg.dataUrl;
          if (state.selectedId === msg.id && getEffectiveViewMode(rec) === 'term') {
            dom.extMirrorImg.src = msg.dataUrl;
            dom.extMirrorImg.classList.remove('hidden');
            dom.extMirrorPlaceholder.classList.add('hidden');
          }
        }
        break;
      }

      case 'quota:update': {
        state.quota = msg.quota;
        renderQuota();
        break;
      }

      case 'quota:alert': {
        if (msg.quota) {
          state.quota = msg.quota;
          renderQuota();
        }
        if (msg.alert && msg.alert.body) {
          showRemoteQuotaToast(msg.alert);
          if (
            navigator.vibrate &&
            (!state.settings || state.settings.hapticFeedback !== false)
          ) {
            try {
              navigator.vibrate(70);
            } catch {
              // ignore
            }
          }
          if (
            (!state.settings || state.settings.desktopNotifications !== false) &&
            typeof Notification !== 'undefined' &&
            Notification.permission === 'granted' &&
            document.hidden
          ) {
            try {
              new Notification(msg.alert.title || 'CLImates · Token Quota Alert', {
                body: msg.alert.body,
              });
            } catch {
              // ignore
            }
          }
        }
        break;
      }

      case 'attention:alert': {
        if (
          msg.alert &&
          navigator.vibrate &&
          (!state.settings || state.settings.hapticFeedback !== false)
        ) {
          try {
            navigator.vibrate(80);
          } catch {
            // ignore
          }
        }
        if (
          msg.alert &&
          (!state.settings || state.settings.desktopNotifications !== false) &&
          typeof Notification !== 'undefined' &&
          Notification.permission === 'granted' &&
          document.hidden
        ) {
          try {
            new Notification(`CLImates · ${msg.alert.title || 'CLI'} Needs Action`, {
              body: msg.alert.reason || msg.alert.lastLine || 'Waiting for your input',
            });
          } catch {
            // ignore
          }
        }
        break;
      }
    }
  }

  // ================= AUTH FLOW & UI WIRING =================

  function showAuthGate(errText = '') {
    dom.remoteApp.classList.add('hidden');
    dom.authGate.classList.remove('hidden');
    if (errText) {
      dom.authErrorMsg.textContent = errText;
      dom.authErrorMsg.classList.remove('hidden');
    } else {
      dom.authErrorMsg.classList.add('hidden');
    }
    dom.authTokenInput.focus();
  }

  let remoteStatePollTimer = null;
  let remoteStatePollInFlight = false;

  async function pollRemoteStateSnapshot() {
    if (remoteStatePollInFlight || dom.remoteApp.classList.contains('hidden')) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    remoteStatePollInFlight = true;
    try {
      const snap = await apiFetch('/api/v1/state');
      if (!snap || snap.error) return;
      if (snap.quota) {
        state.quota = snap.quota;
        renderQuota();
      }
      const seenIds = new Set();
      for (const t of snap.terminals || []) {
        if (t && t.id) seenIds.add(t.id);
        upsertNativeDescriptor(t);
      }
      for (const ext of snap.externalTerminals || []) {
        if (ext && ext.id) seenIds.add(ext.id);
        upsertExternalDescriptor(ext);
      }
      for (const oldId of Array.from(state.sessions.keys())) {
        if (!seenIds.has(oldId)) state.sessions.delete(oldId);
      }
      renderRoster();
      renderSelectedSession();
      if (state.studioCtrl && typeof state.studioCtrl.syncSessionButtons === 'function') {
        state.studioCtrl.syncSessionButtons();
      }
    } catch {
      // ignore transient network error
    } finally {
      remoteStatePollInFlight = false;
    }
  }

  function resolveHashSessionId() {
    const h = String((window.location && window.location.hash) || '');
    const m = h.match(/(?:^#|&)session=([^&]+)/);
    return m && m[1] ? decodeURIComponent(m[1]) : '';
  }

  async function refreshRemoteSyncInfo(forceRefresh = false) {
    try {
      const res = await apiFetch(
        forceRefresh ? '/api/v1/sync-info/refresh' : '/api/v1/sync-info',
        forceRefresh ? { method: 'POST' } : {}
      );
      if (res && res.sync) {
        state.syncInfo = res.sync;
        if (
          state.settingsModalCtrl &&
          typeof state.settingsModalCtrl.updateSyncInfo === 'function'
        ) {
          state.settingsModalCtrl.updateSyncInfo(res.sync);
        }
      }
    } catch {
      // ignore before auth or transient network hiccup
    }
    return state.syncInfo;
  }

  function showWorkspace() {
    dom.authGate.classList.add('hidden');
    dom.remoteApp.classList.remove('hidden');
    syncRemoteFleetVisibility();
    connectWebSocket();
    refreshRemoteSyncInfo(false);
    if (remoteStatePollTimer) clearInterval(remoteStatePollTimer);
    remoteStatePollTimer = setInterval(pollRemoteStateSnapshot, 3000);
  }

  function wireEvents() {
    applyRemoteSettings(loadSavedRemoteSettings(), { persist: false });

    window.addEventListener('hashchange', () => {
      const sid = resolveHashSessionId();
      if (sid && state.sessions.has(sid)) {
        selectSession(sid, { switchMobileToSession: true });
      }
    });

    if (window.ClimatesSettings) {
      state.settingsModalCtrl = window.ClimatesSettings.mountSettingsModal({
        platform: 'remote',
        getSettings: () => state.settings,
        getSyncInfo: () => state.syncInfo,
        onFetchSyncInfo: ({ forceRefresh = false } = {}) => refreshRemoteSyncInfo(forceRefresh),
        getActiveSessionInfo: () => {
          const rec =
            (state.selectedId && state.sessions.get(state.selectedId)) ||
            getSortedSessions()[0] ||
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
        onUpdateSettings: (nextSettings) => {
          applyRemoteSettings(nextSettings, { persist: true });
          dom.feedScroll.dataset.sig = '';
          renderSelectedSession();
        },
      });
    }

    if (window.matchMedia) {
      try {
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
          if (state.settings && state.settings.themeMode === 'system') {
            applyRemoteSettings(state.settings, { persist: false });
          }
        });
      } catch {
        // ignore older browsers
      }
    }

    if (dom.btnToggleAuthMask && dom.authTokenInput) {
      dom.btnToggleAuthMask.addEventListener('click', () => {
        const nextHidden = dom.authTokenInput.type !== 'password';
        dom.authTokenInput.type = nextHidden ? 'password' : 'text';
        dom.btnToggleAuthMask.textContent = nextHidden ? '👁 Show' : 'Hide';
        dom.authTokenInput.focus();
      });
    }

    dom.authForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const token = dom.authTokenInput.value.trim();
      if (!token) return;
      dom.authErrorMsg.classList.add('hidden');
      try {
        const res = await apiFetch('/api/v1/auth/login', { method: 'POST', body: { token } });
        if (res && res.sessionToken) {
          localStorage.setItem('climates_session_tok', res.sessionToken);
        }
        dom.authTokenInput.value = '';
        showWorkspace();
      } catch (err) {
        showAuthGate(err.message || 'Invalid access token');
      }
    });

    dom.btnThemeToggle.addEventListener('click', () => {
      const order = ['system', 'light', 'dark'];
      const curMode = (state.settings && state.settings.themeMode) || 'dark';
      const nextMode = order[(order.indexOf(curMode) + 1) % order.length];
      applyTheme(nextMode);
    });

    const openRemoteSettings = () => {
      dom.sessionDropdown.classList.add('hidden');
      if (state.settingsModalCtrl) state.settingsModalCtrl.open();
    };
    if (dom.btnSettingsModal) {
      dom.btnSettingsModal.addEventListener('click', openRemoteSettings);
    }
    if (dom.menuSettings) {
      dom.menuSettings.addEventListener('click', openRemoteSettings);
    }

    dom.btnJumpNextRoster.addEventListener('click', jumpToNextAttention);
    dom.btnNextAttentionTop.addEventListener('click', jumpToNextAttention);

    dom.btnAckAllRoster.addEventListener('click', async () => {
      await apiFetch('/api/v1/terminals/ack-all', { method: 'POST' });
    });

    dom.btnRefreshQuota.addEventListener('click', async () => {
      const res = await apiFetch('/api/v1/quota/refresh', { method: 'POST' });
      if (res && res.quota) {
        state.quota = res.quota;
        renderQuota();
      }
    });

    dom.btnRescanOs.addEventListener('click', async () => {
      const res = await apiFetch('/api/v1/external/scan', { method: 'POST' });
      if (res && Array.isArray(res.externalTerminals)) {
        for (const ext of res.externalTerminals) upsertExternalDescriptor(ext);
        renderRoster();
      }
    });

    dom.searchInput.addEventListener('input', () => {
      state.search = dom.searchInput.value;
      renderRoster();
    });

    for (const tab of document.querySelectorAll('.filter-tab')) {
      tab.addEventListener('click', () => {
        for (const t of document.querySelectorAll('.filter-tab')) t.classList.remove('active');
        tab.classList.add('active');
        state.filter = tab.dataset.filter;
        renderRoster();
      });
    }

    dom.btnBackToMenu.addEventListener('click', () => {
      setMobileView('roster');
    });

    dom.btnAckCurrent.addEventListener('click', () => {
      if (state.selectedId) acknowledgeSession(state.selectedId);
    });

    if (dom.sessionBrandBadge) {
      dom.sessionBrandBadge.addEventListener('click', () => {
        if (!state.selectedId || !state.studioCtrl) return;
        const rec = state.sessions.get(state.selectedId);
        if (!rec || !rec.summary || !rec.summary.cliBrand) return;
        if (getEffectiveViewMode(rec) !== 'feed') {
          state.viewModeBySession.set(state.selectedId, 'feed');
          renderSelectedSession();
        }
        state.studioCtrl.openModelPicker();
      });
    }

    dom.tabViewFeed.addEventListener('click', () => {
      if (!state.selectedId) return;
      state.viewModeBySession.set(state.selectedId, 'feed');
      renderSelectedSession();
      if (window.ClimatesRichTranscript) {
        window.ClimatesRichTranscript.scrollToBottom(dom.feedScroll);
      }
    });

    dom.tabViewTerm.addEventListener('click', () => {
      if (!state.selectedId) return;
      const rec = state.sessions.get(state.selectedId);
      if (!rec) return;
      state.viewModeBySession.set(rec.id, 'term');
      renderSelectedSession();
      if (!rec.isExternal && state.xterm) state.xterm.focus();
    });

    if (dom.extMirrorBox) {
      dom.extMirrorBox.addEventListener('click', () => {
        dom.termQuickLineForm.classList.remove('hidden');
        dom.btnToggleLineInput.classList.add('active');
        dom.termQuickLineInput.focus();
      });
    }

    // Session Options Dropdown
    dom.btnSessionMenu.addEventListener('click', (e) => {
      e.stopPropagation();
      dom.sessionDropdown.classList.toggle('hidden');
    });

    document.addEventListener('click', (e) => {
      if (!dom.sessionDropdown.contains(e.target) && e.target !== dom.btnSessionMenu) {
        dom.sessionDropdown.classList.add('hidden');
      }
      if (dom.remoteContextMenu && !dom.remoteContextMenu.contains(e.target)) {
        closeRemoteContextMenu();
      }
    });

    if (dom.sessionTitleText) {
      dom.sessionTitleText.title = 'Double-click to rename session';
      dom.sessionTitleText.addEventListener('dblclick', () => {
        const rec = state.selectedId ? state.sessions.get(state.selectedId) : null;
        if (rec) promptRenameRemoteSession(rec);
      });
    }

    if (dom.menuNewSameFolder) {
      dom.menuNewSameFolder.addEventListener('click', async () => {
        dom.sessionDropdown.classList.add('hidden');
        const rec = state.selectedId ? state.sessions.get(state.selectedId) : null;
        if (rec) await launchSameFolderSession(rec);
      });
    }

    if (dom.menuNewShellSameFolder) {
      dom.menuNewShellSameFolder.addEventListener('click', async () => {
        dom.sessionDropdown.classList.add('hidden');
        const rec = state.selectedId ? state.sessions.get(state.selectedId) : null;
        if (rec) await launchSameFolderSession(rec, 'shell');
      });
    }

    dom.menuFitPty.addEventListener('click', () => {
      state.fitPtyToScreen = !state.fitPtyToScreen;
      if (state.settings) {
        applyRemoteSettings({ ...state.settings, fitRemotePty: state.fitPtyToScreen }, { persist: true });
      } else {
        localStorage.setItem('climates_fit_pty', String(state.fitPtyToScreen));
      }
      dom.sessionDropdown.classList.add('hidden');
      renderSelectedSession();
      if (state.fitPtyToScreen) fitXtermIfNeeded();
    });

    dom.menuRename.addEventListener('click', async () => {
      dom.sessionDropdown.classList.add('hidden');
      const rec = state.selectedId ? state.sessions.get(state.selectedId) : null;
      await promptRenameRemoteSession(rec);
    });

    if (dom.menuPeekConversation) {
      dom.menuPeekConversation.addEventListener('click', () => {
        dom.sessionDropdown.classList.add('hidden');
        const rec = state.selectedId ? state.sessions.get(state.selectedId) : null;
        if (rec) openRemoteConversationReaderForRecord(rec);
        else setRemoteFleetOpen(true, 'conversations');
      });
    }
    if (dom.menuFleetPane) {
      dom.menuFleetPane.addEventListener('click', () => {
        dom.sessionDropdown.classList.add('hidden');
        setRemoteFleetOpen(true, 'fleet');
      });
    }
    if (dom.btnRemoteFleet) {
      dom.btnRemoteFleet.addEventListener('click', () => setRemoteFleetOpen(!state.fleetOpen));
    }
    if (dom.btnRosterFleet) {
      dom.btnRosterFleet.addEventListener('click', () => setRemoteFleetOpen(!state.fleetOpen));
    }
    if (dom.remoteFleetBackdrop) {
      dom.remoteFleetBackdrop.addEventListener('click', () => setRemoteFleetOpen(false));
    }
    if (window.ClimatesFleetPane && dom.remoteFleetPane && !state.fleetPaneCtrl) {
      state.fleetPaneCtrl = window.ClimatesFleetPane.mountFleetPane({
        containerEl: dom.remoteFleetPane,
        getSessions: () => getRemoteFleetSessionsSnapshot(),
        getFocusedSessionId: () => state.selectedId,
        onSelectSession: (id) => {
          selectSession(id, { switchMobileToSession: true });
          if (window.innerWidth < 1180) setRemoteFleetOpen(false);
        },
        onClosePane: () => setRemoteFleetOpen(false),
        onListConversations: () => apiFetch('/api/v1/conversations?limit=100'),
        onReadConversation: ({
          cliBrand = '',
          conversationId = '',
          parentSessionId = '',
          cwd = '',
        } = {}) =>
          apiFetch(
            `/api/v1/conversations/read?brand=${encodeURIComponent(
              cliBrand
            )}&id=${encodeURIComponent(conversationId)}&parent=${encodeURIComponent(
              parentSessionId
            )}&cwd=${encodeURIComponent(cwd)}`
          ),
        onReadConversationArtifact: ({
          cliBrand = '',
          conversationId = '',
          parentSessionId = '',
          cwd = '',
          filePath = '',
        } = {}) =>
          apiFetch(
            `/api/v1/conversations/media?mode=artifact&brand=${encodeURIComponent(
              cliBrand
            )}&id=${encodeURIComponent(conversationId)}&parent=${encodeURIComponent(
              parentSessionId
            )}&cwd=${encodeURIComponent(cwd)}&path=${encodeURIComponent(filePath)}`
          ),
        onLoadConversationAssetUrl: ({
          cliBrand = '',
          conversationId = '',
          parentSessionId = '',
          cwd = '',
          filePath = '',
        } = {}) =>
          `/api/v1/conversations/media?mode=asset&brand=${encodeURIComponent(
            cliBrand
          )}&id=${encodeURIComponent(conversationId)}&parent=${encodeURIComponent(
            parentSessionId
          )}&cwd=${encodeURIComponent(cwd)}&path=${encodeURIComponent(filePath)}`,
        onReadFleetTaskLog: (sessionId, taskId) =>
          apiFetch(
            `/api/v1/sessions/${encodeURIComponent(
              sessionId
            )}/fleet-item?type=task&itemId=${encodeURIComponent(taskId)}`
          ),
        onOpenExternalUrl: (url) => window.open(url, '_blank', 'noopener,noreferrer'),
        onCopyText: (txt) => {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(txt).catch(() => {});
          }
        },
      });
    }

    if (dom.menuInterrupt) {
      dom.menuInterrupt.addEventListener('click', (e) => {
        dom.sessionDropdown.classList.add('hidden');
        const rec = state.selectedId ? state.sessions.get(state.selectedId) : null;
        if (rec) interruptRemoteSession(rec, { forceSigint: Boolean(e.shiftKey) });
      });
    }
    if (dom.btnInterruptTop) {
      dom.btnInterruptTop.addEventListener('click', (e) => {
        const rec = state.selectedId ? state.sessions.get(state.selectedId) : null;
        if (rec) interruptRemoteSession(rec, { forceSigint: Boolean(e.shiftKey) });
      });
    }
    if (dom.btnQuickInterrupt) {
      dom.btnQuickInterrupt.addEventListener('click', (e) => {
        const rec = state.selectedId ? state.sessions.get(state.selectedId) : null;
        if (rec) interruptRemoteSession(rec, { forceSigint: Boolean(e.shiftKey) });
      });
    }
    if (dom.btnComposerInterrupt) {
      dom.btnComposerInterrupt.addEventListener('click', (e) => {
        e.preventDefault();
        const rec = state.selectedId ? state.sessions.get(state.selectedId) : null;
        if (rec) interruptRemoteSession(rec, { forceSigint: Boolean(e.shiftKey) });
        if (dom.feedComposerInput) dom.feedComposerInput.focus();
      });
    }

    dom.menuCtrlC.addEventListener('click', async () => {
      dom.sessionDropdown.classList.add('hidden');
      const rec = state.selectedId ? state.sessions.get(state.selectedId) : null;
      if (!rec) return;
      if (rec.isExternal) {
        await sendInputToSession(rec, { key: 'ctrl+c' });
      } else {
        sendWs({ type: 'pty:signal', id: rec.id, signal: 'SIGINT' });
      }
    });

    dom.menuKill.addEventListener('click', async () => {
      dom.sessionDropdown.classList.add('hidden');
      const rec = state.selectedId ? state.sessions.get(state.selectedId) : null;
      if (!rec) return;
      if (!window.confirm(`Close "${getDisplayTitle(rec)}"?`)) return;
      await apiFetch(`/api/v1/terminals/${encodeURIComponent(rec.id)}`, { method: 'DELETE' });
    });

    dom.menuLogout.addEventListener('click', async () => {
      dom.sessionDropdown.classList.add('hidden');
      localStorage.removeItem('climates_session_tok');
      await apiFetch('/api/v1/auth/logout', { method: 'POST' }).catch(() => {});
      if (state.ws) state.ws.close();
      showAuthGate();
    });

    // Feed Quick Chips & Composer
    for (const chip of document.querySelectorAll('.q-chip:not(.q-chip-interrupt)')) {
      chip.addEventListener('click', () => {
        const rec = state.selectedId ? state.sessions.get(state.selectedId) : null;
        if (!rec) return;
        const qtext = chip.dataset.qtext || '';
        const qkey = chip.dataset.qkey || '';
        const submit = chip.dataset.qsubmit === 'true';
        sendInputToSession(rec, { text: qtext, key: qkey, submit, submitKey: 'Return' });
      });
    }

    const composerHist = {
      sessionId: null,
      index: -1,
      draft: '',
      list: [],
      applying: false,
    };

    const autoSizeFeedComposer = () => {
      if (!dom.feedComposerInput.value) {
        dom.feedComposerInput.style.height = '';
        return;
      }
      dom.feedComposerInput.style.height = 'auto';
      dom.feedComposerInput.style.height = `${Math.min(136, dom.feedComposerInput.scrollHeight)}px`;
    };

    const collectRemotePromptHistory = (rec) => {
      if (!rec) return [];
      const out = [];
      const pushPrompt = (raw) => {
        const cleaned = String(raw || '').trim();
        if (!cleaned) return;
        if (out.length === 0 || out[out.length - 1] !== cleaned) {
          out.push(cleaned);
        }
      };
      const feed = Array.isArray(rec.fullHistoryFeed)
        ? rec.fullHistoryFeed
        : rec.summary && Array.isArray(rec.summary.feed)
          ? rec.summary.feed
          : [];
      for (const item of feed) {
        if (!item || item.role !== 'user' || item.isCompaction || item.kind === 'compaction') {
          continue;
        }
        if (item.text) pushPrompt(item.text);
      }
      if (Array.isArray(rec.localSentPrompts)) {
        for (const p of rec.localSentPrompts) {
          pushPrompt(p);
        }
      }
      return out;
    };

    state.studioCtrl =
      window.ClimatesCliCommands &&
      typeof window.ClimatesCliCommands.mountStudioComposerController === 'function'
        ? window.ClimatesCliCommands.mountStudioComposerController({
            formEl: dom.feedComposerForm,
            inputEl: dom.feedComposerInput,
            dropTargetEl: dom.feedView,
            getSummary: () => {
              const rec = state.selectedId ? state.sessions.get(state.selectedId) : null;
              return rec
                ? { ...(rec.summary || {}), isExternal: Boolean(rec.isExternal) }
                : null;
            },
            getQuota: () => state.quota,
            onListModels: (cliBrand, { forceRefresh = false } = {}) =>
              apiFetch(
                `/api/v1/models?brand=${encodeURIComponent(cliBrand)}${
                  forceRefresh ? '&refresh=1' : ''
                }`
              ),
            onSelectModel: async ({ modelId = '', effort = '' } = {}) => {
              if (!state.selectedId) return { ok: false, error: 'No session selected' };
              const res = await apiFetch(
                `/api/v1/sessions/${encodeURIComponent(state.selectedId)}/model`,
                {
                  method: 'POST',
                  body: { modelId, effort },
                }
              );
              const rec = state.sessions.get(state.selectedId);
              if (res && res.ok && res.model && rec && rec.summary) {
                rec.summary.modelId = res.model.modelId || rec.summary.modelId || '';
                rec.summary.modelFamily = res.model.familyId || rec.summary.modelFamily || '';
                rec.summary.modelName = res.model.displayName || rec.summary.modelName || '';
                rec.summary.modelShort = res.model.shortLabel || rec.summary.modelShort || '';
                rec.summary.reasoningEffort = res.model.effort || '';
                renderRoster();
                renderSelectedSession();
              }
              return res;
            },
            preferNativeImagePaste: (summary) =>
              Boolean(summary && summary.isExternal && summary.xid > 0 && !summary.platformApp),
            onAutoResize: autoSizeFeedComposer,
            onStageBrowserFile: async ({ fileName, dataBase64 }) => {
              if (!state.selectedId) return { ok: false };
              return apiFetch(
                `/api/v1/sessions/${encodeURIComponent(state.selectedId)}/attach`,
                {
                  method: 'POST',
                  body: { fileName, dataBase64 },
                }
              );
            },
            onExecuteCommand: async ({
              text = '',
              sendKey = '',
              submitKey = 'Return',
              autoSubmit = false,
            }) => {
              const rec = state.selectedId ? state.sessions.get(state.selectedId) : null;
              if (!rec) return;
              if (sendKey) {
                await sendInputToSession(rec, { key: sendKey });
                return;
              }
              if (autoSubmit && text) {
                if (shouldArmRemoteWorking(text)) {
                  armRemoteOptimisticWorking(rec);
                }
                dom.feedScroll.dataset.sig = '';
                renderFeedContent(rec);
                if (window.ClimatesRichTranscript) {
                  window.ClimatesRichTranscript.scrollToBottom(dom.feedScroll);
                }
                await sendInputToSession(rec, {
                  text,
                  submit: true,
                  submitKey: submitKey || 'Return',
                });
              }
            },
          })
        : null;

    let isSubmittingRemoteComposer = false;
    const submitRemoteFeedComposer = async ({ explicitSubmitKey = '' } = {}) => {
      if (isSubmittingRemoteComposer) return;
      const rec = state.selectedId ? state.sessions.get(state.selectedId) : null;
      if (!rec) return;
      isSubmittingRemoteComposer = true;
      try {
        if (
          state.studioCtrl &&
          typeof state.studioCtrl.hasPendingAttachments === 'function' &&
          state.studioCtrl.hasPendingAttachments()
        ) {
          await state.studioCtrl.waitForPendingAttachments();
        }
      } finally {
        isSubmittingRemoteComposer = false;
      }
      const rawText = dom.feedComposerInput.value;
      const payload = state.studioCtrl
        ? state.studioCtrl.consumeSubmissionPayload(rawText)
        : { text: rawText, imagePaths: [], hadAttachments: false, forceReturnKey: false };
      if (payload && payload.intercepted) {
        dom.feedComposerInput.value = '';
        dom.feedComposerInput.style.height = 'auto';
        composerHist.index = -1;
        composerHist.draft = '';
        composerHist.list = [];
        return;
      }
      const text = payload.text;
      const imagePaths = Array.isArray(payload.imagePaths) ? payload.imagePaths : [];
      composerHist.index = -1;
      composerHist.draft = '';
      composerHist.list = [];
      if (!text.trim() && !payload.hadAttachments && imagePaths.length === 0) {
        await sendInputToSession(rec, { key: 'Return' });
        return;
      }
      if (rawText.trim()) {
        if (!Array.isArray(rec.localSentPrompts)) rec.localSentPrompts = [];
        rec.localSentPrompts.push(rawText);
        if (rec.localSentPrompts.length > 100) {
          rec.localSentPrompts.splice(0, rec.localSentPrompts.length - 100);
        }
      }
      dom.feedComposerInput.value = '';
      dom.feedComposerInput.style.height = 'auto';
      if (
        !payload.hadAttachments &&
        imagePaths.length === 0 &&
        window.ClimatesRichTranscript &&
        typeof window.ClimatesRichTranscript.resolvePendingQuestionComposerIntercept === 'function'
      ) {
        const intercept = window.ClimatesRichTranscript.resolvePendingQuestionComposerIntercept(
          rec.id,
          rec.summary,
          text
        );
        if (intercept && intercept.handled) {
          if (intercept.triggersTurnResume && !intercept.isIntermediateQuestion) {
            armRemoteOptimisticWorking(rec);
          } else if (intercept.rawKey === 'Escape') {
            clearRemoteOptimisticWorking(rec);
          }
          dom.feedScroll.dataset.sig = '';
          renderFeedContent(rec);
          if (window.ClimatesRichTranscript) {
            window.ClimatesRichTranscript.scrollToBottom(dom.feedScroll);
          }
          if (intercept.rawKey) {
            await sendInputToSession(rec, {
              key: intercept.rawKey,
              repeatCount: intercept.repeatCount || 1,
            });
          } else {
            await sendInputToSession(rec, {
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
      let pendingEntry = null;
      if (
        window.ClimatesRichTranscript &&
        typeof window.ClimatesRichTranscript.createPendingSendEntry === 'function'
      ) {
        const curFeed = rec.fullHistoryFeed || (rec.summary && rec.summary.feed) || [];
        pendingEntry = window.ClimatesRichTranscript.createPendingSendEntry({
          text,
          rawUserText: payload.rawUserText || rawText,
          attachments: payload.stagedAttachments || [],
          feedItems: curFeed,
          summary: rec.summary,
        });
        if (pendingEntry) {
          if (!Array.isArray(rec.pendingMessages)) rec.pendingMessages = [];
          rec.pendingMessages.push(pendingEntry);
          ensureRemotePendingReconcileTimer(rec);
        }
      }

      if (payload.hadAttachments || imagePaths.length > 0 || shouldArmRemoteWorking(text)) {
        armRemoteOptimisticWorking(rec);
      } else {
        rec.interruptedUntil = 0;
      }
      dom.feedScroll.dataset.sig = '';
      renderFeedContent(rec);
      if (window.ClimatesRichTranscript) {
        window.ClimatesRichTranscript.scrollToBottom(dom.feedScroll);
      }
      const submitKey = payload.forceReturnKey ? 'Return' : explicitSubmitKey;
      try {
        await sendInputToSession(rec, {
          text,
          imagePaths,
          submit: true,
          submitKey,
        });
      } finally {
        if (pendingEntry) {
          pendingEntry.transportDoneAt = Date.now();
          ensureRemotePendingReconcileTimer(rec);
          setTimeout(() => {
            const latest = state.sessions.get(rec.id) || rec;
            if (!Array.isArray(latest.pendingMessages) || latest.pendingMessages.length === 0) {
              return;
            }
            if (state.selectedId === latest.id && dom.feedScroll) {
              dom.feedScroll.dataset.sig = '';
              renderFeedContent(latest);
            }
          }, 950);
        }
      }
    };

    dom.feedComposerForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      await submitRemoteFeedComposer();
    });

    dom.feedComposerInput.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      const rec = state.selectedId ? state.sessions.get(state.selectedId) : null;
      if (composerHist.sessionId !== state.selectedId) {
        composerHist.sessionId = state.selectedId;
        composerHist.index = -1;
        composerHist.draft = '';
        composerHist.list = [];
      }

      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const explicitSubmitKey = e.ctrlKey || e.metaKey ? 'Return' : '';
        submitRemoteFeedComposer({ explicitSubmitKey });
        return;
      }

      if (!e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && rec) {
        if (e.key === 'ArrowUp') {
          const onFirstLine = !dom.feedComposerInput.value
            .slice(0, dom.feedComposerInput.selectionStart || 0)
            .includes('\n');
          if (onFirstLine) {
            const list =
              composerHist.index !== -1 ? composerHist.list : collectRemotePromptHistory(rec);
            if (list.length > 0) {
              e.preventDefault();
              if (composerHist.index === -1) {
                composerHist.draft = dom.feedComposerInput.value;
                composerHist.list = list;
                composerHist.index = list.length - 1;
              } else if (composerHist.index > 0) {
                composerHist.index -= 1;
              }
              composerHist.applying = true;
              dom.feedComposerInput.value = composerHist.list[composerHist.index] || '';
              autoSizeFeedComposer();
              dom.feedComposerInput.setSelectionRange(
                dom.feedComposerInput.value.length,
                dom.feedComposerInput.value.length
              );
              composerHist.applying = false;
              return;
            }
            if (!dom.feedComposerInput.value) {
              e.preventDefault();
              sendInputToSession(rec, { key: 'Up' });
              return;
            }
          }
        } else if (e.key === 'ArrowDown') {
          const onLastLine = !dom.feedComposerInput.value
            .slice(dom.feedComposerInput.selectionEnd || 0)
            .includes('\n');
          if (composerHist.index !== -1 && onLastLine) {
            e.preventDefault();
            composerHist.applying = true;
            if (composerHist.index < composerHist.list.length - 1) {
              composerHist.index += 1;
              dom.feedComposerInput.value = composerHist.list[composerHist.index] || '';
            } else {
              composerHist.index = -1;
              dom.feedComposerInput.value = composerHist.draft;
            }
            autoSizeFeedComposer();
            dom.feedComposerInput.setSelectionRange(
              dom.feedComposerInput.value.length,
              dom.feedComposerInput.value.length
            );
            composerHist.applying = false;
            return;
          }
          if (!dom.feedComposerInput.value && collectRemotePromptHistory(rec).length === 0) {
            e.preventDefault();
            sendInputToSession(rec, { key: 'Down' });
            return;
          }
        }
      }
    });

    dom.feedComposerInput.addEventListener('input', () => {
      autoSizeFeedComposer();
      if (!composerHist.applying) {
        composerHist.index = -1;
      }
    });

    // Mobile Keybar & Line Input for xterm.js
    dom.btnToggleLineInput.addEventListener('click', () => {
      const hidden = dom.termQuickLineForm.classList.toggle('hidden');
      dom.btnToggleLineInput.classList.toggle('active', !hidden);
      if (!hidden) dom.termQuickLineInput.focus();
      fitXtermIfNeeded();
    });

    dom.termQuickLineForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const rec = state.selectedId ? state.sessions.get(state.selectedId) : null;
      if (!rec) return;
      const val = dom.termQuickLineInput.value;
      dom.termQuickLineInput.value = '';
      if (rec.isExternal) {
        if (!val) sendInputToSession(rec, { key: 'Return' });
        else sendInputToSession(rec, { text: val, submit: true });
      } else {
        sendInputToSession(rec, { rawPtyData: `${val}\r` });
      }
    });

    dom.modCtrlBtn.addEventListener('click', () => {
      setModifiers(!state.ctrlArmed, state.altArmed);
      if (state.xterm) state.xterm.focus();
    });

    dom.modAltBtn.addEventListener('click', () => {
      setModifiers(state.ctrlArmed, !state.altArmed);
      if (state.xterm) state.xterm.focus();
    });

    const MKEY_SEQUENCES = {
      esc: { pty: '\x1b', extKey: 'Escape' },
      tab: { pty: '\t', extKey: 'Tab' },
      up: { pty: '\x1b[A', extKey: 'Up' },
      down: { pty: '\x1b[B', extKey: 'Down' },
      left: { pty: '\x1b[D', extKey: 'Left' },
      right: { pty: '\x1b[C', extKey: 'Right' },
      y_enter: { pty: 'y\r', extText: 'y', submit: true },
      n_enter: { pty: 'n\r', extText: 'n', submit: true },
      ctrl_c: { pty: '\x03', extKey: 'ctrl+c' },
      enter: { pty: '\r', extKey: 'Return' },
    };

    for (const btn of document.querySelectorAll('.mobile-keybar .m-key[data-mkey]')) {
      btn.addEventListener('click', () => {
        const rec = state.selectedId ? state.sessions.get(state.selectedId) : null;
        if (!rec) return;
        const spec = MKEY_SEQUENCES[btn.dataset.mkey];
        if (!spec) return;
        if (rec.isExternal) {
          if (spec.extKey) sendInputToSession(rec, { key: spec.extKey });
          else if (spec.extText) sendInputToSession(rec, { text: spec.extText, submit: spec.submit });
        } else {
          sendInputToSession(rec, { rawPtyData: spec.pty });
          if (state.xterm) state.xterm.focus();
        }
      });
    }

    // New Terminal Modal
    const openNewModal = () => {
      const cur = state.selectedId ? state.sessions.get(state.selectedId) : null;
      dom.newTermCmd.value = '';
      dom.newTermTitle.value = '';
      dom.newTermCwd.value = (cur && cur.summary && cur.summary.cwd) || state.homeDir || '';
      dom.newTermModal.classList.remove('hidden');
      dom.newTermCmd.focus();
    };
    const closeNewModal = () => dom.newTermModal.classList.add('hidden');

    dom.btnOpenNewModal.addEventListener('click', openNewModal);
    dom.btnEmptyNewTerm.addEventListener('click', openNewModal);
    dom.btnCloseNewModal.addEventListener('click', closeNewModal);
    dom.btnCancelNewModal.addEventListener('click', closeNewModal);
    dom.newTermModal.addEventListener('click', (e) => {
      if (e.target === dom.newTermModal) closeNewModal();
    });

    dom.newTermForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const cmd = dom.newTermCmd.value.trim();
      const cwd = dom.newTermCwd.value.trim() || state.homeDir;
      const title = dom.newTermTitle.value.trim();
      closeNewModal();
      await createRemoteTerminal({
        title,
        cwd,
        initialCommand: cmd,
      });
    });

    window.addEventListener('resize', () => {
      fitXtermIfNeeded();
    });
    window.addEventListener('focus', () => {
      pollRemoteStateSnapshot();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) pollRemoteStateSnapshot();
    });
  }

  async function boot() {
    wireEvents();

    const params = new URLSearchParams(window.location.search);
    const hadAuthErr = params.get('auth_error');
    if (hadAuthErr) {
      window.history.replaceState({}, '', '/');
    }

    try {
      const status = await fetch('/api/v1/auth/status', { credentials: 'same-origin' }).then((r) =>
        r.json()
      );
      if (status && status.hostName) {
        const hostPart = status.dnsName || status.tailscaleIp || status.hostName;
        dom.authHostLabel.textContent = `Host: ${status.hostName} (${hostPart})`;
      }
      if (status && status.authenticated) {
        if (status.sessionToken) {
          localStorage.setItem('climates_session_tok', status.sessionToken);
        }
        showWorkspace();
      } else {
        const savedSid = localStorage.getItem('climates_session_tok');
        if (savedSid && !hadAuthErr) {
          const restored = await fetch('/api/v1/auth/restore', {
            method: 'POST',
            headers: { Authorization: `Bearer ${savedSid}` },
            credentials: 'same-origin',
          }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
          if (restored && restored.ok) {
            showWorkspace();
            return;
          }
          localStorage.removeItem('climates_session_tok');
        }
        showAuthGate(hadAuthErr ? 'Pairing link expired or invalid token.' : '');
      }
    } catch {
      showAuthGate('Unable to reach CLImates server.');
    }
  }

  boot();
})();
