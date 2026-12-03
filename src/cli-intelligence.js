'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const parsedFileCache = new Map(); // filePath -> { sig, parsed }
const codexMetaCache = new Map(); // filePath -> { cwd, sessionId }

function readTailUtf8(filePath, maxBytes = 81920) {
  let fd = null;
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size === 0) return { stat: st, text: '', truncated: false };
    const readLen = Math.min(st.size, maxBytes);
    const offset = st.size - readLen;
    const buf = Buffer.alloc(readLen);
    fd = fs.openSync(filePath, 'r');
    fs.readSync(fd, buf, 0, readLen, offset);
    fs.closeSync(fd);
    fd = null;
    let text = buf.toString('utf8');
    if (offset > 0) {
      const nl = text.indexOf('\n');
      if (nl !== -1) text = text.slice(nl + 1);
    }
    return { stat: st, text, truncated: offset > 0 };
  } catch {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
    return null;
  }
}

function readHeadLineUtf8(filePath, maxBytes = 4096) {
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(maxBytes);
    const bytesRead = fs.readSync(fd, buf, 0, maxBytes, 0);
    fs.closeSync(fd);
    fd = null;
    if (bytesRead <= 0) return '';
    const str = buf.toString('utf8', 0, bytesRead);
    const nl = str.indexOf('\n');
    return nl >= 0 ? str.slice(0, nl) : str;
  } catch {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
    return '';
  }
}

function readCmdlineArgs(pid) {
  try {
    const raw = fs.readFileSync(`/proc/${pid}/cmdline`);
    return raw.toString('utf8').split('\0').filter(Boolean);
  } catch {
    return [];
  }
}

function readProcStartTimeMs(pid) {
  try {
    const st = fs.statSync(`/proc/${pid}`);
    return st.mtimeMs || st.ctimeMs || 0;
  } catch {
    return 0;
  }
}

function cleanMarkdownPreview(raw) {
  if (!raw) return '';
  return String(raw)
    .replace(/```[\s\S]*?```/g, '[code]')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#>*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanUserPromptText(raw) {
  if (!raw) return '';
  let s = String(raw);
  const reqMatch = s.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  if (reqMatch) {
    s = reqMatch[1];
  } else {
    s = s.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '');
    s = s.replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '');
    s = s.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, '');
  }
  return s.replace(/\s+/g, ' ').trim();
}

function shellQuote(arg) {
  const s = String(arg ?? '').replace(/[\r\n\x00]/g, '');
  if (!s) return "''";
  if (/^[A-Za-z0-9_./:@=-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

function isSafeSessionId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{4,128}$/.test(id);
}

function formatShortModelLabel(rawModel) {
  if (!rawModel) return '';
  const m = String(rawModel).toLowerCase();
  if (m.includes('ultra')) return 'Ultra';
  if (m.includes('pro')) return 'Pro';
  if (m.includes('flash')) return 'Flash';
  if (m.includes('orchestrator')) return 'Orch';
  if (m.includes('opus')) return 'Opus';
  if (m.includes('sonnet')) return 'Sonnet';
  if (m.includes('haiku')) return 'Haiku';
  if (m.includes('gpt-5') || m.includes('codex')) return 'Codex';
  if (m.includes('gpt-4')) return 'GPT-4';
  if (m.includes('o3')) return 'o3';
  if (m.includes('o4')) return 'o4';
  const tokens = String(rawModel)
    .replace(/[()[\]]/g, ' ')
    .trim()
    .split(/[\s/]+/)
    .filter(Boolean);
  if (tokens.length >= 2 && /^(gemini|claude|gpt)/i.test(tokens[0])) {
    const candidate = tokens.find((t, idx) => idx > 0 && !/^\d+(\.\d+)?$/.test(t));
    if (candidate) return candidate.slice(0, 10);
  }
  return (tokens[0] || '').slice(0, 10);
}

function readAgyTelemetrySession(convId) {
  if (!isSafeSessionId(convId)) return null;
  try {
    const baseDir =
      process.env.TERMDECK_CONFIG_DIR || path.join(os.homedir(), '.config', 'termdeck');
    const p = path.join(baseDir, 'telemetry', 'sessions', `${convId}.json`);
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Identify whether a single process is one of the 3 main AI CLIs:
 * 'antigravity' | 'codex' | 'claude' | null
 */
function classifyMainCliProcess(pid, commHint = '') {
  const comm = (commHint || '').toLowerCase();
  if (comm === 'agy' || comm === 'antigravity') return 'antigravity';
  if (comm === 'claude') return 'claude';
  if (comm === 'codex') return 'codex';

  const args = readCmdlineArgs(pid);
  if (args.length === 0) return null;

  // Check executable & script path tokens (first 3 args to handle `node /.../claude` wrappers)
  for (let i = 0; i < Math.min(3, args.length); i++) {
    const token = args[i];
    if (token.startsWith('-')) continue;
    const base = path.basename(token).toLowerCase();
    if (base === 'agy' || base === 'antigravity') return 'antigravity';
    if (base === 'claude' || base.startsWith('claude-code')) return 'claude';
    if (base === 'codex') {
      // Ignore codex background app-server daemon when looking for interactive TUI sessions
      if (args.includes('app-server')) return null;
      return 'codex';
    }
  }
  return null;
}

/**
 * Check if a CLI process currently has active non-daemon tool child processes executing.
 */
function countActiveToolChildren(cliPid, childrenMap, procs) {
  let count = 0;
  const queue = [...(childrenMap.get(cliPid) || [])];
  const seen = new Set();
  while (queue.length > 0) {
    const pid = queue.shift();
    if (seen.has(pid)) continue;
    seen.add(pid);
    const p = procs ? procs.get(pid) : null;
    const comm = p ? p.comm.toLowerCase() : '';
    // Ignore MCP servers or persistent language/app servers when counting short-lived tool execs
    if (!/mcp|app-server|lsp|watch/i.test(comm)) {
      count++;
    }
    for (const k of childrenMap.get(pid) || []) queue.push(k);
  }
  return count;
}

// ============================================================================
// 1. ANTIGRAVITY (agy) SESSION & TRANSCRIPT ANALYZER
// ============================================================================

function findAgyConversationId(pid) {
  try {
    const entries = fs.readdirSync(`/proc/${pid}/fd`);
    for (const fd of entries) {
      try {
        const target = fs.readlinkSync(`/proc/${pid}/fd/${fd}`);
        const m = target.match(
          /\/antigravity-cli\/(?:presence|conversations)\/([0-9a-f-]{36})\.(?:lock|db)/i
        );
        if (m) return m[1];
      } catch {
        // ignore closed fd
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function buildAgyResumeCommand(pid, convId) {
  const args = readCmdlineArgs(pid).slice(1);
  const preserved = [];
  const SAFE_VALUE_FLAGS = new Set(['--model', '--mode', '--effort', '--agent']);
  const SAFE_BOOL_FLAGS = new Set(['--yolo', '--sandbox', '--no-sandbox', '--verbose']);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (['--conversation', '--project', '-p', '--prompt', '--settings'].includes(a)) {
      i++;
      continue;
    }
    if (['-c', '--continue', '--new-project'].includes(a)) continue;
    if (SAFE_VALUE_FLAGS.has(a) && i + 1 < args.length && !args[i + 1].startsWith('-')) {
      preserved.push(a, shellQuote(args[++i]));
    } else if (SAFE_BOOL_FLAGS.has(a)) {
      preserved.push(a);
    }
  }
  const flagStr = preserved.length ? ' ' + preserved.join(' ') : '';
  const safeId = isSafeSessionId(convId) ? shellQuote(convId) : '';
  return safeId ? `agy --conversation ${safeId}${flagStr}` : `agy -c${flagStr}`;
}

function analyzeAntigravitySession(pid) {
  const convId = findAgyConversationId(pid);
  const resumeCommand = buildAgyResumeCommand(pid, convId);
  if (!convId) {
    return {
      cliBrand: 'antigravity',
      cliLabel: 'Antigravity',
      cliShort: 'AGY',
      sessionId: '',
      phase: 'idle_start',
      reason: 'AGY: Ready',
      stepCursor: 0,
      mtimeMs: 0,
      lastUserPrompt: '',
      previewLine: 'Antigravity interactive session',
      feed: [],
      resumeCommand,
    };
  }

  const transcriptPath = path.join(
    os.homedir(),
    '.gemini',
    'antigravity-cli',
    'brain',
    convId,
    '.system_generated',
    'logs',
    'transcript.jsonl'
  );

  let st;
  try {
    st = fs.statSync(transcriptPath);
  } catch {
    return {
      cliBrand: 'antigravity',
      cliLabel: 'Antigravity',
      cliShort: 'AGY',
      sessionId: convId,
      phase: 'idle_start',
      reason: 'AGY: Ready',
      stepCursor: 0,
      mtimeMs: 0,
      lastUserPrompt: '',
      previewLine: '',
      feed: [],
      resumeCommand,
    };
  }

  const sig = `${st.mtimeMs}:${st.size}`;
  const cached = parsedFileCache.get(transcriptPath);
  const liveSl = readAgyTelemetrySession(convId);
  if (cached && cached.sig === sig) {
    const slModel = liveSl && liveSl.model && (liveSl.model.display_name || liveSl.model.id);
    const slCtxPct =
      liveSl && liveSl.contextWindow && typeof liveSl.contextWindow.used_percentage === 'number'
        ? Math.round(liveSl.contextWindow.used_percentage * 10) / 10
        : cached.parsed.contextPct;
    return {
      ...cached.parsed,
      modelName: slModel || cached.parsed.modelName,
      modelShort: formatShortModelLabel(slModel || cached.parsed.modelName),
      contextPct: slCtxPct,
      resumeCommand,
    };
  }

  const tail = readTailUtf8(transcriptPath, 81920);
  const steps = [];
  if (tail && tail.text) {
    for (const line of tail.text.split('\n')) {
      if (!line.trim().startsWith('{')) continue;
      try {
        steps.push(JSON.parse(line));
      } catch {
        // skip
      }
    }
  }

  let lastUserPrompt = '';
  let lastModel = '';
  let latestContextTokens = 0;
  const feed = [];

  for (const step of steps) {
    if (step.type === 'USER_INPUT' || step.source === 'USER_EXPLICIT') {
      const txt = cleanUserPromptText(step.content);
      if (txt) {
        lastUserPrompt = txt;
        feed.push({ kind: 'user', label: 'You', text: txt.slice(0, 280) });
      }
    } else if (step.type === 'PLANNER_RESPONSE') {
      if (step.model) lastModel = step.model;
      const stepTok =
        (Number(step.input_tokens) || 0) +
        (Number(step.cache_read_tokens) || 0) +
        (Number(step.output_tokens) || 0);
      if (stepTok > 0) latestContextTokens = stepTok;
      const tools = Array.isArray(step.tool_calls)
        ? step.tool_calls
            .map((t) => t.name || (t.function && t.function.name) || 'tool')
            .filter(Boolean)
        : [];
      const cleanMsg = cleanMarkdownPreview(step.content);
      if (tools.length > 0) {
        feed.push({
          kind: 'tool',
          label: `AGY Tool · ${tools.join(', ')}`,
          text: cleanMsg ? cleanMsg.slice(0, 200) : `Executing ${tools.join(', ')}`,
        });
      } else if (cleanMsg) {
        feed.push({
          kind: 'assistant',
          label: 'Antigravity',
          text: cleanMsg.slice(0, 320),
        });
      }
    }
  }

  const lastStep = steps[steps.length - 1];
  let phase = 'idle_start';
  let reason = 'AGY: Ready';
  let stepCursor = 0;

  if (lastStep) {
    stepCursor = Number(lastStep.step_index || steps.length) * 10;
    const lastTools = Array.isArray(lastStep.tool_calls)
      ? lastStep.tool_calls
          .map((t) => t.name || (t.function && t.function.name) || '')
          .filter(Boolean)
      : [];

    if (lastStep.status === 'ERROR') {
      phase = 'error';
      reason = 'AGY: Error';
    } else if (lastTools.includes('ask_question')) {
      phase = 'question';
      reason = 'AGY: Question waiting';
    } else if (lastStep.type === 'PLANNER_RESPONSE' && lastTools.length > 0) {
      phase = 'tool_running';
      reason = `AGY: ${lastTools[0]}`;
    } else if (lastStep.type === 'GENERIC' || lastStep.type === 'USER_INPUT') {
      phase = 'thinking';
      reason = 'AGY: Thinking...';
    } else if (lastStep.type === 'PLANNER_RESPONSE' && lastTools.length === 0) {
      phase = 'turn_done';
      reason = 'AGY: Waiting for prompt';
    }
  }

  const recentFeed = feed.slice(-14);
  const lastFeed = recentFeed[recentFeed.length - 1];
  const previewLine = lastFeed
    ? `${lastFeed.kind === 'user' ? 'You: ' : ''}${lastFeed.text}`.slice(0, 110)
    : lastUserPrompt.slice(0, 110);

  const slModel = liveSl && liveSl.model && (liveSl.model.display_name || liveSl.model.id);
  const effectiveModel = slModel || lastModel;
  const contextWindowSize =
    (liveSl && liveSl.contextWindow && Number(liveSl.contextWindow.context_window_size)) ||
    1048576;
  const contextPct =
    liveSl && liveSl.contextWindow && typeof liveSl.contextWindow.used_percentage === 'number'
      ? Math.round(liveSl.contextWindow.used_percentage * 10) / 10
      : latestContextTokens > 0
        ? Math.min(100, Math.round((latestContextTokens / contextWindowSize) * 1000) / 10)
        : null;

  const parsed = {
    cliBrand: 'antigravity',
    cliLabel: 'Antigravity',
    cliShort: 'AGY',
    sessionId: convId,
    modelName: effectiveModel,
    modelShort: formatShortModelLabel(effectiveModel),
    contextTokens: latestContextTokens,
    contextPct,
    phase,
    reason,
    stepCursor,
    mtimeMs: st.mtimeMs,
    lastUserPrompt,
    previewLine,
    feed: recentFeed,
  };

  parsedFileCache.set(transcriptPath, { sig, parsed });
  return { ...parsed, resumeCommand };
}

// ============================================================================
// 2. CLAUDE CODE (claude) SESSION & TRANSCRIPT ANALYZER
// ============================================================================

function findClaudeTranscriptFile(pid, cwd) {
  const args = readCmdlineArgs(pid);
  let explicitSessionId = '';
  for (let i = 0; i < args.length; i++) {
    if ((args[i] === '-r' || args[i] === '--resume' || args[i] === '--session-id') && args[i + 1]) {
      if (/^[0-9a-f-]{36}$/i.test(args[i + 1])) {
        explicitSessionId = args[i + 1];
      }
    }
  }

  // Check open fds first
  try {
    for (const fd of fs.readdirSync(`/proc/${pid}/fd`)) {
      try {
        const target = fs.readlinkSync(`/proc/${pid}/fd/${fd}`);
        if (target.includes('/.claude/projects/') && target.endsWith('.jsonl')) {
          return target;
        }
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }

  if (!cwd) return null;
  const encodedDir = cwd.replace(/[^a-zA-Z0-9]/g, '-');
  const projDir = path.join(os.homedir(), '.claude', 'projects', encodedDir);
  if (!fs.existsSync(projDir)) return null;

  if (explicitSessionId) {
    const candidate = path.join(projDir, `${explicitSessionId}.jsonl`);
    if (fs.existsSync(candidate)) return candidate;
  }

  const procStartMs = readProcStartTimeMs(pid);
  let bestFile = null;
  let bestMtime = 0;

  try {
    for (const f of fs.readdirSync(projDir)) {
      if (!f.endsWith('.jsonl')) continue;
      const full = path.join(projDir, f);
      const st = fs.statSync(full);
      // Prefer session modified after (or up to 2 min before) process launch
      if (procStartMs && st.mtimeMs < procStartMs - 120000 && !args.includes('-c') && !args.includes('--continue')) {
        continue;
      }
      if (st.mtimeMs > bestMtime) {
        bestMtime = st.mtimeMs;
        bestFile = full;
      }
    }
  } catch {
    return null;
  }

  return bestFile;
}

function buildClaudeResumeCommand(pid, sessionId) {
  const args = readCmdlineArgs(pid).slice(1);
  const preserved = [];
  for (const a of args) {
    if (
      a === '--dangerously-skip-permissions' ||
      a === '--allow-dangerously-skip-permissions' ||
      a === '--chrome'
    ) {
      preserved.push(a);
    }
  }
  const flagStr = preserved.length ? ' ' + preserved.join(' ') : '';
  const safeId = isSafeSessionId(sessionId) ? shellQuote(sessionId) : '';
  return safeId ? `claude --resume ${safeId}${flagStr}` : `claude --continue${flagStr}`;
}

function extractClaudeTextContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((b) => b && b.type === 'text' && b.text)
      .map((b) => b.text)
      .join(' ');
  }
  return '';
}

function analyzeClaudeSession(pid, cwd, activeChildCount = 0) {
  const args = readCmdlineArgs(pid);
  const skipPermsFlag = args.includes('--dangerously-skip-permissions');
  const filePath = findClaudeTranscriptFile(pid, cwd);

  if (!filePath) {
    return {
      cliBrand: 'claude',
      cliLabel: 'Claude Code',
      cliShort: 'CLAUDE',
      sessionId: '',
      phase: 'idle_start',
      reason: 'Claude: Ready',
      stepCursor: 0,
      mtimeMs: 0,
      lastUserPrompt: '',
      previewLine: 'Claude Code interactive session',
      feed: [],
      resumeCommand: buildClaudeResumeCommand(pid, ''),
    };
  }

  const sessionId = path.basename(filePath, '.jsonl');
  const resumeCommand = buildClaudeResumeCommand(pid, sessionId);

  let st;
  try {
    st = fs.statSync(filePath);
  } catch {
    return null;
  }

  const sig = `${st.mtimeMs}:${st.size}`;
  let baseParsed = null;
  const cached = parsedFileCache.get(filePath);
  if (cached && cached.sig === sig) {
    baseParsed = cached.parsed;
  } else {
    const tail = readTailUtf8(filePath, 81920);
    const records = [];
    if (tail && tail.text) {
      for (const line of tail.text.split('\n')) {
        if (!line.trim().startsWith('{')) continue;
        try {
          records.push(JSON.parse(line));
        } catch {
          // skip
        }
      }
    }

    let permissionMode = '';
    let aiTitle = '';
    let lastUserPrompt = '';
    let lastModel = '';
    let latestContextTokens = 0;
    let lastConvEvent = null; // { kind: 'user_prompt' | 'tool_use' | 'tool_result' | 'end_turn', toolName, idx }
    const feed = [];

    records.forEach((rec, idx) => {
      if (rec.type === 'permission-mode' && rec.permissionMode) {
        permissionMode = rec.permissionMode;
      } else if (rec.type === 'ai-title' && rec.aiTitle) {
        aiTitle = rec.aiTitle;
      } else if (rec.type === 'user' && rec.message) {
        const content = rec.message.content;
        const isToolResult =
          Array.isArray(content) && content.some((b) => b && b.type === 'tool_result');
        if (isToolResult) {
          lastConvEvent = { kind: 'tool_result', idx };
        } else if (!rec.isMeta) {
          const txt = cleanUserPromptText(extractClaudeTextContent(content));
          if (txt) {
            lastUserPrompt = txt;
            feed.push({ kind: 'user', label: 'You', text: txt.slice(0, 280) });
            lastConvEvent = { kind: 'user_prompt', idx };
          }
        }
      } else if (rec.type === 'assistant' && rec.message) {
        if (rec.message.model) lastModel = rec.message.model;
        if (rec.message.usage) {
          const u = rec.message.usage;
          const tot =
            (Number(u.input_tokens) || 0) +
            (Number(u.cache_creation_input_tokens) || 0) +
            (Number(u.cache_read_input_tokens) || 0) +
            (Number(u.output_tokens) || 0);
          if (tot > 0) latestContextTokens = tot;
        }
        const content = Array.isArray(rec.message.content) ? rec.message.content : [];
        const toolBlocks = content.filter((b) => b && b.type === 'tool_use');
        const textMsg = cleanMarkdownPreview(extractClaudeTextContent(content));

        if (rec.message.stop_reason === 'tool_use' || toolBlocks.length > 0) {
          const names = toolBlocks.map((b) => b.name || 'tool');
          feed.push({
            kind: 'tool',
            label: `Claude Tool · ${names.join(', ')}`,
            text: textMsg ? textMsg.slice(0, 200) : `Invoking ${names.join(', ')}`,
          });
          lastConvEvent = { kind: 'tool_use', toolName: names[0] || 'tool', idx };
        } else {
          if (textMsg) {
            feed.push({
              kind: 'assistant',
              label: 'Claude Code',
              text: textMsg.slice(0, 320),
            });
          }
          if (rec.message.stop_reason === 'end_turn') {
            lastConvEvent = { kind: 'end_turn', idx };
          } else {
            lastConvEvent = { kind: 'streaming', idx };
          }
        }
      }
    });

    const recentFeed = feed.slice(-14);
    const lastFeed = recentFeed[recentFeed.length - 1];
    const previewLine = lastFeed
      ? `${lastFeed.kind === 'user' ? 'You: ' : ''}${lastFeed.text}`.slice(0, 110)
      : aiTitle || lastUserPrompt.slice(0, 110);

    baseParsed = {
      sessionId,
      sessionTitle: aiTitle,
      modelName: lastModel,
      modelShort: formatShortModelLabel(lastModel),
      contextTokens: latestContextTokens,
      contextPct:
        latestContextTokens > 0
          ? Math.min(100, Math.round((latestContextTokens / 200000) * 1000) / 10)
          : null,
      permissionMode,
      lastConvEvent,
      stepCursor: Math.round(st.size / 8),
      mtimeMs: st.mtimeMs,
      lastUserPrompt,
      previewLine,
      feed: recentFeed,
    };
    parsedFileCache.set(filePath, { sig, parsed: baseParsed });
  }

  // Evaluate dynamic runtime phase (combining static JSONL state + live child processes + quiet duration)
  const quietMs = Date.now() - baseParsed.mtimeMs;
  const bypassPerms =
    skipPermsFlag ||
    baseParsed.permissionMode === 'bypassPermissions' ||
    baseParsed.permissionMode === 'dontAsk';

  let phase = 'idle_start';
  let reason = 'Claude: Ready';
  const ev = baseParsed.lastConvEvent;

  if (!ev) {
    phase = 'idle_start';
    reason = 'Claude: Ready';
  } else if (ev.kind === 'end_turn') {
    phase = 'turn_done';
    reason = 'Claude: Waiting for prompt';
  } else if (ev.kind === 'tool_use') {
    const tName = ev.toolName || 'tool';
    if (/AskUserQuestion|ExitPlanMode|exit_plan_mode/i.test(tName)) {
      phase = 'question';
      reason =
        /plan/i.test(tName) ? 'Claude: Approve plan?' : 'Claude: Question waiting';
    } else if (!bypassPerms && activeChildCount === 0 && quietMs >= 2200) {
      phase = 'approval';
      reason = `Claude: Approve ${tName}?`;
    } else {
      phase = 'tool_running';
      reason = `Claude: ${tName}`;
    }
  } else if (ev.kind === 'user_prompt' || ev.kind === 'tool_result' || ev.kind === 'streaming') {
    if (quietMs > 180000 && activeChildCount === 0) {
      // Stale interrupted turn (>3 min quiet with no children)
      phase = 'turn_done';
      reason = 'Claude: Waiting for prompt';
    } else {
      phase = 'thinking';
      reason = 'Claude: Thinking...';
    }
  }

  return {
    cliBrand: 'claude',
    cliLabel: 'Claude Code',
    cliShort: 'CLAUDE',
    sessionId: baseParsed.sessionId,
    sessionTitle: baseParsed.sessionTitle,
    modelName: baseParsed.modelName || '',
    modelShort: baseParsed.modelShort || '',
    contextTokens: baseParsed.contextTokens || 0,
    contextPct: baseParsed.contextPct,
    phase,
    reason,
    stepCursor: baseParsed.stepCursor,
    mtimeMs: baseParsed.mtimeMs,
    lastUserPrompt: baseParsed.lastUserPrompt,
    previewLine: baseParsed.previewLine,
    feed: baseParsed.feed,
    resumeCommand,
  };
}

// ============================================================================
// 3. OPENAI CODEX CLI (codex) SESSION & ROLLOUT ANALYZER
// ============================================================================

function getCodexRolloutMeta(filePath) {
  if (codexMetaCache.has(filePath)) return codexMetaCache.get(filePath);
  const firstLine = readHeadLineUtf8(filePath, 4096);
  if (!firstLine) return null;
  try {
    const obj = JSON.parse(firstLine);
    if (obj.type === 'session_meta' && obj.payload) {
      const meta = {
        cwd: obj.payload.cwd || '',
        sessionId: obj.payload.id || obj.payload.session_id || '',
      };
      codexMetaCache.set(filePath, meta);
      return meta;
    }
  } catch {
    // ignore
  }
  return null;
}

function findCodexRolloutFile(pid, cwd) {
  // 1. Check open file descriptors of codex process first
  try {
    for (const fd of fs.readdirSync(`/proc/${pid}/fd`)) {
      try {
        const target = fs.readlinkSync(`/proc/${pid}/fd/${fd}`);
        if (target.includes('/.codex/sessions/') && target.endsWith('.jsonl')) {
          return target;
        }
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }

  // 2. Scan most recent date directories in ~/.codex/sessions/YYYY/MM/DD
  const sessionsRoot = path.join(os.homedir(), '.codex', 'sessions');
  if (!fs.existsSync(sessionsRoot)) return null;

  const procStartMs = readProcStartTimeMs(pid);
  const candidateFiles = [];

  try {
    const years = fs.readdirSync(sessionsRoot).sort().reverse().slice(0, 2);
    for (const y of years) {
      const yPath = path.join(sessionsRoot, y);
      if (!fs.statSync(yPath).isDirectory()) continue;
      const months = fs.readdirSync(yPath).sort().reverse().slice(0, 2);
      for (const m of months) {
        const mPath = path.join(yPath, m);
        if (!fs.statSync(mPath).isDirectory()) continue;
        const days = fs.readdirSync(mPath).sort().reverse().slice(0, 4);
        for (const d of days) {
          const dPath = path.join(mPath, d);
          if (!fs.statSync(dPath).isDirectory()) continue;
          for (const f of fs.readdirSync(dPath)) {
            if (!f.endsWith('.jsonl')) continue;
            const full = path.join(dPath, f);
            const st = fs.statSync(full);
            candidateFiles.push({ full, mtimeMs: st.mtimeMs });
          }
          if (candidateFiles.length >= 25) break;
        }
        if (candidateFiles.length >= 25) break;
      }
      if (candidateFiles.length >= 25) break;
    }
  } catch {
    return null;
  }

  candidateFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);

  for (const item of candidateFiles) {
    if (procStartMs && item.mtimeMs < procStartMs - 180000) continue;
    const meta = getCodexRolloutMeta(item.full);
    if (meta && (!cwd || meta.cwd === cwd)) {
      return item.full;
    }
  }

  // Fallback to newest matching CWD even if resumed from older date
  for (const item of candidateFiles) {
    const meta = getCodexRolloutMeta(item.full);
    if (meta && cwd && meta.cwd === cwd) {
      return item.full;
    }
  }

  return null;
}

function extractCodexMessageText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((c) => c && (c.type === 'output_text' || c.type === 'input_text' || c.type === 'text') && c.text)
      .map((c) => c.text)
      .join(' ');
  }
  return '';
}

function analyzeCodexSession(pid, cwd, activeChildCount = 0) {
  const args = readCmdlineArgs(pid);
  const autoApprove =
    args.includes('--full-auto') ||
    args.includes('--dangerously-bypass-approvals-and-sandbox') ||
    args.includes('--yolo') ||
    (args.includes('-a') && args[args.indexOf('-a') + 1] === 'never') ||
    (args.includes('--ask-for-approval') &&
      args[args.indexOf('--ask-for-approval') + 1] === 'never');

  const filePath = findCodexRolloutFile(pid, cwd);
  if (!filePath) {
    return {
      cliBrand: 'codex',
      cliLabel: 'Codex',
      cliShort: 'CODEX',
      sessionId: '',
      phase: 'idle_start',
      reason: 'Codex: Ready',
      stepCursor: 0,
      mtimeMs: 0,
      lastUserPrompt: '',
      previewLine: 'Codex interactive session',
      feed: [],
      resumeCommand: 'codex resume --last',
    };
  }

  const meta = getCodexRolloutMeta(filePath) || {};
  const rawSessionId = meta.sessionId || '';
  const sessionId = isSafeSessionId(rawSessionId) ? rawSessionId : '';
  const resumeCommand = sessionId
    ? `codex resume ${shellQuote(sessionId)}`
    : 'codex resume --last';

  let st;
  try {
    st = fs.statSync(filePath);
  } catch {
    return null;
  }

  const sig = `${st.mtimeMs}:${st.size}`;
  let baseParsed = null;
  const cached = parsedFileCache.get(filePath);
  if (cached && cached.sig === sig) {
    baseParsed = cached.parsed;
  } else {
    const tail = readTailUtf8(filePath, 81920);
    const records = [];
    if (tail && tail.text) {
      for (const line of tail.text.split('\n')) {
        if (!line.trim().startsWith('{')) continue;
        try {
          records.push(JSON.parse(line));
        } catch {
          // skip
        }
      }
    }

    let lastUserPrompt = '';
    const pendingCalls = new Map(); // call_id -> toolName
    let latestState = { kind: 'idle' };
    let lastOrdinal = records.length;
    const feed = [];

    for (const rec of records) {
      if (typeof rec.ordinal === 'number') lastOrdinal = rec.ordinal;
      const p = rec.payload || {};

      if (rec.type === 'event_msg') {
        if (p.type === 'task_started') {
          pendingCalls.clear();
          latestState = { kind: 'thinking' };
        } else if (p.type === 'task_complete') {
          pendingCalls.clear();
          latestState = { kind: 'turn_done' };
        } else if (p.type === 'turn_aborted') {
          pendingCalls.clear();
          latestState = { kind: 'aborted' };
        } else if (p.type === 'token_count' && p.info) {
          const lastTok = p.info.last_token_usage && Number(p.info.last_token_usage.total_tokens);
          const ctxWin = Number(p.info.model_context_window) || 258400;
          if (lastTok > 0) {
            latestState.contextTokens = lastTok;
            latestState.contextPct = Math.min(100, Math.round((lastTok / ctxWin) * 1000) / 10);
          }
        }
      } else if (rec.type === 'response_item') {
        if (p.type === 'message' && p.role === 'user') {
          const txt = cleanUserPromptText(extractCodexMessageText(p.content));
          if (txt) {
            lastUserPrompt = txt;
            feed.push({ kind: 'user', label: 'You', text: txt.slice(0, 280) });
            latestState = { kind: 'thinking' };
          }
        } else if (p.type === 'reasoning') {
          latestState = { kind: 'reasoning' };
        } else if (p.type === 'function_call' || p.type === 'custom_tool_call') {
          const toolName = p.name || 'tool';
          if (p.call_id) pendingCalls.set(p.call_id, toolName);
          feed.push({
            kind: 'tool',
            label: `Codex Tool · ${toolName}`,
            text: `Calling ${toolName}`,
          });
          latestState = { kind: 'tool_call', toolName };
        } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
          if (p.call_id) pendingCalls.delete(p.call_id);
          if (pendingCalls.size === 0) {
            latestState = { kind: 'thinking' };
          }
        } else if (p.type === 'message' && p.role === 'assistant') {
          const txt = cleanMarkdownPreview(extractCodexMessageText(p.content));
          if (txt) {
            feed.push({
              kind: 'assistant',
              label: p.phase === 'commentary' ? 'Codex (update)' : 'Codex',
              text: txt.slice(0, 320),
            });
          }
          if (p.phase === 'final_answer') {
            pendingCalls.clear();
            latestState = { kind: 'turn_done' };
          }
        } else if (p.type === 'agent_message' && p.message) {
          const txt = cleanMarkdownPreview(p.message);
          if (txt) {
            feed.push({ kind: 'assistant', label: 'Codex', text: txt.slice(0, 320) });
          }
        }
      }
    }

    const recentFeed = feed.slice(-14);
    const lastFeed = recentFeed[recentFeed.length - 1];
    const previewLine = lastFeed
      ? `${lastFeed.kind === 'user' ? 'You: ' : ''}${lastFeed.text}`.slice(0, 110)
      : lastUserPrompt.slice(0, 110);

    baseParsed = {
      sessionId,
      latestState,
      pendingTool: pendingCalls.size > 0 ? Array.from(pendingCalls.values()).pop() : '',
      stepCursor: lastOrdinal || Math.round(st.size / 8),
      mtimeMs: st.mtimeMs,
      lastUserPrompt,
      previewLine,
      feed: recentFeed,
    };
    parsedFileCache.set(filePath, { sig, parsed: baseParsed });
  }

  const quietMs = Date.now() - baseParsed.mtimeMs;
  const stKind = baseParsed.latestState.kind;
  let phase = 'idle_start';
  let reason = 'Codex: Ready';

  if (stKind === 'turn_done') {
    phase = 'turn_done';
    reason = 'Codex: Waiting for prompt';
  } else if (stKind === 'aborted') {
    phase = 'aborted';
    reason = 'Codex: Ready';
  } else if (baseParsed.pendingTool || stKind === 'tool_call') {
    const tName = baseParsed.pendingTool || baseParsed.latestState.toolName || 'command';
    if (/request_user_input|ask_user|question/i.test(tName)) {
      phase = 'question';
      reason = 'Codex: Input requested';
    } else if (!autoApprove && activeChildCount === 0 && quietMs >= 2500) {
      phase = 'approval';
      reason = `Codex: Approve ${tName}?`;
    } else {
      phase = 'tool_running';
      reason = `Codex: ${tName}`;
    }
  } else if (stKind === 'thinking' || stKind === 'reasoning') {
    if (quietMs > 180000 && activeChildCount === 0) {
      phase = 'turn_done';
      reason = 'Codex: Waiting for prompt';
    } else {
      phase = 'thinking';
      reason = stKind === 'reasoning' ? 'Codex: Reasoning...' : 'Codex: Working...';
    }
  }

  return {
    cliBrand: 'codex',
    cliLabel: 'Codex',
    cliShort: 'CODEX',
    sessionId: baseParsed.sessionId,
    modelName: '',
    modelShort: '',
    contextTokens: baseParsed.latestState.contextTokens || 0,
    contextPct:
      typeof baseParsed.latestState.contextPct === 'number'
        ? baseParsed.latestState.contextPct
        : null,
    phase,
    reason,
    stepCursor: baseParsed.stepCursor,
    mtimeMs: baseParsed.mtimeMs,
    lastUserPrompt: baseParsed.lastUserPrompt,
    previewLine: baseParsed.previewLine,
    feed: baseParsed.feed,
    resumeCommand,
  };
}

// ============================================================================
// UNIFIED ENTRYPOINT FOR ANY TERMINAL TREE
// ============================================================================

/**
 * Given a terminal's shellPid (and optional pre-built procs/childrenMap),
 * find if Antigravity, Codex, or Claude Code is running inside it and return
 * full deterministic session intelligence!
 */
function inspectMainCliForShell(shellPid, { cwd = '', procs = null, childrenMap = null } = {}) {
  if (!shellPid || process.platform !== 'linux') return null;

  // Build local child tree if global proc graph wasn't passed (e.g. for native TermDeck terminals)
  let localChildren = childrenMap;
  if (!localChildren) {
    localChildren = new Map();
    const walk = (pid) => {
      try {
        const raw = fs.readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim();
        const kids = raw ? raw.split(/\s+/).map(Number).filter(Boolean) : [];
        localChildren.set(pid, kids);
        for (const k of kids) walk(k);
      } catch {
        // ignore
      }
    };
    walk(shellPid);
  }

  // BFS from shellPid to find the top-most main AI CLI process
  const queue = [...(localChildren.get(shellPid) || [])];
  const visited = new Set();
  let matchedBrand = null;
  let matchedPid = 0;

  while (queue.length > 0) {
    const pid = queue.shift();
    if (visited.has(pid)) continue;
    visited.add(pid);

    let comm = '';
    if (procs && procs.has(pid)) {
      comm = procs.get(pid).comm;
    } else {
      try {
        comm = fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
      } catch {
        // ignore
      }
    }

    const brand = classifyMainCliProcess(pid, comm);
    if (brand) {
      matchedBrand = brand;
      matchedPid = pid;
      break;
    }

    for (const k of localChildren.get(pid) || []) {
      queue.push(k);
    }
  }

  if (!matchedBrand || !matchedPid) return null;

  let cliCwd = cwd;
  try {
    cliCwd = fs.readlinkSync(`/proc/${matchedPid}/cwd`) || cliCwd;
  } catch {
    // ignore
  }

  const activeChildCount = countActiveToolChildren(matchedPid, localChildren, procs);

  if (matchedBrand === 'antigravity') {
    const info = analyzeAntigravitySession(matchedPid);
    return info ? { ...info, cliPid: matchedPid, cwd: cliCwd } : null;
  }
  if (matchedBrand === 'claude') {
    const info = analyzeClaudeSession(matchedPid, cliCwd, activeChildCount);
    return info ? { ...info, cliPid: matchedPid, cwd: cliCwd } : null;
  }
  if (matchedBrand === 'codex') {
    const info = analyzeCodexSession(matchedPid, cliCwd, activeChildCount);
    return info ? { ...info, cliPid: matchedPid, cwd: cliCwd } : null;
  }
  return null;
}

module.exports = {
  inspectMainCliForShell,
  classifyMainCliProcess,
  analyzeAntigravitySession,
  analyzeClaudeSession,
  analyzeCodexSession,
  shellQuote,
};
