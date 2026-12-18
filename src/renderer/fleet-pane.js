/* global window, document */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ClimatesFleetPane = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function formatDurationShort(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${h}h ${m}m`;
  }

  function formatRelativeAgo(tsMs) {
    const n = Number(tsMs) || 0;
    if (!n) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - n) / 1000));
    if (diffSec < 15) return 'just now';
    if (diffSec < 60) return `${diffSec}s ago`;
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    return `${Math.floor(diffSec / 86400)}d ago`;
  }

  function activityBadgeMeta(stateStr) {
    const st = String(stateStr || '').toLowerCase();
    if (st === 'tool_running' || st === 'working' || st === 'running') {
      return { cls: 'is-working', label: '● Working' };
    }
    if (st === 'thinking') {
      return { cls: 'is-working', label: '💭 Thinking' };
    }
    if (st === 'scheduled') {
      return { cls: 'is-sched', label: '⏰ Scheduled' };
    }
    if (st === 'needs_action' || st === 'question' || st === 'approval') {
      return { cls: 'is-warn', label: '⚡ Needs Input' };
    }
    if (st === 'error' || st === 'failed') {
      return { cls: 'is-err', label: '✕ Error' };
    }
    if (st === 'killed') {
      return { cls: 'is-muted', label: '✕ Stopped' };
    }
    return { cls: 'is-standby', label: '✓ Standby' };
  }

  function categoryIcon(cat) {
    if (cat === 'server') return '🌐';
    if (cat === 'build') return '🔨';
    if (cat === 'ops') return '🛡';
    if (cat === 'ai') return '🤖';
    return '▶';
  }

  /**
   * Compute total active subagents + running CLI tasks + live OS child processes across one or all sessions
   * for toolbar badge display (`🤖 Fleet 3`).
   */
  function computeWorkspaceFleetTotals(sessionsList = []) {
    let activeSubagents = 0;
    let totalSubagents = 0;
    let runningTasks = 0;
    let osProcesses = 0;
    let workingAgents = 0;

    for (const rec of sessionsList) {
      const s = (rec && rec.summary) || rec || {};
      if (s.isMidTurn || s.cliPhase === 'thinking' || s.cliPhase === 'tool_running') {
        workingAgents += 1;
      }
      const fl = s.fleet;
      if (fl && fl.counts) {
        activeSubagents += Number(fl.counts.subagentsActive) || 0;
        totalSubagents += Number(fl.counts.subagentsTotal) || 0;
        runningTasks += Number(fl.counts.tasksRunning) || 0;
        osProcesses += Number(fl.counts.osProcesses) || 0;
      }
    }

    return {
      workingAgents,
      activeSubagents,
      totalSubagents,
      runningTasks,
      osProcesses,
      activeBadgeCount: activeSubagents + runningTasks + osProcesses,
    };
  }

  /**
   * Mounts the Right-Side Agent Fleet, Tracked Processes, & Conversation Reader Controller.
   */
  function mountFleetPane(opts = {}) {
    const {
      containerEl,
      getSessions, // () => Array<{ id, title, isExternal, summary }>
      getFocusedSessionId, // () => string | null
      onSelectSession, // (sessionId) => void
      onClosePane, // () => void
      onListConversations, // async () => { ok, conversations }
      onReadConversation, // async ({ cliBrand, conversationId, parentSessionId, cwd }) => readerPayload
      onReadConversationArtifact, // async ({ cliBrand, conversationId, parentSessionId, cwd, filePath }) => artifactRes
      onLoadConversationAssetUrl, // async ({ cliBrand, conversationId, parentSessionId, cwd, filePath }) => urlOrDataUrl
      onReadFleetTaskLog, // async (sessionId, taskId) => { ok, logText }
      onOpenExternalUrl, // (url) => void
      onCopyText, // (text) => void
    } = opts;

    if (!containerEl || typeof document === 'undefined') return null;

    const state = {
      activeTab: 'fleet', // 'fleet' | 'conversations'
      processScope: 'focused', // 'focused' | 'all'
      showCompletedTasks: false,
      checklistExpanded: false,
      catalogItems: [],
      catalogLoading: false,
      catalogLoadedAt: 0,
      catalogSearch: '',
      catalogFilter: 'all', // 'all' | 'subagents' | 'antigravity' | 'claude' | 'codex'
      lastSig: '',
      readerOpen: false,
      readerTarget: null, // { cliBrand, conversationId, parentSessionId, cwd }
      readerData: null,
      readerLoading: false,
      readerSearch: '',
      readerLiveFollow: true,
      readerPollTimer: null,
      taskLogModal: null,
    };

    containerEl.classList.add('fp-pane-root');

    // Build Persistent Header + Search/Subbar + Scroll Body inside `containerEl`
    const headerEl = document.createElement('div');
    headerEl.className = 'fp-header';

    const titleRow = document.createElement('div');
    titleRow.className = 'fp-title-row';

    const titleLeft = document.createElement('div');
    titleLeft.className = 'fp-title-left';
    const titleTxt = document.createElement('span');
    titleTxt.className = 'fp-title-text';
    titleTxt.textContent = '🤖 Fleet & Processes';
    const countBadge = document.createElement('span');
    countBadge.className = 'fp-live-pill hidden';
    titleLeft.append(titleTxt, countBadge);

    const headerBtns = document.createElement('div');
    headerBtns.className = 'fp-header-btns';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'fp-icon-btn';
    closeBtn.textContent = '▸';
    closeBtn.title = 'Collapse Fleet & Processes Right Pane (Alt+F)';
    closeBtn.addEventListener('click', () => {
      if (typeof onClosePane === 'function') onClosePane();
    });
    headerBtns.appendChild(closeBtn);
    titleRow.append(titleLeft, headerBtns);

    const tabsRow = document.createElement('div');
    tabsRow.className = 'fp-tabs-row';

    const tabFleetBtn = document.createElement('button');
    tabFleetBtn.type = 'button';
    tabFleetBtn.className = 'fp-tab-btn is-active';
    tabFleetBtn.textContent = '⚡ Live Fleet & Tasks';
    tabFleetBtn.addEventListener('click', () => {
      state.activeTab = 'fleet';
      state.lastSig = '';
      syncTabsUi();
      renderBody(true);
    });

    const tabConvBtn = document.createElement('button');
    tabConvBtn.type = 'button';
    tabConvBtn.className = 'fp-tab-btn';
    tabConvBtn.textContent = '📖 Peek Conversations';
    tabConvBtn.addEventListener('click', () => {
      state.activeTab = 'conversations';
      state.lastSig = '';
      syncTabsUi();
      loadCatalogIfNeeded(true);
      renderBody(true);
    });

    tabsRow.append(tabFleetBtn, tabConvBtn);
    headerEl.append(titleRow, tabsRow);

    // Sub-toolbar for Conversations search/filter (kept outside scroll rebuild so typing never loses focus!)
    const convControlsEl = document.createElement('div');
    convControlsEl.className = 'fp-conv-controls hidden';

    const searchRow = document.createElement('div');
    searchRow.className = 'fp-search-row';
    const searchInp = document.createElement('input');
    searchInp.type = 'text';
    searchInp.className = 'fp-search-input';
    searchInp.placeholder = 'Search conversations, subagent roles, folders…';
    searchInp.addEventListener('input', () => {
      state.catalogSearch = searchInp.value;
      renderConversationsList();
    });
    const refreshCatBtn = document.createElement('button');
    refreshCatBtn.type = 'button';
    refreshCatBtn.className = 'fp-mini-btn';
    refreshCatBtn.textContent = '↻';
    refreshCatBtn.title = 'Refresh conversations list';
    refreshCatBtn.addEventListener('click', () => loadCatalogIfNeeded(true));
    searchRow.append(searchInp, refreshCatBtn);

    const filterRow = document.createElement('div');
    filterRow.className = 'fp-filter-pills';
    const FILTERS = [
      { id: 'all', label: 'All' },
      { id: 'subagents', label: '🤖 Subagents' },
      { id: 'antigravity', label: '✦ AGY' },
      { id: 'claude', label: '✳ Claude' },
      { id: 'codex', label: '◈ Codex' },
    ];
    for (const f of FILTERS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.filter = f.id;
      b.className = `fp-filter-pill${state.catalogFilter === f.id ? ' is-active' : ''}`;
      b.textContent = f.label;
      b.addEventListener('click', () => {
        state.catalogFilter = f.id;
        for (const el of filterRow.querySelectorAll('.fp-filter-pill')) {
          el.classList.toggle('is-active', el.dataset.filter === f.id);
        }
        renderConversationsList();
      });
      filterRow.appendChild(b);
    }
    convControlsEl.append(searchRow, filterRow);

    const bodyEl = document.createElement('div');
    bodyEl.className = 'fp-body-scroll';

    containerEl.innerHTML = '';
    containerEl.append(headerEl, convControlsEl, bodyEl);

    function syncTabsUi() {
      tabFleetBtn.classList.toggle('is-active', state.activeTab === 'fleet');
      tabConvBtn.classList.toggle('is-active', state.activeTab === 'conversations');
      convControlsEl.classList.toggle('hidden', state.activeTab !== 'conversations');
    }

    async function loadCatalogIfNeeded(force = false) {
      if (typeof onListConversations !== 'function') return;
      if (state.catalogLoading) return;
      if (!force && Date.now() - state.catalogLoadedAt < 4000 && state.catalogItems.length > 0) {
        return;
      }
      state.catalogLoading = true;
      if (state.activeTab === 'conversations') renderConversationsList();
      try {
        const res = await onListConversations();
        if (res && Array.isArray(res.conversations)) {
          state.catalogItems = res.conversations;
          state.catalogLoadedAt = Date.now();
        }
      } catch {
        // keep cached items
      } finally {
        state.catalogLoading = false;
        if (state.activeTab === 'conversations') renderConversationsList();
      }
    }

    // ========================================================================
    // FULL RICH CONVERSATION READER MODAL (`👁 Peek`)
    // ========================================================================

    let readerOverlay = null;
    let readerTitleEl = null;
    let readerMetaEl = null;
    let readerSiblingsEl = null;
    let readerFeedScrollEl = null;
    let readerSearchInp = null;
    let readerFollowBtn = null;

    function ensureReaderModalDom() {
      if (readerOverlay) return;
      readerOverlay = document.createElement('div');
      readerOverlay.id = 'climatesConvReaderOverlay';
      readerOverlay.className = 'cr-overlay hidden';
      readerOverlay.setAttribute('role', 'dialog');
      readerOverlay.setAttribute('aria-modal', 'true');
      readerOverlay.setAttribute('aria-label', 'Conversation Reader');

      const sheet = document.createElement('div');
      sheet.className = 'cr-sheet';

      const head = document.createElement('div');
      head.className = 'cr-head';

      const headInfo = document.createElement('div');
      headInfo.className = 'cr-head-info';
      readerTitleEl = document.createElement('div');
      readerTitleEl.className = 'cr-title';
      readerMetaEl = document.createElement('div');
      readerMetaEl.className = 'cr-meta';
      headInfo.append(readerTitleEl, readerMetaEl);

      const headActions = document.createElement('div');
      headActions.className = 'cr-head-actions';

      readerSearchInp = document.createElement('input');
      readerSearchInp.type = 'text';
      readerSearchInp.className = 'cr-search-input';
      readerSearchInp.placeholder = '⌕ Filter messages, tools, files…';
      readerSearchInp.addEventListener('input', () => {
        state.readerSearch = readerSearchInp.value;
        renderReaderTranscriptContent({ preserveScroll: true });
      });

      readerFollowBtn = document.createElement('button');
      readerFollowBtn.type = 'button';
      readerFollowBtn.className = 'fp-mini-btn is-active';
      readerFollowBtn.textContent = '● Live Follow';
      readerFollowBtn.title = 'Auto-refresh every 2.2s while agent/subagent is working';
      readerFollowBtn.addEventListener('click', () => {
        state.readerLiveFollow = !state.readerLiveFollow;
        readerFollowBtn.classList.toggle('is-active', state.readerLiveFollow);
        readerFollowBtn.textContent = state.readerLiveFollow ? '● Live Follow' : '○ Paused';
      });

      const refreshBtn = document.createElement('button');
      refreshBtn.type = 'button';
      refreshBtn.className = 'fp-mini-btn';
      refreshBtn.textContent = '↻';
      refreshBtn.title = 'Refresh conversation now';
      refreshBtn.addEventListener('click', () => fetchAndRenderReader({ isPoll: false }));

      const topBtn = document.createElement('button');
      topBtn.type = 'button';
      topBtn.className = 'fp-mini-btn';
      topBtn.textContent = '⬆';
      topBtn.title = 'Scroll to start of conversation';
      topBtn.addEventListener('click', () => {
        if (readerFeedScrollEl) readerFeedScrollEl.scrollTop = 0;
      });

      const botBtn = document.createElement('button');
      botBtn.type = 'button';
      botBtn.className = 'fp-mini-btn';
      botBtn.textContent = '⬇';
      botBtn.title = 'Jump to latest message';
      botBtn.addEventListener('click', () => {
        if (readerFeedScrollEl) readerFeedScrollEl.scrollTop = readerFeedScrollEl.scrollHeight;
      });

      const closeReaderBtn = document.createElement('button');
      closeReaderBtn.type = 'button';
      closeReaderBtn.className = 'clm-close-btn';
      closeReaderBtn.textContent = '✕';
      closeReaderBtn.title = 'Close Conversation Reader (Esc)';
      closeReaderBtn.addEventListener('click', closeConversationReader);

      headActions.append(
        readerSearchInp,
        readerFollowBtn,
        refreshBtn,
        topBtn,
        botBtn,
        closeReaderBtn
      );
      head.append(headInfo, headActions);

      readerSiblingsEl = document.createElement('div');
      readerSiblingsEl.className = 'cr-siblings-bar hidden';

      readerFeedScrollEl = document.createElement('div');
      readerFeedScrollEl.className = 'cr-feed-scroll rich-feed-scroll';

      const foot = document.createElement('div');
      foot.className = 'cr-foot-note';
      foot.textContent =
        'Read-only Peek Mode — Safely inspect subagents, active fleet agents, and past conversations without disturbing running CLIs';

      sheet.append(head, readerSiblingsEl, readerFeedScrollEl, foot);
      readerOverlay.appendChild(sheet);

      readerOverlay.addEventListener('mousedown', (e) => {
        if (e.target === readerOverlay) closeConversationReader();
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && state.readerOpen) {
          // Do not close reader if an inner Artifact Viewer or Picture Lightbox is open on top!
          const artModal = document.getElementById('rtArtifactViewerOverlay');
          const lbModal = document.getElementById('rtImageLightboxOverlay');
          if (
            (artModal && !artModal.classList.contains('hidden')) ||
            (lbModal && !lbModal.classList.contains('hidden'))
          ) {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          closeConversationReader();
        }
      });

      document.body.appendChild(readerOverlay);
    }

    function closeConversationReader() {
      state.readerOpen = false;
      if (state.readerPollTimer) {
        clearInterval(state.readerPollTimer);
        state.readerPollTimer = null;
      }
      if (readerOverlay) {
        readerOverlay.classList.add('hidden');
      }
    }

    function filterReaderFeed(feed, query) {
      const q = String(query || '').trim().toLowerCase();
      if (!q) return feed;
      return (feed || []).filter((item) => {
        if (!item) return false;
        if (item.text && item.text.toLowerCase().includes(q)) return true;
        if (item.thinking && item.thinking.toLowerCase().includes(q)) return true;
        if (Array.isArray(item.tools)) {
          return item.tools.some(
            (t) =>
              (t.name && t.name.toLowerCase().includes(q)) ||
              (t.summary && t.summary.toLowerCase().includes(q)) ||
              (t.detail && t.detail.toLowerCase().includes(q))
          );
        }
        return false;
      });
    }

    function renderReaderTranscriptContent({ preserveScroll = false, stickBottom = false } = {}) {
      if (!readerFeedScrollEl || !state.readerData) return;
      const d = state.readerData;
      const prevTop = readerFeedScrollEl.scrollTop;
      const wasNearBottom =
        readerFeedScrollEl.scrollHeight -
          readerFeedScrollEl.scrollTop -
          readerFeedScrollEl.clientHeight <
        120;

      // Header metadata
      const badgePrefix = d.isSubagent ? '🤖 SUBAGENT' : `✦ ${d.cliShort || d.cliBrand}`;
      readerTitleEl.textContent = `${badgePrefix} · ${d.title || d.conversationId}`;
      const metaParts = [];
      if (d.modelShort || d.modelName) metaParts.push(d.modelName || d.modelShort);
      if (d.stepCount) metaParts.push(`${d.stepCount} steps`);
      if (d.cwd) metaParts.push(d.cwd);
      if (d.updatedAtMs) metaParts.push(`Updated ${formatRelativeAgo(d.updatedAtMs)}`);
      readerMetaEl.textContent = metaParts.join('  ·  ');

      // Fleet Team Switcher Strip (Coordinator + all sibling Subagents!)
      readerSiblingsEl.innerHTML = '';
      if (Array.isArray(d.siblings) && d.siblings.length > 1) {
        readerSiblingsEl.classList.remove('hidden');
        const stripLbl = document.createElement('span');
        stripLbl.className = 'cr-sib-label';
        stripLbl.textContent = 'Fleet Team:';
        readerSiblingsEl.appendChild(stripLbl);

        for (const sib of d.siblings) {
          const pill = document.createElement('button');
          pill.type = 'button';
          const isCur = sib.id === d.conversationId;
          pill.className = `cr-sib-pill${isCur ? ' is-active' : ''}`;
          const dot =
            sib.activityState === 'tool_running' ||
            sib.activityState === 'thinking' ||
            sib.activityState === 'working'
              ? '● '
              : '';
          pill.textContent = `${dot}${sib.label}`;
          if (sib.modelShort) pill.title = `${sib.title} (${sib.modelShort})`;
          pill.addEventListener('click', () => {
            if (isCur) return;
            openConversationReader({
              cliBrand: d.cliBrand,
              conversationId: sib.id,
              parentSessionId: sib.parentSessionId || '',
              cwd: d.cwd || '',
            });
          });
          readerSiblingsEl.appendChild(pill);
        }
      } else {
        readerSiblingsEl.classList.add('hidden');
      }

      const filtered = filterReaderFeed(d.feed || [], state.readerSearch);
      const targetReq = state.readerTarget || {};

      if (
        window.ClimatesRichTranscript &&
        typeof window.ClimatesRichTranscript.renderSessionTranscript === 'function'
      ) {
        window.ClimatesRichTranscript.renderSessionTranscript(readerFeedScrollEl, {
          sessionId: (d.virtualSummary && d.virtualSummary.id) || d.conversationId,
          summary: d.virtualSummary || {
            id: d.conversationId,
            cliBrand: d.cliBrand,
            cwd: d.cwd,
            feed: filtered,
            artifacts: d.artifacts || [],
          },
          fullFeedOverride: filtered,
          artifactsOverride: d.artifacts || [],
          onCopyText,
          onOpenExternalUrl,
          loadAssetUrl:
            typeof onLoadConversationAssetUrl === 'function'
              ? (filePath) =>
                  onLoadConversationAssetUrl({
                    ...targetReq,
                    filePath,
                  })
              : undefined,
          readArtifact:
            typeof onReadConversationArtifact === 'function'
              ? (filePath) =>
                  onReadConversationArtifact({
                    ...targetReq,
                    filePath,
                  })
              : undefined,
          emptyFallbackTitle: d.isSubagent ? 'Subagent Transcript' : 'Conversation Transcript',
          emptyFallbackText: state.readerSearch
            ? `No turns matched filter "${state.readerSearch}".`
            : 'No conversation turns recorded yet.',
        });
      } else {
        readerFeedScrollEl.textContent = JSON.stringify(filtered, null, 2);
      }

      if (stickBottom || (preserveScroll && wasNearBottom)) {
        readerFeedScrollEl.scrollTop = readerFeedScrollEl.scrollHeight;
      } else if (preserveScroll) {
        readerFeedScrollEl.scrollTop = prevTop;
      }
    }

    async function fetchAndRenderReader({ isPoll = false, stickBottom = false } = {}) {
      if (!state.readerTarget || typeof onReadConversation !== 'function') return;
      if (state.readerLoading) return;
      state.readerLoading = true;
      if (!isPoll && readerFeedScrollEl && !state.readerData) {
        readerFeedScrollEl.innerHTML = '<div class="fp-empty-note">Loading conversation…</div>';
      }
      try {
        const res = await onReadConversation(state.readerTarget);
        if (res && res.ok) {
          const prevSig = state.readerData
            ? `${state.readerData.conversationId}:${(state.readerData.feed || []).length}:${state.readerData.updatedAtMs}`
            : '';
          const nextSig = `${res.conversationId}:${(res.feed || []).length}:${res.updatedAtMs}`;
          state.readerData = res;
          if (!isPoll || prevSig !== nextSig) {
            renderReaderTranscriptContent({
              preserveScroll: isPoll,
              stickBottom: stickBottom && !isPoll,
            });
          }
        } else if (!isPoll && readerFeedScrollEl) {
          readerFeedScrollEl.innerHTML = `<div class="fp-empty-note">${
            (res && res.error) || 'Conversation could not be loaded.'
          }</div>`;
        }
      } catch (err) {
        if (!isPoll && readerFeedScrollEl) {
          readerFeedScrollEl.innerHTML = `<div class="fp-empty-note">${
            (err && err.message) || 'Failed to read conversation.'
          }</div>`;
        }
      } finally {
        state.readerLoading = false;
      }
    }

    function openConversationReader({
      cliBrand = 'antigravity',
      conversationId = '',
      parentSessionId = '',
      cwd = '',
    } = {}) {
      if (!conversationId) return;
      ensureReaderModalDom();
      state.readerOpen = true;
      state.readerTarget = { cliBrand, conversationId, parentSessionId, cwd };
      state.readerData = null;
      state.readerSearch = '';
      if (readerSearchInp) readerSearchInp.value = '';
      readerTitleEl.textContent = '📖 Loading Conversation…';
      readerMetaEl.textContent = conversationId;
      readerOverlay.classList.remove('hidden');

      fetchAndRenderReader({ isPoll: false, stickBottom: true });

      if (state.readerPollTimer) clearInterval(state.readerPollTimer);
      state.readerPollTimer = setInterval(() => {
        if (state.readerOpen && state.readerLiveFollow && !document.hidden) {
          fetchAndRenderReader({ isPoll: true });
        }
      }, 2200);
    }

    // ========================================================================
    // TASK LOG VIEWER MODAL (`📄 Full Log`)
    // ========================================================================

    async function openTaskLogViewer(sessionId, taskObj) {
      if (typeof onReadFleetTaskLog !== 'function' || !sessionId || !taskObj) return;
      const prev = document.getElementById('climatesTaskLogModal');
      if (prev) prev.remove();

      const ov = document.createElement('div');
      ov.id = 'climatesTaskLogModal';
      ov.className = 'cr-overlay';

      const sheet = document.createElement('div');
      sheet.className = 'cr-sheet is-task-log';

      const head = document.createElement('div');
      head.className = 'cr-head';
      const info = document.createElement('div');
      info.className = 'cr-head-info';
      const tEl = document.createElement('div');
      tEl.className = 'cr-title';
      tEl.textContent = `📄 CLI Task Log — ${taskObj.summary || taskObj.shortId}`;
      const mEl = document.createElement('div');
      mEl.className = 'cr-meta';
      mEl.textContent = taskObj.command || taskObj.id;
      info.append(tEl, mEl);

      const acts = document.createElement('div');
      acts.className = 'cr-head-actions';
      const refBtn = document.createElement('button');
      refBtn.type = 'button';
      refBtn.className = 'fp-mini-btn';
      refBtn.textContent = '↻ Refresh';
      const xBtn = document.createElement('button');
      xBtn.type = 'button';
      xBtn.className = 'clm-close-btn';
      xBtn.textContent = '✕';
      acts.append(refBtn, xBtn);
      head.append(info, acts);

      const pre = document.createElement('pre');
      pre.className = 'fp-task-full-pre';
      pre.textContent = 'Loading task log…';

      sheet.append(head, pre);
      ov.appendChild(sheet);
      document.body.appendChild(ov);

      let timer = null;
      const closeLog = () => {
        if (timer) clearInterval(timer);
        ov.remove();
      };
      xBtn.addEventListener('click', closeLog);
      ov.addEventListener('mousedown', (e) => {
        if (e.target === ov) closeLog();
      });

      const loadLog = async () => {
        try {
          const res = await onReadFleetTaskLog(sessionId, taskObj.shortId || taskObj.id);
          if (res && res.ok) {
            pre.textContent = res.logText || '(Log is currently empty)';
            pre.scrollTop = pre.scrollHeight;
          } else {
            pre.textContent = (res && res.error) || 'Log unavailable.';
          }
        } catch {
          pre.textContent = 'Could not read task log.';
        }
      };

      refBtn.addEventListener('click', loadLog);
      await loadLog();
      if (taskObj.status === 'running') {
        timer = setInterval(loadLog, 2000);
      }
    }

    // ========================================================================
    // RENDER: `📖 Peek Conversations` TAB
    // ========================================================================

    function renderConversationsList() {
      if (state.activeTab !== 'conversations') return;
      bodyEl.innerHTML = '';

      if (state.catalogLoading && state.catalogItems.length === 0) {
        const loading = document.createElement('div');
        loading.className = 'fp-empty-note';
        loading.textContent = 'Scanning Antigravity, Claude Code, and Codex conversations…';
        bodyEl.appendChild(loading);
        return;
      }

      const sessions = typeof getSessions === 'function' ? getSessions() : [];
      const liveSessionIds = new Set();
      for (const rec of sessions) {
        const sid = rec && rec.summary && rec.summary.sessionId;
        if (sid) liveSessionIds.add(sid);
      }

      const q = String(state.catalogSearch || '').trim().toLowerCase();
      const filtered = state.catalogItems.filter((item) => {
        if (!item) return false;
        if (state.catalogFilter === 'subagents' && !item.isSubagent) return false;
        if (
          state.catalogFilter !== 'all' &&
          state.catalogFilter !== 'subagents' &&
          item.cliBrand !== state.catalogFilter
        ) {
          return false;
        }
        if (!q) return true;
        return (
          (item.title && item.title.toLowerCase().includes(q)) ||
          (item.subtitle && item.subtitle.toLowerCase().includes(q)) ||
          (item.role && item.role.toLowerCase().includes(q)) ||
          (item.projectName && item.projectName.toLowerCase().includes(q)) ||
          (item.cwd && item.cwd.toLowerCase().includes(q)) ||
          (item.modelShort && item.modelShort.toLowerCase().includes(q))
        );
      });

      if (filtered.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'fp-empty-note';
        empty.textContent = q
          ? `No conversations matched "${state.catalogSearch}".`
          : 'No conversations found yet.';
        bodyEl.appendChild(empty);
        return;
      }

      const listWrap = document.createElement('div');
      listWrap.className = 'fp-card-list';

      for (const item of filtered) {
        const card = document.createElement('div');
        card.className = `fp-item-card is-clickable${item.isSubagent ? ' is-subagent' : ''}`;

        const top = document.createElement('div');
        top.className = 'fp-card-top';

        const badge = document.createElement('span');
        badge.className = `fp-brand-tag brand-${item.cliBrand}`;
        badge.textContent = item.isSubagent ? `🤖 ${item.cliShort} SUB` : item.cliShort;
        top.appendChild(badge);

        if (liveSessionIds.has(item.id) || (item.parentSessionId && liveSessionIds.has(item.parentSessionId))) {
          const liveDot = document.createElement('span');
          liveDot.className = 'fp-badge is-working';
          liveDot.textContent = '● Active Session';
          top.appendChild(liveDot);
        } else if (item.subagentCount > 0) {
          const subCnt = document.createElement('span');
          subCnt.className = 'fp-badge is-standby';
          subCnt.textContent = `🤖 ${item.subagentCount} subagents`;
          top.appendChild(subCnt);
        }

        const peekBtn = document.createElement('button');
        peekBtn.type = 'button';
        peekBtn.className = 'fp-peek-btn';
        peekBtn.textContent = '👁 Peek';
        top.appendChild(peekBtn);
        card.appendChild(top);

        const titleEl = document.createElement('div');
        titleEl.className = 'fp-card-title';
        titleEl.textContent = item.title;
        card.appendChild(titleEl);

        const metaRow = document.createElement('div');
        metaRow.className = 'fp-card-meta';
        const parts = [];
        if (item.projectName) parts.push(`📁 ${item.projectName}`);
        if (item.modelShort) parts.push(item.modelShort);
        if (item.updatedAtMs) parts.push(formatRelativeAgo(item.updatedAtMs));
        metaRow.textContent = parts.join(' · ');
        card.appendChild(metaRow);

        card.addEventListener('click', () => {
          openConversationReader({
            cliBrand: item.cliBrand,
            conversationId: item.id,
            parentSessionId: item.parentSessionId || '',
            cwd: item.cwd || '',
          });
        });

        listWrap.appendChild(card);
      }

      bodyEl.appendChild(listWrap);
    }

    // ========================================================================
    // RENDER: `⚡ Live Fleet & Tasks` TAB
    // ========================================================================

    function buildSubagentCard(sub, parentSessionSummary) {
      const card = document.createElement('div');
      card.className = `fp-item-card fp-subagent-card${sub.depth > 1 ? ' is-nested' : ''}`;

      const top = document.createElement('div');
      top.className = 'fp-card-top';

      const roleWrap = document.createElement('div');
      roleWrap.className = 'fp-role-wrap';
      const icon = document.createElement('span');
      icon.textContent = sub.typeName === 'swarm' ? '🐝' : sub.typeName === 'research' ? '🔎' : '🤖';
      const roleName = document.createElement('span');
      roleName.className = 'fp-card-title';
      roleName.textContent = sub.role;
      roleWrap.append(icon, roleName);

      const bMeta = activityBadgeMeta(sub.activityState);
      const stBadge = document.createElement('span');
      stBadge.className = `fp-badge ${bMeta.cls}`;
      stBadge.textContent = bMeta.label;

      top.append(roleWrap, stBadge);
      card.appendChild(top);

      // Action / What the subagent is doing right now
      const doing = document.createElement('div');
      doing.className = 'fp-doing-line';
      doing.textContent = sub.currentAction || 'Standby';
      card.appendChild(doing);

      // Subagent step checklist bar if present
      if (sub.checklist && sub.checklist.totalCount > 0) {
        const clMini = document.createElement('div');
        clMini.className = 'fp-mini-progress';
        const pct = Math.round((sub.checklist.doneCount / sub.checklist.totalCount) * 100);
        clMini.innerHTML = `<div class="fp-prog-track"><div class="fp-prog-fill" style="width:${pct}%"></div></div><span>${sub.checklist.doneCount}/${sub.checklist.totalCount} steps</span>`;
        card.appendChild(clMini);
      }

      const foot = document.createElement('div');
      foot.className = 'fp-card-foot';

      const meta = document.createElement('span');
      meta.className = 'fp-card-meta';
      const mParts = [];
      if (sub.modelShort) mParts.push(sub.modelShort);
      if (sub.stepCount) mParts.push(`${sub.stepCount} steps`);
      if (sub.updatedAtMs) mParts.push(formatRelativeAgo(sub.updatedAtMs));
      meta.textContent = mParts.join(' · ');
      foot.appendChild(meta);

      if (sub.canInspect && parentSessionSummary) {
        const peekBtn = document.createElement('button');
        peekBtn.type = 'button';
        peekBtn.className = 'fp-peek-btn';
        peekBtn.textContent = '👁 Peek';
        peekBtn.title = 'Open full rich conversation reader for this subagent';
        peekBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          openConversationReader({
            cliBrand: parentSessionSummary.cliBrand || 'antigravity',
            conversationId: sub.id,
            parentSessionId: parentSessionSummary.sessionId || '',
            cwd: parentSessionSummary.cwd || '',
          });
        });
        foot.appendChild(peekBtn);
      }

      card.appendChild(foot);
      return card;
    }

    function buildProcessCard(proc, sessionLabel = '') {
      const card = document.createElement('div');
      card.className = 'fp-item-card fp-proc-card';

      const top = document.createElement('div');
      top.className = 'fp-card-top';

      const left = document.createElement('div');
      left.className = 'fp-role-wrap';
      const catEl = document.createElement('span');
      catEl.textContent = categoryIcon(proc.category);
      const commEl = document.createElement('span');
      commEl.className = 'fp-proc-comm';
      commEl.textContent = sessionLabel ? `${sessionLabel} · ${proc.comm}` : proc.comm;
      left.append(catEl, commEl);

      const right = document.createElement('div');
      right.className = 'fp-proc-badges';
      if (Array.isArray(proc.ports) && proc.ports.length > 0) {
        for (const port of proc.ports.slice(0, 3)) {
          const portBtn = document.createElement('button');
          portBtn.type = 'button';
          portBtn.className = 'fp-port-pill';
          portBtn.textContent = `↗ :${port}`;
          portBtn.title = `Open http://127.0.0.1:${port}`;
          portBtn.addEventListener('click', () => {
            if (typeof onOpenExternalUrl === 'function') {
              onOpenExternalUrl(`http://127.0.0.1:${port}`);
            }
          });
          right.appendChild(portBtn);
        }
      }
      const pidBadge = document.createElement('span');
      pidBadge.className = `fp-badge ${proc.state === 'running' ? 'is-working' : 'is-standby'}`;
      pidBadge.textContent = `PID ${proc.pid}`;
      right.appendChild(pidBadge);

      top.append(left, right);
      card.appendChild(top);

      const cmdEl = document.createElement('code');
      cmdEl.className = 'fp-proc-cmd';
      cmdEl.textContent = proc.command;
      card.appendChild(cmdEl);

      const meta = document.createElement('div');
      meta.className = 'fp-card-meta';
      const parts = [];
      parts.push(proc.state === 'running' ? '● Active CPU' : '● Listening / Running');
      if (proc.elapsedSec > 0) parts.push(`Up ${formatDurationShort(proc.elapsedSec)}`);
      if (proc.rssMb > 0) parts.push(`${proc.rssMb} MB RAM`);
      meta.textContent = parts.join(' · ');
      card.appendChild(meta);

      return card;
    }

    function buildTrackedTaskCard(task, sessionId, sessionLabel = '') {
      const card = document.createElement('div');
      const isRun = task.status === 'running';
      card.className = `fp-item-card fp-task-card${isRun ? ' is-running' : ''}`;

      const top = document.createElement('div');
      top.className = 'fp-card-top';

      const titleWrap = document.createElement('div');
      titleWrap.className = 'fp-role-wrap';
      const ic = document.createElement('span');
      ic.textContent = task.kind === 'schedule' ? '⏰' : task.isDaemon ? '♾' : '⚙';
      const tSpan = document.createElement('span');
      tSpan.className = 'fp-card-title';
      tSpan.textContent =
        (sessionLabel ? `${sessionLabel} · ` : '') + (task.summary || task.shortId);
      titleWrap.append(ic, tSpan);

      const stBadge = document.createElement('span');
      if (isRun) {
        stBadge.className = `fp-badge ${task.kind === 'schedule' ? 'is-sched' : 'is-working'}`;
        stBadge.textContent = task.kind === 'schedule' ? '● Scheduled' : '● Running';
      } else if (task.status === 'failed') {
        stBadge.className = 'fp-badge is-err';
        stBadge.textContent = `✕ Exit ${task.exitCode ?? 1}`;
      } else if (task.status === 'killed') {
        stBadge.className = 'fp-badge is-muted';
        stBadge.textContent = '✕ Killed';
      } else {
        stBadge.className = 'fp-badge is-standby';
        stBadge.textContent = `✓ Done${task.duration ? ` (${task.duration})` : ''}`;
      }

      top.append(titleWrap, stBadge);
      card.appendChild(top);

      if (task.command) {
        const cmdEl = document.createElement('code');
        cmdEl.className = 'fp-proc-cmd';
        cmdEl.textContent = task.command;
        card.appendChild(cmdEl);
      }

      if (Array.isArray(task.logLines) && task.logLines.length > 0) {
        const logPre = document.createElement('pre');
        logPre.className = 'fp-task-log-tail';
        logPre.textContent = task.logLines.join('\n');
        card.appendChild(logPre);
      }

      if (task.hasLog && sessionId) {
        const foot = document.createElement('div');
        foot.className = 'fp-card-foot';
        const idMeta = document.createElement('span');
        idMeta.className = 'fp-card-meta';
        idMeta.textContent = task.shortId;
        const logBtn = document.createElement('button');
        logBtn.type = 'button';
        logBtn.className = 'fp-peek-btn';
        logBtn.textContent = '📄 Full Log';
        logBtn.addEventListener('click', () => openTaskLogViewer(sessionId, task));
        foot.append(idMeta, logBtn);
        card.appendChild(foot);
      }

      return card;
    }

    function renderFleetTab() {
      const sessions = typeof getSessions === 'function' ? getSessions() : [];
      const focusedId = typeof getFocusedSessionId === 'function' ? getFocusedSessionId() : null;
      const focusedRec =
        sessions.find((r) => r && r.id === focusedId) || sessions[0] || null;

      bodyEl.innerHTML = '';

      if (!focusedRec) {
        const empty = document.createElement('div');
        empty.className = 'fp-empty-note';
        empty.textContent = 'No active CLI sessions open yet.';
        bodyEl.appendChild(empty);
        return;
      }

      const fSum = focusedRec.summary || {};
      const fFleet = fSum.fleet || {
        subagents: [],
        swarmTitle: '',
        leadChecklist: null,
        trackedTasks: [],
        osProcesses: [],
      };

      // ---- SECTION 1: FOCUSED SESSION AGENT FLEET & SUBAGENTS ----
      const secAgent = document.createElement('section');
      secAgent.className = 'fp-section';

      const secAgentHead = document.createElement('div');
      secAgentHead.className = 'fp-sec-head';
      const secAgentTitle = document.createElement('span');
      secAgentTitle.className = 'fp-sec-title';
      secAgentTitle.textContent = fFleet.swarmTitle
        ? `🐝 SWARM — ${fFleet.swarmTitle}`
        : `✦ ACTIVE SESSION — ${(focusedRec.title || fSum.fgCommand || focusedRec.id).toUpperCase()}`;
      secAgentHead.appendChild(secAgentTitle);

      if (fSum.cliBrand && fSum.sessionId) {
        const peekLeadBtn = document.createElement('button');
        peekLeadBtn.type = 'button';
        peekLeadBtn.className = 'fp-link-btn';
        peekLeadBtn.textContent = '👁 Peek Reader';
        peekLeadBtn.addEventListener('click', () => {
          openConversationReader({
            cliBrand: fSum.cliBrand,
            conversationId: fSum.sessionId,
            parentSessionId: '',
            cwd: fSum.cwd || '',
          });
        });
        secAgentHead.appendChild(peekLeadBtn);
      }
      secAgent.appendChild(secAgentHead);

      // Lead Coordinator Card + Checklist
      const leadCard = document.createElement('div');
      leadCard.className = 'fp-item-card fp-lead-card';

      const leadTop = document.createElement('div');
      leadTop.className = 'fp-card-top';
      const leadRole = document.createElement('span');
      leadRole.className = 'fp-card-title';
      leadRole.textContent = fSum.cliBrand
        ? `★ ${fSum.cliShort || fSum.cliBrand.toUpperCase()} Lead${
            fSum.modelShort ? ` · ${fSum.modelShort}` : ''
          }`
        : `›_ ${fSum.fgCommand || 'Shell'}`;

      const leadStateMeta = activityBadgeMeta(
        fSum.isMidTurn
          ? fSum.cliPhase || 'working'
          : fSum.cliPhase === 'scheduled'
            ? 'scheduled'
            : fSum.status
      );
      const leadBadge = document.createElement('span');
      leadBadge.className = `fp-badge ${leadStateMeta.cls}`;
      leadBadge.textContent = fSum.statusReason || leadStateMeta.label;
      leadTop.append(leadRole, leadBadge);
      leadCard.appendChild(leadTop);

      if (fSum.lastLine) {
        const doingEl = document.createElement('div');
        doingEl.className = 'fp-doing-line';
        doingEl.textContent = fSum.lastLine;
        leadCard.appendChild(doingEl);
      }

      if (fFleet.leadChecklist && fFleet.leadChecklist.totalCount > 0) {
        const cl = fFleet.leadChecklist;
        const pct = Math.round((cl.doneCount / cl.totalCount) * 100);
        const clWrap = document.createElement('div');
        clWrap.className = 'fp-checklist-box';

        const clTop = document.createElement('button');
        clTop.type = 'button';
        clTop.className = 'fp-checklist-toggle';
        clTop.innerHTML = `<div class="fp-prog-track"><div class="fp-prog-fill" style="width:${pct}%"></div></div><span>${cl.doneCount}/${cl.totalCount} steps ${
          state.checklistExpanded ? '▴' : '▾'
        }</span>`;
        clTop.addEventListener('click', () => {
          state.checklistExpanded = !state.checklistExpanded;
          state.lastSig = '';
          renderBody(true);
        });
        clWrap.appendChild(clTop);

        if (cl.activeStep && !state.checklistExpanded) {
          const actLine = document.createElement('div');
          actLine.className = 'fp-checklist-active';
          actLine.textContent = `● ${cl.activeStep}`;
          clWrap.appendChild(actLine);
        }

        if (state.checklistExpanded) {
          const ul = document.createElement('div');
          ul.className = 'fp-checklist-items';
          for (const st of cl.steps) {
            const row = document.createElement('div');
            row.className = `fp-step-row st-${st.status}`;
            const mark =
              st.status === 'done'
                ? '✓'
                : st.status === 'in_progress'
                  ? '●'
                  : st.status === 'failed'
                    ? '✕'
                    : '○';
            row.textContent = `${mark} ${st.title}`;
            ul.appendChild(row);
          }
          clWrap.appendChild(ul);
        }
        leadCard.appendChild(clWrap);
      }

      secAgent.appendChild(leadCard);

      // Subagents List for Focused Session
      if (Array.isArray(fFleet.subagents) && fFleet.subagents.length > 0) {
        const subHeader = document.createElement('div');
        subHeader.className = 'fp-subsec-label';
        const activeSubCnt = fFleet.subagents.filter(
          (x) =>
            x.activityState === 'working' ||
            x.activityState === 'thinking' ||
            x.activityState === 'tool_running'
        ).length;
        subHeader.textContent = `SPAWNED SUBAGENTS (${fFleet.subagents.length}${
          activeSubCnt > 0 ? ` · ${activeSubCnt} active` : ''
        })`;
        secAgent.appendChild(subHeader);

        const subList = document.createElement('div');
        subList.className = 'fp-card-list';
        for (const sub of fFleet.subagents) {
          subList.appendChild(buildSubagentCard(sub, fSum));
        }
        secAgent.appendChild(subList);
      }

      bodyEl.appendChild(secAgent);

      // ---- SECTION 2: TRACKED CLI TASKS & LIVE OS PROCESSES ----
      const secProcs = document.createElement('section');
      secProcs.className = 'fp-section';

      const procHead = document.createElement('div');
      procHead.className = 'fp-sec-head';
      const procTitle = document.createElement('span');
      procTitle.className = 'fp-sec-title';
      procTitle.textContent = '⚙ TRACKED PROCESSES & CLI TASKS';

      const scopeToggle = document.createElement('div');
      scopeToggle.className = 'fp-mini-seg';
      for (const sc of [
        { id: 'focused', label: 'This CLI' },
        { id: 'all', label: 'All CLIs' },
      ]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `fp-mini-seg-btn${state.processScope === sc.id ? ' is-active' : ''}`;
        b.textContent = sc.label;
        b.addEventListener('click', () => {
          state.processScope = sc.id;
          state.lastSig = '';
          renderBody(true);
        });
        scopeToggle.appendChild(b);
      }
      procHead.append(procTitle, scopeToggle);
      secProcs.appendChild(procHead);

      const targetSessions =
        state.processScope === 'all' ? sessions : [focusedRec];

      const osProcCards = [];
      const runningTaskCards = [];
      const doneTasksList = [];

      for (const rec of targetSessions) {
        if (!rec || !rec.summary || !rec.summary.fleet) continue;
        const fl = rec.summary.fleet;
        const lbl = state.processScope === 'all' ? rec.title || rec.id : '';
        for (const p of fl.osProcesses || []) {
          osProcCards.push(buildProcessCard(p, lbl));
        }
        for (const t of fl.trackedTasks || []) {
          if (t.status === 'running') {
            runningTaskCards.push(buildTrackedTaskCard(t, rec.id, lbl));
          } else {
            doneTasksList.push({ task: t, sessionId: rec.id, lbl });
          }
        }
      }

      if (osProcCards.length === 0 && runningTaskCards.length === 0) {
        const quietBox = document.createElement('div');
        quietBox.className = 'fp-quiet-box';
        quietBox.textContent =
          state.processScope === 'all'
            ? 'No active child processes or background CLI tasks running right now.'
            : 'No child processes or background tasks running in this session.';
        secProcs.appendChild(quietBox);
      } else {
        const activeList = document.createElement('div');
        activeList.className = 'fp-card-list';
        for (const c of runningTaskCards) activeList.appendChild(c);
        for (const c of osProcCards) activeList.appendChild(c);
        secProcs.appendChild(activeList);
      }

      if (doneTasksList.length > 0) {
        const toggleDoneBtn = document.createElement('button');
        toggleDoneBtn.type = 'button';
        toggleDoneBtn.className = 'fp-collapse-btn';
        toggleDoneBtn.textContent = `${
          state.showCompletedTasks ? '▾ Hide' : '▸ Show'
        } Recent Completed CLI Tasks (${doneTasksList.length})`;
        toggleDoneBtn.addEventListener('click', () => {
          state.showCompletedTasks = !state.showCompletedTasks;
          state.lastSig = '';
          renderBody(true);
        });
        secProcs.appendChild(toggleDoneBtn);

        if (state.showCompletedTasks) {
          const doneWrap = document.createElement('div');
          doneWrap.className = 'fp-card-list';
          for (const item of doneTasksList.slice(0, 8)) {
            doneWrap.appendChild(buildTrackedTaskCard(item.task, item.sessionId, item.lbl));
          }
          secProcs.appendChild(doneWrap);
        }
      }

      bodyEl.appendChild(secProcs);

      // ---- SECTION 3: WORKSPACE FLEET ACROSS ALL OPEN SESSIONS ----
      if (sessions.length > 1) {
        const secAll = document.createElement('section');
        secAll.className = 'fp-section';

        const allHead = document.createElement('div');
        allHead.className = 'fp-sec-head';
        const allTitle = document.createElement('span');
        allTitle.className = 'fp-sec-title';
        allTitle.textContent = `🌐 WORKSPACE AGENT FLEET (${sessions.length})`;
        allHead.appendChild(allTitle);
        secAll.appendChild(allHead);

        const fleetList = document.createElement('div');
        fleetList.className = 'fp-card-list';

        for (const rec of sessions) {
          const s = rec.summary || {};
          const fl = s.fleet || {};
          const counts = fl.counts || {};
          const isCur = rec.id === focusedRec.id;

          const row = document.createElement('div');
          row.className = `fp-item-card fp-ws-card${isCur ? ' is-selected' : ''}`;

          const top = document.createElement('div');
          top.className = 'fp-card-top';

          const nm = document.createElement('span');
          nm.className = 'fp-card-title';
          nm.textContent = rec.title || s.fgCommand || rec.id;

          const stMeta = activityBadgeMeta(
            s.needsAttention
              ? 'needs_action'
              : s.isMidTurn
                ? s.cliPhase || 'working'
                : s.cliPhase === 'scheduled'
                  ? 'scheduled'
                  : s.status
          );
          const bEl = document.createElement('span');
          bEl.className = `fp-badge ${stMeta.cls}`;
          bEl.textContent = s.statusReason || stMeta.label;
          top.append(nm, bEl);
          row.appendChild(top);

          if (s.lastLine) {
            const dl = document.createElement('div');
            dl.className = 'fp-doing-line is-compact';
            dl.textContent = s.lastLine;
            row.appendChild(dl);
          }

          const foot = document.createElement('div');
          foot.className = 'fp-card-foot';

          const pills = document.createElement('span');
          pills.className = 'fp-card-meta';
          const pTxt = [];
          if (s.cliShort) pTxt.push(`${s.cliShort}${s.modelShort ? ` · ${s.modelShort}` : ''}`);
          if (counts.subagentsTotal > 0) pTxt.push(`🤖 ${counts.subagentsTotal} sub`);
          if (counts.tasksRunning > 0) pTxt.push(`⚙ ${counts.tasksRunning} task`);
          if (counts.osProcesses > 0) pTxt.push(`▶ ${counts.osProcesses} proc`);
          pills.textContent = pTxt.join(' · ') || s.fgCommand || 'shell';
          foot.appendChild(pills);

          const btns = document.createElement('div');
          btns.className = 'fp-ws-btns';
          if (s.cliBrand && s.sessionId) {
            const peekBtn = document.createElement('button');
            peekBtn.type = 'button';
            peekBtn.className = 'fp-peek-btn';
            peekBtn.textContent = '👁 Peek';
            peekBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              openConversationReader({
                cliBrand: s.cliBrand,
                conversationId: s.sessionId,
                parentSessionId: '',
                cwd: s.cwd || '',
              });
            });
            btns.appendChild(peekBtn);
          }
          if (!isCur && typeof onSelectSession === 'function') {
            const jumpBtn = document.createElement('button');
            jumpBtn.type = 'button';
            jumpBtn.className = 'fp-mini-btn';
            jumpBtn.textContent = 'Focus';
            jumpBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              onSelectSession(rec.id);
            });
            btns.appendChild(jumpBtn);
          }
          foot.appendChild(btns);
          row.appendChild(foot);

          row.addEventListener('click', () => {
            if (typeof onSelectSession === 'function') onSelectSession(rec.id);
          });

          fleetList.appendChild(row);
        }

        secAll.appendChild(fleetList);
        bodyEl.appendChild(secAll);
      }
    }

    function computeRenderSignature(sessions, focusedId) {
      const parts = [state.activeTab, state.processScope, focusedId || ''];
      for (const rec of sessions) {
        const s = (rec && rec.summary) || {};
        const fl = s.fleet || {};
        const c = fl.counts || {};
        const subSig = (fl.subagents || [])
          .map((x) => `${x.id}:${x.activityState}:${x.stepCount}:${x.currentAction}`)
          .join(',');
        const taskSig = (fl.trackedTasks || [])
          .map((t) => `${t.id}:${t.status}:${(t.logLines || []).join('|')}`)
          .join(',');
        const procSig = (fl.osProcesses || [])
          .map((p) => `${p.pid}:${p.state}:${Math.floor((p.elapsedSec || 0) / 5)}:${(p.ports || []).join(',')}`)
          .join(',');
        parts.push(
          `${rec.id}:${rec.title}:${s.status}:${s.statusReason}:${s.lastLine}:${c.totalActiveWork}:${subSig}:${taskSig}:${procSig}`
        );
      }
      return parts.join('||');
    }

    function renderBody(force = false) {
      const sessions = typeof getSessions === 'function' ? getSessions() : [];
      const totals = computeWorkspaceFleetTotals(sessions);

      if (totals.activeBadgeCount > 0 || totals.workingAgents > 0) {
        countBadge.classList.remove('hidden');
        const items = [];
        if (totals.workingAgents > 0) items.push(`${totals.workingAgents} agent`);
        if (totals.activeSubagents > 0) items.push(`${totals.activeSubagents} sub`);
        if (totals.runningTasks + totals.osProcesses > 0) {
          items.push(`${totals.runningTasks + totals.osProcesses} proc`);
        }
        countBadge.textContent = `● ${items.join(' · ')}`;
      } else {
        countBadge.classList.add('hidden');
      }

      if (state.activeTab === 'conversations') {
        if (force) renderConversationsList();
        return;
      }

      const focusedId = typeof getFocusedSessionId === 'function' ? getFocusedSessionId() : null;
      const sig = computeRenderSignature(sessions, focusedId);
      if (!force && sig === state.lastSig) return;
      state.lastSig = sig;
      const prevScroll = bodyEl.scrollTop;
      renderFleetTab();
      bodyEl.scrollTop = prevScroll;
    }

    return {
      refresh: (force = false) => renderBody(force),
      openTab: (tabName) => {
        state.activeTab = tabName === 'conversations' ? 'conversations' : 'fleet';
        state.lastSig = '';
        syncTabsUi();
        if (state.activeTab === 'conversations') loadCatalogIfNeeded(true);
        renderBody(true);
      },
      openConversationReader,
      closeConversationReader,
      computeTotals: () =>
        computeWorkspaceFleetTotals(typeof getSessions === 'function' ? getSessions() : []),
    };
  }

  return {
    computeWorkspaceFleetTotals,
    mountFleetPane,
  };
});
