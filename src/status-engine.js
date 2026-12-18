'use strict';

const { inspectTrackedOsProcesses } = require('./fleet-inspector');

const OSC_CLIMATES_RE = /\x1b\]777;climates;([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
const OSC_TITLE_RE = /\x1b\]([02]);([^\x07\x1b]*)(?:\x07|\x1b\\)/g;

// Strip ANSI CSI, OSC, DCS, single-char escapes
const ANSI_STRIP_RE =
  /[\u001b\u009b][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d/#&.:=?%@~_]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g;

const PROMPT_RULES = [
  {
    re: /\[sudo\]\s*password|password\s+for\s+\S+|enter\s+passphrase|passphrase\s+for|password:\s*$|enter\s+(?:pin|otp|verification\s+code)/i,
    reason: 'Auth / Password',
  },
  {
    re: /are you sure you want to continue connecting/i,
    reason: 'SSH Host Confirm',
  },
  {
    re: /\b(?:yes,\s*and\s*don't\s*ask\s*again|yes,\s*allow\s*all\s*edits|no,\s*and\s*tell\s*claude|do\s+you\s+want\s+to\s+make\s+this\s+edit|do\s+you\s+want\s+to\s+run\s+this\s+command)\b/i,
    reason: 'Claude: Approval needed',
  },
  {
    re: /\b(?:would\s+you\s+like\s+to\s+run\s+the\s+following\s+command|allow\s+command\?|apply\s+patch\?|\[y\]es\s*\/\s*\[n\]o)\b/i,
    reason: 'Codex: Approval needed',
  },
  {
    re: /(?:\[y\/n\]|\[yes\/no\]|\(y\/n\)|\(yes\/no\)|y\/n\s*[:?]\s*$)/i,
    reason: 'Confirm [y/N]',
  },
  {
    re: /\b(?:allow\s+once|allow\s+always|yes,\s*allow|approve\s+tool|waiting\s+for\s+approval|grant\s+permission|do\s+you\s+want\s+to\s+(?:proceed|continue|allow|run|edit|create|overwrite))\b/i,
    reason: 'Approval needed',
  },
  {
    re: /(?:proceed\?|continue\?|overwrite\?|apply\s+changes\?|press\s+enter\s+to\s+continue)\s*$/i,
    reason: 'Prompt waiting',
  },
];

const SERVER_ERROR_RE =
  /\b(?:EADDRINUSE|EACCES|UnhandledPromiseRejection|Traceback \(most recent call last\)|Segmentation fault|thread '.*' panicked at|Transform failed with \d+ error|Failed to compile|ELIFECYCLE)\b/;

const SERVER_RECOVERY_RE =
  /\b(?:compiled successfully|hmr update|page reload|ready in \d+|watching for file changes|webpack compiled|build succeeded)\b/i;

const LOCAL_URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d{2,5})(?:\/[^\s)"']*)?/gi;

function formatDuration(ms) {
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

function stripAnsi(str) {
  return str.replace(ANSI_STRIP_RE, '');
}

class TerminalStatusTracker {
  constructor(id, initialMeta = {}) {
    this.id = id;
    this.cwd = initialMeta.cwd || process.env.HOME || '/';
    this.oscTitle = '';

    // Virtual tail screen lines (handles \r spinner overwrites cleanly)
    this.lines = [''];
    this.maxLines = 16;

    // Timing & command lifecycle
    const now = Date.now();
    this.createdAt = now;
    this.lastOutputAt = now;
    this.lastMeaningfulOutputAt = 0;
    this.lastInputAt = now;
    this.cmdRunning = false;
    this.cmdStartedAt = 0;
    this.lastExitCode = 0;
    this.lastCmdDurationMs = 0;

    // Attention & status fields
    this.status = 'idle'; // 'needs_action' | 'error' | 'completed' | 'running' | 'idle'
    this.statusReason = 'Idle';
    this.needsAttention = false;
    this.acknowledgedAt = now;
    this.bellPending = false;
    this.serverErrorActive = false;

    // Process metadata (from /proc + user override)
    this.proc = {
      isAtShellPrompt: true,
      fgCommand: 'bash',
      fgComm: 'bash',
      wchan: '',
      category: 'shell',
      isPassiveViewer: false,
    };
    this.roleOverride = initialMeta.roleOverride || ''; // '' | 'ai' | 'server' | 'build' | 'ops' | 'shell'
    this.localUrl = '';
    this.lastLine = '';

    // AI burst tracking (knows if an AI CLI actually produced work since last input/ack)
    this.outputBytesSinceInput = 0;
    this._oscCarry = '';
    this._hasOscShellHooks = false;
    this._oscSecret = typeof initialMeta.oscSecret === 'string' ? initialMeta.oscSecret : '';
    this.cliInfo = null;
    this.ackedCliStep = -1;
  }

  get effectiveCategory() {
    return this.roleOverride || this.proc.category || 'shell';
  }

  /**
   * Process raw PTY output chunk: extract CLImates OSC 777 events, window titles,
   * BEL notifications, local server URLs, and update virtual tail lines.
   * Returns cleaned data string with internal CLImates OSC 777 sequences stripped.
   */
  ingestOutput(rawChunk, { isFocused = false, windowFocused = true } = {}) {
    const now = Date.now();
    let chunk = this._oscCarry ? this._oscCarry + rawChunk : rawChunk;
    this._oscCarry = '';

    // Guard against OSC 777 sequence split across PTY read chunks
    const markerIdx = chunk.lastIndexOf('\x1b]777;climates;');
    if (markerIdx !== -1 && chunk.length - markerIdx < 512) {
      const tail = chunk.slice(markerIdx);
      if (!tail.includes('\x07') && !tail.includes('\x1b\\')) {
        this._oscCarry = tail;
        chunk = chunk.slice(0, markerIdx);
      }
    }

    // 1. Capture window title OSC 0 / 2
    OSC_TITLE_RE.lastIndex = 0;
    let titleMatch;
    while ((titleMatch = OSC_TITLE_RE.exec(chunk)) !== null) {
      const t = (titleMatch[2] || '').trim();
      if (t) this.oscTitle = t.slice(0, 80);
    }

    // 2. Capture & strip internal CLImates OSC 777 hooks
    const events = [];
    chunk = chunk.replace(OSC_CLIMATES_RE, (_, payload) => {
      events.push(payload);
      return '';
    });

    for (const ev of events) {
      let parts = ev.split(';');
      if (this._oscSecret) {
        if (parts[0] !== this._oscSecret) {
          // Reject unauthenticated OSC 777 sequence from untrusted terminal output
          continue;
        }
        parts = parts.slice(1);
      }
      this._hasOscShellHooks = true;
      const type = parts[0];
      if (type === 'cmd_start') {
        this.cmdRunning = true;
        this.cmdStartedAt = now;
        this.serverErrorActive = false;
        this.bellPending = false;
        this.needsAttention = false;
        this.status = 'running';
        this.statusReason = 'Running...';
      } else if (type === 'prompt') {
        const exitCode = Number(parts[1] || 0);
        const newCwd = parts.slice(2).join(';');
        if (
          newCwd &&
          newCwd.startsWith('/') &&
          newCwd.length <= 4096 &&
          !/[\x00-\x1f\x7f]/.test(newCwd)
        ) {
          this.cwd = newCwd;
        }

        const wasRunning = this.cmdRunning;
        const duration = this.cmdStartedAt ? now - this.cmdStartedAt : 0;
        this.cmdRunning = false;
        this.cmdStartedAt = 0;
        this.lastExitCode = exitCode;
        this.lastCmdDurationMs = duration;
        this.serverErrorActive = false;
        this.bellPending = false;
        this.proc.isAtShellPrompt = true;

        // Ignore initial prompt right on terminal spawn
        if (wasRunning || now - this.createdAt > 1500) {
          // 130 = SIGINT (Ctrl+C), 143 = SIGTERM
          if (exitCode !== 0 && exitCode !== 130 && wasRunning) {
            this.status = 'error';
            this.statusReason = `Failed (exit ${exitCode})`;
            this.needsAttention = true;
          } else if (
            exitCode === 0 &&
            wasRunning &&
            duration >= 3000 &&
            (!isFocused || !windowFocused)
          ) {
            this.status = 'completed';
            this.statusReason = `Done (${formatDuration(duration)})`;
            this.needsAttention = true;
          } else {
            this.status = 'idle';
            this.statusReason = 'Idle';
            this.needsAttention = false;
          }
        }
      }
    }

    if (!chunk) {
      return '';
    }

    // 3. Check standalone BEL (\x07) after OSC sequences were removed/parsed
    // Remove other standard OSC sequences temporarily before checking for raw BEL
    const withoutOsc = chunk.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '');
    if (withoutOsc.includes('\x07')) {
      // Ignore readline tab/backspace bell right after user keystroke at shell prompt
      if (now - this.lastInputAt > 400 && !this.proc.isAtShellPrompt) {
        if (!isFocused || !windowFocused) {
          this.bellPending = true;
        }
      }
    }

    // 4. Update virtual tail buffer (handling \r overwrites and \n newlines)
    const plain = stripAnsi(withoutOsc).replace(/\x07/g, '');
    const trimmedPlain = plain.trim();

    this.lastOutputAt = now;
    if (trimmedPlain.length > 0) {
      this.lastMeaningfulOutputAt = now;
      this.outputBytesSinceInput += trimmedPlain.length;
    }

    this._appendVirtualLines(plain);

    // 5. Extract localhost URLs and check server errors/recoveries
    LOCAL_URL_RE.lastIndex = 0;
    let urlMatch;
    while ((urlMatch = LOCAL_URL_RE.exec(plain)) !== null) {
      const port = urlMatch[1];
      const full = urlMatch[0].replace(/0\.0\.0\.0/, 'localhost');
      this.localUrl = full.length <= 60 ? full : `http://localhost:${port}`;
    }

    if (SERVER_RECOVERY_RE.test(plain)) {
      this.serverErrorActive = false;
      if (this.status === 'error' && !this.proc.isAtShellPrompt) {
        this.needsAttention = false;
      }
    } else if (!this.proc.isAtShellPrompt && SERVER_ERROR_RE.test(plain)) {
      this.serverErrorActive = true;
    }

    this.evaluate({ isFocused, windowFocused, now });
    return chunk;
  }

  _appendVirtualLines(text) {
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '\n') {
        this.lines.push('');
        if (this.lines.length > this.maxLines) {
          this.lines.shift();
        }
      } else if (ch === '\r') {
        // If followed immediately by \n, let \n handle new line; otherwise overwrite current line
        if (text[i + 1] !== '\n') {
          this.lines[this.lines.length - 1] = '';
        }
      } else if (ch === '\b') {
        const cur = this.lines[this.lines.length - 1];
        this.lines[this.lines.length - 1] = cur.slice(0, -1);
      } else if (ch >= ' ' || ch === '\t') {
        const cur = this.lines[this.lines.length - 1];
        if (cur.length < 240) {
          this.lines[this.lines.length - 1] = cur + (ch === '\t' ? '  ' : ch);
        }
      }
    }

    // Update clean lastLine preview (skip pure box-drawing/border lines and bare shell prompts)
    for (let i = this.lines.length - 1; i >= 0; i--) {
      const candidate = this.lines[i].trim();
      if (!candidate) continue;
      // Skip lines made exclusively of box drawing or dashes
      if (/^[\s─━═╌╍┄┅┈┉│┃┌┐└┘├┤┬┴┼╭╮╯╰▀▄█▌▐░▒▓\-=_*~]+$/.test(candidate)) {
        continue;
      }
      // Skip standard user@host:dir$ shell prompt lines so actual command output remains visible
      if (/^[\w.-]+@[\w.-]+:[^$#%\n]*[$#%]$/.test(candidate)) {
        continue;
      }
      this.lastLine = candidate.slice(0, 110);
      break;
    }
  }

  recordUserInput() {
    const now = Date.now();
    this.lastInputAt = now;
    this.acknowledgedAt = now;
    this.outputBytesSinceInput = 0;
    this.bellPending = false;
    if (this.cliInfo && typeof this.cliInfo.stepCursor === 'number') {
      this.ackedCliStep = this.cliInfo.stepCursor;
    }

    // Typing clears prior attention badges until new condition occurs
    if (this.needsAttention) {
      this.needsAttention = false;
      if (this.status === 'completed' || (this.status === 'error' && this.proc.isAtShellPrompt)) {
        this.status = 'idle';
        this.statusReason = 'Idle';
      } else if (!this.proc.isAtShellPrompt) {
        this.status = 'running';
        this.statusReason = this._defaultRunningReason();
      }
    }
  }

  acknowledge() {
    const now = Date.now();
    this.acknowledgedAt = now;
    this.needsAttention = false;
    this.bellPending = false;
    this.serverErrorActive = false;
    if (this.cliInfo && typeof this.cliInfo.stepCursor === 'number') {
      this.ackedCliStep = this.cliInfo.stepCursor;
    }

    if (this.proc.isAtShellPrompt && !this.cmdRunning) {
      this.status = 'idle';
      this.statusReason = 'Idle';
    } else {
      this.status = 'running';
      const brandPrefix = this.cliInfo ? `${this.cliInfo.cliShort}: ` : '';
      this.statusReason =
        this.effectiveCategory === 'ai' ? `${brandPrefix}Ready` : this._defaultRunningReason();
    }
  }

  updateCliIntelligence(cliInfo, { isFocused = false, windowFocused = true } = {}) {
    this.cliInfo = cliInfo || null;
    if (cliInfo && cliInfo.cwd) {
      this.cwd = cliInfo.cwd;
    }
    this.evaluate({ isFocused, windowFocused, now: Date.now() });
  }

  updateProcSnapshot(snapshot, { isFocused = false, windowFocused = true } = {}) {
    if (!snapshot) return;
    this.proc = snapshot;
    if (snapshot.cwd) {
      this.cwd = snapshot.cwd;
    }
    if (!snapshot.isAtShellPrompt && !this.cmdRunning) {
      this.cmdRunning = true;
      if (!this.cmdStartedAt) this.cmdStartedAt = Date.now();
    } else if (!this._hasOscShellHooks && snapshot.isAtShellPrompt && this.cmdRunning) {
      // Fallback only for non-bash shells without deterministic OSC 777 hooks
      const elapsed = Date.now() - (this.cmdStartedAt || Date.now());
      if (elapsed > 1200 && Date.now() - this.lastOutputAt > 900) {
        this.cmdRunning = false;
        this.cmdStartedAt = 0;
      }
    }
    this.evaluate({ isFocused, windowFocused, now: Date.now() });
  }

  _defaultRunningReason() {
    const cat = this.effectiveCategory;
    if (cat === 'ai') return 'AI working...';
    if (cat === 'server') {
      if (this.localUrl) {
        const portMatch = this.localUrl.match(/:(\d+)/);
        return portMatch ? `Serving :${portMatch[1]}` : 'Server live';
      }
      return 'Server running';
    }
    if (cat === 'build') return 'Building / Testing';
    const cmd = (this.proc.fgCommand || '').split(/\s+/)[0];
    return cmd && cmd !== 'bash' ? `Running ${cmd}` : 'Running';
  }

  evaluate({ isFocused = false, windowFocused = true, now = Date.now() } = {}) {
    const activelyViewing = isFocused && windowFocused;

    // 1. At idle shell prompt
    if (this.proc.isAtShellPrompt && !this.cmdRunning) {
      if (this.needsAttention && (this.status === 'error' || this.status === 'completed')) {
        // Keep failed/completed badge until user focuses & interacts or dismisses
        if (activelyViewing && this.status === 'completed' && now - this.lastOutputAt > 1500) {
          // Keep completed visible briefly, or let click/focus handler acknowledge
        }
        return this.getSummary();
      }
      this.status = 'idle';
      this.statusReason = 'Idle';
      this.needsAttention = false;
      return this.getSummary();
    }

    // 2. Foreground command is running! Check attention signals in priority order.
    const recentTail = this.lines
      .slice(-5)
      .map((l) => l.trim())
      .filter(Boolean)
      .join('\n');

    const quietMs = now - (this.lastMeaningfulOutputAt || this.lastOutputAt);
    const sinceAckMs = now - this.acknowledgedAt;

    // 2a. Explicit prompt regexes ([y/N], sudo password, tool approval, etc.)
    if (recentTail && quietMs >= 350 && sinceAckMs >= 800) {
      for (const rule of PROMPT_RULES) {
        if (rule.re.test(recentTail)) {
          this.status = 'needs_action';
          this.statusReason = rule.reason;
          this.needsAttention = true;
          return this.getSummary();
        }
      }
    }

    // 2b. Live server/watcher runtime error
    if (this.serverErrorActive && sinceAckMs >= 800) {
      this.status = 'error';
      this.statusReason = 'Error in output';
      this.needsAttention = true;
      return this.getSummary();
    }

    // 2c. Terminal Bell from CLI
    if (this.bellPending && !activelyViewing) {
      this.status = 'needs_action';
      this.statusReason = 'Bell / Alert';
      this.needsAttention = true;
      return this.getSummary();
    }

    // 2c-bis. Deterministic Antigravity / Codex / Claude Code Transcript Intelligence!
    if (this.cliInfo && !this.proc.isAtShellPrompt) {
      const ci = this.cliInfo;
      if (activelyViewing && ci.phase === 'turn_done' && ci.stepCursor > 0) {
        this.ackedCliStep = ci.stepCursor;
      }

      const isStepAcked = this.ackedCliStep >= ci.stepCursor && ci.stepCursor > 0;

      if (ci.phase === 'scheduled') {
        this.status = 'running';
        this.statusReason = ci.reason;
        this.needsAttention = false;
        return this.getSummary();
      }
      if (ci.phase === 'approval' || ci.phase === 'question') {
        if (isStepAcked) {
          this.status = 'running';
          this.statusReason = ci.reason;
          this.needsAttention = false;
        } else {
          this.status = 'needs_action';
          this.statusReason = ci.reason;
          this.needsAttention = true;
        }
        return this.getSummary();
      }
      if (ci.phase === 'error') {
        if (isStepAcked) {
          this.status = 'running';
          this.statusReason = `${ci.cliShort}: Ready`;
          this.needsAttention = false;
        } else {
          this.status = 'error';
          this.statusReason = ci.reason;
          this.needsAttention = true;
        }
        return this.getSummary();
      }
      if (ci.phase === 'tool_running' || ci.phase === 'thinking') {
        this.status = 'running';
        this.statusReason = ci.reason;
        this.needsAttention = false;
        return this.getSummary();
      }
      if (ci.phase === 'turn_done') {
        if ((this.ackedCliStep >= ci.stepCursor && ci.stepCursor > 0) || activelyViewing) {
          this.status = 'running';
          this.statusReason = `${ci.cliShort}: Ready`;
          this.needsAttention = false;
        } else {
          this.status = 'needs_action';
          this.statusReason = ci.reason;
          this.needsAttention = true;
        }
        return this.getSummary();
      }
      if (ci.phase === 'aborted' || ci.phase === 'idle_start') {
        this.status = 'running';
        this.statusReason = `${ci.cliShort}: Ready`;
        this.needsAttention = false;
        return this.getSummary();
      }
    }

    // 2d. Generic AI Coding CLI finished turn and waiting for user input
    const cat = this.effectiveCategory;
    if (
      cat === 'ai' &&
      this.outputBytesSinceInput >= 25 &&
      quietMs >= 2400 &&
      sinceAckMs >= 2400
    ) {
      if (!activelyViewing) {
        this.status = 'needs_action';
        this.statusReason = 'Agent waiting';
        this.needsAttention = true;
        return this.getSummary();
      } else {
        // User is already looking directly at this AI pane
        this.status = 'running';
        this.statusReason = 'AI ready';
        this.needsAttention = false;
        return this.getSummary();
      }
    }

    // 2e. Kernel TTY stdin wait (n_tty_read / Linux 6+/7+ wait_woken) or unterminated prompt line
    const currentCursorLine = (this.lines[this.lines.length - 1] || '').trim();
    const hasPromptTail =
      currentCursorLine.length > 0 &&
      currentCursorLine.length < 120 &&
      /[:?>\]]\s*$/.test(currentCursorLine);
    const inTtyReadWchan =
      this.proc.wchan === 'n_tty_read' || this.proc.wchan === 'wait_woken';

    if (
      !this.proc.isAtShellPrompt &&
      !this.proc.isPassiveViewer &&
      cat !== 'server' &&
      cat !== 'ai' &&
      quietMs >= 1100 &&
      sinceAckMs >= 1400 &&
      ((inTtyReadWchan && (cat !== 'build' || hasPromptTail)) ||
        (this.proc.state === 'S' && hasPromptTail))
    ) {
      this.status = 'needs_action';
      this.statusReason = 'Waiting for input';
      this.needsAttention = true;
      return this.getSummary();
    }

    // 2f. Normal active running state
    this.status = 'running';
    this.statusReason = this._defaultRunningReason();
    this.needsAttention = false;
    return this.getSummary();
  }

  getSummary() {
    const ci = !this.proc.isAtShellPrompt ? this.cliInfo : null;
    const cliPhase = ci ? ci.phase || '' : '';
    const isMidTurn = ci
      ? cliPhase === 'thinking' || cliPhase === 'tool_running'
      : Boolean(
          !this.proc.isAtShellPrompt &&
            this.status === 'running' &&
            this.effectiveCategory !== 'server'
        );
    return {
      id: this.id,
      cwd: this.cwd,
      oscTitle: this.oscTitle,
      status: this.status,
      statusReason: this.statusReason,
      needsAttention: this.needsAttention,
      fgCommand: ci ? ci.cliBrand : this.proc.fgCommand || 'bash',
      fgComm: this.proc.fgComm || 'bash',
      cliPid: ci ? ci.cliPid || 0 : 0,
      cliBrand: ci ? ci.cliBrand : '',
      cliShort: ci ? ci.cliShort : '',
      cliLabel: ci ? ci.cliLabel : '',
      cliPhase,
      isMidTurn,
      sessionId: ci ? ci.sessionId : '',
      modelId: ci ? ci.modelId || '' : '',
      modelFamily: ci ? ci.modelFamily || '' : '',
      modelName: ci ? ci.modelName || '' : '',
      modelShort: ci ? ci.modelShort || '' : '',
      reasoningEffort: ci ? ci.reasoningEffort || '' : '',
      cycleMode: ci ? ci.cycleMode || '' : '',
      pendingInputCount: ci ? Number(ci.pendingInputCount) || 0 : 0,
      contextTokens: ci ? ci.contextTokens || 0 : 0,
      contextPct: ci && typeof ci.contextPct === 'number' ? ci.contextPct : null,
      sessionTitle: ci ? ci.sessionTitle || '' : '',
      resumeCommand: ci ? ci.resumeCommand || '' : '',
      isAtShellPrompt: Boolean(this.proc.isAtShellPrompt && !this.cmdRunning),
      category: ci ? 'ai' : this.effectiveCategory,
      roleOverride: this.roleOverride,
      localUrl: this.localUrl,
      lastLine: ci && ci.previewLine ? ci.previewLine : this.lastLine,
      lastUserPrompt: ci ? ci.lastUserPrompt || '' : '',
      feed: ci && Array.isArray(ci.feed) ? ci.feed : [],
      feedTotalCount: ci ? ci.feedTotalCount || (Array.isArray(ci.feed) ? ci.feed.length : 0) : 0,
      hasOlderHistory: Boolean(ci && ci.hasOlderHistory),
      artifacts: ci && Array.isArray(ci.artifacts) ? ci.artifacts : [],
      fleet:
        (ci && ci.fleet) ||
        (this.proc.shellPid
          ? (() => {
              const osProcs = inspectTrackedOsProcesses({ shellPid: this.proc.shellPid });
              return {
                subagents: [],
                swarmTitle: '',
                leadChecklist: null,
                trackedTasks: [],
                osProcesses: osProcs,
                listeningPorts: osProcs.flatMap((p) => p.ports || []),
                counts: {
                  subagentsTotal: 0,
                  subagentsActive: 0,
                  tasksRunning: 0,
                  osProcesses: osProcs.length,
                  totalActiveWork: osProcs.length,
                },
              };
            })()
          : null),
      lastExitCode: this.lastExitCode,
      lastOutputAt: this.lastOutputAt,
    };
  }
}

module.exports = {
  TerminalStatusTracker,
  stripAnsi,
};
