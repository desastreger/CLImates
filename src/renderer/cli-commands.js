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

  const COMMAND_CATALOG = {
    antigravity: [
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
        cmd: '/model',
        label: '/model',
        argsHint: '[model]',
        desc: 'Switch reasoning model (or open model picker)',
        insertText: '/model ',
        category: 'Config',
      },
      {
        cmd: '/effort',
        label: '/effort',
        argsHint: '<low|medium|high|max>',
        desc: 'Set reasoning effort level for this session',
        insertText: '/effort ',
        category: 'Config',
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
        cmd: '/model',
        label: '/model',
        argsHint: '[model]',
        desc: 'Select or switch Claude model',
        insertText: '/model ',
        category: 'Config',
      },
      {
        cmd: '/effort',
        label: '/effort',
        argsHint: '<low|medium|high|max>',
        desc: 'Adjust extended thinking effort',
        insertText: '/effort ',
        category: 'Config',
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
        cmd: '/compact',
        label: '/compact',
        argsHint: '',
        desc: 'Compact conversation history to free context',
        autoSubmit: true,
        submitKey: 'Return',
        category: 'Context',
      },
      {
        cmd: '/model',
        label: '/model',
        argsHint: '[model]',
        desc: 'Choose Codex model and reasoning effort',
        insertText: '/model ',
        category: 'Config',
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

  function getCommandsForSession(summary) {
    const profile = detectCliProfile(summary);
    return COMMAND_CATALOG[profile] || COMMAND_CATALOG.shell;
  }

  function matchSlashAutocomplete(summary, rawText) {
    const txt = String(rawText || '');
    if (!txt.startsWith('/')) return null;
    if (FS_PATH_PREFIX_RE.test(txt)) return null;
    // Only auto-open while typing the command token itself (before first space or newline)
    if (/[\s\n]/.test(txt)) return null;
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
  function buildSubmissionWithAttachments(summary, attachments, userText, { preferNativeImagePaste = false } = {}) {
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
        profile === 'antigravity' &&
        att.kind === 'image' &&
        /\.(png|jpe?g|webp|gif)$/.test(ext);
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

  function formatBytesShort(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`;
    if (n >= 1024) return `${Math.round(n / 1024)} KB`;
    return `${n} B`;
  }

  /**
   * Attaches Studio Composer capabilities (`/` Command Palette, `⇄ Mode` cycler,
   * `📎` File/Image Picker, Clipboard Screenshot Paste, & Drag-and-Drop attachments)
   * to any Studio composer `<form>` + `<textarea>`.
   */
  function mountStudioComposerController(opts) {
    const {
      formEl,
      inputEl,
      dropTargetEl,
      getSummary,
      onPickDesktopFiles, // optional async () => [{ filePath, displayName, ... }]
      onStageBrowserFile, // async ({ fileName, dataBase64 }) => { ok, filePath, displayName, kind, size, previewUrl }
      onExecuteCommand, // ({ text, sendKey, submitKey, autoSubmit }) => void
      onAutoResize,
      preferNativeImagePaste = false,
    } = opts;

    if (!formEl || !inputEl) return null;

    const state = {
      attachments: [],
      menuOpen: false,
      menuPinnedByBtn: false,
      menuItems: [],
      menuIndex: 0,
      suppressedSlashPrefix: '',
    };

    // Wrap form in a relative studio-composer-shell if needed so popovers anchor cleanly above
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

    // 3. Hidden `<input type="file" multiple>` for Web / Mobile / Fallback file & camera selection
    const hiddenFileInput = document.createElement('input');
    hiddenFileInput.type = 'file';
    hiddenFileInput.multiple = true;
    hiddenFileInput.className = 'hidden';
    hiddenFileInput.style.display = 'none';
    formEl.appendChild(hiddenFileInput);

    // 4. Left Tool Buttons inside form (`📎` Attach, `/` Commands, `⇄ Mode`)
    const toolsCluster = document.createElement('div');
    toolsCluster.className = 'studio-composer-tools';

    const btnAttach = document.createElement('button');
    btnAttach.type = 'button';
    btnAttach.className = 'studio-tool-btn btn-studio-attach';
    btnAttach.textContent = '📎';
    btnAttach.title = 'Attach files or images (or paste screenshot / drag & drop)';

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

    toolsCluster.append(btnAttach, btnSlash, btnMode);
    formEl.insertBefore(toolsCluster, inputEl);

    function syncSessionButtons() {
      const summary = typeof getSummary === 'function' ? getSummary() : null;
      const canCycle = supportsModeCycle(summary);
      btnMode.classList.toggle('hidden', !canCycle);
      if (canCycle) {
        const modeName = summary && summary.cycleMode ? summary.cycleMode : '';
        btnMode.textContent = modeName ? `⇄ ${modeName}` : '⇄ Mode';
        btnMode.title = `Cycle CLI execution mode (Shift+Tab)${
          modeName ? ` — active: ${modeName}` : ''
        }`;
      }
      const profile = detectCliProfile(summary);
      btnSlash.title =
        profile === 'antigravity'
          ? 'Antigravity CLI commands (/plan, /goal, /compact, /model…)'
          : profile === 'claude'
            ? 'Claude Code commands (/compact, /plan, /model, /review…)'
            : profile === 'codex'
              ? 'Codex CLI commands (/compact, /model, /review, /diff…)'
              : 'Quick shell commands';
    }

    function renderAttachments() {
      attachStrip.innerHTML = '';
      if (state.attachments.length === 0) {
        attachStrip.classList.add('hidden');
        btnAttach.classList.remove('has-items');
        return;
      }
      attachStrip.classList.remove('hidden');
      btnAttach.classList.add('has-items');

      state.attachments.forEach((att, idx) => {
        const chip = document.createElement('div');
        chip.className = `studio-attach-chip kind-${att.kind || 'document'}`;

        if (att.kind === 'image' && att.previewUrl) {
          const thumb = document.createElement('img');
          thumb.className = 'studio-attach-thumb';
          thumb.src = att.previewUrl;
          thumb.alt = att.displayName || att.fileName || 'image';
          chip.appendChild(thumb);
        } else {
          const icon = document.createElement('span');
          icon.className = 'studio-attach-icon';
          icon.textContent = att.kind === 'image' ? '🖼' : att.kind === 'pdf' ? '📕' : '📄';
          chip.appendChild(icon);
        }

        const meta = document.createElement('div');
        meta.className = 'studio-attach-meta';
        const nameEl = document.createElement('span');
        nameEl.className = 'studio-attach-name';
        nameEl.textContent = att.displayName || att.fileName || 'file';
        meta.appendChild(nameEl);
        if (att.size) {
          const sizeEl = document.createElement('span');
          sizeEl.className = 'studio-attach-size';
          sizeEl.textContent = formatBytesShort(att.size);
          meta.appendChild(sizeEl);
        }
        chip.appendChild(meta);

        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'studio-attach-remove';
        rmBtn.textContent = '×';
        rmBtn.title = 'Remove attachment';
        rmBtn.addEventListener('click', () => {
          state.attachments.splice(idx, 1);
          renderAttachments();
          inputEl.focus();
        });
        chip.appendChild(rmBtn);
        attachStrip.appendChild(chip);
      });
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
          e.preventDefault(); // preserve focus flow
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
      const matches = matchSlashAutocomplete(summary, val);
      if (matches && matches.length > 0) {
        state.menuOpen = true;
        state.menuPinnedByBtn = false;
        state.menuItems = matches;
        state.menuIndex = Math.min(state.menuIndex, matches.length - 1);
        renderCommandMenu();
      } else if (!state.menuPinnedByBtn) {
        closeCommandMenu();
      }
    }

    async function stageBrowserFileList(fileList) {
      if (!fileList || fileList.length === 0 || typeof onStageBrowserFile !== 'function') return;
      for (const file of Array.from(fileList)) {
        if (!file || file.size > 25 * 1024 * 1024) continue;
        try {
          const { dataUrl, base64 } = await readFileAsBase64(file);
          const staged = await onStageBrowserFile({
            fileName: file.name || `pasted-${Date.now()}.png`,
            dataBase64: base64,
          });
          if (staged && staged.ok && staged.filePath) {
            state.attachments.push({
              ...staged,
              previewUrl: staged.kind === 'image' ? staged.assetUrl || dataUrl : '',
            });
            renderAttachments();
          }
        } catch {
          // ignore single failed file
        }
      }
      inputEl.focus();
    }

    btnAttach.addEventListener('click', async () => {
      if (typeof onPickDesktopFiles === 'function') {
        const picked = await onPickDesktopFiles();
        if (Array.isArray(picked) && picked.length > 0) {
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

    // Clipboard screenshot / file paste directly inside the prompt textarea
    inputEl.addEventListener('paste', (e) => {
      const cd = e.clipboardData;
      if (!cd || !cd.items) return;
      const files = [];
      for (const item of Array.from(cd.items)) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        stageBrowserFileList(files);
      }
    });

    // Drag & Drop files onto Studio pane or composer
    const dropEl = dropTargetEl || formEl;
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

    // Capture-phase keydown so `/` command palette handles Up/Down/Tab/Enter/Esc before prompt history
    inputEl.addEventListener(
      'keydown',
      (e) => {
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
          // Only intercept Enter if user pressed Enter on a menu item (unless they already typed full custom args)
          const chosen = state.menuItems[state.menuIndex];
          if (chosen && (state.menuPinnedByBtn || inputEl.value.trim() !== chosen.cmd || chosen.autoSubmit || chosen.insertText)) {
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
    });

    syncSessionButtons();

    return {
      syncSessionButtons,
      hasAttachments: () => state.attachments.length > 0,
      consumeSubmissionPayload: (userText) => {
        const summary = typeof getSummary === 'function' ? getSummary() : null;
        const current = state.attachments.splice(0, state.attachments.length);
        renderAttachments();
        closeCommandMenu();
        const payload = buildSubmissionWithAttachments(summary, current, userText, {
          preferNativeImagePaste,
        });
        // Slash commands like `/compact` or `/model foo` should submit via Return so CLI parses them as commands
        const isSlashCommand =
          /^\/[a-zA-Z0-9_-]+(?:\s|$)/.test(String(userText || '').trim()) &&
          !FS_PATH_PREFIX_RE.test(String(userText || '').trim());
        return {
          ...payload,
          hadAttachments: current.length > 0,
          forceReturnKey: isSlashCommand,
        };
      },
      closeCommandMenu,
    };
  }

  return {
    COMMAND_CATALOG,
    detectCliProfile,
    supportsModeCycle,
    getCommandsForSession,
    matchSlashAutocomplete,
    buildSubmissionWithAttachments,
    mountStudioComposerController,
  };
});
