'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { classifyProcess, SHELL_BINARIES, AI_BINARIES } = require('./proc-inspector');
const { parseModelMetadata } = require('./model-catalog');

const SAFE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_AGENT_ID_RE = /^[A-Za-z0-9_-]{3,80}$/;

// mtime+size caches so 700ms polling does near-zero disk I/O when transcripts haven't changed
const agyParentFleetCache = new Map(); // convId -> { sig, data }
const agySubagentTailCache = new Map(); // subConvId -> { sig, data }
const claudeFleetCache = new Map(); // sessionId -> { sig, data }
const codexHeaderIndexCache = { ts: 0, byParent: new Map(), fileMeta: new Map() };
const codexSubTailCache = new Map(); // filePath -> { sig, data }

let tcpListenCache = { ts: 0, inodeToPort: new Map() };
let cachedBootUptime = { ts: 0, uptimeSec: 0 };

function isSafeUuid(id) {
  return typeof id === 'string' && SAFE_UUID_RE.test(id.trim());
}

function safeStat(filePath) {
  try {
    return fs.statSync(filePath);
  } catch {
    return null;
  }
}

function readTailString(filePath, maxBytes = 65536) {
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

function readFirstLine(filePath, maxBytes = 4096) {
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(maxBytes);
    const n = fs.readSync(fd, buf, 0, maxBytes, 0);
    fs.closeSync(fd);
    fd = null;
    if (n <= 0) return '';
    const str = buf.toString('utf8', 0, n);
    const nl = str.indexOf('\n');
    return nl !== -1 ? str.slice(0, nl) : str;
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

function cleanUnquoteArg(val) {
  if (val === null || val === undefined) return '';
  let s = String(val).trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try {
      s = JSON.parse(s);
    } catch {
      s = s.slice(1, -1);
    }
  }
  return String(s || '').trim();
}

function cleanOneLine(raw, maxLen = 140) {
  if (!raw) return '';
  const cleaned = String(raw)
    .replace(/<[^>]+>/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#*_~>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function readAgyTelemetry(convId) {
  if (!isSafeUuid(convId)) return null;
  try {
    const cfgDir = process.env.CLIMATES_CONFIG_DIR || path.join(os.homedir(), '.config', 'climates');
    const fp = path.join(cfgDir, 'telemetry', 'sessions', `${convId}.json`);
    const st = safeStat(fp);
    if (!st || !st.isFile()) return null;
    return JSON.parse(fs.readFileSync(fp, 'utf8'));
  } catch {
    return null;
  }
}

function summarizeToolAction(toolName, rawArgs) {
  const name = String(toolName || '').trim();
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
  const getArg = (...keys) => {
    for (const k of keys) {
      if (args[k] !== undefined && args[k] !== null) {
        const v = cleanUnquoteArg(args[k]);
        if (v) return v;
      }
    }
    return '';
  };

  if (name === 'run_command' || name === 'Bash' || name === 'exec_command') {
    const summary = getArg('toolSummary', 'description');
    const cmd = getArg('CommandLine', 'command', 'cmd');
    const shortCmd = cmd ? cmd.replace(/\s+/g, ' ').slice(0, 90) : '';
    return summary ? `Running: ${summary}${shortCmd ? ` (${shortCmd})` : ''}` : `Running: ${shortCmd || 'command'}`;
  }
  if (name === 'edit_file' || name === 'write_file' || name === 'Edit' || name === 'Write' || name === 'MultiEdit' || name === 'apply_patch') {
    const fp = getArg('Path', 'file_path', 'path');
    return `Editing ${fp ? path.basename(fp) : 'file'}`;
  }
  if (name === 'read_file' || name === 'Read') {
    const fp = getArg('Path', 'file_path', 'path');
    return `Reading ${fp ? path.basename(fp) : 'file'}`;
  }
  if (name === 'grep_search' || name === 'Grep' || name === 'find_by_name' || name === 'Glob') {
    const q = getArg('Query', 'pattern', 'Pattern');
    return `Searching${q ? `: ${q.slice(0, 60)}` : ' codebase'}`;
  }
  if (name === 'invoke_subagent' || name === 'Task' || name === 'Agent') {
    const role = getArg('Role', 'description', 'TypeName', 'subagent_type');
    return `Delegating to ${role || 'subagent'}`;
  }
  if (name === 'send_message') {
    return 'Reporting to coordinator';
  }
  if (name === 'search_web' || name === 'WebSearch' || name === 'WebFetch') {
    const q = getArg('query', 'url');
    return `Web lookup${q ? `: ${q.slice(0, 60)}` : ''}`;
  }
  if (name === 'schedule') {
    const cron = getArg('CronExpression');
    const dur = getArg('DurationSeconds');
    return cron ? `Scheduled cron (${cron})` : `Scheduled timer (${dur || '?'}s)`;
  }
  if (name === 'swarm') {
    const act = getArg('action');
    const nm = getArg('name', 'title');
    return `Swarm ${act || 'action'}${nm ? `: ${nm}` : ''}`;
  }
  if (name === 'update_steps' || name === 'TodoWrite' || name === 'update_plan') {
    return 'Updating step checklist';
  }
  return name ? `Tool: ${name}` : 'Working…';
}

function extractAgyStepsChecklist(args) {
  if (!args || typeof args !== 'object') return null;
  let steps = args.steps;
  if (typeof steps === 'string') {
    try {
      steps = JSON.parse(steps);
    } catch {
      steps = null;
    }
  }
  if (!Array.isArray(steps) || steps.length === 0) return null;
  const normalized = steps
    .filter((s) => s && typeof s === 'object' && s.title)
    .slice(0, 16)
    .map((s) => ({
      title: cleanUnquoteArg(s.title).slice(0, 120),
      status: cleanUnquoteArg(s.status) || 'pending',
    }));
  if (normalized.length === 0) return null;
  const doneCount = normalized.filter((s) => s.status === 'done' || s.status === 'skipped').length;
  const inProg = normalized.find((s) => s.status === 'in_progress');
  return {
    totalCount: normalized.length,
    doneCount,
    activeStep: inProg ? inProg.title : '',
    steps: normalized,
  };
}

// ============================================================================
// 1. ANTIGRAVITY FLEET (SUBAGENTS, SWARMS, WORKFLOWS, TASKS & SCHEDULES)
// ============================================================================

function inspectAgySubagentBrain(subConvId, homeDir) {
  if (!isSafeUuid(subConvId)) return null;
  const brainDir = path.join(homeDir, '.gemini', 'antigravity-cli', 'brain', subConvId);
  const tp = path.join(brainDir, '.system_generated', 'logs', 'transcript.jsonl');
  const st = safeStat(tp);
  const liveSl = readAgyTelemetry(subConvId);
  const slTs = (liveSl && Number(liveSl.updatedAtMs)) || 0;
  const sig = `${st ? `${st.size}:${Math.round(st.mtimeMs)}` : 'none'}:${slTs}`;

  const cached = agySubagentTailCache.get(subConvId);
  if (cached && cached.sig === sig) {
    return cached.data;
  }

  let modelRaw = (liveSl && liveSl.model && (liveSl.model.display_name || liveSl.model.id)) || '';
  let stepCount = 0;
  let checklist = null;
  let lastAction = '';
  let lastToolName = '';
  let reportedToParent = false;
  let inferredBusy = false;
  const mtimeMs = Math.max(st ? st.mtimeMs : 0, slTs);

  if (st && st.isFile() && st.size > 0) {
    const tail = readTailString(tp, 65536);
    if (tail && tail.text) {
      const lines = tail.text.split('\n').filter(Boolean);
      for (let i = 0; i < lines.length; i++) {
        let obj;
        try {
          obj = JSON.parse(lines[i]);
        } catch {
          continue;
        }
        if (typeof obj.step_index === 'number') {
          stepCount = Math.max(stepCount, obj.step_index + 1);
        }
        if (obj.model && typeof obj.model === 'string') {
          modelRaw = obj.model;
        }
        if (Array.isArray(obj.tool_calls) && obj.tool_calls.length > 0) {
          for (const tc of obj.tool_calls) {
            if (!tc || !tc.name) continue;
            if (tc.name === 'update_steps') {
              const cl = extractAgyStepsChecklist(tc.args);
              if (cl) checklist = cl;
            } else if (tc.name === 'send_message') {
              reportedToParent = true;
              const msgTxt = cleanOneLine(cleanUnquoteArg(tc.args && tc.args.Message), 140);
              if (msgTxt) lastAction = msgTxt;
            } else {
              lastToolName = tc.name;
              lastAction = summarizeToolAction(tc.name, tc.args);
            }
          }
        }
        if (obj.type === 'PLANNER_RESPONSE' && obj.content && (!obj.tool_calls || obj.tool_calls.length === 0)) {
          const summaryLine = cleanOneLine(obj.content, 140);
          if (summaryLine) lastAction = summaryLine;
        }
      }

      // Check final line to determine whether subagent is mid-turn
      for (let i = lines.length - 1; i >= 0; i--) {
        let lastObj;
        try {
          lastObj = JSON.parse(lines[i]);
        } catch {
          continue;
        }
        const t = lastObj.type;
        if (t === 'PLANNER_RESPONSE') {
          const tcs = Array.isArray(lastObj.tool_calls) ? lastObj.tool_calls : [];
          const nonReportCalls = tcs.filter((c) => c && c.name !== 'send_message');
          inferredBusy = nonReportCalls.length > 0;
          if (!inferredBusy) reportedToParent = true;
        } else if (t === 'USER_INPUT' || t === 'GENERIC' || t === 'SYSTEM_MESSAGE') {
          // If the step right before GENERIC was send_message with no other tool calls, subagent finished reporting!
          let prevWasOnlySendMsg = false;
          if (t === 'GENERIC' && i > 0) {
            try {
              const prevObj = JSON.parse(lines[i - 1]);
              const ptcs = Array.isArray(prevObj.tool_calls) ? prevObj.tool_calls : [];
              if (
                ptcs.length > 0 &&
                ptcs.every((c) => c && (c.name === 'send_message' || c.name === 'update_steps'))
              ) {
                prevWasOnlySendMsg = true;
              }
            } catch {
              // ignore
            }
          }
          inferredBusy = !prevWasOnlySendMsg;
        }
        break;
      }
    }
  }

  const slState = String((liveSl && liveSl.agentState) || '').toLowerCase();
  const recentActivity = mtimeMs > 0 && Date.now() - mtimeMs < 150000;
  let activityState = 'standby';
  if (slState === 'error') {
    activityState = 'error';
  } else if (
    (slState === 'working' || slState === 'tool_use') &&
    slTs >= (st ? st.mtimeMs - 500 : 0) &&
    recentActivity
  ) {
    activityState = slState === 'tool_use' ? 'tool_running' : 'thinking';
  } else if (slState === 'idle' && slTs >= (st ? st.mtimeMs - 500 : 0)) {
    activityState = 'standby';
  } else if (inferredBusy && recentActivity) {
    activityState = lastToolName ? 'tool_running' : 'thinking';
  }

  if (!lastAction && checklist && checklist.activeStep) {
    lastAction = checklist.activeStep;
  }
  if (!lastAction) {
    lastAction =
      activityState === 'thinking' || activityState === 'tool_running'
        ? 'Working on delegated task…'
        : reportedToParent
          ? 'Completed & reported to coordinator'
          : 'Ready / Standby';
  }

  const modelMeta = modelRaw ? parseModelMetadata(modelRaw) : null;

  // Check nested subagents directory (depth 2)
  const nestedDir = path.join(brainDir, '.system_generated', 'subagents');
  let childSubagentFiles = [];
  try {
    if (fs.existsSync(nestedDir)) {
      childSubagentFiles = fs
        .readdirSync(nestedDir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => path.join(nestedDir, f));
    }
  } catch {
    childSubagentFiles = [];
  }

  const data = {
    modelName: (modelMeta && modelMeta.displayName) || modelRaw || '',
    modelShort: (modelMeta && modelMeta.shortLabel) || modelRaw || '',
    stepCount,
    checklist,
    activityState,
    currentAction: lastAction,
    updatedAtMs: mtimeMs,
    childSubagentFiles,
  };
  agySubagentTailCache.set(subConvId, { sig, data });
  return data;
}

function readTaskLogTail(logPath, maxLines = 5) {
  const tail = readTailString(logPath, 6144);
  if (!tail || !tail.stat) return { exists: false, size: 0, mtimeMs: 0, lines: [] };
  const lines = tail.text
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '').trim())
    .filter(Boolean)
    .slice(-maxLines);
  return {
    exists: true,
    size: tail.stat.size,
    mtimeMs: tail.stat.mtimeMs,
    lines,
  };
}

function inspectAntigravityFleet(sessionId, { homeDir = os.homedir(), liveTelemetry = null } = {}) {
  if (!isSafeUuid(sessionId)) {
    return { subagents: [], swarmTitle: '', leadChecklist: null, trackedTasks: [] };
  }

  const brainDir = path.join(homeDir, '.gemini', 'antigravity-cli', 'brain', sessionId);
  const sysDir = path.join(brainDir, '.system_generated');
  const tp = path.join(sysDir, 'logs', 'transcript.jsonl');
  const subDir = path.join(sysDir, 'subagents');
  const tasksDir = path.join(sysDir, 'tasks');

  const tpStat = safeStat(tp);
  const subDirStat = safeStat(subDir);
  const tasksDirStat = safeStat(tasksDir);
  const liveSl = liveTelemetry || readAgyTelemetry(sessionId);
  const slTs = (liveSl && Number(liveSl.updatedAtMs)) || 0;

  // 1. Parse parent transcript tail (512 KB covers hundreds of steps of subagent & task calls)
  const parentSig = `${tpStat ? `${tpStat.size}:${Math.round(tpStat.mtimeMs)}` : '0'}:${
    subDirStat ? Math.round(subDirStat.mtimeMs) : '0'
  }`;

  let parsedParent = agyParentFleetCache.get(sessionId);
  if (!parsedParent || parsedParent.sig !== parentSig) {
    const invokedBriefsByRole = new Map(); // role -> { prompt, model, typeName }
    const swarmWorkers = new Map(); // name -> { name, brief, model, state }
    let swarmTitle = '';
    let leadChecklist = null;
    const tasksMap = new Map(); // taskId -> { id, shortId, kind, command, summary, isDaemon, status, exitCode, duration, logPath, startedAt, finishedAt }
    let pendingCmdCall = null;
    let pendingScheduleCall = null;

    if (tpStat && tpStat.isFile() && tpStat.size > 0) {
      const tail = readTailString(tp, 524288);
      const lines = tail && tail.text ? tail.text.split('\n').filter(Boolean) : [];

      for (const line of lines) {
        let obj;
        try {
          obj = JSON.parse(line);
        } catch {
          continue;
        }
        const stepTs = obj.created_at ? Date.parse(obj.created_at) || 0 : 0;

        if (Array.isArray(obj.tool_calls)) {
          for (const tc of obj.tool_calls) {
            if (!tc || !tc.name) continue;
            const args = tc.args && typeof tc.args === 'object' ? tc.args : {};
            if (tc.name === 'update_steps') {
              const cl = extractAgyStepsChecklist(args);
              if (cl) leadChecklist = cl;
            } else if (tc.name === 'invoke_subagent') {
              const role = cleanUnquoteArg(args.Role);
              const prompt = cleanOneLine(cleanUnquoteArg(args.Prompt), 220);
              const model = cleanUnquoteArg(args.Model);
              const typeName = cleanUnquoteArg(args.TypeName);
              if (role) {
                invokedBriefsByRole.set(role, { prompt, model, typeName });
              }
            } else if (tc.name === 'swarm') {
              const act = cleanUnquoteArg(args.action);
              if (act === 'title' && args.title) {
                swarmTitle = cleanUnquoteArg(args.title);
              } else if (act === 'add' && args.name) {
                const baseName = cleanUnquoteArg(args.name);
                const brief = cleanOneLine(cleanUnquoteArg(args.brief), 200);
                const model = cleanUnquoteArg(args.model);
                const count = Math.max(1, Math.min(16, Number(cleanUnquoteArg(args.n)) || 1));
                for (let k = 1; k <= count; k++) {
                  const wName = count > 1 ? `${baseName}-${k}` : baseName;
                  swarmWorkers.set(wName, {
                    name: wName,
                    brief,
                    model,
                    state: 'alive',
                    updatedAtMs: stepTs,
                  });
                }
              } else if (act === 'kill' && args.name) {
                const wName = cleanUnquoteArg(args.name);
                if (swarmWorkers.has(wName)) {
                  swarmWorkers.get(wName).state = 'killed';
                }
              }
            } else if (tc.name === 'run_command') {
              pendingCmdCall = {
                command: cleanUnquoteArg(args.CommandLine),
                summary: cleanUnquoteArg(args.toolSummary),
                isDaemon: args.IsDaemon === true || args.IsDaemon === 'true',
                startedAt: stepTs,
              };
            } else if (tc.name === 'schedule') {
              const cron = cleanUnquoteArg(args.CronExpression);
              const dur = cleanUnquoteArg(args.DurationSeconds);
              const prompt = cleanOneLine(cleanUnquoteArg(args.Prompt), 140);
              pendingScheduleCall = {
                cron,
                durationSec: Number(dur) || 0,
                prompt,
                isDaemon: args.IsDaemon === true || args.IsDaemon === 'true',
                startedAt: stepTs,
              };
            } else if (tc.name === 'manage_task') {
              const act = cleanUnquoteArg(args.Action);
              const tid = cleanUnquoteArg(args.TaskId);
              if (act === 'kill' && tid && tasksMap.has(tid)) {
                tasksMap.get(tid).status = 'killed';
              }
            }
          }
        }

        const content = typeof obj.content === 'string' ? obj.content : '';
        if (!content) continue;

        // Detect background task launch in GENERIC tool output
        const bgMatch = content.match(
          /(?:Tool is running as a background task with task id:|running in background with (?:task )?id:?)\s*`?([^\s`\n.]+)`?/i
        );
        if (bgMatch) {
          const fullTaskId = bgMatch[1].trim();
          const shortId = fullTaskId.split('/').pop() || fullTaskId;
          const descMatch = content.match(/Task Description:\s*([^\n]+)/);
          const logMatch = content.match(/Task logs are available at:\s*file:\/\/([^\s\n]+)/);
          const isSched = Boolean(pendingScheduleCall && !descMatch);
          tasksMap.set(fullTaskId, {
            id: fullTaskId,
            shortId,
            kind: isSched ? 'schedule' : pendingCmdCall && pendingCmdCall.isDaemon ? 'daemon' : 'command',
            summary: isSched
              ? pendingScheduleCall.cron
                ? `Cron ${pendingScheduleCall.cron}`
                : `Timer ${pendingScheduleCall.durationSec}s`
              : (pendingCmdCall && pendingCmdCall.summary) || shortId,
            command: isSched
              ? pendingScheduleCall.prompt
              : (descMatch && descMatch[1].trim()) ||
                (pendingCmdCall && pendingCmdCall.command) ||
                '',
            isDaemon: Boolean(
              (isSched && pendingScheduleCall.isDaemon) ||
                (pendingCmdCall && pendingCmdCall.isDaemon)
            ),
            status: 'running',
            exitCode: null,
            duration: '',
            logPath: logMatch ? decodeURIComponent(logMatch[1].trim()) : path.join(tasksDir, `${shortId}.log`),
            startedAt: stepTs,
            finishedAt: 0,
          });
          pendingCmdCall = null;
          pendingScheduleCall = null;
        }

        // Detect schedule background task format (`Scheduled task id: ...` or `task-...`)
        if (pendingScheduleCall && !bgMatch) {
          const schedIdMatch = content.match(/([0-9a-f-]{36}\/task-\d+|task-\d+)/i);
          if (schedIdMatch) {
            const rawId = schedIdMatch[1];
            const fullId = rawId.includes('/') ? rawId : `${sessionId}/${rawId}`;
            const shortId = fullId.split('/').pop();
            tasksMap.set(fullId, {
              id: fullId,
              shortId,
              kind: 'schedule',
              summary: pendingScheduleCall.cron
                ? `Cron ${pendingScheduleCall.cron}`
                : `Timer ${pendingScheduleCall.durationSec}s`,
              command: pendingScheduleCall.prompt,
              isDaemon: Boolean(pendingScheduleCall.isDaemon || pendingScheduleCall.cron),
              status: 'running',
              exitCode: null,
              duration: '',
              logPath: '',
              startedAt: stepTs,
              finishedAt: 0,
            });
            pendingScheduleCall = null;
          }
        }

        // Detect `manage_task` status response
        if (content.includes('Task:') && content.includes('Status:')) {
          const tMatch = content.match(/Task:\s*([^\s\n]+)[\s\S]*?Status:\s*([A-Z_]+)/);
          if (tMatch && tasksMap.has(tMatch[1])) {
            const stStr = tMatch[2].toUpperCase();
            if (stStr === 'RUNNING') tasksMap.get(tMatch[1]).status = 'running';
            else if (stStr === 'KILLED' || stStr === 'CANCELLED') tasksMap.get(tMatch[1]).status = 'killed';
            else if (stStr === 'DONE' || stStr === 'COMPLETED' || stStr === 'FINISHED') {
              tasksMap.get(tMatch[1]).status = 'completed';
            }
          }
        }

        // Detect `<SYSTEM_MESSAGE>` background task / timer completion
        if (obj.type === 'SYSTEM_MESSAGE' || content.includes('<SYSTEM_MESSAGE>')) {
          const senderRe = /sender=([^\s]+\/task-\d+)/g;
          let sm;
          while ((sm = senderRe.exec(content)) !== null) {
            const senderId = sm[1];
            const rec = tasksMap.get(senderId);
            if (!rec) continue;
            if (
              content.includes('finished with result:') ||
              content.includes('Command exited with code') ||
              (rec.kind === 'schedule' && !rec.isDaemon)
            ) {
              const codeM = content.match(/Command exited with code\s+(-?\d+)/);
              const durM = content.match(/Duration:\s*([^\n]+)/);
              if (codeM) rec.exitCode = Number(codeM[1]);
              if (durM) rec.duration = durM[1].trim();
              rec.status = rec.exitCode && rec.exitCode !== 0 ? 'failed' : 'completed';
              rec.finishedAt = stepTs || Date.now();
            } else if (/killed|cancelled|terminated/i.test(content)) {
              rec.status = 'killed';
              rec.finishedAt = stepTs || Date.now();
            }
          }
        }
      }
    }

    parsedParent = {
      sig: parentSig,
      data: {
        invokedBriefsByRole,
        swarmWorkers: Array.from(swarmWorkers.values()),
        swarmTitle,
        leadChecklist,
        rawTasks: Array.from(tasksMap.values()),
      },
    };
    agyParentFleetCache.set(sessionId, parsedParent);
  }

  const { invokedBriefsByRole, swarmWorkers, swarmTitle, leadChecklist, rawTasks } =
    parsedParent.data;

  // 2. Build live Subagents list from `.system_generated/subagents/*.json` + nested subagents + swarm workers
  const subagents = [];
  const seenSubIds = new Set();

  const ingestSubagentJsonFile = (jsonPath, depth = 1, parentAgentId = '') => {
    try {
      const meta = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      const subId = meta && meta.conversationId;
      if (!isSafeUuid(subId) || seenSubIds.has(subId)) return;
      seenSubIds.add(subId);

      const desc = meta.subagentDescriptor || {};
      const role = desc.role || desc.typeName || 'Subagent';
      const typeName = desc.typeName || 'self';
      const isKilled = String(meta.state || '').includes('KILLED');
      const briefInfo = invokedBriefsByRole.get(role) || null;
      const brainSnap = inspectAgySubagentBrain(subId, homeDir);

      const effectiveActivity = isKilled
        ? 'killed'
        : (brainSnap && brainSnap.activityState) || 'standby';

      subagents.push({
        id: subId,
        role,
        typeName,
        depth,
        parentAgentId,
        spawnStepIndex: Number(meta.spawnStepIndex) || 0,
        lifecycle: isKilled ? 'killed' : 'alive',
        activityState: effectiveActivity,
        modelName: (brainSnap && brainSnap.modelName) || (briefInfo && briefInfo.model) || '',
        modelShort: (brainSnap && brainSnap.modelShort) || (briefInfo && briefInfo.model) || '',
        currentAction: isKilled
          ? 'Terminated'
          : (brainSnap && brainSnap.currentAction) || 'Standby',
        brief: (briefInfo && briefInfo.prompt) || '',
        stepCount: (brainSnap && brainSnap.stepCount) || 0,
        checklist: (brainSnap && brainSnap.checklist) || null,
        updatedAtMs: (brainSnap && brainSnap.updatedAtMs) || 0,
        canInspect: true,
      });

      if (depth < 2 && brainSnap && Array.isArray(brainSnap.childSubagentFiles)) {
        for (const childFile of brainSnap.childSubagentFiles) {
          ingestSubagentJsonFile(childFile, depth + 1, subId);
        }
      }
    } catch {
      // ignore malformed subagent descriptor
    }
  };

  if (subDirStat && subDirStat.isDirectory()) {
    try {
      const files = fs
        .readdirSync(subDir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => path.join(subDir, f));
      for (const fp of files) {
        ingestSubagentJsonFile(fp, 1, '');
      }
    } catch {
      // ignore
    }
  }

  for (const sw of swarmWorkers) {
    const swId = `swarm:${sw.name}`;
    if (seenSubIds.has(swId)) continue;
    seenSubIds.add(swId);
    subagents.push({
      id: swId,
      role: `@${sw.name}`,
      typeName: 'swarm',
      depth: 1,
      parentAgentId: '',
      spawnStepIndex: 0,
      lifecycle: sw.state,
      activityState: sw.state === 'killed' ? 'killed' : 'working',
      modelName: sw.model || '',
      modelShort: sw.model || 'Swarm',
      currentAction: sw.brief || 'Assigned on swarm board',
      brief: sw.brief || '',
      stepCount: 0,
      checklist: null,
      updatedAtMs: sw.updatedAtMs || 0,
      canInspect: false,
    });
  }

  // Sort active/working subagents first, then most recently updated / latest spawnStepIndex
  const stateRank = { tool_running: 0, thinking: 0, working: 0, error: 1, standby: 2, completed: 2, killed: 3 };
  subagents.sort((a, b) => {
    const ra = stateRank[a.activityState] ?? 2;
    const rb = stateRank[b.activityState] ?? 2;
    if (ra !== rb) return ra - rb;
    return (b.updatedAtMs || b.spawnStepIndex) - (a.updatedAtMs || a.spawnStepIndex);
  });

  // 3. Reconcile CLI Tracked Background Tasks with live statusLine `taskCount` & `.log` tails
  const authoritativeZeroTasks =
    liveSl && typeof liveSl.taskCount === 'number' && liveSl.taskCount === 0 && slTs > 0;

  const trackedTasks = rawTasks.map((t) => {
    const copy = { ...t };
    if (
      copy.status === 'running' &&
      authoritativeZeroTasks &&
      copy.startedAt > 0 &&
      slTs > copy.startedAt + 2000
    ) {
      copy.status = 'completed';
    }
    if (copy.logPath && tasksDirStat) {
      const logInfo = readTaskLogTail(copy.logPath, copy.status === 'running' ? 5 : 3);
      copy.hasLog = logInfo.exists;
      copy.logLines = logInfo.lines;
      copy.logMtimeMs = logInfo.mtimeMs;
    } else {
      copy.hasLog = false;
      copy.logLines = [];
    }
    return copy;
  });

  // Keep all running tasks + last 6 completed/failed tasks
  const runningTasks = trackedTasks.filter((t) => t.status === 'running');
  const recentDoneTasks = trackedTasks
    .filter((t) => t.status !== 'running')
    .slice(-6)
    .reverse();

  return {
    subagents,
    swarmTitle,
    leadChecklist,
    trackedTasks: [...runningTasks, ...recentDoneTasks],
    runningTaskCount: runningTasks.length,
    activeSubagentCount: subagents.filter(
      (s) => s.activityState === 'thinking' || s.activityState === 'tool_running' || s.activityState === 'working'
    ).length,
  };
}

// ============================================================================
// 2. CLAUDE CODE FLEET (SUBAGENTS, TODOS & BACKGROUND BASH TASKS)
// ============================================================================

function findClaudeSessionDirectory(sessionId, cwd, homeDir = os.homedir()) {
  if (!isSafeUuid(sessionId)) return null;
  const projectsRoot = path.join(homeDir, '.claude', 'projects');
  if (!fs.existsSync(projectsRoot)) return null;

  if (cwd) {
    const encoded = cwd.replace(/[^A-Za-z0-9]/g, '-');
    const direct = path.join(projectsRoot, encoded, sessionId);
    if (fs.existsSync(direct)) return { projectDir: path.join(projectsRoot, encoded), sessionDir: direct };
  }

  try {
    for (const proj of fs.readdirSync(projectsRoot)) {
      const cand = path.join(projectsRoot, proj, sessionId);
      if (fs.existsSync(cand)) {
        return { projectDir: path.join(projectsRoot, proj), sessionDir: cand };
      }
      const jsonlCand = path.join(projectsRoot, proj, `${sessionId}.jsonl`);
      if (fs.existsSync(jsonlCand)) {
        return { projectDir: path.join(projectsRoot, proj), sessionDir: cand };
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function inspectClaudeFleet(sessionId, { cwd = '', homeDir = os.homedir() } = {}) {
  if (!isSafeUuid(sessionId)) {
    return { subagents: [], swarmTitle: '', leadChecklist: null, trackedTasks: [], runningTaskCount: 0, activeSubagentCount: 0 };
  }
  const loc = findClaudeSessionDirectory(sessionId, cwd, homeDir);
  if (!loc) {
    return { subagents: [], swarmTitle: '', leadChecklist: null, trackedTasks: [], runningTaskCount: 0, activeSubagentCount: 0 };
  }

  const subDir = path.join(loc.sessionDir, 'subagents');
  const mainJsonl = path.join(loc.projectDir, `${sessionId}.jsonl`);
  const subStat = safeStat(subDir);
  const mainStat = safeStat(mainJsonl);
  const sig = `${mainStat ? `${mainStat.size}:${Math.round(mainStat.mtimeMs)}` : '0'}:${
    subStat ? Math.round(subStat.mtimeMs) : '0'
  }`;

  const cached = claudeFleetCache.get(sessionId);
  if (cached && cached.sig === sig && Date.now() - cached.at < 1200) {
    return cached.data;
  }

  const subagents = [];
  if (subStat && subStat.isDirectory()) {
    try {
      const files = fs.readdirSync(subDir).filter((f) => f.endsWith('.meta.json'));
      for (const mf of files) {
        try {
          const metaPath = path.join(subDir, mf);
          const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
          const agentId = mf.replace(/^agent-/, '').replace(/\.meta\.json$/, '');
          const jsonlPath = path.join(subDir, `agent-${agentId}.jsonl`);
          const jSt = safeStat(jsonlPath);

          let modelRaw = meta.model || '';
          let stepCount = 0;
          let lastAction = meta.description || '';
          let isBusy = false;

          if (jSt && jSt.isFile() && jSt.size > 0) {
            const tail = readTailString(jsonlPath, 49152);
            const lines = tail && tail.text ? tail.text.split('\n').filter(Boolean) : [];
            stepCount = lines.length;
            for (const ln of lines) {
              try {
                const entry = JSON.parse(ln);
                const msg = entry.message || {};
                if (msg.model) modelRaw = msg.model;
                if (Array.isArray(msg.content)) {
                  for (const blk of msg.content) {
                    if (blk && blk.type === 'tool_use') {
                      lastAction = summarizeToolAction(blk.name, blk.input);
                      isBusy = true;
                    } else if (blk && blk.type === 'text' && blk.text) {
                      lastAction = cleanOneLine(blk.text, 140);
                      isBusy = false;
                    }
                  }
                }
              } catch {
                // ignore
              }
            }
            if (Date.now() - jSt.mtimeMs > 120000) isBusy = false;
          }

          const modelMeta = modelRaw ? parseModelMetadata(modelRaw) : null;
          subagents.push({
            id: agentId,
            role: meta.description || meta.agentType || `Agent ${agentId.slice(0, 6)}`,
            typeName: meta.agentType || 'subagent',
            depth: Number(meta.spawnDepth) || 1,
            parentAgentId: '',
            lifecycle: 'alive',
            activityState: isBusy ? 'tool_running' : 'completed',
            modelName: (modelMeta && modelMeta.displayName) || modelRaw || '',
            modelShort: (modelMeta && modelMeta.shortLabel) || modelRaw || '',
            currentAction: lastAction || 'Completed',
            brief: meta.description || '',
            stepCount,
            checklist: null,
            updatedAtMs: jSt ? jSt.mtimeMs : 0,
            canInspect: Boolean(jSt),
          });
        } catch {
          // ignore single meta failure
        }
      }
    } catch {
      // ignore
    }
  }

  // Parse parent TodoWrite checklist & background Bash tasks
  let leadChecklist = null;
  const bgTasks = new Map();
  if (mainStat && mainStat.isFile() && mainStat.size > 0) {
    const tail = readTailString(mainJsonl, 262144);
    const lines = tail && tail.text ? tail.text.split('\n').filter(Boolean) : [];
    for (const ln of lines) {
      try {
        const entry = JSON.parse(ln);
        const msg = entry.message || {};
        if (!Array.isArray(msg.content)) continue;
        for (const blk of msg.content) {
          if (!blk) continue;
          if (blk.type === 'tool_use' && blk.name === 'TodoWrite' && blk.input && Array.isArray(blk.input.todos)) {
            const steps = blk.input.todos.slice(0, 16).map((t) => ({
              title: cleanOneLine(t.content || t.activeForm, 120),
              status: t.status === 'completed' ? 'done' : t.status || 'pending',
            }));
            if (steps.length > 0) {
              const doneCount = steps.filter((s) => s.status === 'done').length;
              const active = steps.find((s) => s.status === 'in_progress');
              leadChecklist = {
                totalCount: steps.length,
                doneCount,
                activeStep: active ? active.title : '',
                steps,
              };
            }
          } else if (blk.type === 'tool_use' && blk.name === 'Bash' && blk.input && blk.input.run_in_background) {
            bgTasks.set(blk.id, {
              id: blk.id,
              shortId: blk.id.slice(-8),
              kind: 'command',
              summary: blk.input.description || 'Background Bash',
              command: String(blk.input.command || '').slice(0, 160),
              isDaemon: true,
              status: 'running',
              hasLog: false,
              logLines: [],
            });
          } else if (blk.type === 'tool_use' && (blk.name === 'KillShell' || blk.name === 'TaskStop')) {
            const sid = blk.input && (blk.input.shell_id || blk.input.task_id);
            for (const t of bgTasks.values()) {
              if (t.shortId === sid || t.id === sid) t.status = 'killed';
            }
          }
        }
      } catch {
        // ignore
      }
    }
  }

  subagents.sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
  const trackedTasks = Array.from(bgTasks.values());
  const data = {
    subagents,
    swarmTitle: '',
    leadChecklist,
    trackedTasks,
    runningTaskCount: trackedTasks.filter((t) => t.status === 'running').length,
    activeSubagentCount: subagents.filter((s) => s.activityState === 'tool_running' || s.activityState === 'working').length,
  };
  claudeFleetCache.set(sessionId, { sig, at: Date.now(), data });
  return data;
}

// ============================================================================
// 3. OPENAI CODEX FLEET (CHILD THREADS & PLANS)
// ============================================================================

function refreshCodexChildThreadIndex(homeDir = os.homedir()) {
  const now = Date.now();
  if (now - codexHeaderIndexCache.ts < 3000) return codexHeaderIndexCache.byParent;
  codexHeaderIndexCache.ts = now;

  const sessionsRoot = path.join(homeDir, '.codex', 'sessions');
  if (!fs.existsSync(sessionsRoot)) return codexHeaderIndexCache.byParent;

  const byParent = new Map();
  try {
    const years = fs.readdirSync(sessionsRoot).sort().slice(-2);
    for (const yr of years) {
      const yrPath = path.join(sessionsRoot, yr);
      if (!safeStat(yrPath)?.isDirectory()) continue;
      const months = fs.readdirSync(yrPath).sort().slice(-2);
      for (const mo of months) {
        const moPath = path.join(yrPath, mo);
        if (!safeStat(moPath)?.isDirectory()) continue;
        const days = fs.readdirSync(moPath).sort().slice(-5);
        for (const dy of days) {
          const dyPath = path.join(moPath, dy);
          if (!safeStat(dyPath)?.isDirectory()) continue;
          for (const fn of fs.readdirSync(dyPath)) {
            if (!fn.endsWith('.jsonl')) continue;
            const fp = path.join(dyPath, fn);
            const st = safeStat(fp);
            if (!st || !st.isFile()) continue;

            let cached = codexHeaderIndexCache.fileMeta.get(fp);
            if (!cached || cached.mtimeMs !== st.mtimeMs) {
              const line0 = readFirstLine(fp, 4096);
              let meta = null;
              try {
                const parsed = JSON.parse(line0);
                const pl = parsed && parsed.payload;
                if (pl && pl.parent_thread_id && pl.id && pl.id !== pl.parent_thread_id) {
                  meta = {
                    id: pl.id,
                    parentId: pl.parent_thread_id,
                    filePath: fp,
                  };
                }
              } catch {
                meta = null;
              }
              cached = { mtimeMs: st.mtimeMs, meta };
              codexHeaderIndexCache.fileMeta.set(fp, cached);
            }
            if (cached.meta) {
              if (!byParent.has(cached.meta.parentId)) {
                byParent.set(cached.meta.parentId, []);
              }
              byParent.get(cached.meta.parentId).push(cached.meta);
            }
          }
        }
      }
    }
  } catch {
    // ignore
  }
  codexHeaderIndexCache.byParent = byParent;
  return byParent;
}

function inspectCodexFleet(sessionId, { homeDir = os.homedir() } = {}) {
  if (!isSafeUuid(sessionId)) {
    return { subagents: [], swarmTitle: '', leadChecklist: null, trackedTasks: [], runningTaskCount: 0, activeSubagentCount: 0 };
  }
  const byParent = refreshCodexChildThreadIndex(homeDir);
  const children = byParent.get(sessionId) || [];
  const subagents = [];

  for (const child of children) {
    const st = safeStat(child.filePath);
    if (!st) continue;
    const sig = `${st.size}:${Math.round(st.mtimeMs)}`;
    let snap = codexSubTailCache.get(child.filePath);
    if (!snap || snap.sig !== sig) {
      let modelRaw = '';
      let lastAction = 'Child agent thread';
      let isBusy = false;
      let stepCount = 0;
      const tail = readTailString(child.filePath, 49152);
      const lines = tail && tail.text ? tail.text.split('\n').filter(Boolean) : [];
      stepCount = lines.length;
      for (const ln of lines) {
        try {
          const obj = JSON.parse(ln);
          const pl = obj.payload || {};
          if (pl.thread_settings && pl.thread_settings.model) {
            modelRaw = pl.thread_settings.model;
          }
          if (pl.type === 'function_call' && pl.name) {
            let parsedArgs = {};
            try {
              parsedArgs = typeof pl.arguments === 'string' ? JSON.parse(pl.arguments) : pl.arguments || {};
            } catch {
              parsedArgs = {};
            }
            lastAction = summarizeToolAction(pl.name, parsedArgs);
            isBusy = true;
          } else if (pl.type === 'agent_message' && pl.message) {
            lastAction = cleanOneLine(pl.message, 140);
            isBusy = false;
          }
        } catch {
          // ignore
        }
      }
      if (Date.now() - st.mtimeMs > 120000) isBusy = false;
      snap = {
        sig,
        data: { modelRaw, lastAction, isBusy, stepCount, mtimeMs: st.mtimeMs },
      };
      codexSubTailCache.set(child.filePath, snap);
    }

    const d = snap.data;
    subagents.push({
      id: child.id,
      role: d.modelRaw || `Agent ${child.id.slice(0, 8)}`,
      typeName: 'codex-agent',
      depth: 1,
      parentAgentId: sessionId,
      lifecycle: 'alive',
      activityState: d.isBusy ? 'tool_running' : 'completed',
      modelName: d.modelRaw || 'Codex Subagent',
      modelShort: d.modelRaw || 'Codex',
      currentAction: d.lastAction,
      brief: '',
      stepCount: d.stepCount,
      checklist: null,
      updatedAtMs: d.mtimeMs,
      canInspect: false,
    });
  }

  return {
    subagents,
    swarmTitle: '',
    leadChecklist: null,
    trackedTasks: [],
    runningTaskCount: 0,
    activeSubagentCount: subagents.filter((s) => s.activityState === 'tool_running').length,
  };
}

// ============================================================================
// 4. LIVE OS DESCENDANT PROCESSES & LISTENING PORTS (`/proc`)
// ============================================================================

function getLinuxSystemUptimeSec() {
  const now = Date.now();
  if (now - cachedBootUptime.ts < 1000 && cachedBootUptime.uptimeSec > 0) {
    return cachedBootUptime.uptimeSec;
  }
  try {
    const raw = fs.readFileSync('/proc/uptime', 'utf8');
    const sec = parseFloat(raw.split(/\s+/)[0]);
    if (Number.isFinite(sec) && sec > 0) {
      cachedBootUptime = { ts: now, uptimeSec: sec };
      return sec;
    }
  } catch {
    // ignore
  }
  return 0;
}

function getLinuxListeningTcpInodes() {
  const now = Date.now();
  if (now - tcpListenCache.ts < 1800) {
    return tcpListenCache.inodeToPort;
  }
  const map = new Map();
  if (process.platform === 'linux') {
    for (const netFile of ['/proc/net/tcp', '/proc/net/tcp6']) {
      try {
        const content = fs.readFileSync(netFile, 'utf8');
        const lines = content.split('\n');
        for (let i = 1; i < lines.length; i++) {
          const cols = lines[i].trim().split(/\s+/);
          // cols[3] === '0A' means TCP_LISTEN; cols[1] is local_address HEX:PORT; cols[9] is socket inode
          if (cols.length >= 10 && cols[3] === '0A') {
            const portHex = (cols[1].split(':')[1] || '').trim();
            const port = parseInt(portHex, 16);
            const inode = cols[9];
            if (port > 0 && inode && inode !== '0') {
              map.set(inode, port);
            }
          }
        }
      } catch {
        // ignore
      }
    }
  }
  tcpListenCache = { ts: now, inodeToPort: map };
  return map;
}

function readLinuxPidMetrics(pid, listenInodes) {
  let state = 'S';
  let ppid = 0;
  let comm = '';
  let elapsedSec = 0;
  let rssMb = 0;
  let cmdline = '';
  const ports = [];

  try {
    const statRaw = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const open = statRaw.indexOf('(');
    const close = statRaw.lastIndexOf(')');
    if (open !== -1 && close > open) {
      comm = statRaw.slice(open + 1, close);
      const rest = statRaw.slice(close + 2).trim().split(/\s+/);
      state = rest[0] || 'S';
      ppid = Number(rest[1]) || 0;
      // starttime is field 22 in /proc/pid/stat -> rest[19] (since pid & comm are fields 1 & 2)
      const startTicks = Number(rest[19]) || 0;
      const uptimeSec = getLinuxSystemUptimeSec();
      if (startTicks > 0 && uptimeSec > 0) {
        elapsedSec = Math.max(0, Math.round(uptimeSec - startTicks / 100));
      }
    }
  } catch {
    return null;
  }

  try {
    const statm = fs.readFileSync(`/proc/${pid}/statm`, 'utf8').trim().split(/\s+/);
    const residentPages = Number(statm[1]) || 0;
    if (residentPages > 0) {
      rssMb = Math.round(((residentPages * 4096) / 1048576) * 10) / 10;
    }
  } catch {
    // ignore
  }

  try {
    const buf = fs.readFileSync(`/proc/${pid}/cmdline`);
    if (buf && buf.length > 0) {
      cmdline = buf
        .toString('utf8')
        .split('\0')
        .filter(Boolean)
        .join(' ');
    }
  } catch {
    // ignore
  }

  if (listenInodes && listenInodes.size > 0) {
    try {
      const fds = fs.readdirSync(`/proc/${pid}/fd`).slice(0, 96);
      const seenPorts = new Set();
      for (const fd of fds) {
        try {
          const link = fs.readlinkSync(`/proc/${pid}/fd/${fd}`);
          if (link.startsWith('socket:[')) {
            const inode = link.slice(8, -1);
            const port = listenInodes.get(inode);
            if (port && !seenPorts.has(port)) {
              seenPorts.add(port);
              ports.push(port);
            }
          }
        } catch {
          // ignore closed fd
        }
      }
    } catch {
      // ignore
    }
  }

  return { pid, ppid, comm, cmdline, state, elapsedSec, rssMb, ports };
}

function collectProcTreePidsLinux(rootPid) {
  const result = [];
  const queue = [Number(rootPid)];
  const visited = new Set();
  while (queue.length > 0 && visited.size < 96) {
    const cur = queue.shift();
    if (!cur || visited.has(cur)) continue;
    visited.add(cur);
    try {
      const raw = fs.readFileSync(`/proc/${cur}/task/${cur}/children`, 'utf8').trim();
      if (!raw) continue;
      for (const tok of raw.split(/\s+/)) {
        const child = Number(tok);
        if (child > 0 && !visited.has(child)) {
          result.push(child);
          queue.push(child);
        }
      }
    } catch {
      // ignore exited pid
    }
  }
  return result;
}

function formatReadableChildCommand(cmdline, comm) {
  if (!cmdline) return comm || 'process';
  const tokens = cmdline.trim().split(/\s+/);
  if (tokens.length === 0) return comm || 'process';
  const base0 = path.basename(tokens[0]).replace(/^-/, '');
  if (/^(bash|sh|zsh|dash)$/.test(base0) && (tokens[1] === '-c' || tokens[1] === '-lc') && tokens.length >= 3) {
    return tokens.slice(2).join(' ').slice(0, 160);
  }
  if (/^(node|nodejs|python|python3|bun|deno)$/.test(base0) && tokens.length >= 2 && !tokens[1].startsWith('-')) {
    const script = path.basename(tokens[1]);
    const rest = tokens.slice(2).join(' ');
    return `${base0} ${script}${rest ? ` ${rest}` : ''}`.slice(0, 160);
  }
  return `${base0}${tokens.length > 1 ? ` ${tokens.slice(1).join(' ')}` : ''}`.slice(0, 160);
}

const EPHEMERAL_HELPER_COMMS = new Set(['ps', 'xprop', 'xclip', 'xsel', 'xdotool', 'lsof']);

function inspectTrackedOsProcesses({ shellPid = 0, cliPid = 0, childrenMap = null, procs = null } = {}) {
  const rootPid = Number(shellPid) || Number(cliPid) || 0;
  if (!rootPid) return [];

  let descendantPids = [];
  if (childrenMap && typeof childrenMap.get === 'function') {
    const queue = [...(childrenMap.get(rootPid) || [])];
    const seen = new Set([rootPid]);
    while (queue.length > 0 && seen.size < 96) {
      const p = queue.shift();
      if (!p || seen.has(p)) continue;
      seen.add(p);
      descendantPids.push(p);
      const kids = childrenMap.get(p) || [];
      for (const k of kids) queue.push(k);
    }
  } else if (process.platform === 'linux') {
    descendantPids = collectProcTreePidsLinux(rootPid);
  }

  if (descendantPids.length === 0) return [];

  const listenInodes = process.platform === 'linux' ? getLinuxListeningTcpInodes() : null;
  const items = [];

  for (const pid of descendantPids) {
    if (pid === Number(shellPid) || pid === Number(cliPid)) continue;

    let metrics = null;
    if (process.platform === 'linux') {
      metrics = readLinuxPidMetrics(pid, listenInodes);
    } else if (procs && procs.has(pid)) {
      const n = procs.get(pid);
      metrics = {
        pid,
        ppid: n.ppid || 0,
        comm: n.comm || '',
        cmdline: n.cmdline || '',
        state: 'S',
        elapsedSec: 0,
        rssMb: 0,
        ports: [],
      };
    }
    if (!metrics) continue;

    const baseComm = path.basename(metrics.comm || '').replace(/^-/, '').toLowerCase();
    if (EPHEMERAL_HELPER_COMMS.has(baseComm)) continue;

    // Skip idle wrapper shells that merely spawn a deeper active child already in `descendantPids`
    const hasChildInTree = descendantPids.some((other) => {
      if (other === pid) return false;
      if (procs && procs.has(other)) return procs.get(other).ppid === pid;
      return false;
    });
    if (SHELL_BINARIES.has(baseComm) && hasChildInTree) continue;
    // Skip the CLI's own internal statusline node hook if <2s old
    if (metrics.cmdline && metrics.cmdline.includes('climates-agy-statusline')) continue;
    // Skip internal CLI self-binary child threads unless it's a separate nested agent invocation
    if (Number(cliPid) > 0 && metrics.ppid === Number(cliPid) && AI_BINARIES.has(baseComm) && metrics.cmdline === '') {
      continue;
    }

    const command = formatReadableChildCommand(metrics.cmdline, baseComm);
    const category =
      metrics.ports.length > 0
        ? 'server'
        : classifyProcess(command, baseComm, SHELL_BINARIES.has(baseComm));

    items.push({
      pid: metrics.pid,
      ppid: metrics.ppid,
      comm: baseComm || 'proc',
      command,
      category,
      state:
        metrics.state === 'R'
          ? 'running'
          : metrics.state === 'D'
            ? 'disk'
            : metrics.state === 'T'
              ? 'stopped'
              : 'active',
      elapsedSec: metrics.elapsedSec,
      rssMb: metrics.rssMb,
      ports: metrics.ports,
    });
  }

  // Sort servers with ports & active CPU runners first, then by PID
  items.sort((a, b) => {
    if ((b.ports.length > 0) !== (a.ports.length > 0)) return b.ports.length - a.ports.length;
    if ((a.state === 'running') !== (b.state === 'running')) return a.state === 'running' ? -1 : 1;
    return a.pid - b.pid;
  });

  return items.slice(0, 24);
}

// ============================================================================
// 5. UNIFIED SESSION FLEET SNAPSHOT & ON-DEMAND DRILL-DOWN INSPECTOR
// ============================================================================

function inspectSessionFleet({
  cliBrand = '',
  sessionId = '',
  cwd = '',
  shellPid = 0,
  cliPid = 0,
  procs = null,
  childrenMap = null,
  liveTelemetry = null,
  homeDir = os.homedir(),
} = {}) {
  let agentFleet = {
    subagents: [],
    swarmTitle: '',
    leadChecklist: null,
    trackedTasks: [],
    runningTaskCount: 0,
    activeSubagentCount: 0,
  };

  if (cliBrand === 'antigravity' && sessionId) {
    agentFleet = inspectAntigravityFleet(sessionId, { homeDir, liveTelemetry });
  } else if (cliBrand === 'claude' && sessionId) {
    agentFleet = inspectClaudeFleet(sessionId, { cwd, homeDir });
  } else if (cliBrand === 'codex' && sessionId) {
    agentFleet = inspectCodexFleet(sessionId, { homeDir });
  }

  const osProcesses = inspectTrackedOsProcesses({
    shellPid,
    cliPid,
    procs,
    childrenMap,
  });

  const listeningPorts = [];
  for (const p of osProcesses) {
    for (const port of p.ports || []) {
      if (!listeningPorts.includes(port)) listeningPorts.push(port);
    }
  }

  return {
    subagents: agentFleet.subagents,
    swarmTitle: agentFleet.swarmTitle || '',
    leadChecklist: agentFleet.leadChecklist || null,
    trackedTasks: agentFleet.trackedTasks,
    osProcesses,
    listeningPorts,
    counts: {
      subagentsTotal: agentFleet.subagents.length,
      subagentsActive: agentFleet.activeSubagentCount,
      tasksRunning: agentFleet.runningTaskCount,
      osProcesses: osProcesses.length,
      totalActiveWork:
        agentFleet.activeSubagentCount + agentFleet.runningTaskCount + osProcesses.length,
    },
  };
}

/**
 * Authorized drill-down reader when the user clicks a Subagent or Tracked Background Task
 * inside the Right Pane to view its live activity steps or full task log output.
 */
function readFleetItemDetail(summary, { itemType = '', itemId = '', homeDir = os.homedir() } = {}) {
  if (!summary || typeof summary !== 'object') {
    return { ok: false, status: 404, error: 'Session not found' };
  }
  const brand = String(summary.cliBrand || '').toLowerCase();
  const sessionId = String(summary.sessionId || '').trim();

  if (itemType === 'task') {
    if (brand !== 'antigravity' || !isSafeUuid(sessionId)) {
      return { ok: false, status: 404, error: 'Task log unavailable for this session' };
    }
    const shortId = String(itemId || '').split('/').pop().trim();
    if (!/^task-\d+$/.test(shortId)) {
      return { ok: false, status: 400, error: 'Invalid task identifier' };
    }
    const tasksDir = path.join(
      homeDir,
      '.gemini',
      'antigravity-cli',
      'brain',
      sessionId,
      '.system_generated',
      'tasks'
    );
    const targetLog = path.join(tasksDir, `${shortId}.log`);
    try {
      const realDir = fs.realpathSync(tasksDir);
      const realFile = fs.realpathSync(targetLog);
      if (!realFile.startsWith(realDir + path.sep)) {
        return { ok: false, status: 403, error: 'Forbidden path' };
      }
      const tail = readTailString(realFile, 24576);
      return {
        ok: true,
        itemType: 'task',
        itemId: shortId,
        logText: tail ? tail.text.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '') : '',
        truncated: Boolean(tail && tail.truncated),
        size: tail && tail.stat ? tail.stat.size : 0,
      };
    } catch {
      return { ok: false, status: 404, error: 'Task log file not created yet' };
    }
  }

  if (itemType === 'subagent') {
    if (!SAFE_AGENT_ID_RE.test(String(itemId || ''))) {
      return { ok: false, status: 400, error: 'Invalid subagent identifier' };
    }

    if (brand === 'antigravity' && isSafeUuid(sessionId) && isSafeUuid(itemId)) {
      // Verify `itemId` is an actual registered subagent (depth 1 or 2) of `sessionId`
      const fleet = inspectAntigravityFleet(sessionId, { homeDir });
      const matched = fleet.subagents.find((s) => s.id === itemId);
      if (!matched) {
        return { ok: false, status: 403, error: 'Subagent does not belong to this session' };
      }
      const tp = path.join(
        homeDir,
        '.gemini',
        'antigravity-cli',
        'brain',
        itemId,
        '.system_generated',
        'logs',
        'transcript.jsonl'
      );
      const tail = readTailString(tp, 98304);
      const entries = [];
      if (tail && tail.text) {
        for (const line of tail.text.split('\n').filter(Boolean)) {
          try {
            const obj = JSON.parse(line);
            if (obj.type === 'USER_INPUT' && obj.content) {
              entries.push({
                kind: 'prompt',
                text: cleanOneLine(obj.content, 320),
              });
            } else if (obj.type === 'PLANNER_RESPONSE') {
              const tools = Array.isArray(obj.tool_calls)
                ? obj.tool_calls
                    .filter((c) => c && c.name && c.name !== 'update_steps')
                    .map((c) => summarizeToolAction(c.name, c.args))
                : [];
              const txt = cleanOneLine(obj.content || '', 360);
              if (tools.length > 0 || txt) {
                entries.push({
                  kind: 'agent',
                  text: txt,
                  tools,
                });
              }
            }
          } catch {
            // ignore
          }
        }
      }
      return {
        ok: true,
        itemType: 'subagent',
        itemId,
        subagent: matched,
        entries: entries.slice(-18),
      };
    }

    if (brand === 'claude' && isSafeUuid(sessionId)) {
      const loc = findClaudeSessionDirectory(sessionId, summary.cwd || '', homeDir);
      if (!loc) return { ok: false, status: 404, error: 'Claude session not found' };
      const subJsonl = path.join(loc.sessionDir, 'subagents', `agent-${itemId}.jsonl`);
      if (!fs.existsSync(subJsonl)) {
        return { ok: false, status: 404, error: 'Subagent transcript not found' };
      }
      const tail = readTailString(subJsonl, 65536);
      const entries = [];
      if (tail && tail.text) {
        for (const ln of tail.text.split('\n').filter(Boolean)) {
          try {
            const obj = JSON.parse(ln);
            const msg = obj.message || {};
            if (!Array.isArray(msg.content)) continue;
            const tools = [];
            let txt = '';
            for (const blk of msg.content) {
              if (blk && blk.type === 'tool_use') {
                tools.push(summarizeToolAction(blk.name, blk.input));
              } else if (blk && blk.type === 'text' && blk.text) {
                txt = cleanOneLine(blk.text, 360);
              }
            }
            if (tools.length > 0 || txt) {
              entries.push({ kind: msg.role === 'user' ? 'prompt' : 'agent', text: txt, tools });
            }
          } catch {
            // ignore
          }
        }
      }
      return {
        ok: true,
        itemType: 'subagent',
        itemId,
        entries: entries.slice(-18),
      };
    }
  }

  return { ok: false, status: 400, error: 'Unsupported fleet item request' };
}

const catalogEntryCache = new Map(); // filePath -> { mtimeMs, entry }
let fullCatalogMemo = { ts: 0, homeDir: '', items: [] };

function decodeClaudeProjectCwd(encodedDirName) {
  if (!encodedDirName || !encodedDirName.startsWith('-')) return '';
  return encodedDirName.replace(/-/g, '/');
}

function extractQuickAgyHeadline(tpPath, convId, homeDir) {
  const tele = readAgyTelemetry(convId);
  let title = (tele && tele.conversationTitle) || '';
  let cwd = (tele && tele.cwd) || '';
  let modelRaw =
    (tele && tele.model && (tele.model.display_name || tele.model.id)) || '';

  if (!title || !modelRaw) {
    // Read first 16 KB for initial USER_INPUT prompt + tail 16 KB for latest model
    const head = readFirstLine(tpPath, 16384);
    if (head) {
      try {
        const obj = JSON.parse(head);
        if (obj && obj.content && !title) {
          const reqM = String(obj.content).match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
          title = cleanOneLine(reqM ? reqM[1] : obj.content, 90);
        }
      } catch {
        // ignore
      }
    }
    const tail = readTailString(tpPath, 24576);
    if (tail && tail.text) {
      for (const ln of tail.text.split('\n').filter(Boolean)) {
        try {
          const obj = JSON.parse(ln);
          if (obj.model) modelRaw = obj.model;
          if (!title && obj.type === 'USER_INPUT' && obj.content) {
            const reqM = String(obj.content).match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
            title = cleanOneLine(reqM ? reqM[1] : obj.content, 90);
          }
          if (!cwd && obj.content) {
            const wsM = String(obj.content).match(/Active Workspaces:\s*-\s*([^\n\r]+)/);
            if (wsM) cwd = wsM[1].trim();
          }
        } catch {
          // ignore
        }
      }
    }
  }

  // Count subagents if `.system_generated/subagents` exists
  let subagentCount = 0;
  try {
    const subDir = path.join(
      homeDir,
      '.gemini',
      'antigravity-cli',
      'brain',
      convId,
      '.system_generated',
      'subagents'
    );
    if (fs.existsSync(subDir)) {
      subagentCount = fs.readdirSync(subDir).filter((f) => f.endsWith('.json')).length;
    }
  } catch {
    subagentCount = 0;
  }

  const modelMeta = modelRaw ? parseModelMetadata(modelRaw) : null;
  return {
    title: title || `Conversation ${convId.slice(0, 8)}`,
    cwd,
    modelShort: (modelMeta && modelMeta.shortLabel) || modelRaw || '',
    subagentCount,
  };
}

/**
 * Discovers recent conversations & subagent threads across Antigravity, Claude Code, and Codex
 * so the user can browse and peek into any main or subagent conversation in the Conversation Reader.
 */
function listConversationsCatalog({ homeDir = os.homedir(), limit = 90 } = {}) {
  const now = Date.now();
  if (
    now - fullCatalogMemo.ts < 2200 &&
    fullCatalogMemo.homeDir === homeDir &&
    fullCatalogMemo.items.length > 0
  ) {
    return fullCatalogMemo.items.slice(0, limit);
  }

  const items = [];

  // 1. Antigravity brains + parent->subagent relation map
  const agyRoot = path.join(homeDir, '.gemini', 'antigravity-cli', 'brain');
  const agySubParentMap = new Map(); // childConvId -> { parentId, role, typeName, state }
  const agyBrains = [];

  if (fs.existsSync(agyRoot)) {
    try {
      for (const dirName of fs.readdirSync(agyRoot)) {
        if (!isSafeUuid(dirName)) continue;
        const tp = path.join(agyRoot, dirName, '.system_generated', 'logs', 'transcript.jsonl');
        const st = safeStat(tp);
        if (!st || !st.isFile() || st.size === 0) continue;
        agyBrains.push({ id: dirName, tp, mtimeMs: st.mtimeMs });

        const subDir = path.join(agyRoot, dirName, '.system_generated', 'subagents');
        if (fs.existsSync(subDir)) {
          try {
            for (const sf of fs.readdirSync(subDir)) {
              if (!sf.endsWith('.json')) continue;
              const meta = JSON.parse(fs.readFileSync(path.join(subDir, sf), 'utf8'));
              if (meta && isSafeUuid(meta.conversationId)) {
                const desc = meta.subagentDescriptor || {};
                agySubParentMap.set(meta.conversationId, {
                  parentId: dirName,
                  role: desc.role || desc.typeName || 'Subagent',
                  typeName: desc.typeName || 'self',
                  state: String(meta.state || ''),
                  cwd:
                    Array.isArray(meta.workspaceUris) && meta.workspaceUris[0]
                      ? meta.workspaceUris[0].replace(/^file:\/\//, '')
                      : '',
                });
              }
            }
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore
    }
  }

  agyBrains.sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const b of agyBrains.slice(0, 65)) {
    let cached = catalogEntryCache.get(b.tp);
    if (!cached || cached.mtimeMs !== b.mtimeMs) {
      cached = {
        mtimeMs: b.mtimeMs,
        entry: extractQuickAgyHeadline(b.tp, b.id, homeDir),
      };
      catalogEntryCache.set(b.tp, cached);
    }
    const subLink = agySubParentMap.get(b.id) || null;
    const cwd = cached.entry.cwd || (subLink && subLink.cwd) || '';
    items.push({
      id: b.id,
      cliBrand: 'antigravity',
      cliShort: 'AGY',
      isSubagent: Boolean(subLink),
      parentSessionId: subLink ? subLink.parentId : '',
      role: subLink ? subLink.role : '',
      title: subLink ? `${subLink.role}` : cached.entry.title,
      subtitle: subLink ? cached.entry.title : '',
      cwd,
      projectName: cwd ? path.basename(cwd) : '',
      modelShort: cached.entry.modelShort,
      subagentCount: cached.entry.subagentCount,
      updatedAtMs: b.mtimeMs,
    });
  }

  // 2. Claude Code sessions + subagents
  const claudeRoot = path.join(homeDir, '.claude', 'projects');
  if (fs.existsSync(claudeRoot)) {
    try {
      const claudeCandidates = [];
      for (const projDir of fs.readdirSync(claudeRoot)) {
        const projFull = path.join(claudeRoot, projDir);
        if (!safeStat(projFull)?.isDirectory()) continue;
        for (const entry of fs.readdirSync(projFull)) {
          if (entry.endsWith('.jsonl')) {
            const sid = entry.slice(0, -6);
            if (!isSafeUuid(sid)) continue;
            const fp = path.join(projFull, entry);
            const st = safeStat(fp);
            if (st && st.isFile() && st.size > 0) {
              claudeCandidates.push({
                kind: 'main',
                id: sid,
                parentSessionId: '',
                projDir,
                projFull,
                fp,
                mtimeMs: st.mtimeMs,
              });
            }
            const subDir = path.join(projFull, sid, 'subagents');
            if (fs.existsSync(subDir)) {
              try {
                for (const sf of fs.readdirSync(subDir)) {
                  if (!sf.endsWith('.meta.json')) continue;
                  const agentId = sf.replace(/^agent-/, '').replace(/\.meta\.json$/, '');
                  const jfp = path.join(subDir, `agent-${agentId}.jsonl`);
                  const jst = safeStat(jfp);
                  if (jst && jst.isFile() && jst.size > 0) {
                    claudeCandidates.push({
                      kind: 'sub',
                      id: agentId,
                      parentSessionId: sid,
                      metaPath: path.join(subDir, sf),
                      projDir,
                      projFull,
                      fp: jfp,
                      mtimeMs: jst.mtimeMs,
                    });
                  }
                }
              } catch {
                // ignore
              }
            }
          }
        }
      }

      claudeCandidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const c of claudeCandidates.slice(0, 45)) {
        let cached = catalogEntryCache.get(c.fp);
        if (!cached || cached.mtimeMs !== c.mtimeMs) {
          let title = '';
          let role = '';
          let modelRaw = '';
          let cwd = '';
          if (c.kind === 'sub' && c.metaPath) {
            try {
              const m = JSON.parse(fs.readFileSync(c.metaPath, 'utf8'));
              role = m.description || m.agentType || `Subagent ${c.id.slice(0, 6)}`;
              title = role;
              modelRaw = m.model || '';
            } catch {
              // ignore
            }
          }
          const tail = readTailString(c.fp, 24576);
          if (tail && tail.text) {
            for (const ln of tail.text.split('\n').filter(Boolean)) {
              try {
                const obj = JSON.parse(ln);
                if (obj.cwd && !cwd) cwd = obj.cwd;
                const msg = obj.message || {};
                if (msg.model) modelRaw = msg.model;
                if (!title && msg.role === 'user' && msg.content) {
                  const rawTxt =
                    typeof msg.content === 'string'
                      ? msg.content
                      : Array.isArray(msg.content)
                        ? msg.content
                            .filter((x) => x && x.type === 'text')
                            .map((x) => x.text)
                            .join(' ')
                        : '';
                  title = cleanOneLine(rawTxt, 90);
                }
              } catch {
                // ignore
              }
            }
          }
          if (!cwd) cwd = decodeClaudeProjectCwd(c.projDir);
          const subDir =
            c.kind === 'main' ? path.join(c.projFull, c.id, 'subagents') : '';
          let subCount = 0;
          if (subDir && fs.existsSync(subDir)) {
            try {
              subCount = fs.readdirSync(subDir).filter((f) => f.endsWith('.meta.json')).length;
            } catch {
              subCount = 0;
            }
          }
          const modelMeta = modelRaw ? parseModelMetadata(modelRaw) : null;
          cached = {
            mtimeMs: c.mtimeMs,
            entry: {
              title: title || `Claude ${c.id.slice(0, 8)}`,
              role,
              cwd,
              modelShort: (modelMeta && modelMeta.shortLabel) || modelRaw || '',
              subagentCount: subCount,
            },
          };
          catalogEntryCache.set(c.fp, cached);
        }

        items.push({
          id: c.id,
          cliBrand: 'claude',
          cliShort: 'CLAUDE',
          isSubagent: c.kind === 'sub',
          parentSessionId: c.parentSessionId,
          role: cached.entry.role,
          title: cached.entry.title,
          subtitle: '',
          cwd: cached.entry.cwd,
          projectName: cached.entry.cwd ? path.basename(cached.entry.cwd) : c.projDir.slice(-24),
          modelShort: cached.entry.modelShort,
          subagentCount: cached.entry.subagentCount,
          updatedAtMs: c.mtimeMs,
        });
      }
    } catch {
      // ignore
    }
  }

  // 3. OpenAI Codex recent rollout files
  const codexRoot = path.join(homeDir, '.codex', 'sessions');
  if (fs.existsSync(codexRoot)) {
    try {
      const codexFiles = [];
      const years = fs.readdirSync(codexRoot).sort().slice(-2);
      for (const yr of years) {
        const yp = path.join(codexRoot, yr);
        if (!safeStat(yp)?.isDirectory()) continue;
        for (const mo of fs.readdirSync(yp).sort().slice(-3)) {
          const mp = path.join(yp, mo);
          if (!safeStat(mp)?.isDirectory()) continue;
          for (const dy of fs.readdirSync(mp).sort().slice(-7)) {
            const dp = path.join(mp, dy);
            if (!safeStat(dp)?.isDirectory()) continue;
            for (const fn of fs.readdirSync(dp)) {
              if (!fn.endsWith('.jsonl')) continue;
              const fp = path.join(dp, fn);
              const st = safeStat(fp);
              if (st && st.isFile() && st.size > 0) {
                codexFiles.push({ fp, mtimeMs: st.mtimeMs });
              }
            }
          }
        }
      }

      codexFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const cf of codexFiles.slice(0, 25)) {
        let cached = catalogEntryCache.get(cf.fp);
        if (!cached || cached.mtimeMs !== cf.mtimeMs) {
          let id = '';
          let parentId = '';
          let cwd = '';
          let title = '';
          let modelRaw = '';
          const first = readFirstLine(cf.fp, 4096);
          try {
            const meta = JSON.parse(first);
            const pl = (meta && meta.payload) || {};
            id = pl.id || pl.session_id || '';
            if (pl.parent_thread_id && pl.parent_thread_id !== id) {
              parentId = pl.parent_thread_id;
            }
            cwd = pl.cwd || '';
          } catch {
            // ignore
          }
          const tail = readTailString(cf.fp, 24576);
          if (tail && tail.text) {
            for (const ln of tail.text.split('\n').filter(Boolean)) {
              try {
                const obj = JSON.parse(ln);
                const pl = obj.payload || {};
                if (pl.thread_settings && pl.thread_settings.model) {
                  modelRaw = pl.thread_settings.model;
                }
                if (!title && pl.type === 'user_message' && pl.message) {
                  title = cleanOneLine(pl.message, 90);
                }
              } catch {
                // ignore
              }
            }
          }
          if (id) {
            cached = {
              mtimeMs: cf.mtimeMs,
              entry: {
                id,
                parentId,
                cwd,
                title: title || (parentId ? `Subagent ${id.slice(0, 8)}` : `Codex ${id.slice(0, 8)}`),
                modelShort: modelRaw || 'Codex',
              },
            };
            catalogEntryCache.set(cf.fp, cached);
          }
        }
        if (cached && cached.entry && cached.entry.id) {
          items.push({
            id: cached.entry.id,
            cliBrand: 'codex',
            cliShort: 'CODEX',
            isSubagent: Boolean(cached.entry.parentId),
            parentSessionId: cached.entry.parentId || '',
            role: cached.entry.parentId ? cached.entry.modelShort : '',
            title: cached.entry.title,
            subtitle: '',
            cwd: cached.entry.cwd,
            projectName: cached.entry.cwd ? path.basename(cached.entry.cwd) : '',
            modelShort: cached.entry.modelShort,
            subagentCount: 0,
            updatedAtMs: cf.mtimeMs,
          });
        }
      }
    } catch {
      // ignore
    }
  }

  items.sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
  fullCatalogMemo = { ts: now, homeDir, items };
  return items.slice(0, limit);
}

function findCodexFileByThreadId(threadId, homeDir = os.homedir()) {
  if (!isSafeUuid(threadId)) return '';
  const codexRoot = path.join(homeDir, '.codex', 'sessions');
  if (!fs.existsSync(codexRoot)) return '';
  try {
    for (const yr of fs.readdirSync(codexRoot).sort().reverse()) {
      const yp = path.join(codexRoot, yr);
      if (!safeStat(yp)?.isDirectory()) continue;
      for (const mo of fs.readdirSync(yp).sort().reverse()) {
        const mp = path.join(yp, mo);
        if (!safeStat(mp)?.isDirectory()) continue;
        for (const dy of fs.readdirSync(mp).sort().reverse()) {
          const dp = path.join(mp, dy);
          if (!safeStat(dp)?.isDirectory()) continue;
          for (const fn of fs.readdirSync(dp)) {
            if (fn.includes(threadId) && fn.endsWith('.jsonl')) {
              return path.join(dp, fn);
            }
          }
        }
      }
    }
  } catch {
    // ignore
  }
  return '';
}

/**
 * Resolves and parses ANY main or subagent conversation across Antigravity, Claude Code, and Codex
 * into the full rich Studio `feed` + `artifacts` + `siblings` team switcher payload for the Conversation Reader.
 */
function readConversationReaderPayload(
  {
    cliBrand = 'antigravity',
    conversationId = '',
    parentSessionId = '',
    cwd = '',
    homeDir = os.homedir(),
  } = {},
  parsers = {}
) {
  const brand = String(cliBrand || 'antigravity').toLowerCase();
  const targetId = String(conversationId || '').trim();
  const parentId = String(parentSessionId || '').trim();

  if (!SAFE_AGENT_ID_RE.test(targetId)) {
    return { ok: false, status: 400, error: 'Invalid conversation ID' };
  }

  const {
    parseAntigravityConversation,
    analyzeClaudeSession,
    analyzeCodexSession,
  } = parsers;

  if (brand === 'antigravity') {
    if (!isSafeUuid(targetId) || typeof parseAntigravityConversation !== 'function') {
      return { ok: false, status: 400, error: 'Invalid Antigravity conversation ID' };
    }
    const brainDir = path.join(homeDir, '.gemini', 'antigravity-cli', 'brain', targetId);
    const tp = path.join(brainDir, '.system_generated', 'logs', 'transcript.jsonl');
    if (!fs.existsSync(tp)) {
      return { ok: false, status: 404, error: 'Conversation transcript not found' };
    }
    const parsed = parseAntigravityConversation(targetId, {
      homeDir,
      maxTailBytes: 12 * 1024 * 1024,
      maxFeedItems: 1200,
      useCache: false,
    });
    const headline = extractQuickAgyHeadline(tp, targetId, homeDir);

    // Resolve team siblings (Coordinator + all Subagents) so user can flip across the fleet in 1 click!
    let coordinatorId = isSafeUuid(parentId) ? parentId : targetId;
    if (!isSafeUuid(parentId)) {
      // Check catalog if `targetId` is actually a subagent of a parent brain
      const cat = listConversationsCatalog({ homeDir, limit: 120 });
      const selfCat = cat.find((c) => c.cliBrand === 'antigravity' && c.id === targetId);
      if (selfCat && isSafeUuid(selfCat.parentSessionId)) {
        coordinatorId = selfCat.parentSessionId;
      }
    }

    const siblings = [];
    let activeRole = '';
    if (isSafeUuid(coordinatorId)) {
      const coordFleet = inspectAntigravityFleet(coordinatorId, { homeDir });
      if (coordFleet.subagents.length > 0 || coordinatorId !== targetId) {
        const coordTp = path.join(
          homeDir,
          '.gemini',
          'antigravity-cli',
          'brain',
          coordinatorId,
          '.system_generated',
          'logs',
          'transcript.jsonl'
        );
        const coordHead = fs.existsSync(coordTp)
          ? extractQuickAgyHeadline(coordTp, coordinatorId, homeDir)
          : { title: 'Coordinator' };
        siblings.push({
          id: coordinatorId,
          parentSessionId: '',
          isCoordinator: true,
          label: '★ Coordinator',
          title: coordHead.title,
          activityState: 'standby',
        });
        for (const sub of coordFleet.subagents) {
          if (!sub.canInspect) continue;
          if (sub.id === targetId) activeRole = sub.role;
          siblings.push({
            id: sub.id,
            parentSessionId: coordinatorId,
            isCoordinator: false,
            label: sub.role,
            title: sub.role,
            modelShort: sub.modelShort,
            activityState: sub.activityState,
          });
        }
      }
    }

    const modelMeta = parsed.modelName ? parseModelMetadata(parsed.modelName) : null;
    return {
      ok: true,
      cliBrand: 'antigravity',
      cliShort: 'AGY',
      conversationId: targetId,
      parentSessionId: coordinatorId !== targetId ? coordinatorId : '',
      isSubagent: coordinatorId !== targetId,
      role: activeRole,
      title: activeRole || headline.title || parsed.sessionTitle || `Conversation ${targetId.slice(0, 8)}`,
      cwd: headline.cwd || cwd || '',
      modelName: (modelMeta && modelMeta.displayName) || parsed.modelName || headline.modelShort || '',
      modelShort: (modelMeta && modelMeta.shortLabel) || headline.modelShort || '',
      phase: parsed.phase || 'turn_done',
      stepCount: parsed.stepCursor || (parsed.feed ? parsed.feed.length : 0),
      updatedAtMs: parsed.mtimeMs || Date.now(),
      feed: parsed.feed || [],
      artifacts: parsed.artifacts || [],
      siblings,
      virtualSummary: {
        id: `reader-agy-${targetId}`,
        cliBrand: 'antigravity',
        cliShort: 'AGY',
        sessionId: targetId,
        cwd: headline.cwd || cwd || '',
        phase: 'turn_done',
        isMidTurn: false,
        feed: parsed.feed || [],
        artifacts: parsed.artifacts || [],
      },
    };
  }

  if (brand === 'claude') {
    if (typeof analyzeClaudeSession !== 'function') {
      return { ok: false, status: 500, error: 'Claude parser unavailable' };
    }
    let jsonlPath = '';
    let resolvedParentId = isSafeUuid(parentId) ? parentId : '';
    let resolvedCwd = cwd;
    let role = '';

    if (resolvedParentId) {
      const loc = findClaudeSessionDirectory(resolvedParentId, cwd, homeDir);
      if (loc) {
        const cand = path.join(loc.sessionDir, 'subagents', `agent-${targetId}.jsonl`);
        if (fs.existsSync(cand)) {
          jsonlPath = cand;
          try {
            const meta = JSON.parse(
              fs.readFileSync(path.join(loc.sessionDir, 'subagents', `agent-${targetId}.meta.json`), 'utf8')
            );
            role = meta.description || meta.agentType || '';
          } catch {
            // ignore
          }
        }
      }
    } else if (isSafeUuid(targetId)) {
      const loc = findClaudeSessionDirectory(targetId, cwd, homeDir);
      if (loc) {
        const cand = path.join(loc.projectDir, `${targetId}.jsonl`);
        if (fs.existsSync(cand)) jsonlPath = cand;
      }
    }

    if (!jsonlPath) {
      return { ok: false, status: 404, error: 'Claude conversation transcript not found' };
    }

    const parsed = analyzeClaudeSession(0, resolvedCwd, 0, {
      filePathOverride: jsonlPath,
      maxTailBytes: 12 * 1024 * 1024,
      maxFeedItems: 1200,
      useCache: false,
    });
    if (!parsed) {
      return { ok: false, status: 404, error: 'Could not parse Claude transcript' };
    }

    const coordId = resolvedParentId || (isSafeUuid(targetId) ? targetId : '');
    const siblings = [];
    if (isSafeUuid(coordId)) {
      const cf = inspectClaudeFleet(coordId, { cwd: resolvedCwd, homeDir });
      if (cf.subagents.length > 0) {
        siblings.push({
          id: coordId,
          parentSessionId: '',
          isCoordinator: true,
          label: '★ Coordinator',
          title: 'Main Claude Session',
          activityState: 'standby',
        });
        for (const sub of cf.subagents) {
          siblings.push({
            id: sub.id,
            parentSessionId: coordId,
            isCoordinator: false,
            label: sub.role,
            title: sub.role,
            modelShort: sub.modelShort,
            activityState: sub.activityState,
          });
        }
      }
    }

    return {
      ok: true,
      cliBrand: 'claude',
      cliShort: 'CLAUDE',
      conversationId: targetId,
      parentSessionId: resolvedParentId,
      isSubagent: Boolean(resolvedParentId),
      role,
      title: role || parsed.lastUserPrompt || `Claude ${targetId.slice(0, 8)}`,
      cwd: parsed.cwd || resolvedCwd || '',
      modelName: parsed.modelName || '',
      modelShort: parsed.modelShort || '',
      phase: 'turn_done',
      stepCount: parsed.stepCursor || (parsed.feed ? parsed.feed.length : 0),
      updatedAtMs: parsed.mtimeMs || Date.now(),
      feed: parsed.feed || [],
      artifacts: parsed.artifacts || [],
      siblings,
      virtualSummary: {
        id: `reader-claude-${targetId}`,
        cliBrand: 'claude',
        cliShort: 'CLAUDE',
        sessionId: resolvedParentId || targetId,
        cwd: parsed.cwd || resolvedCwd || '',
        phase: 'turn_done',
        isMidTurn: false,
        feed: parsed.feed || [],
        artifacts: parsed.artifacts || [],
      },
    };
  }

  if (brand === 'codex') {
    if (!isSafeUuid(targetId) || typeof analyzeCodexSession !== 'function') {
      return { ok: false, status: 400, error: 'Invalid Codex thread ID' };
    }
    const rolloutPath = findCodexFileByThreadId(targetId, homeDir);
    if (!rolloutPath) {
      return { ok: false, status: 404, error: 'Codex rollout file not found' };
    }
    const parsed = analyzeCodexSession(0, cwd, 0, {
      filePathOverride: rolloutPath,
      maxTailBytes: 12 * 1024 * 1024,
      maxFeedItems: 1200,
      useCache: false,
    });
    if (!parsed) {
      return { ok: false, status: 404, error: 'Could not parse Codex rollout' };
    }
    return {
      ok: true,
      cliBrand: 'codex',
      cliShort: 'CODEX',
      conversationId: targetId,
      parentSessionId: parentId,
      isSubagent: Boolean(parentId),
      role: '',
      title: parsed.lastUserPrompt || `Codex ${targetId.slice(0, 8)}`,
      cwd: parsed.cwd || cwd || '',
      modelName: parsed.modelName || '',
      modelShort: parsed.modelShort || '',
      phase: 'turn_done',
      stepCount: parsed.stepCursor || (parsed.feed ? parsed.feed.length : 0),
      updatedAtMs: parsed.mtimeMs || Date.now(),
      feed: parsed.feed || [],
      artifacts: parsed.artifacts || [],
      siblings: [],
      virtualSummary: {
        id: `reader-codex-${targetId}`,
        cliBrand: 'codex',
        cliShort: 'CODEX',
        sessionId: targetId,
        cwd: parsed.cwd || cwd || '',
        phase: 'turn_done',
        isMidTurn: false,
        feed: parsed.feed || [],
        artifacts: parsed.artifacts || [],
      },
    };
  }

  return { ok: false, status: 400, error: 'Unsupported CLI brand' };
}

module.exports = {
  inspectSessionFleet,
  inspectAntigravityFleet,
  inspectClaudeFleet,
  inspectCodexFleet,
  inspectTrackedOsProcesses,
  readFleetItemDetail,
  listConversationsCatalog,
  readConversationReaderPayload,
};
