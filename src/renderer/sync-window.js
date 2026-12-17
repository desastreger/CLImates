/* global window, document */
(function () {
  'use strict';

  const root = document.getElementById('syncWindowRoot');
  const state = {
    sync: null,
    userSettings: null,
    themeState: null,
    pinned: false,
    zoomScale: 1, // 0.88 .. 1.45
    preferDirectIp: false,
    busy: false,
    draftPort: '',
  };

  function applyAppearance() {
    if (!window.ClimatesSettings) return;
    window.ClimatesSettings.applySettingsToDocument(state.userSettings || {}, {
      platform: 'desktop',
      baseThemeState: state.themeState,
    });
    document.documentElement.style.setProperty(
      '--clm-tx-scale',
      String(Math.round(state.zoomScale * 100) / 100)
    );
  }

  async function copyVal(btn, label, text) {
    if (!text) return;
    window.climates.copyText(String(text));
    btn.textContent = '✓ Copied';
    btn.classList.add('is-active');
    setTimeout(() => {
      btn.textContent = label;
      btn.classList.remove('is-active');
    }, 1350);
  }

  function render() {
    if (!root) return;
    root.innerHTML = '';
    const st = state.sync || {};
    const running = Boolean(st.running);
    const tsBound = Boolean(st.tailscaleBound);
    const ts = st.tailscale || {};
    const clients = Number(st.connectedClients) || 0;
    const baseUrl = st.baseUrl || 'http://127.0.0.1:7780';
    const ipUrl = st.ipUrl || baseUrl;
    const activeBase = `${state.preferDirectIp ? ipUrl : baseUrl}/`;
    const shortCode = st.shortCode || '';
    const accessToken = st.accessToken || '';
    const activeShortPairUrl =
      (state.preferDirectIp ? st.ipShortPairUrl : st.shortPairUrl) ||
      (shortCode ? `${state.preferDirectIp ? ipUrl : baseUrl}/pair?code=${encodeURIComponent(shortCode)}` : '');
    const activeFullPairUrl =
      (state.preferDirectIp ? st.ipPairUrl : st.pairUrl) ||
      (accessToken ? `${state.preferDirectIp ? ipUrl : baseUrl}/pair?token=${encodeURIComponent(accessToken)}` : '');

    // Top Header Bar
    const hdr = document.createElement('header');
    hdr.className = 'clm-syncwin-header';

    const titleCol = document.createElement('div');
    titleCol.className = 'clm-syncwin-title-col';
    const h1 = document.createElement('h1');
    h1.className = 'clm-syncwin-title';
    h1.textContent = '📡 Sync Session Readout — URL & Code';

    const subRow = document.createElement('div');
    subRow.className = 'clm-syncwin-subrow';
    const pill = document.createElement('span');
    pill.className = `clm-sync-dot-pill ${
      running ? (tsBound ? 'is-live' : 'is-local') : 'is-stopped'
    }`;
    pill.textContent = running
      ? tsBound
        ? `● Live on Tailscale (${clients} connected)`
        : '● Running on 127.0.0.1 only'
      : '○ Sync Server Stopped';
    const bindTxt = document.createElement('span');
    bindTxt.className = 'clm-syncwin-bind';
    bindTxt.textContent = ts.ipv4
      ? `Tailscale ${ts.ipv4}${ts.dnsName ? ` · ${ts.dnsName}` : ''} · Port ${st.port || 7780}`
      : `Local 127.0.0.1:${st.port || 7780}`;
    subRow.append(pill, bindTxt);
    titleCol.append(h1, subRow);

    const actions = document.createElement('div');
    actions.className = 'clm-syncwin-actions';

    // Text Size Zoom
    const zoomGroup = document.createElement('div');
    zoomGroup.className = 'clm-seg-group';
    const zMinus = document.createElement('button');
    zMinus.type = 'button';
    zMinus.className = 'clm-seg-btn';
    zMinus.textContent = 'A−';
    zMinus.title = 'Decrease code & URL font size';
    zMinus.addEventListener('click', () => {
      state.zoomScale = Math.max(0.85, Math.round((state.zoomScale - 0.12) * 100) / 100);
      applyAppearance();
      render();
    });
    const zReset = document.createElement('button');
    zReset.type = 'button';
    zReset.className = 'clm-seg-btn';
    zReset.textContent = `${Math.round(state.zoomScale * 100)}%`;
    zReset.title = 'Reset readout scale';
    zReset.addEventListener('click', () => {
      state.zoomScale = 1;
      applyAppearance();
      render();
    });
    const zPlus = document.createElement('button');
    zPlus.type = 'button';
    zPlus.className = 'clm-seg-btn';
    zPlus.textContent = 'A+';
    zPlus.title = 'Increase code & URL font size for easier reading';
    zPlus.addEventListener('click', () => {
      state.zoomScale = Math.min(1.6, Math.round((state.zoomScale + 0.12) * 100) / 100);
      applyAppearance();
      render();
    });
    zoomGroup.append(zMinus, zReset, zPlus);

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = `clm-mini-btn${state.pinned ? ' is-active' : ''}`;
    pinBtn.textContent = state.pinned ? '📌 Pinned on Top' : '📌 Keep on Top';
    pinBtn.title = 'Keep this window floating above other apps while you transcribe';
    pinBtn.addEventListener('click', async () => {
      const res = await window.climates.setSyncWindowPin(!state.pinned);
      if (res && typeof res.pinned === 'boolean') {
        state.pinned = res.pinned;
        render();
      }
    });

    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'clm-mini-btn';
    refreshBtn.textContent = state.busy ? '…' : '↻ Refresh';
    refreshBtn.disabled = state.busy;
    refreshBtn.addEventListener('click', async () => {
      state.busy = true;
      render();
      try {
        const next = await window.climates.refreshRemoteTailscale();
        const full = await window.climates.getRemoteStatus();
        state.sync = full || next || state.sync;
      } finally {
        state.busy = false;
        render();
      }
    });

    const toggleSrvBtn = document.createElement('button');
    toggleSrvBtn.type = 'button';
    toggleSrvBtn.className = `clm-mini-btn ${running ? '' : 'is-accent'}`;
    toggleSrvBtn.textContent = running ? 'Stop Server' : 'Start Server';
    toggleSrvBtn.disabled = state.busy;
    toggleSrvBtn.addEventListener('click', async () => {
      state.busy = true;
      render();
      try {
        const port = Number(state.draftPort) || Number(st.port) || 7780;
        const next = await window.climates.setRemoteEnabled({ enabled: !running, port });
        const full = await window.climates.getRemoteStatus();
        state.sync = full || next || state.sync;
      } finally {
        state.busy = false;
        render();
      }
    });

    actions.append(zoomGroup, pinBtn, refreshBtn, toggleSrvBtn);
    hdr.append(titleCol, actions);
    root.appendChild(hdr);

    // Scrollable Content
    const main = document.createElement('main');
    main.className = 'clm-syncwin-main';

    if (st.lastError) {
      const errBanner = document.createElement('div');
      errBanner.className = 'clm-sync-err';
      errBanner.textContent = st.lastError;
      main.appendChild(errBanner);
    }

    // 1. Hero Section: QR + Full URL + Easy 12-Char Sync Code
    const hero = document.createElement('section');
    hero.className = 'clm-syncwin-hero';

    const qrBox = document.createElement('div');
    qrBox.className = 'clm-sync-qr-col is-large';
    if (st.qrSvg) {
      const frame = document.createElement('div');
      frame.className = 'clm-sync-qr-frame is-large';
      const img = document.createElement('img');
      img.width = 180;
      img.height = 180;
      img.alt = 'Tailscale Pairing QR Code';
      img.src = `data:image/svg+xml;base64,${window.btoa(unescape(encodeURIComponent(st.qrSvg)))}`;
      frame.appendChild(img);
      qrBox.appendChild(frame);
    }
    const qrCap = document.createElement('div');
    qrCap.className = 'clm-sync-qr-cap';
    qrCap.textContent = 'Scan with camera on Tailscale';
    qrBox.appendChild(qrCap);

    if (ipUrl && ipUrl !== baseUrl) {
      const hostToggle = document.createElement('div');
      hostToggle.className = 'clm-seg-group';
      for (const opt of [
        { v: false, l: 'Host URL' },
        { v: true, l: '100.x IP' },
      ]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `clm-seg-btn${state.preferDirectIp === opt.v ? ' is-active' : ''}`;
        b.textContent = opt.l;
        b.addEventListener('click', () => {
          state.preferDirectIp = opt.v;
          render();
        });
        hostToggle.appendChild(b);
      }
      qrBox.appendChild(hostToggle);
    }

    const primaryReadout = document.createElement('div');
    primaryReadout.className = 'clm-syncwin-primary';

    // URL Readout Block
    const urlCard = document.createElement('div');
    urlCard.className = 'clm-tx-section';
    const urlHead = document.createElement('div');
    urlHead.className = 'clm-tx-head';
    const urlTitle = document.createElement('span');
    urlTitle.className = 'clm-tx-title';
    urlTitle.textContent = '1. Sync Session URL (Type in Browser)';
    const urlCopyBtn = document.createElement('button');
    urlCopyBtn.type = 'button';
    urlCopyBtn.className = 'clm-mini-btn';
    urlCopyBtn.textContent = 'Copy URL';
    urlCopyBtn.addEventListener('click', () => copyVal(urlCopyBtn, 'Copy URL', activeBase));
    urlHead.append(urlTitle, urlCopyBtn);
    urlCard.appendChild(urlHead);

    if (window.ClimatesSettings && typeof window.ClimatesSettings.buildTranscribableUrlEl === 'function') {
      urlCard.appendChild(
        window.ClimatesSettings.buildTranscribableUrlEl(activeBase, { large: true })
      );
    }
    if (ipUrl && ipUrl !== baseUrl) {
      const altSub = document.createElement('div');
      altSub.className = 'clm-set-desc';
      altSub.textContent = state.preferDirectIp
        ? `MagicDNS URL: ${baseUrl}/`
        : `Direct Tailscale IP URL: ${ipUrl}/`;
      urlCard.appendChild(altSub);
    }
    primaryReadout.appendChild(urlCard);

    // Easy 12-Character Sync Code Block
    if (shortCode) {
      const shortCard = document.createElement('div');
      shortCard.className = 'clm-tx-section';
      const shortHead = document.createElement('div');
      shortHead.className = 'clm-tx-head';
      const shortTitleWrap = document.createElement('div');
      const shortTitle = document.createElement('span');
      shortTitle.className = 'clm-tx-title';
      shortTitle.textContent = '2. Easy Sync Code (12 chars — zero 0/O/1/I/L, case & dashes optional)';
      shortTitleWrap.appendChild(shortTitle);

      const shortBtns = document.createElement('div');
      shortBtns.className = 'clm-set-controls';
      const copyShortBtn = document.createElement('button');
      copyShortBtn.type = 'button';
      copyShortBtn.className = 'clm-mini-btn';
      copyShortBtn.textContent = 'Copy Easy Code';
      copyShortBtn.addEventListener('click', () =>
        copyVal(copyShortBtn, 'Copy Easy Code', shortCode)
      );
      const rotBtn = document.createElement('button');
      rotBtn.type = 'button';
      rotBtn.className = 'clm-mini-btn';
      rotBtn.textContent = '↻ Rotate Code';
      rotBtn.title = 'Generate new sync code & token';
      rotBtn.addEventListener('click', async () => {
        state.busy = true;
        render();
        try {
          await window.climates.rotateRemoteToken();
          state.sync = await window.climates.getRemoteStatus();
        } finally {
          state.busy = false;
          render();
        }
      });
      shortBtns.append(copyShortBtn, rotBtn);
      shortHead.append(shortTitleWrap, shortBtns);
      shortCard.appendChild(shortHead);

      if (
        window.ClimatesSettings &&
        typeof window.ClimatesSettings.buildTranscriptionBlocks === 'function'
      ) {
        shortCard.appendChild(
          window.ClimatesSettings.buildTranscriptionBlocks(shortCode, {
            large: true,
            showLegend: false,
          })
        );
      }

      if (activeShortPairUrl) {
        const spSub = document.createElement('div');
        spSub.className = 'clm-tx-suburl-row';
        const spLbl = document.createElement('span');
        spLbl.className = 'clm-sync-field-sub';
        spLbl.textContent = 'One-step URL with Easy Code:';
        const copySpBtn = document.createElement('button');
        copySpBtn.type = 'button';
        copySpBtn.className = 'clm-mini-btn';
        copySpBtn.textContent = 'Copy Short Pair URL';
        copySpBtn.addEventListener('click', () =>
          copyVal(copySpBtn, 'Copy Short Pair URL', activeShortPairUrl)
        );
        spSub.append(spLbl, copySpBtn);
        shortCard.appendChild(spSub);
        shortCard.appendChild(
          window.ClimatesSettings.buildTranscribableUrlEl(activeShortPairUrl, { large: false })
        );
      }

      primaryReadout.appendChild(shortCard);
    }

    hero.append(qrBox, primaryReadout);
    main.appendChild(hero);

    // 2. Full 47-Character Access Token (`clm_...`) — Complete Unwrapped Numbered Blocks
    if (accessToken) {
      const fullCard = document.createElement('section');
      fullCard.className = 'clm-tx-section';

      const fullHead = document.createElement('div');
      fullHead.className = 'clm-tx-head';
      const fullTitle = document.createElement('span');
      fullTitle.className = 'clm-tx-title';
      fullTitle.textContent = `Full Access Token (${accessToken.length} chars — click any 4-char block to check off ✓ as you type)`;
      const copyFullBtn = document.createElement('button');
      copyFullBtn.type = 'button';
      copyFullBtn.className = 'clm-mini-btn';
      copyFullBtn.textContent = 'Copy Full Token';
      copyFullBtn.addEventListener('click', () =>
        copyVal(copyFullBtn, 'Copy Full Token', accessToken)
      );
      fullHead.append(fullTitle, copyFullBtn);
      fullCard.appendChild(fullHead);

      if (
        window.ClimatesSettings &&
        typeof window.ClimatesSettings.buildTranscriptionBlocks === 'function'
      ) {
        fullCard.appendChild(
          window.ClimatesSettings.buildTranscriptionBlocks(accessToken, {
            large: true,
            showLegend: true,
          })
        );
      }

      if (activeFullPairUrl) {
        const fpRow = document.createElement('div');
        fpRow.className = 'clm-tx-suburl-row';
        const fpLbl = document.createElement('span');
        fpLbl.className = 'clm-sync-field-sub';
        fpLbl.textContent = 'Full Token Pairing URL:';
        const copyFpBtn = document.createElement('button');
        copyFpBtn.type = 'button';
        copyFpBtn.className = 'clm-mini-btn';
        copyFpBtn.textContent = 'Copy Full Pair URL';
        copyFpBtn.addEventListener('click', () =>
          copyVal(copyFpBtn, 'Copy Full Pair URL', activeFullPairUrl)
        );
        fpRow.append(fpLbl, copyFpBtn);
        fullCard.appendChild(fpRow);
        fullCard.appendChild(
          window.ClimatesSettings.buildTranscribableUrlEl(activeFullPairUrl, { large: false })
        );
      }

      main.appendChild(fullCard);
    }

    // 3. Active Session Direct URL & CLI Session ID
    const sess = st.activeSession;
    if (sess && sess.id) {
      const sessSec = document.createElement('section');
      sessSec.className = 'clm-tx-section';

      const sHead = document.createElement('div');
      sHead.className = 'clm-tx-head';
      const sTitle = document.createElement('span');
      sTitle.className = 'clm-tx-title';
      sTitle.textContent = `Active Session — ${sess.title || sess.id}`;
      const deepUrl = `${state.preferDirectIp ? ipUrl : baseUrl}/#session=${encodeURIComponent(sess.id)}`;
      const copyDeepBtn = document.createElement('button');
      copyDeepBtn.type = 'button';
      copyDeepBtn.className = 'clm-mini-btn';
      copyDeepBtn.textContent = 'Copy Session URL';
      copyDeepBtn.addEventListener('click', () =>
        copyVal(copyDeepBtn, 'Copy Session URL', deepUrl)
      );
      sHead.append(sTitle, copyDeepBtn);
      sessSec.appendChild(sHead);

      if (
        window.ClimatesSettings &&
        typeof window.ClimatesSettings.buildTranscribableUrlEl === 'function'
      ) {
        sessSec.appendChild(
          window.ClimatesSettings.buildTranscribableUrlEl(deepUrl, { large: false })
        );
      }

      if (sess.sessionId && window.ClimatesSettings) {
        const idLbl = document.createElement('div');
        idLbl.className = 'clm-sync-field-sub';
        idLbl.style.marginTop = '8px';
        idLbl.textContent = 'CLI Session / Conversation ID:';
        sessSec.appendChild(idLbl);
        sessSec.appendChild(
          window.ClimatesSettings.buildTranscribableUrlEl(sess.sessionId, { large: false })
        );
      }

      main.appendChild(sessSec);
    }

    root.appendChild(main);
  }

  async function boot() {
    window.climates.onRemoteState((st) => {
      state.sync = { ...(state.sync || {}), ...(st || {}) };
      render();
    });
    window.climates.onThemeUpdate((th) => {
      state.themeState = th;
      applyAppearance();
    });

    const [cfg, th, st] = await Promise.all([
      window.climates.loadWorkspace(),
      window.climates.getThemeState(),
      window.climates.getRemoteStatus(),
    ]);
    state.userSettings = (cfg && cfg.userSettings) || {};
    state.themeState = th;
    state.sync = st;
    if (st && st.port) state.draftPort = String(st.port);
    applyAppearance();
    render();
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      window.close();
    } else if ((e.ctrlKey || e.metaKey) && (e.key === '+' || e.key === '=')) {
      e.preventDefault();
      state.zoomScale = Math.min(1.6, Math.round((state.zoomScale + 0.12) * 100) / 100);
      applyAppearance();
      render();
    } else if ((e.ctrlKey || e.metaKey) && e.key === '-') {
      e.preventDefault();
      state.zoomScale = Math.max(0.85, Math.round((state.zoomScale - 0.12) * 100) / 100);
      applyAppearance();
      render();
    }
  });

  boot();
})();
