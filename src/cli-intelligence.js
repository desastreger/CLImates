'use strict';

const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fileURLToPath } = require('url');
const zlib = require('zlib');
const {
  parseModelMetadata,
  formatShortModelLabel,
  readAgyDefaultModelSettingInfo,
  extractCliArgsModelAndEffort,
  setOptimisticSessionModel,
  getOptimisticSessionModel,
} = require('./model-catalog');
const {
  inspectSessionFleet,
  readFleetItemDetail,
  listConversationsCatalog,
  readConversationReaderPayload,
} = require('./fleet-inspector');

const parsedFileCache = new Map(); // cacheKey -> { sig, parsed }
const codexMetaCache = new Map(); // filePath -> { cwd, sessionId }

// Load full conversation history by default (6 MiB covers hundreds of turns while guarding against >500 MB raw dumps)
const DEFAULT_TAIL_BYTES = 6 * 1024 * 1024;
const FULL_HISTORY_MAX_BYTES = 12 * 1024 * 1024;
const DEFAULT_MAX_FEED_ITEMS = 600;
const FULL_MAX_FEED_ITEMS = 1200;
const MAX_AUTHORIZED_ASSET_BYTES = 25 * 1024 * 1024; // 25 MiB

const IMAGE_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.ico',
  '.avif',
]);

const DOC_ARTIFACT_EXTS = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.log',
  '.json',
  '.csv',
  '.tsv',
  '.yaml',
  '.yml',
  '.toml',
  '.pdf',
  '.diff',
  '.patch',
  '.mermaid',
  '.mmd',
  '.html',
  '.htm',
  '.xml',
  '.sql',
  '.py',
  '.js',
  '.ts',
  '.sh',
]);

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.pdf': 'application/pdf',
  '.md': 'text/markdown; charset=utf-8',
  '.markdown': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
  '.yaml': 'text/plain; charset=utf-8',
  '.yml': 'text/plain; charset=utf-8',
  '.toml': 'text/plain; charset=utf-8',
  '.diff': 'text/plain; charset=utf-8',
  '.patch': 'text/plain; charset=utf-8',
  '.mermaid': 'text/plain; charset=utf-8',
  '.mmd': 'text/plain; charset=utf-8',
  '.html': 'text/plain; charset=utf-8',
  '.htm': 'text/plain; charset=utf-8',
  '.xml': 'text/plain; charset=utf-8',
  '.sql': 'text/plain; charset=utf-8',
  '.py': 'text/plain; charset=utf-8',
  '.js': 'text/plain; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.sh': 'text/plain; charset=utf-8',
};

function readTailUtf8(filePath, maxBytes = DEFAULT_TAIL_BYTES) {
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

function formatCompactTokenCount(n) {
  const num = Number(n) || 0;
  if (num <= 0) return '';
  if (num >= 1e6) return `${(num / 1e6).toFixed(2).replace(/\.?0+$/, '')}M`;
  if (num >= 1e3) return `${Math.round(num / 1e3)}k`;
  return String(num);
}

/**
 * Used ONLY for single-line sidebar card previews (never for transcript feed items!).
 */
function cleanMarkdownPreview(raw) {
  if (!raw) return '';
  return String(raw)
    .replace(/````[\s\S]*?````/g, '[carousel]')
    .replace(/```[\s\S]*?```/g, '[code]')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '[image: $1]')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#>*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeFileUriOrPath(rawRef, baseDir = '') {
  if (!rawRef || typeof rawRef !== 'string') return '';
  let ref = rawRef.trim();
  if (!ref || ref.includes('\0')) return '';
  if (/^(?:https?|mailto|javascript|data|blob|conversation|sidecar):/i.test(ref)) {
    return '';
  }
  if (ref.startsWith('file://')) {
    const cleanUrl = ref.split('#')[0].split('?')[0];
    try {
      ref = fileURLToPath(cleanUrl);
    } catch {
      try {
        const u = new URL(cleanUrl);
        ref = decodeURIComponent(u.pathname || '');
        if (process.platform === 'win32' && /^\/[A-Za-z]:/.test(ref)) {
          ref = ref.slice(1);
        }
      } catch {
        ref = cleanUrl.replace(/^file:\/\//i, '');
      }
    }
  } else {
    ref = ref.split('#')[0].split('?')[0];
  }
  if (!ref) return '';
  if (ref.startsWith('~/')) {
    ref = path.join(os.homedir(), ref.slice(2));
  }
  if (!path.isAbsolute(ref)) {
    if (!baseDir) return '';
    ref = path.resolve(baseDir, ref);
  }
  return path.normalize(ref);
}

function classifyArtifactKindByExt(filePath) {
  const ext = path.extname(filePath || '').toLowerCase();
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (ext === '.md' || ext === '.markdown' || ext === '.mermaid' || ext === '.mmd') {
    return 'markdown';
  }
  if (ext === '.pdf') return 'pdf';
  if (DOC_ARTIFACT_EXTS.has(ext)) return 'data';
  return '';
}

/**
 * Categorize an item into one of the 3 UI drawer types:
 * 'artifact' (Markdown artifacts, plans, walkthroughs, specs, diagrams)
 * 'picture'  (PNG/JPG/SVG/WebP/GIF screenshots, generated charts, pasted images)
 * 'document' (PDFs, JSON/CSV/YAML/TXT/code/diff attached or referenced files)
 */
function classifyDrawerCategory(kind, source = '', filePath = '') {
  if (kind === 'image') return 'picture';
  if (kind === 'markdown') {
    if (
      source === 'artifact' ||
      filePath.includes('/antigravity-cli/brain/') ||
      filePath.includes('/.claude/plans/')
    ) {
      return 'artifact';
    }
    return source === 'uploaded' ? 'document' : 'artifact';
  }
  return 'document';
}

function safeStatRegularFile(filePath) {
  if (!filePath) return null;
  try {
    const real = fs.realpathSync(filePath);
    const st = fs.statSync(real);
    if (!st.isFile()) return null;
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) return null;
    return { realPath: real, size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    return null;
  }
}

function getSessionMediaCacheDir(sessionId) {
  const baseCfg =
    process.env.CLIMATES_CONFIG_DIR || path.join(os.homedir(), '.config', 'climates');
  return path.join(baseCfg, 'session-media', sessionId);
}

/**
 * Materialize an inline base64 image block (e.g. Claude Code pasted screenshot) into an
 * allowlisted user-only cache file so it can be browsed in the Pictures drawer & Lightbox
 * without bloating WebSocket state JSON.
 */
function materializeInlineBase64Image(sessionId, mediaType, base64Data, indexHint = 0) {
  if (!isSafeSessionId(sessionId) || !base64Data || typeof base64Data !== 'string') return null;
  if (base64Data.length > 20 * 1024 * 1024) return null;
  const mt = String(mediaType || 'image/png').toLowerCase();
  const ext = mt.includes('jpeg') || mt.includes('jpg')
    ? '.jpg'
    : mt.includes('webp')
      ? '.webp'
      : mt.includes('gif')
        ? '.gif'
        : '.png';
  try {
    const hash = crypto
      .createHash('sha1')
      .update(base64Data.slice(0, 4096))
      .update(String(base64Data.length))
      .digest('hex')
      .slice(0, 12);
    const dir = getSessionMediaCacheDir(sessionId);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const fileName = `pasted-${indexHint + 1}-${hash}${ext}`;
    const fullPath = path.join(dir, fileName);
    if (!fs.existsSync(fullPath)) {
      const buf = Buffer.from(base64Data, 'base64');
      if (buf.length === 0) return null;
      fs.writeFileSync(fullPath, buf, { mode: 0o600 });
    }
    const st = safeStatRegularFile(fullPath);
    if (!st) return null;
    return {
      kind: 'image',
      category: 'picture',
      source: 'uploaded',
      name: fileName,
      fileName,
      path: st.realPath,
      size: st.size,
      mtimeMs: st.mtimeMs,
      summary: 'Pasted inline image',
    };
  } catch {
    return null;
  }
}

/**
 * Extract full untruncated user prompt Markdown + any `<CONTEXT_SUMMARY>` archived block +
 * uploaded images/documents from `<ADDITIONAL_METADATA>` or inline Markdown references.
 */
function parseUserPromptRich(raw, baseDir = '') {
  if (!raw) return { text: '', contextSummary: '', attachments: [] };
  const str = String(raw).replace(/\r\n/g, '\n');
  const attachments = [];
  const seenPaths = new Set();

  const pushAttachment = (candidatePath, source = 'uploaded', label = '') => {
    const norm = normalizeFileUriOrPath(candidatePath, baseDir);
    if (!norm) return;
    const kind = classifyArtifactKindByExt(norm);
    if (!kind) return;
    const st = safeStatRegularFile(norm);
    const finalPath = st ? st.realPath : norm;
    if (seenPaths.has(finalPath)) return;
    seenPaths.add(finalPath);
    attachments.push({
      kind,
      category: classifyDrawerCategory(kind, source, finalPath),
      source,
      name: label || path.basename(finalPath),
      fileName: path.basename(finalPath),
      path: finalPath,
      exists: Boolean(st),
      size: st ? st.size : 0,
      mtimeMs: st ? st.mtimeMs : 0,
    });
  };

  // 1. Extract <CONTEXT_SUMMARY> archived/compressed history if present
  let contextSummary = '';
  const ctxMatch = str.match(/<CONTEXT_SUMMARY>([\s\S]*?)<\/CONTEXT_SUMMARY>/i);
  if (ctxMatch && ctxMatch[1]) {
    contextSummary = ctxMatch[1].trim();
  }

  // 2. Inspect <ADDITIONAL_METADATA> for uploaded images/documents
  const metaRegex = /<ADDITIONAL_METADATA>([\s\S]*?)<\/ADDITIONAL_METADATA>/gi;
  let metaMatch;
  while ((metaMatch = metaRegex.exec(str)) !== null) {
    const metaBlock = metaMatch[1] || '';
    const lineRe = /^\s*-\s+(\/[^\n\r]+)\s*$/gm;
    let lm;
    while ((lm = lineRe.exec(metaBlock)) !== null) {
      pushAttachment(lm[1].trim(), 'uploaded');
    }
  }

  // 3. Check [Attachment: mime (/abs/path)] markers
  const attMarkerRe = /\[Attachment:[^\]]*\((\/[^)\n\r]+)\)\]/gi;
  let am;
  while ((am = attMarkerRe.exec(str)) !== null) {
    pushAttachment(am[1].trim(), 'uploaded');
  }

  // 4. Extract all <USER_REQUEST> blocks (note: queued turns can have multiple <USER_REQUEST> blocks!)
  let body = '';
  const reqMatches = [...str.matchAll(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/gi)];
  if (reqMatches.length > 0) {
    body = reqMatches
      .map((m) => (m[1] || '').trim())
      .filter(Boolean)
      .join('\n\n');
  } else {
    body = str
      .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
      .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '')
      .replace(/<CONTEXT_SUMMARY>[\s\S]*?<\/CONTEXT_SUMMARY>/gi, '')
      .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, '')
      .trim();
  }

  for (const att of extractMarkdownMediaRefs(body, baseDir)) {
    if (!seenPaths.has(att.path)) {
      seenPaths.add(att.path);
      attachments.push(att);
    }
  }

  return { text: body, contextSummary, attachments };
}

function cleanUserPromptText(raw) {
  const { text } = parseUserPromptRich(raw);
  return cleanMarkdownPreview(text);
}

/**
 * Scan Markdown text for embedded local images `![alt](/path)` and artifact/document links.
 */
function extractMarkdownMediaRefs(markdownText, baseDir = '') {
  if (!markdownText || typeof markdownText !== 'string') return [];
  const results = [];
  const seen = new Set();

  // 1. Embedded images: ![caption](path)
  const imgRe = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let m;
  while ((m = imgRe.exec(markdownText)) !== null) {
    const caption = (m[1] || '').trim();
    const norm = normalizeFileUriOrPath(m[2], baseDir);
    if (!norm) continue;
    const kind = classifyArtifactKindByExt(norm);
    if (kind !== 'image') continue;
    const st = safeStatRegularFile(norm);
    if (!st || seen.has(st.realPath)) continue;
    seen.add(st.realPath);
    results.push({
      kind: 'image',
      category: 'picture',
      source: 'embedded',
      name: caption || path.basename(st.realPath),
      fileName: path.basename(st.realPath),
      path: st.realPath,
      size: st.size,
      mtimeMs: st.mtimeMs,
    });
  }

  // 2. Linked markdown/PDF/image/data artifacts & documents
  const linkRe = /(?<!!)\[([^\]]+)\]\((file:\/\/[^)\s]+|\/[^)\s]+)\)/g;
  while ((m = linkRe.exec(markdownText)) !== null) {
    const label = (m[1] || '').trim();
    const norm = normalizeFileUriOrPath(m[2], baseDir);
    if (!norm) continue;
    const kind = classifyArtifactKindByExt(norm);
    if (!kind) continue;
    const isArtifactHome =
      norm.includes('/antigravity-cli/brain/') ||
      norm.includes('/.claude/plans/') ||
      norm.includes('/.claude/uploads/') ||
      norm.includes('/.codex/generated_images/') ||
      norm.includes('/.codex/visualizations/');
    const ext = path.extname(norm).toLowerCase();
    const isDocAttachment = ext === '.pdf' || ext === '.csv' || ext === '.tsv';
    if (!isArtifactHome && kind !== 'image' && !isDocAttachment) continue;
    const st = safeStatRegularFile(norm);
    if (!st || seen.has(st.realPath)) continue;
    seen.add(st.realPath);
    const srcType = isArtifactHome ? 'artifact' : 'referenced';
    results.push({
      kind,
      category: classifyDrawerCategory(kind, srcType, st.realPath),
      source: srcType,
      name: label || path.basename(st.realPath),
      fileName: path.basename(st.realPath),
      path: st.realPath,
      size: st.size,
      mtimeMs: st.mtimeMs,
    });
  }

  return results;
}

function parseMaybeJsonArgs(rawArgs) {
  if (!rawArgs) return {};
  if (typeof rawArgs === 'object') return rawArgs;
  if (typeof rawArgs === 'string') {
    try {
      const parsed = JSON.parse(rawArgs);
      return parsed && typeof parsed === 'object' ? parsed : { raw: rawArgs };
    } catch {
      return { raw: rawArgs };
    }
  }
  return {};
}

function parseMaybeJsonArray(val) {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    const s = val.trim();
    if (s.startsWith('[')) {
      try {
        const parsed = JSON.parse(s);
        if (Array.isArray(parsed)) return parsed;
      } catch {
        // ignore truncated JSON
      }
    }
  }
  return null;
}

function unquoteTruncatedArgString(val) {
  if (typeof val !== 'string') return '';
  let s = val.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try {
      const parsed = JSON.parse(s);
      if (typeof parsed === 'string') return parsed;
    } catch {
      s = s.slice(1, -1);
    }
  }
  return s;
}

/**
 * Normalize a CLI tool call (Antigravity, Claude Code, or Codex) into a structured UI descriptor.
 */
function applyQuestionToolResponse(questionTool, rawResponseText) {
  if (!questionTool || questionTool.kind !== 'question' || !Array.isArray(questionTool.questions)) {
    return;
  }
  const raw = String(rawResponseText || '').replace(/\r\n/g, '\n').trim();
  if (!raw) return;

  const numberedAnswers = new Map();
  const lines = raw.split('\n');
  let curNum = null;
  const bodyLines = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(Created At|Completed At|Duration):/i.test(trimmed)) continue;
    const m = trimmed.match(/^A(\d+):\s*(.*)$/);
    if (m) {
      curNum = Number(m[1]);
      numberedAnswers.set(curNum, m[2].trim());
      continue;
    }
    if (curNum !== null && trimmed) {
      numberedAnswers.set(curNum, `${numberedAnswers.get(curNum)}\n${trimmed}`.trim());
    } else if (trimmed) {
      bodyLines.push(trimmed);
    }
  }

  let jsonAnswers = null;
  const fallbackBody = bodyLines.join('\n').trim();
  if (fallbackBody.startsWith('{') || fallbackBody.startsWith('[')) {
    try {
      jsonAnswers = JSON.parse(fallbackBody);
    } catch {
      jsonAnswers = null;
    }
  }

  let anyAnswered = false;
  questionTool.questions.forEach((q, qIdx) => {
    let ans = numberedAnswers.has(qIdx + 1) ? numberedAnswers.get(qIdx + 1) : '';
    if (!ans && jsonAnswers && typeof jsonAnswers === 'object') {
      if (jsonAnswers.answers && typeof jsonAnswers.answers === 'object') {
        ans = String(
          jsonAnswers.answers[q.question] ||
            Object.values(jsonAnswers.answers)[qIdx] ||
            ''
        ).trim();
      }
    }
    if (!ans && questionTool.questions.length === 1 && fallbackBody && !jsonAnswers) {
      ans = fallbackBody;
    }
    if (!ans) return;

    const selected = [];
    const opts = Array.isArray(q.options) ? q.options : [];
    opts.forEach((optText, optIdx) => {
      const cleanOpt = String(optText || '').trim();
      if (!cleanOpt) return;
      if (cleanOpt === ans) {
        selected.push(optIdx);
      }
    });
    if (selected.length === 0) {
      opts.forEach((optText, optIdx) => {
        const cleanOpt = String(optText || '').trim();
        const shortLabel = cleanOpt.split(' — ')[0].trim();
        if (
          (cleanOpt.length >= 3 && ans.includes(cleanOpt)) ||
          (shortLabel.length >= 4 && ans === shortLabel)
        ) {
          selected.push(optIdx);
        }
      });
    }

    const isSkipped = /^user skipped$/i.test(String(ans || '').trim());
    q.answered = true;
    q.skipped = isSkipped;
    q.answerText = ans;
    q.selectedOptionIndices = isSkipped ? [] : selected;
    anyAnswered = true;
  });

  if (anyAnswered) {
    questionTool.answered = true;
  }
}

function normalizeStructuredToolCall(rawName, rawArgs, baseDir = '') {
  const name = String(rawName || 'tool');
  const args = parseMaybeJsonArgs(rawArgs);
  const lower = name.toLowerCase();

  if (
    lower === 'run_command' ||
    lower === 'bash' ||
    lower === 'exec' ||
    lower === 'shell' ||
    lower === 'execute_command'
  ) {
    const cmd =
      unquoteTruncatedArgString(args.CommandLine) ||
      unquoteTruncatedArgString(args.command) ||
      unquoteTruncatedArgString(args.cmd) ||
      unquoteTruncatedArgString(args.input) ||
      unquoteTruncatedArgString(args.raw) ||
      '';
    const summary =
      unquoteTruncatedArgString(args.toolSummary) ||
      unquoteTruncatedArgString(args.description) ||
      (cmd ? cmd.split('\n')[0].slice(0, 90) : name);
    return {
      name,
      kind: 'command',
      summary,
      command: cmd.slice(0, 12000),
    };
  }

  if (lower === 'update_steps' || lower === 'todowrite' || lower === 'todo_write') {
    const parsedSteps = parseMaybeJsonArray(args.steps) || parseMaybeJsonArray(args.todos);
    const rawList = parsedSteps || [];
    const steps = rawList
      .filter((s) => s && typeof s === 'object')
      .map((s) => ({
        title: String(s.title || s.content || '').trim(),
        status: String(s.status || 'pending').toLowerCase(),
      }))
      .filter((s) => s.title);
    const doneCount = steps.filter((s) => s.status === 'done' || s.status === 'completed').length;
    return {
      name,
      kind: 'steps',
      summary: steps.length ? `Checklist (${doneCount}/${steps.length} done)` : 'Update steps',
      steps,
    };
  }

  if (
    lower === 'ask_question' ||
    lower === 'askuserquestion' ||
    lower === 'ask_user_question' ||
    lower === 'request_user_input'
  ) {
    const parsedQuestions = parseMaybeJsonArray(args.questions);
    const rawQs = parsedQuestions
      ? parsedQuestions
      : args.question
        ? [{ question: args.question, options: parseMaybeJsonArray(args.options) || args.options }]
        : [];
    const questions = rawQs
      .filter((q) => q && typeof q === 'object')
      .map((q) => {
        const qOpts = parseMaybeJsonArray(q.options);
        return {
          question: String(q.question || q.prompt || '').trim(),
          multiSelect: Boolean(q.is_multi_select || q.multiSelect),
          options: qOpts
            ? qOpts
                .map((o) =>
                  typeof o === 'string'
                    ? o
                    : o && typeof o === 'object'
                      ? `${o.label || ''}${o.description ? ' — ' + o.description : ''}`
                      : ''
                )
                .filter(Boolean)
            : [],
        };
      })
      .filter((q) => q.question || q.options.length > 0);
    return {
      name,
      kind: 'question',
      summary: (questions[0] && questions[0].question) || 'Question waiting for your answer',
      questions,
    };
  }

  if (lower === 'write_file' || lower === 'write' || lower === 'create_file') {
    const filePath = normalizeFileUriOrPath(
      unquoteTruncatedArgString(args.Path || args.file_path || args.path || ''),
      baseDir
    );
    const artMeta =
      args.ArtifactMetadata && typeof args.ArtifactMetadata === 'object'
        ? args.ArtifactMetadata
        : null;
    const isArtifactDirFile =
      ((filePath.includes('/antigravity-cli/brain/') &&
        !filePath.includes('/scratch/') &&
        !filePath.includes('/.system_generated/')) ||
        filePath.includes('/.claude/plans/')) &&
      Boolean(classifyArtifactKindByExt(filePath));
    const isArtifact = Boolean(artMeta || isArtifactDirFile);
    return {
      name,
      kind: isArtifact ? 'artifact' : 'file_write',
      filePath,
      fileName: filePath ? path.basename(filePath) : '',
      isArtifact,
      summary:
        (artMeta && typeof artMeta.Summary === 'string' && artMeta.Summary.trim()) ||
        (filePath ? `Wrote ${path.basename(filePath)}` : 'Write file'),
    };
  }

  if (
    lower === 'edit_file' ||
    lower === 'edit' ||
    lower === 'multiedit' ||
    lower === 'replace_file_content' ||
    lower === 'multi_replace_file_content' ||
    lower === 'apply_patch'
  ) {
    const filePath = normalizeFileUriOrPath(
      unquoteTruncatedArgString(args.Path || args.file_path || args.TargetFile || args.path || ''),
      baseDir
    );
    const artMeta =
      args.ArtifactMetadata && typeof args.ArtifactMetadata === 'object'
        ? args.ArtifactMetadata
        : null;
    const isArtifactDirFile =
      ((filePath.includes('/antigravity-cli/brain/') &&
        !filePath.includes('/scratch/') &&
        !filePath.includes('/.system_generated/')) ||
        filePath.includes('/.claude/plans/')) &&
      Boolean(classifyArtifactKindByExt(filePath));
    const isArtifact = Boolean(artMeta || isArtifactDirFile);
    const editCount = Array.isArray(args.Edits || args.edits) ? (args.Edits || args.edits).length : 1;
    return {
      name,
      kind: isArtifact ? 'artifact' : 'file_edit',
      filePath,
      fileName: filePath ? path.basename(filePath) : '',
      isArtifact,
      editCount,
      summary: filePath
        ? `Edited ${path.basename(filePath)}${editCount > 1 ? ` (${editCount} hunks)` : ''}`
        : 'Edit file',
    };
  }

  if (lower === 'read_file' || lower === 'read' || lower === 'view_file' || lower === 'view_image') {
    const filePath = normalizeFileUriOrPath(
      unquoteTruncatedArgString(args.Path || args.file_path || args.path || ''),
      baseDir
    );
    const range =
      args.StartLine || args.offset
        ? `L${args.StartLine || args.offset}${args.EndLine ? '-' + args.EndLine : ''}`
        : '';
    return {
      name,
      kind: 'file_read',
      filePath,
      fileName: filePath ? path.basename(filePath) : '',
      range,
      isImageRead: lower === 'view_image' || classifyArtifactKindByExt(filePath) === 'image',
      summary: filePath
        ? `Read ${path.basename(filePath)}${range ? ' (' + range + ')' : ''}`
        : 'Read file',
    };
  }

  if (
    lower === 'search_web' ||
    lower === 'websearch' ||
    lower === 'grep' ||
    lower === 'glob' ||
    lower === 'grep_search' ||
    lower === 'find_by_name'
  ) {
    const q = unquoteTruncatedArgString(
      args.query || args.pattern || args.Query || args.Pattern || ''
    );
    return {
      name,
      kind: 'search',
      summary: q ? `${name}: ${q.slice(0, 90)}` : name,
    };
  }

  if (lower === 'invoke_subagent' || lower === 'task') {
    const role = unquoteTruncatedArgString(
      args.Role || args.description || args.TypeName || args.subagent_type || ''
    );
    return {
      name,
      kind: 'subagent',
      summary: role ? `Subagent · ${role}` : 'Subagent task',
    };
  }

  let fallbackSummary = name;
  for (const k of ['toolSummary', 'description', 'Summary', 'Path', 'file_path', 'query', 'Action']) {
    if (args[k] && typeof args[k] === 'string') {
      fallbackSummary = `${name} · ${unquoteTruncatedArgString(args[k]).slice(0, 80)}`;
      break;
    }
  }
  return {
    name,
    kind: 'generic',
    summary: fallbackSummary,
  };
}

function cleanGenericToolOutput(rawContent) {
  if (!rawContent || typeof rawContent !== 'string') return { snippet: '', isError: false };
  const s = rawContent
    .replace(/^Created At:\s*[^\n]+\n?/gm, '')
    .replace(/^Completed At:\s*[^\n]+\n?/gm, '')
    .trim();
  const exitMatch = s.match(/^Command exited with code (\d+)\./m);
  const exitCode = exitMatch ? Number(exitMatch[1]) : 0;
  const isError = exitCode !== 0 || /^Error:/i.test(s);
  return {
    snippet: s.slice(0, 4000),
    exitCode,
    isError,
  };
}

function pushOrMergeFeedItem(feed, item) {
  const isPureToolItem =
    item.kind === 'tool' &&
    !item.text &&
    (!item.attachments || item.attachments.length === 0) &&
    Array.isArray(item.tools) &&
    item.tools.length > 0 &&
    !item.tools.some((t) => t.kind === 'question' || t.kind === 'artifact');

  const prev = feed.length > 0 ? feed[feed.length - 1] : null;
  const prevIsMergeableTool =
    prev &&
    prev.kind === 'tool' &&
    !prev.text &&
    (!prev.attachments || prev.attachments.length === 0) &&
    Array.isArray(prev.tools) &&
    prev.tools.length < 14 &&
    !prev.tools.some((t) => t.kind === 'question' || t.kind === 'artifact');

  if (isPureToolItem && prevIsMergeableTool) {
    prev.tools.push(...item.tools);
    const total = prev.tools.length;
    const prefix = (prev.brandShort || 'CLI') + ' Tools';
    prev.label = `${prefix} · ${total} calls`;
    if (item.thinking) {
      prev.thinking = prev.thinking
        ? `${prev.thinking}\n\n${item.thinking}`.slice(0, 16000)
        : item.thinking;
    }
    return prev;
  }

  feed.push(item);
  return item;
}

function scanFlatDirForMedia(dirPath, sourceType, addEntry, summaryLabel = '') {
  try {
    if (!dirPath || !fs.existsSync(dirPath)) return;
    for (const d of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (d.name.startsWith('.') || d.name.endsWith('.metadata.json') || !d.isFile()) continue;
      const full = path.join(dirPath, d.name);
      const kind = classifyArtifactKindByExt(full);
      if (!kind) continue;
      const st = safeStatRegularFile(full);
      if (!st) continue;
      addEntry({
        name: d.name,
        fileName: d.name,
        path: st.realPath,
        kind,
        category: classifyDrawerCategory(kind, sourceType, st.realPath),
        source: sourceType,
        size: st.size,
        mtimeMs: st.mtimeMs,
        summary: summaryLabel,
        requestFeedback: false,
      });
    }
  } catch {
    // ignore fs race
  }
}

/**
 * Unified session artifact, picture, and attached document cataloger across
 * Antigravity, Claude Code, and OpenAI Codex.
 */
function discoverSessionArtifacts({ cliBrand = '', sessionId = '', extraRefs = [] } = {}) {
  const byPath = new Map();

  const addEntry = (entry) => {
    if (!entry || !entry.path) return;
    const existing = byPath.get(entry.path);
    if (!existing) {
      byPath.set(entry.path, {
        ...entry,
        category:
          entry.category || classifyDrawerCategory(entry.kind, entry.source, entry.path),
      });
    } else {
      if (entry.summary && !existing.summary) existing.summary = entry.summary;
      if (entry.source === 'artifact') {
        existing.source = 'artifact';
        existing.category = classifyDrawerCategory(existing.kind, 'artifact', existing.path);
      }
    }
  };

  // 1. Antigravity: ~/.gemini/antigravity-cli/brain/<sessionId>/ + .user_uploaded/
  if (cliBrand === 'antigravity' && isSafeSessionId(sessionId)) {
    const brainDir = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain', sessionId);
    try {
      if (fs.existsSync(brainDir)) {
        for (const d of fs.readdirSync(brainDir, { withFileTypes: true })) {
          if (d.name.startsWith('.') || d.name.endsWith('.metadata.json') || d.name === 'scratch') {
            continue;
          }
          if (!d.isFile()) continue;
          const full = path.join(brainDir, d.name);
          const kind = classifyArtifactKindByExt(full);
          if (!kind) continue;
          const st = safeStatRegularFile(full);
          if (!st) continue;

          let summary = '';
          let requestFeedback = false;
          let userFacing = true;
          const metaPath = `${full}.metadata.json`;
          if (fs.existsSync(metaPath)) {
            try {
              const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
              summary = typeof meta.summary === 'string' ? meta.summary.trim() : '';
              requestFeedback = Boolean(meta.requestFeedback);
              if (typeof meta.userFacing === 'boolean') userFacing = meta.userFacing;
            } catch {
              // ignore
            }
          }
          if (!userFacing) continue;

          addEntry({
            name: d.name,
            fileName: d.name,
            path: st.realPath,
            kind,
            category: classifyDrawerCategory(kind, 'artifact', st.realPath),
            source: 'artifact',
            size: st.size,
            mtimeMs: st.mtimeMs,
            summary,
            requestFeedback,
          });
        }

        scanFlatDirForMedia(
          path.join(brainDir, '.user_uploaded'),
          'uploaded',
          addEntry,
          'Uploaded attachment'
        );
      }
    } catch {
      // ignore
    }
  }

  // 2. Claude Code: ~/.claude/uploads/<sessionId>/ + materialized pasted images
  if (cliBrand === 'claude' && isSafeSessionId(sessionId)) {
    scanFlatDirForMedia(
      path.join(os.homedir(), '.claude', 'uploads', sessionId),
      'uploaded',
      addEntry,
      'Claude uploaded attachment'
    );
    scanFlatDirForMedia(
      getSessionMediaCacheDir(sessionId),
      'uploaded',
      addEntry,
      'Pasted inline image'
    );
  }

  // 3. OpenAI Codex: ~/.codex/generated_images/<sessionId>/ + visualizations/**/<sessionId>/
  if (cliBrand === 'codex' && isSafeSessionId(sessionId)) {
    scanFlatDirForMedia(
      path.join(os.homedir(), '.codex', 'generated_images', sessionId),
      'artifact',
      addEntry,
      'Codex generated image'
    );
    // Check recent visualizations/<year>/<month>/<day>/<sessionId>
    const vizRoot = path.join(os.homedir(), '.codex', 'visualizations');
    try {
      if (fs.existsSync(vizRoot)) {
        for (const y of fs.readdirSync(vizRoot).sort().reverse().slice(0, 2)) {
          const yp = path.join(vizRoot, y);
          if (!fs.statSync(yp).isDirectory()) continue;
          for (const mo of fs.readdirSync(yp).sort().reverse().slice(0, 3)) {
            const mp = path.join(yp, mo);
            if (!fs.statSync(mp).isDirectory()) continue;
            for (const dy of fs.readdirSync(mp).sort().reverse().slice(0, 10)) {
              const sessViz = path.join(mp, dy, sessionId);
              if (fs.existsSync(sessViz)) {
                scanFlatDirForMedia(sessViz, 'artifact', addEntry, 'Codex visualization');
              }
            }
          }
        }
      }
    } catch {
      // ignore
    }
  }

  // 4. Referenced / tool-created artifacts, plans, images, and attached documents
  for (const ref of extraRefs) {
    if (!ref || !ref.path) continue;
    const st = safeStatRegularFile(ref.path);
    if (!st) continue;
    const kind = ref.kind || classifyArtifactKindByExt(st.realPath);
    if (!kind) continue;
    const src = ref.source || 'referenced';
    addEntry({
      name: ref.name || path.basename(st.realPath),
      fileName: path.basename(st.realPath),
      path: st.realPath,
      kind,
      category: ref.category || classifyDrawerCategory(kind, src, st.realPath),
      source: src,
      size: st.size,
      mtimeMs: st.mtimeMs,
      summary: ref.summary || '',
      requestFeedback: false,
    });
  }

  const list = Array.from(byPath.values());
  const catRank = { artifact: 0, document: 1, picture: 2 };
  list.sort((a, b) => {
    const cr = (catRank[a.category] ?? 2) - (catRank[b.category] ?? 2);
    if (cr !== 0) return cr;
    return (b.mtimeMs || 0) - (a.mtimeMs || 0);
  });
  return list;
}

function discoverAntigravityArtifacts(convId, extraRefs = []) {
  return discoverSessionArtifacts({
    cliBrand: convId ? 'antigravity' : '',
    sessionId: convId,
    extraRefs,
  });
}

function getDirMtimeSig(dirPath) {
  try {
    const st = fs.statSync(dirPath);
    return `${st.mtimeMs}`;
  } catch {
    return '0';
  }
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

function readAgyTelemetrySession(convId) {
  if (!isSafeSessionId(convId)) return null;
  try {
    const baseDir =
      process.env.CLIMATES_CONFIG_DIR || path.join(os.homedir(), '.config', 'climates');
    const p = path.join(baseDir, 'telemetry', 'sessions', `${convId}.json`);
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

function classifyMainCliProcess(pid, commHint = '', argsOverride = null) {
  const comm = (commHint || '')
    .toLowerCase()
    .replace(/\.(exe|cmd|bat|ps1)$/i, '');
  if (comm === 'agy' || comm === 'antigravity') return 'antigravity';
  if (comm === 'claude') return 'claude';
  if (comm === 'codex') return 'codex';

  const args = Array.isArray(argsOverride) && argsOverride.length > 0 ? argsOverride : readCmdlineArgs(pid);
  if (args.length === 0) return null;

  for (let i = 0; i < Math.min(4, args.length); i++) {
    const token = String(args[i] || '').replace(/^['"]+|['"]+$/g, '');
    if (token.startsWith('-')) continue;
    const base = path
      .basename(token)
      .toLowerCase()
      .replace(/\.(exe|cmd|bat|ps1|js)$/i, '');
    if (base === 'agy' || base === 'antigravity') return 'antigravity';
    if (base === 'claude' || base.startsWith('claude-code')) return 'claude';
    if (base === 'codex') {
      if (args.includes('app-server')) return null;
      return 'codex';
    }
  }
  return null;
}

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

function findAgyConversationId(pid, { argsList = null, cwd = '' } = {}) {
  // 1. Linux fast /proc/<pid>/fd symlink check
  if (process.platform === 'linux' && pid) {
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
  }

  // 2. Explicit --conversation flag in process arguments (Linux, macOS, Windows)
  const args = Array.isArray(argsList) && argsList.length > 0 ? argsList : pid ? readCmdlineArgs(pid) : [];
  for (let i = 0; i < args.length; i++) {
    const a = String(args[i] || '');
    if ((a === '--conversation' || a === '--resume') && args[i + 1] && isSafeSessionId(args[i + 1])) {
      return args[i + 1];
    }
    const eq = a.match(/^--conversation=([0-9a-f-]{36})$/i);
    if (eq) return eq[1];
  }

  // 3. macOS lsof open lock/db fd check
  if (process.platform === 'darwin' && pid) {
    try {
      const out = execFileSync('lsof', ['-a', '-p', String(pid), '-Fn'], {
        encoding: 'utf8',
        timeout: 900,
      });
      const m = out.match(
        /antigravity-cli[\\/](?:presence|conversations)[\\/]([0-9a-f-]{36})\.(?:lock|db)/i
      );
      if (m) return m[1];
    } catch {
      // fallback below
    }
  }

  // 4. Cross-platform statusLine session telemetry match by CWD (works on Windows, macOS, Linux)
  if (cwd) {
    try {
      const baseDir =
        process.env.CLIMATES_CONFIG_DIR || path.join(os.homedir(), '.config', 'climates');
      const sessDir = path.join(baseDir, 'telemetry', 'sessions');
      if (fs.existsSync(sessDir)) {
        let bestId = null;
        let bestTs = 0;
        const normCwd = path.resolve(cwd).toLowerCase();
        for (const f of fs.readdirSync(sessDir)) {
          if (!f.endsWith('.json')) continue;
          const obj = JSON.parse(fs.readFileSync(path.join(sessDir, f), 'utf8'));
          if (
            obj &&
            obj.cwd &&
            path.resolve(obj.cwd).toLowerCase() === normCwd &&
            isSafeSessionId(obj.conversationId) &&
            (Number(obj.updatedAtMs) || 0) > bestTs
          ) {
            bestTs = Number(obj.updatedAtMs) || 0;
            bestId = obj.conversationId;
          }
        }
        if (bestId) return bestId;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function buildAgyResumeCommand(pid, convId) {
  const args = pid ? readCmdlineArgs(pid).slice(1) : [];
  const preserved = [];
  const SAFE_VALUE_FLAGS = new Set(['--model', '--mode', '--effort', '--agent']);
  const SAFE_BOOL_FLAGS = new Set([
    '--yolo',
    '--dangerously-skip-permissions',
    '--sandbox',
    '--no-sandbox',
    '--verbose',
  ]);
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

function parseAntigravityConversation(
  convId,
  {
    homeDir = os.homedir(),
    maxTailBytes = DEFAULT_TAIL_BYTES,
    maxFeedItems = DEFAULT_MAX_FEED_ITEMS,
    useCache = true,
  } = {}
) {
  const brainDir = path.join(homeDir, '.gemini', 'antigravity-cli', 'brain', convId);
  const logsDir = path.join(brainDir, '.system_generated', 'logs');
  const transcriptPath = path.join(logsDir, 'transcript.jsonl');
  const transcriptFullPath = path.join(logsDir, 'transcript_full.jsonl');

  let stCompact = null;
  let stFull = null;
  try {
    stCompact = fs.statSync(transcriptPath);
  } catch {
    // try full below
  }
  try {
    stFull = fs.statSync(transcriptFullPath);
  } catch {
    // optional
  }

  const primaryStat = stFull && stFull.size > 0 ? stFull : stCompact;
  if (!primaryStat) {
    const artifacts = discoverSessionArtifacts({
      cliBrand: 'antigravity',
      sessionId: convId,
    });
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
      feedTotalCount: 0,
      hasOlderHistory: false,
      artifacts,
    };
  }

  const brainSig = `${getDirMtimeSig(brainDir)}:${getDirMtimeSig(path.join(brainDir, '.user_uploaded'))}`;
  const sig = `${stCompact ? `${stCompact.mtimeMs}:${stCompact.size}` : '0'}|${
    stFull ? `${stFull.mtimeMs}:${stFull.size}` : '0'
  }|${brainSig}|${maxFeedItems}`;
  const cacheKey = `agy:${transcriptPath}:${maxFeedItems}`;

  if (useCache) {
    const cached = parsedFileCache.get(cacheKey);
    if (cached && cached.sig === sig) {
      return cached.parsed;
    }
  }

  const primaryPath = stFull && stFull.size > 0 ? transcriptFullPath : transcriptPath;
  const tail = readTailUtf8(primaryPath, maxTailBytes);
  const steps = [];
  let maxStepIndexSeen = -1;

  if (tail && tail.text) {
    for (const line of tail.text.split('\n')) {
      if (!line.trim().startsWith('{')) continue;
      try {
        const obj = JSON.parse(line);
        steps.push(obj);
        if (typeof obj.step_index === 'number' && obj.step_index > maxStepIndexSeen) {
          maxStepIndexSeen = obj.step_index;
        }
      } catch {
        // skip partial line
      }
    }
  }

  if (primaryPath === transcriptFullPath && stCompact && stCompact.mtimeMs > stFull.mtimeMs) {
    const compactTail = readTailUtf8(transcriptPath, 32768);
    if (compactTail && compactTail.text) {
      for (const line of compactTail.text.split('\n')) {
        if (!line.trim().startsWith('{')) continue;
        try {
          const obj = JSON.parse(line);
          if (typeof obj.step_index === 'number' && obj.step_index > maxStepIndexSeen) {
            steps.push(obj);
            maxStepIndexSeen = obj.step_index;
          }
        } catch {
          // ignore
        }
      }
    }
  }

  let lastUserPrompt = '';
  let lastModel = '';
  let latestContextTokens = 0;
  const feed = [];
  const referencedMedia = [];
  let lastFeedWithTools = null;
  let lastTurnInitiator = 'user';
  let turnScheduledTask = false;
  let prevStepType = '';

  for (const step of steps) {
    if (step.type === 'USER_INPUT' || step.source === 'USER_EXPLICIT') {
      lastTurnInitiator = 'user';
      turnScheduledTask = false;
    } else if (step.type === 'SYSTEM_MESSAGE' && prevStepType !== 'USER_INPUT') {
      lastTurnInitiator = 'system';
    }

    if (step.type === 'CHECKPOINT') {
      const cpText = typeof step.content === 'string' ? step.content.replace(/\r\n/g, '\n').trim() : '';
      if (cpText) {
        const inTok = (Number(step.input_tokens) || 0) + (Number(step.cache_read_tokens) || 0);
        const outTok = Number(step.output_tokens) || 0;
        const summaryMeta =
          inTok > 0 && outTok > 0
            ? `${formatCompactTokenCount(inTok)} → ${formatCompactTokenCount(outTok)} tok`
            : 'Context compacted';
        feed.push({
          kind: 'compaction',
          label: 'Context Compressed · Checkpoint',
          summaryMeta,
          text: cpText,
          ts: step.created_at || undefined,
        });
        lastFeedWithTools = null;
      }
    } else if (step.type === 'USER_INPUT' || step.source === 'USER_EXPLICIT') {
      const { text, contextSummary, attachments } = parseUserPromptRich(step.content, brainDir);
      if (contextSummary) {
        const prevItem = feed[feed.length - 1];
        if (!prevItem || prevItem.kind !== 'compaction') {
          feed.push({
            kind: 'compaction',
            label: 'Archived Conversation Summary',
            summaryMeta: 'Resumed context',
            text: contextSummary,
            ts: step.created_at || undefined,
          });
        }
      }
      if (attachments.length > 0) {
        referencedMedia.push(...attachments);
      }
      if (text || attachments.length > 0) {
        if (text) {
          lastUserPrompt = cleanMarkdownPreview(text).slice(0, 220);
        }
        feed.push({
          kind: 'user',
          label: 'You',
          text,
          attachments: attachments.length > 0 ? attachments : undefined,
          ts: step.created_at || undefined,
        });
        lastFeedWithTools = null;
      }
    } else if (step.type === 'PLANNER_RESPONSE') {
      if (step.model) lastModel = step.model;
      const stepTok =
        (Number(step.input_tokens) || 0) +
        (Number(step.cache_read_tokens) || 0) +
        (Number(step.output_tokens) || 0);
      if (stepTok > 0) latestContextTokens = stepTok;

      const rawText = typeof step.content === 'string' ? step.content.replace(/\r\n/g, '\n').trim() : '';
      const rawThinking =
        typeof step.thinking === 'string'
          ? step.thinking.trim().slice(0, 16000)
          : typeof step.thought === 'string'
            ? step.thought.trim().slice(0, 16000)
            : '';

      const tools = Array.isArray(step.tool_calls)
        ? step.tool_calls
            .map((t) => {
              const tName = t.name || (t.function && t.function.name) || 'tool';
              if (String(tName).toLowerCase() === 'schedule') {
                turnScheduledTask = true;
              }
              return normalizeStructuredToolCall(
                tName,
                t.args || (t.function && t.function.arguments) || {},
                brainDir
              );
            })
            .filter(Boolean)
        : [];

      const msgMedia = extractMarkdownMediaRefs(rawText, brainDir);
      for (const tool of tools) {
        if ((tool.isArtifact || tool.isImageRead) && tool.filePath) {
          const stFile = safeStatRegularFile(tool.filePath);
          if (stFile) {
            const k = classifyArtifactKindByExt(stFile.realPath) || 'markdown';
            const src = tool.isArtifact ? 'artifact' : 'referenced';
            msgMedia.push({
              kind: k,
              category: classifyDrawerCategory(k, src, stFile.realPath),
              source: src,
              name: path.basename(stFile.realPath),
              fileName: path.basename(stFile.realPath),
              path: stFile.realPath,
              size: stFile.size,
              mtimeMs: stFile.mtimeMs,
              summary: tool.isArtifact ? tool.summary || '' : '',
            });
          }
        }
      }

      if (msgMedia.length > 0) {
        referencedMedia.push(...msgMedia);
      }

      const hasQuestionTool = tools.some((t) => t.kind === 'question');

      if (hasQuestionTool) {
        lastFeedWithTools = pushOrMergeFeedItem(feed, {
          kind: 'question',
          brandShort: 'AGY',
          label: 'Antigravity · Question',
          text: rawText,
          thinking: rawThinking || undefined,
          tools,
          attachments: msgMedia.length > 0 ? msgMedia : undefined,
          ts: step.created_at || undefined,
        });
      } else if (rawText) {
        lastFeedWithTools = pushOrMergeFeedItem(feed, {
          kind: 'assistant',
          brandShort: 'AGY',
          label: 'Antigravity',
          text: rawText,
          thinking: rawThinking || undefined,
          tools: tools.length > 0 ? tools : undefined,
          attachments: msgMedia.length > 0 ? msgMedia : undefined,
          ts: step.created_at || undefined,
        });
      } else if (tools.length > 0) {
        const names = tools.map((t) => t.name);
        lastFeedWithTools = pushOrMergeFeedItem(feed, {
          kind: 'tool',
          brandShort: 'AGY',
          label: `AGY Tool · ${names.join(', ')}`,
          text: '',
          thinking: rawThinking || undefined,
          tools,
          attachments: msgMedia.length > 0 ? msgMedia : undefined,
          ts: step.created_at || undefined,
        });
      }
    } else if (step.type === 'GENERIC' && typeof step.content === 'string') {
      const cleaned = cleanGenericToolOutput(step.content);
      if (lastFeedWithTools && Array.isArray(lastFeedWithTools.tools)) {
        const qTool = [...lastFeedWithTools.tools]
          .reverse()
          .find((t) => t.kind === 'question' && !t.answered);
        if (qTool) {
          applyQuestionToolResponse(qTool, step.content);
        } else {
          // Attach tool execution output/error to the matching tool item rather than
          // emitting top-level red error banners during routine internal tool retries.
          const targetTool =
            [...lastFeedWithTools.tools]
              .reverse()
              .find((t) => t.kind === 'command' && !t.output) ||
            [...lastFeedWithTools.tools].reverse().find((t) => !t.output && t.kind !== 'steps');
          if (targetTool && cleaned.snippet) {
            targetTool.output = cleaned.snippet;
            targetTool.isError = Boolean(cleaned.isError || step.status === 'ERROR');
          }
        }
      }
    }
    prevStepType = step.type || '';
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

    if (lastStep.status === 'ERROR' && lastStep.type !== 'GENERIC') {
      phase = 'error';
      reason = 'AGY: Error';
    } else if (lastStep.status === 'CANCELED' || lastStep.status === 'CANCELLED') {
      phase = 'turn_done';
      reason = 'AGY: Interrupted — waiting for prompt';
    } else if (lastTools.includes('ask_question')) {
      phase = 'question';
      reason = 'AGY: Question waiting';
    } else if (lastStep.type === 'PLANNER_RESPONSE' && lastTools.length > 0) {
      phase = 'tool_running';
      reason = `AGY: ${lastTools[0]}`;
    } else if (
      lastStep.type === 'GENERIC' ||
      lastStep.type === 'USER_INPUT' ||
      lastStep.type === 'CHECKPOINT' ||
      lastStep.type === 'SYSTEM_MESSAGE'
    ) {
      phase = 'thinking';
      reason = lastTurnInitiator === 'system' ? 'AGY: Scheduled run...' : 'AGY: Thinking...';
    } else if (lastStep.type === 'PLANNER_RESPONSE' && lastTools.length === 0) {
      if (lastTurnInitiator === 'system') {
        phase = 'scheduled';
        reason = 'AGY: Scheduled standby';
      } else {
        phase = 'turn_done';
        reason = 'AGY: Waiting for prompt';
      }
    }
  }

  const recentFeed = feed.slice(-maxFeedItems);
  const lastFeed = recentFeed[recentFeed.length - 1];
  const lastFeedPlain = lastFeed
    ? cleanMarkdownPreview(
        lastFeed.text ||
          (Array.isArray(lastFeed.tools) && lastFeed.tools[0] && lastFeed.tools[0].summary) ||
          ''
      )
    : '';
  const previewLine = lastFeedPlain
    ? `${lastFeed.kind === 'user' ? 'You: ' : ''}${lastFeedPlain}`.slice(0, 110)
    : lastUserPrompt.slice(0, 110);

  const artifacts = discoverSessionArtifacts({
    cliBrand: 'antigravity',
    sessionId: convId,
    extraRefs: referencedMedia,
  });
  const mtimeMs = Math.max(stCompact ? stCompact.mtimeMs : 0, stFull ? stFull.mtimeMs : 0);

  const parsed = {
    cliBrand: 'antigravity',
    cliLabel: 'Antigravity',
    cliShort: 'AGY',
    sessionId: convId,
    modelName: lastModel,
    modelShort: formatShortModelLabel(lastModel),
    contextTokens: latestContextTokens,
    contextPct:
      latestContextTokens > 0
        ? Math.min(100, Math.round((latestContextTokens / 1048576) * 1000) / 10)
        : null,
    phase,
    reason,
    lastTurnInitiator,
    turnScheduledTask,
    stepCursor,
    mtimeMs,
    lastUserPrompt,
    previewLine,
    feed: recentFeed,
    feedTotalCount: feed.length,
    hasOlderHistory: Boolean((tail && tail.truncated) || feed.length > recentFeed.length),
    artifacts,
  };

  if (useCache) {
    parsedFileCache.set(cacheKey, { sig, parsed });
  }
  return parsed;
}

function analyzeAntigravitySession(pid, opts = {}) {
  const effectiveArgs =
    Array.isArray(opts.argsList) && opts.argsList.length > 0
      ? opts.argsList
      : pid
        ? readCmdlineArgs(pid)
        : [];
  const convId =
    opts.convIdOverride ||
    findAgyConversationId(pid, { argsList: effectiveArgs, cwd: opts.cwd || '' });
  const resumeCommand = buildAgyResumeCommand(pid, convId);
  const settingsInfo = readAgyDefaultModelSettingInfo(opts.homeDir || os.homedir());
  const defaultSettingModel = settingsInfo.model;
  const cliFlagOverride = extractCliArgsModelAndEffort(effectiveArgs);

  if (!convId) {
    const optNoConv = getOptimisticSessionModel([pid ? `pid:${pid}` : '']);
    const metaNoConv = parseModelMetadata(
      (optNoConv && optNoConv.displayName) || cliFlagOverride.model || defaultSettingModel,
      (optNoConv && optNoConv.effort) || cliFlagOverride.effort || ''
    );
    return {
      cliBrand: 'antigravity',
      cliLabel: 'Antigravity',
      cliShort: 'AGY',
      sessionId: '',
      modelId: metaNoConv.modelId,
      modelFamily: metaNoConv.familyId,
      modelName: metaNoConv.displayName,
      modelShort: metaNoConv.shortLabel,
      reasoningEffort: metaNoConv.effort,
      pendingInputCount: 0,
      phase: 'idle_start',
      reason: 'AGY: Ready',
      stepCursor: 0,
      mtimeMs: 0,
      lastUserPrompt: '',
      previewLine: 'Antigravity interactive session',
      feed: [],
      feedTotalCount: 0,
      hasOlderHistory: false,
      artifacts: [],
      resumeCommand,
    };
  }

  const parsed = parseAntigravityConversation(convId, opts);
  const liveSl = readAgyTelemetrySession(convId);
  const slUpdatedAtMs = (liveSl && Number(liveSl.updatedAtMs)) || 0;
  const sessionKeys = [convId, pid ? `pid:${pid}` : ''].filter(Boolean);

  // If the user switched `/model` or `/effort` directly inside this OS terminal window while idle,
  // `agy` updates `settings.json` immediately without invoking `statusLine` until the next turn.
  // Attribute the fresh `settings.json` model to this session when its PTY/window was just active!
  if (
    defaultSettingModel &&
    settingsInfo.mtimeMs > slUpdatedAtMs + 250 &&
    ((opts.ptsMtimeMs && Math.abs(opts.ptsMtimeMs - settingsInfo.mtimeMs) < 12000) ||
      (opts.isOsWindowFocused && Date.now() - settingsInfo.mtimeMs < 15000))
  ) {
    const inferredMeta = parseModelMetadata(defaultSettingModel);
    setOptimisticSessionModel(sessionKeys, inferredMeta, Math.round(settingsInfo.mtimeMs));
  }

  const optModel = getOptimisticSessionModel(sessionKeys, slUpdatedAtMs);
  const slModel = liveSl && liveSl.model && (liveSl.model.display_name || liveSl.model.id);
  const slEffort = (liveSl && liveSl.model && liveSl.model.effort) || '';
  const rawEffectiveModel =
    (optModel && (optModel.displayName || optModel.modelId)) ||
    slModel ||
    parsed.modelName ||
    cliFlagOverride.model ||
    defaultSettingModel;
  const rawEffectiveEffort =
    (optModel && optModel.effort) ||
    (rawEffectiveModel === slModel ? slEffort : cliFlagOverride.effort || '');
  const modelMeta = parseModelMetadata(rawEffectiveModel, rawEffectiveEffort);
  const contextWindowSize =
    (liveSl && liveSl.contextWindow && Number(liveSl.contextWindow.context_window_size)) ||
    1048576;
  const contextPct =
    liveSl && liveSl.contextWindow && typeof liveSl.contextWindow.used_percentage === 'number'
      ? Math.round(liveSl.contextWindow.used_percentage * 10) / 10
      : parsed.contextTokens > 0
        ? Math.min(100, Math.round((parsed.contextTokens / contextWindowSize) * 1000) / 10)
        : parsed.contextPct;

  const nowMs = Date.now();
  const activeTaskCount = (liveSl && Number(liveSl.taskCount)) || 0;
  const subagentRunningCount = (liveSl && Number(liveSl.subagentRunningCount)) || 0;
  const activeChildCount = Number(opts.activeChildCount) || 0;
  const slState = String((liveSl && liveSl.agentState) || '').toLowerCase();
  const toolConfirmPending = Boolean(liveSl && liveSl.toolConfirmationPending);

  let effectivePhase = parsed.phase;
  let effectiveReason = parsed.reason;

  if (
    liveSl &&
    (toolConfirmPending || slState === 'reviewing') &&
    slUpdatedAtMs >= (parsed.mtimeMs || 0) - 1000
  ) {
    effectivePhase = 'approval';
    effectiveReason =
      slState === 'reviewing' ? 'AGY: Review waiting' : 'AGY: Confirmation waiting';
  } else if (
    liveSl &&
    slState === 'error' &&
    slUpdatedAtMs >= (parsed.mtimeMs || 0) - 1000
  ) {
    effectivePhase = 'error';
    effectiveReason = 'AGY: Error';
  } else if (
    liveSl &&
    slState === 'idle' &&
    slUpdatedAtMs >= (parsed.mtimeMs || 0) - 400
  ) {
    // Authoritative idle from statusLine clears stale transcript-inferred thinking/tool_running
    // (e.g. after /compact CHECKPOINT, Esc/Ctrl+C turn cancel, or completed step without text).
    if (effectivePhase === 'thinking' || effectivePhase === 'tool_running') {
      if (
        parsed.lastTurnInitiator === 'system' ||
        (parsed.turnScheduledTask && activeTaskCount > 0)
      ) {
        effectivePhase = 'scheduled';
        effectiveReason =
          activeTaskCount > 0
            ? `AGY: Scheduled (${activeTaskCount} active)`
            : 'AGY: Scheduled standby';
      } else if (parsed.stepCursor > 0) {
        effectivePhase = 'turn_done';
        effectiveReason = 'AGY: Waiting for prompt';
      } else {
        effectivePhase = 'idle_start';
        effectiveReason = 'AGY: Ready';
      }
    }
  } else if (
    liveSl &&
    (slState === 'working' || slState === 'tool_use') &&
    slUpdatedAtMs >= (parsed.mtimeMs || 0) &&
    nowMs - Math.max(slUpdatedAtMs, parsed.mtimeMs || 0) < 180000 &&
    effectivePhase !== 'question' &&
    effectivePhase !== 'approval' &&
    effectivePhase !== 'tool_running'
  ) {
    if (slState === 'tool_use') {
      effectivePhase = 'tool_running';
      effectiveReason = 'AGY: Running tool...';
    } else {
      effectivePhase = 'thinking';
      effectiveReason =
        parsed.lastTurnInitiator === 'system' ? 'AGY: Scheduled run...' : 'AGY: Thinking...';
    }
  }

  // Staleness safeguard: never stay stuck in thinking/tool_running when quiet with zero child/subagent work
  if (
    (effectivePhase === 'thinking' || effectivePhase === 'tool_running') &&
    activeChildCount === 0 &&
    subagentRunningCount === 0 &&
    activeTaskCount === 0
  ) {
    const latestActivityMs = Math.max(slUpdatedAtMs, parsed.mtimeMs || 0);
    const staleLimitMs = liveSl ? 180000 : 90000;
    if (latestActivityMs > 0 && nowMs - latestActivityMs > staleLimitMs) {
      effectivePhase = parsed.stepCursor > 0 ? 'turn_done' : 'idle_start';
      effectiveReason = parsed.stepCursor > 0 ? 'AGY: Waiting for prompt' : 'AGY: Ready';
    }
  }

  if (
    (effectivePhase === 'turn_done' || effectivePhase === 'scheduled') &&
    (parsed.lastTurnInitiator === 'system' || (parsed.turnScheduledTask && activeTaskCount > 0))
  ) {
    effectivePhase = 'scheduled';
    effectiveReason =
      activeTaskCount > 0 ? `AGY: Scheduled (${activeTaskCount} active)` : 'AGY: Scheduled standby';
  }

  return {
    ...parsed,
    phase: effectivePhase,
    reason: effectiveReason,
    modelId: modelMeta.modelId,
    modelFamily: modelMeta.familyId,
    modelName: modelMeta.displayName || rawEffectiveModel,
    modelShort: modelMeta.shortLabel || formatShortModelLabel(rawEffectiveModel),
    reasoningEffort: modelMeta.effort,
    cycleMode: (liveSl && liveSl.cycleMode) || '',
    pendingInputCount: (liveSl && Number(liveSl.pendingInputCount)) || 0,
    contextPct,
    resumeCommand,
  };
}

// ============================================================================
// 2. CLAUDE CODE (claude) SESSION & TRANSCRIPT ANALYZER
// ============================================================================

function findClaudeTranscriptFile(pid, cwd) {
  const args = pid ? readCmdlineArgs(pid) : [];
  let explicitSessionId = '';
  for (let i = 0; i < args.length; i++) {
    if ((args[i] === '-r' || args[i] === '--resume' || args[i] === '--session-id') && args[i + 1]) {
      if (/^[0-9a-f-]{36}$/i.test(args[i + 1])) {
        explicitSessionId = args[i + 1];
      }
    }
  }

  if (pid) {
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
  }

  if (!cwd) return null;
  const encodedDir = cwd.replace(/[^a-zA-Z0-9]/g, '-');
  const projDir = path.join(os.homedir(), '.claude', 'projects', encodedDir);
  if (!fs.existsSync(projDir)) return null;

  if (explicitSessionId) {
    const candidate = path.join(projDir, `${explicitSessionId}.jsonl`);
    if (fs.existsSync(candidate)) return candidate;
  }

  const procStartMs = pid ? readProcStartTimeMs(pid) : 0;
  let bestFile = null;
  let bestMtime = 0;

  try {
    for (const f of fs.readdirSync(projDir)) {
      if (!f.endsWith('.jsonl')) continue;
      const full = path.join(projDir, f);
      const st = fs.statSync(full);
      if (
        procStartMs &&
        st.mtimeMs < procStartMs - 120000 &&
        !args.includes('-c') &&
        !args.includes('--continue')
      ) {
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
  const args = pid ? readCmdlineArgs(pid).slice(1) : [];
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
      .join('\n\n');
  }
  return '';
}

function extractClaudeThinkingContent(content) {
  if (!Array.isArray(content)) return '';
  return content
    .filter((b) => b && b.type === 'thinking' && b.thinking)
    .map((b) => b.thinking)
    .join('\n\n')
    .slice(0, 16000);
}

function extractClaudeInlineImages(sessionId, content) {
  if (!Array.isArray(content) || !isSafeSessionId(sessionId)) return [];
  const out = [];
  content.forEach((b, idx) => {
    if (
      b &&
      b.type === 'image' &&
      b.source &&
      b.source.type === 'base64' &&
      typeof b.source.data === 'string'
    ) {
      const mat = materializeInlineBase64Image(
        sessionId,
        b.source.media_type || 'image/png',
        b.source.data,
        idx
      );
      if (mat) out.push(mat);
    }
  });
  return out;
}

function analyzeClaudeSession(pid, cwd, activeChildCount = 0, opts = {}) {
  const args = pid ? readCmdlineArgs(pid) : [];
  const skipPermsFlag = args.includes('--dangerously-skip-permissions');
  const filePath = opts.filePathOverride || findClaudeTranscriptFile(pid, cwd);
  const maxTailBytes = opts.maxTailBytes || DEFAULT_TAIL_BYTES;
  const maxFeedItems = opts.maxFeedItems || DEFAULT_MAX_FEED_ITEMS;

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
      feedTotalCount: 0,
      hasOlderHistory: false,
      artifacts: [],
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

  const uploadsSig = getDirMtimeSig(path.join(os.homedir(), '.claude', 'uploads', sessionId));
  const sig = `${st.mtimeMs}:${st.size}:${uploadsSig}:${maxFeedItems}`;
  const cacheKey = `claude:${filePath}:${maxFeedItems}`;
  let baseParsed = null;
  const cached = opts.useCache !== false ? parsedFileCache.get(cacheKey) : null;
  if (cached && cached.sig === sig) {
    baseParsed = cached.parsed;
  } else {
    const tail = readTailUtf8(filePath, maxTailBytes);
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
    let lastConvEvent = null;
    let pendingCompactMeta = null;
    const feed = [];
    const referencedMedia = [];

    records.forEach((rec, idx) => {
      if (rec.type === 'permission-mode' && rec.permissionMode) {
        permissionMode = rec.permissionMode;
      } else if ((rec.type === 'ai-title' && rec.aiTitle) || (rec.type === 'custom-title' && rec.customTitle)) {
        aiTitle = rec.customTitle || rec.aiTitle || aiTitle;
      } else if (rec.type === 'system' && rec.subtype === 'compact_boundary') {
        pendingCompactMeta = rec.compactMetadata || {};
      } else if (rec.type === 'system' && rec.subtype === 'away_summary' && rec.content) {
        feed.push({
          kind: 'compaction',
          label: 'Claude Session Recap',
          summaryMeta: 'Away summary',
          text: String(rec.content).trim(),
          ts: rec.timestamp || undefined,
        });
      } else if (rec.type === 'summary' && rec.summary) {
        feed.push({
          kind: 'compaction',
          label: 'Claude Archived Summary',
          summaryMeta: 'Summary',
          text: String(rec.summary).trim(),
        });
      } else if (rec.type === 'user' && rec.message) {
        const content = rec.message.content;
        const isToolResult =
          Array.isArray(content) && content.some((b) => b && b.type === 'tool_result');
        if (isToolResult) {
          for (const b of content) {
            if (b && b.type === 'tool_result' && b.content) {
              const resTxt = extractClaudeTextContent(b.content);
              if (resTxt) {
                for (let fi = feed.length - 1; fi >= Math.max(0, feed.length - 4); fi--) {
                  const fTools = feed[fi] && feed[fi].tools;
                  if (!Array.isArray(fTools)) continue;
                  const qt = fTools.find((t) => t.kind === 'question' && !t.answered);
                  if (qt) {
                    applyQuestionToolResponse(qt, resTxt);
                    break;
                  }
                }
              }
            }
          }
          const toolInterrupted = Boolean(
            (rec.toolUseResult && rec.toolUseResult.interrupted === true) ||
              content.some(
                (b) =>
                  b &&
                  b.type === 'tool_result' &&
                  /^\[Request interrupted by user\b/i.test(extractClaudeTextContent(b.content).trim())
              )
          );
          lastConvEvent = { kind: toolInterrupted ? 'interrupted' : 'tool_result', idx };
        } else if (rec.isCompactSummary) {
          const sumText = extractClaudeTextContent(content).replace(/\r\n/g, '\n').trim();
          let metaBadge = 'Compacted context';
          if (pendingCompactMeta && pendingCompactMeta.preTokens && pendingCompactMeta.postTokens) {
            metaBadge = `${formatCompactTokenCount(
              pendingCompactMeta.preTokens
            )} → ${formatCompactTokenCount(pendingCompactMeta.postTokens)} tok${
              pendingCompactMeta.trigger ? ` (${pendingCompactMeta.trigger})` : ''
            }`;
          }
          pendingCompactMeta = null;
          if (sumText) {
            feed.push({
              kind: 'compaction',
              label: 'Claude Context Compacted',
              summaryMeta: metaBadge,
              text: sumText,
              ts: rec.timestamp || undefined,
            });
          }
        } else if (!rec.isMeta) {
          if (pendingCompactMeta) {
            const metaBadge =
              pendingCompactMeta.preTokens && pendingCompactMeta.postTokens
                ? `${formatCompactTokenCount(
                    pendingCompactMeta.preTokens
                  )} → ${formatCompactTokenCount(pendingCompactMeta.postTokens)} tok`
                : 'Auto-compacted';
            feed.push({
              kind: 'compaction',
              label: 'Claude Context Compacted',
              summaryMeta: metaBadge,
              text: 'Earlier conversation history was compacted to free context window space.',
            });
            pendingCompactMeta = null;
          }
          const inlineImgs = extractClaudeInlineImages(sessionId, content);
          const { text, contextSummary, attachments } = parseUserPromptRich(
            extractClaudeTextContent(content),
            cwd || ''
          );
          if (contextSummary) {
            feed.push({
              kind: 'compaction',
              label: 'Archived Conversation Summary',
              summaryMeta: 'Resumed context',
              text: contextSummary,
            });
          }
          const allAtts = [...inlineImgs, ...attachments];
          if (allAtts.length > 0) referencedMedia.push(...allAtts);
          const isUserInterruptMsg = Boolean(
            rec.interruptedMessageId ||
              /^\[Request interrupted by user\b/i.test(String(text || '').trim())
          );
          if (text || allAtts.length > 0) {
            if (text && !isUserInterruptMsg) {
              lastUserPrompt = cleanMarkdownPreview(text).slice(0, 220);
            }
            feed.push({
              kind: 'user',
              label: isUserInterruptMsg ? 'System · Interrupted' : 'You',
              text,
              attachments: allAtts.length > 0 ? allAtts : undefined,
              ts: rec.timestamp || undefined,
            });
            lastConvEvent = { kind: isUserInterruptMsg ? 'interrupted' : 'user_prompt', idx };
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
        const rawText = extractClaudeTextContent(content).replace(/\r\n/g, '\n').trim();
        const rawThinking = extractClaudeThinkingContent(content);
        const tools = toolBlocks.map((b) =>
          normalizeStructuredToolCall(b.name || 'tool', b.input || {}, cwd || '')
        );

        const msgMedia = extractMarkdownMediaRefs(rawText, cwd || '');
        for (const t of tools) {
          if (
            t.filePath &&
            (t.isArtifact ||
              t.isImageRead ||
              t.filePath.includes('/.claude/plans/') ||
              classifyArtifactKindByExt(t.filePath) === 'image' ||
              (t.kind === 'file_write' && classifyArtifactKindByExt(t.filePath) === 'markdown'))
          ) {
            const stF = safeStatRegularFile(t.filePath);
            if (stF) {
              const k = classifyArtifactKindByExt(stF.realPath) || 'markdown';
              const src = t.filePath.includes('/.claude/plans/') || t.isArtifact ? 'artifact' : 'tool';
              msgMedia.push({
                kind: k,
                category: classifyDrawerCategory(k, src, stF.realPath),
                source: src,
                name: path.basename(stF.realPath),
                fileName: path.basename(stF.realPath),
                path: stF.realPath,
                size: stF.size,
                mtimeMs: stF.mtimeMs,
                summary: t.summary || '',
              });
            }
          }
        }
        if (msgMedia.length > 0) referencedMedia.push(...msgMedia);

        const hasQuestion = tools.some((t) => t.kind === 'question');

        if (rec.message.stop_reason === 'tool_use' || tools.length > 0) {
          const names = tools.map((t) => t.name);
          if (hasQuestion) {
            pushOrMergeFeedItem(feed, {
              kind: 'question',
              brandShort: 'Claude',
              label: 'Claude Code · Question',
              text: rawText,
              thinking: rawThinking || undefined,
              tools,
              attachments: msgMedia.length > 0 ? msgMedia : undefined,
            });
          } else if (rawText) {
            pushOrMergeFeedItem(feed, {
              kind: 'assistant',
              brandShort: 'Claude',
              label: 'Claude Code',
              text: rawText,
              thinking: rawThinking || undefined,
              tools,
              attachments: msgMedia.length > 0 ? msgMedia : undefined,
            });
          } else {
            pushOrMergeFeedItem(feed, {
              kind: 'tool',
              brandShort: 'Claude',
              label: `Claude Tool · ${names.join(', ')}`,
              text: '',
              thinking: rawThinking || undefined,
              tools,
              attachments: msgMedia.length > 0 ? msgMedia : undefined,
            });
          }
          lastConvEvent = { kind: 'tool_use', toolName: names[0] || 'tool', idx };
        } else {
          if (rawText) {
            pushOrMergeFeedItem(feed, {
              kind: 'assistant',
              brandShort: 'Claude',
              label: 'Claude Code',
              text: rawText,
              thinking: rawThinking || undefined,
              attachments: msgMedia.length > 0 ? msgMedia : undefined,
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

    const recentFeed = feed.slice(-maxFeedItems);
    const lastFeed = recentFeed[recentFeed.length - 1];
    const lastPlain = lastFeed
      ? cleanMarkdownPreview(
          lastFeed.text ||
            (Array.isArray(lastFeed.tools) && lastFeed.tools[0] && lastFeed.tools[0].summary) ||
            ''
        )
      : '';
    const previewLine = lastPlain
      ? `${lastFeed.kind === 'user' ? 'You: ' : ''}${lastPlain}`.slice(0, 110)
      : aiTitle || lastUserPrompt.slice(0, 110);

    const artifacts = discoverSessionArtifacts({
      cliBrand: 'claude',
      sessionId,
      extraRefs: referencedMedia,
    });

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
      feedTotalCount: feed.length,
      hasOlderHistory: Boolean((tail && tail.truncated) || feed.length > recentFeed.length),
      artifacts,
    };
    if (opts.useCache !== false) {
      parsedFileCache.set(cacheKey, { sig, parsed: baseParsed });
    }
  }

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
  } else if (ev.kind === 'interrupted') {
    phase = 'turn_done';
    reason = 'Claude: Interrupted — waiting for prompt';
  } else if (ev.kind === 'tool_use') {
    const tName = ev.toolName || 'tool';
    if (/AskUserQuestion|ExitPlanMode|exit_plan_mode/i.test(tName)) {
      phase = 'question';
      reason = /plan/i.test(tName) ? 'Claude: Approve plan?' : 'Claude: Question waiting';
    } else if (!bypassPerms && activeChildCount === 0 && quietMs >= 2200) {
      phase = 'approval';
      reason = `Claude: Approve ${tName}?`;
    } else {
      phase = 'tool_running';
      reason = `Claude: ${tName}`;
    }
  } else if (ev.kind === 'user_prompt' || ev.kind === 'tool_result' || ev.kind === 'streaming') {
    if (quietMs > 180000 && activeChildCount === 0) {
      phase = 'turn_done';
      reason = 'Claude: Waiting for prompt';
    } else {
      phase = 'thinking';
      reason = 'Claude: Thinking...';
    }
  }

  const claudeOpt = getOptimisticSessionModel(
    [baseParsed.sessionId, pid ? `pid:${pid}` : ''],
    baseParsed.mtimeMs || 0
  );
  const rawClaudeModel =
    (claudeOpt && (claudeOpt.displayName || claudeOpt.modelId)) || baseParsed.modelName || '';
  const claudeMeta = parseModelMetadata(rawClaudeModel, (claudeOpt && claudeOpt.effort) || '');

  return {
    cliBrand: 'claude',
    cliLabel: 'Claude Code',
    cliShort: 'CLAUDE',
    sessionId: baseParsed.sessionId,
    sessionTitle: baseParsed.sessionTitle,
    modelId: claudeMeta.modelId,
    modelFamily: claudeMeta.familyId,
    modelName: claudeMeta.displayName || rawClaudeModel,
    modelShort: claudeMeta.shortLabel || baseParsed.modelShort || '',
    reasoningEffort: claudeMeta.effort,
    contextTokens: baseParsed.contextTokens || 0,
    contextPct: baseParsed.contextPct,
    phase,
    reason,
    stepCursor: baseParsed.stepCursor,
    mtimeMs: baseParsed.mtimeMs,
    lastUserPrompt: baseParsed.lastUserPrompt,
    previewLine: baseParsed.previewLine,
    feed: baseParsed.feed,
    feedTotalCount: baseParsed.feedTotalCount || baseParsed.feed.length,
    hasOlderHistory: Boolean(baseParsed.hasOlderHistory),
    artifacts: baseParsed.artifacts || [],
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
  if (pid) {
    try {
      for (const fd of fs.readdirSync(`/proc/${pid}/fd`)) {
        try {
          const target = fs.readlinkSync(`/proc/${pid}/fd/${fd}`);
          if (
            (target.includes('/.codex/sessions/') || target.includes('/.codex/archived_sessions/')) &&
            target.endsWith('.jsonl')
          ) {
            return target;
          }
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }

  const sessionsRoot = path.join(os.homedir(), '.codex', 'sessions');
  const archivedRoot = path.join(os.homedir(), '.codex', 'archived_sessions');
  if (!fs.existsSync(sessionsRoot) && !fs.existsSync(archivedRoot)) return null;

  const procStartMs = pid ? readProcStartTimeMs(pid) : 0;
  const candidateFiles = [];

  try {
    if (fs.existsSync(sessionsRoot)) {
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
    }
    if (candidateFiles.length < 25 && fs.existsSync(archivedRoot)) {
      for (const f of fs.readdirSync(archivedRoot).sort().reverse().slice(0, 10)) {
        if (!f.endsWith('.jsonl')) continue;
        const full = path.join(archivedRoot, f);
        const st = fs.statSync(full);
        candidateFiles.push({ full, mtimeMs: st.mtimeMs });
      }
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
      .filter(
        (c) =>
          c &&
          (c.type === 'output_text' || c.type === 'input_text' || c.type === 'text') &&
          c.text
      )
      .map((c) => c.text)
      .join('\n\n');
  }
  return '';
}

function extractCodexCompactionText(payload) {
  if (!payload || typeof payload !== 'object') return '';
  if (typeof payload.message === 'string' && payload.message.trim()) {
    return payload.message.trim();
  }
  if (Array.isArray(payload.replacement_history)) {
    const parts = [];
    for (const item of payload.replacement_history) {
      if (item && item.content) {
        const txt = extractCodexMessageText(item.content).trim();
        if (txt) {
          const role = item.role === 'user' ? '**User Request:** ' : '**Summary:** ';
          parts.push(`${role}${txt}`);
        }
      }
    }
    if (parts.length > 0) return parts.join('\n\n');
  }
  return '';
}

function analyzeCodexSession(pid, cwd, activeChildCount = 0, opts = {}) {
  const args = pid ? readCmdlineArgs(pid) : [];
  const autoApprove =
    args.includes('--full-auto') ||
    args.includes('--dangerously-bypass-approvals-and-sandbox') ||
    args.includes('--yolo') ||
    (args.includes('-a') && args[args.indexOf('-a') + 1] === 'never') ||
    (args.includes('--ask-for-approval') &&
      args[args.indexOf('--ask-for-approval') + 1] === 'never');

  const filePath = opts.filePathOverride || findCodexRolloutFile(pid, cwd);
  const maxTailBytes = opts.maxTailBytes || DEFAULT_TAIL_BYTES;
  const maxFeedItems = opts.maxFeedItems || DEFAULT_MAX_FEED_ITEMS;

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
      feedTotalCount: 0,
      hasOlderHistory: false,
      artifacts: [],
      resumeCommand: 'codex resume --last',
    };
  }

  const meta = getCodexRolloutMeta(filePath) || {};
  const rawSessionId = meta.sessionId || '';
  const sessionId = isSafeSessionId(rawSessionId) ? rawSessionId : '';
  const resumeCommand = sessionId
    ? `codex resume ${shellQuote(sessionId)}`
    : 'codex resume --last';
  const isArchivedFile = filePath.includes('/.codex/archived_sessions/');

  let st;
  try {
    st = fs.statSync(filePath);
  } catch {
    return null;
  }

  const genImgSig = sessionId
    ? getDirMtimeSig(path.join(os.homedir(), '.codex', 'generated_images', sessionId))
    : '0';
  const sig = `${st.mtimeMs}:${st.size}:${genImgSig}:${maxFeedItems}`;
  const cacheKey = `codex:${filePath}:${maxFeedItems}`;
  let baseParsed = null;
  const cached = opts.useCache !== false ? parsedFileCache.get(cacheKey) : null;
  if (cached && cached.sig === sig) {
    baseParsed = cached.parsed;
  } else {
    const tail = readTailUtf8(filePath, maxTailBytes);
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
    const pendingCalls = new Map();
    let latestState = { kind: 'idle' };
    let lastOrdinal = records.length;
    let pendingReasoning = '';
    const feed = [];
    const referencedMedia = [];

    if (isArchivedFile) {
      feed.push({
        kind: 'compaction',
        label: 'Codex Archived Session',
        summaryMeta: 'Archived rollout',
        text: `Loaded from archived Codex session \`${path.basename(filePath)}\`.`,
      });
    }

    for (const rec of records) {
      if (typeof rec.ordinal === 'number') lastOrdinal = rec.ordinal;
      const p = rec.payload || {};

      if (rec.type === 'compacted') {
        const compText = extractCodexCompactionText(p);
        feed.push({
          kind: 'compaction',
          label: 'Codex Context Compacted',
          summaryMeta: 'Compacted history',
          text: compText || 'Earlier conversation context was compacted by Codex.',
          ts: rec.timestamp || undefined,
        });
      } else if (rec.type === 'event_msg') {
        if (p.type === 'context_compacted') {
          const prev = feed[feed.length - 1];
          if (!prev || prev.kind !== 'compaction') {
            feed.push({
              kind: 'compaction',
              label: 'Codex Context Compacted',
              summaryMeta: 'Auto-compacted',
              text: 'Earlier conversation context was compacted by Codex.',
              ts: rec.timestamp || undefined,
            });
          }
        } else if (p.type === 'patch_apply_end' && typeof p.stdout === 'string') {
          // Capture markdown/doc/image files created or updated by Codex patches
          const fileRe = /^[AM]\s+(\/[^\n\r]+)$/gm;
          let fm;
          while ((fm = fileRe.exec(p.stdout)) !== null) {
            const patchedPath = fm[1].trim();
            const k = classifyArtifactKindByExt(patchedPath);
            if (k === 'markdown' || k === 'image' || k === 'pdf') {
              const stP = safeStatRegularFile(patchedPath);
              if (stP) {
                referencedMedia.push({
                  kind: k,
                  category: classifyDrawerCategory(k, 'tool', stP.realPath),
                  source: 'tool',
                  name: path.basename(stP.realPath),
                  fileName: path.basename(stP.realPath),
                  path: stP.realPath,
                  size: stP.size,
                  mtimeMs: stP.mtimeMs,
                  summary: 'Updated via Codex patch',
                });
              }
            }
          }
        } else if (p.type === 'task_started') {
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
          const { text, contextSummary, attachments } = parseUserPromptRich(
            extractCodexMessageText(p.content),
            cwd || meta.cwd || ''
          );
          if (contextSummary) {
            feed.push({
              kind: 'compaction',
              label: 'Archived Conversation Summary',
              summaryMeta: 'Resumed context',
              text: contextSummary,
            });
          }
          if (attachments.length > 0) referencedMedia.push(...attachments);
          if (text || attachments.length > 0) {
            if (text) lastUserPrompt = cleanMarkdownPreview(text).slice(0, 220);
            feed.push({
              kind: 'user',
              label: 'You',
              text,
              attachments: attachments.length > 0 ? attachments : undefined,
            });
            pendingReasoning = '';
            latestState = { kind: 'thinking' };
          }
        } else if (p.type === 'reasoning') {
          if (Array.isArray(p.summary)) {
            const sumTxt = p.summary
              .map((s) => (typeof s === 'string' ? s : s && s.text ? s.text : ''))
              .filter(Boolean)
              .join('\n');
            if (sumTxt) {
              pendingReasoning = pendingReasoning
                ? `${pendingReasoning}\n\n${sumTxt}`.slice(0, 16000)
                : sumTxt.slice(0, 16000);
            }
          }
          latestState = { kind: 'reasoning' };
        } else if (p.type === 'function_call' || p.type === 'custom_tool_call') {
          const toolName = p.name || 'tool';
          if (p.call_id) pendingCalls.set(p.call_id, toolName);
          const toolDesc = normalizeStructuredToolCall(
            toolName,
            p.arguments || p.input || {},
            cwd || meta.cwd || ''
          );
          if ((toolDesc.isArtifact || toolDesc.isImageRead) && toolDesc.filePath) {
            const stT = safeStatRegularFile(toolDesc.filePath);
            if (stT) {
              const k = classifyArtifactKindByExt(stT.realPath) || 'markdown';
              referencedMedia.push({
                kind: k,
                category: classifyDrawerCategory(k, 'tool', stT.realPath),
                source: 'tool',
                name: path.basename(stT.realPath),
                fileName: path.basename(stT.realPath),
                path: stT.realPath,
                size: stT.size,
                mtimeMs: stT.mtimeMs,
              });
            }
          }
          pushOrMergeFeedItem(feed, {
            kind: toolDesc.kind === 'question' ? 'question' : 'tool',
            brandShort: 'Codex',
            label: `Codex Tool · ${toolName}`,
            text: '',
            thinking: pendingReasoning || undefined,
            tools: [toolDesc],
          });
          pendingReasoning = '';
          latestState = { kind: 'tool_call', toolName };
        } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
          if (p.output) {
            for (let fi = feed.length - 1; fi >= Math.max(0, feed.length - 4); fi--) {
              const fTools = feed[fi] && feed[fi].tools;
              if (!Array.isArray(fTools)) continue;
              const qt = fTools.find((t) => t.kind === 'question' && !t.answered);
              if (qt) {
                applyQuestionToolResponse(
                  qt,
                  typeof p.output === 'string' ? p.output : JSON.stringify(p.output)
                );
                break;
              }
            }
          }
          if (p.call_id) pendingCalls.delete(p.call_id);
          if (pendingCalls.size === 0) {
            latestState = { kind: 'thinking' };
          }
        } else if (p.type === 'message' && p.role === 'assistant') {
          const rawText = extractCodexMessageText(p.content).replace(/\r\n/g, '\n').trim();
          const msgMedia = extractMarkdownMediaRefs(rawText, cwd || meta.cwd || '');
          if (msgMedia.length > 0) referencedMedia.push(...msgMedia);
          if (rawText) {
            pushOrMergeFeedItem(feed, {
              kind: 'assistant',
              brandShort: 'Codex',
              label: p.phase === 'commentary' ? 'Codex (update)' : 'Codex',
              text: rawText,
              thinking: pendingReasoning || undefined,
              attachments: msgMedia.length > 0 ? msgMedia : undefined,
            });
            pendingReasoning = '';
          }
          if (p.phase === 'final_answer') {
            pendingCalls.clear();
            latestState = { kind: 'turn_done' };
          }
        } else if (p.type === 'agent_message' && p.message) {
          const rawText = String(p.message).replace(/\r\n/g, '\n').trim();
          const msgMedia = extractMarkdownMediaRefs(rawText, cwd || meta.cwd || '');
          if (msgMedia.length > 0) referencedMedia.push(...msgMedia);
          if (rawText) {
            pushOrMergeFeedItem(feed, {
              kind: 'assistant',
              brandShort: 'Codex',
              label: 'Codex',
              text: rawText,
              thinking: pendingReasoning || undefined,
              attachments: msgMedia.length > 0 ? msgMedia : undefined,
            });
            pendingReasoning = '';
          }
        }
      }
    }

    const recentFeed = feed.slice(-maxFeedItems);
    const lastFeed = recentFeed[recentFeed.length - 1];
    const lastPlain = lastFeed
      ? cleanMarkdownPreview(
          lastFeed.text ||
            (Array.isArray(lastFeed.tools) && lastFeed.tools[0] && lastFeed.tools[0].summary) ||
            ''
        )
      : '';
    const previewLine = lastPlain
      ? `${lastFeed.kind === 'user' ? 'You: ' : ''}${lastPlain}`.slice(0, 110)
      : lastUserPrompt.slice(0, 110);

    const artifacts = discoverSessionArtifacts({
      cliBrand: 'codex',
      sessionId,
      extraRefs: referencedMedia,
    });

    baseParsed = {
      sessionId,
      latestState,
      pendingTool: pendingCalls.size > 0 ? Array.from(pendingCalls.values()).pop() : '',
      stepCursor: lastOrdinal || Math.round(st.size / 8),
      mtimeMs: st.mtimeMs,
      lastUserPrompt,
      previewLine,
      feed: recentFeed,
      feedTotalCount: feed.length,
      hasOlderHistory: Boolean((tail && tail.truncated) || feed.length > recentFeed.length),
      artifacts,
    };
    if (opts.useCache !== false) {
      parsedFileCache.set(cacheKey, { sig, parsed: baseParsed });
    }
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

  const codexOpt = getOptimisticSessionModel(
    [baseParsed.sessionId, pid ? `pid:${pid}` : ''],
    baseParsed.mtimeMs || 0
  );
  const rawCodexModel = (codexOpt && (codexOpt.displayName || codexOpt.modelId)) || '';
  const codexMeta = parseModelMetadata(rawCodexModel, (codexOpt && codexOpt.effort) || '');

  return {
    cliBrand: 'codex',
    cliLabel: 'Codex',
    cliShort: 'CODEX',
    sessionId: baseParsed.sessionId,
    modelId: codexMeta.modelId,
    modelFamily: codexMeta.familyId,
    modelName: codexMeta.displayName || rawCodexModel,
    modelShort: codexMeta.shortLabel || '',
    reasoningEffort: codexMeta.effort,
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
    feedTotalCount: baseParsed.feedTotalCount || baseParsed.feed.length,
    hasOlderHistory: Boolean(baseParsed.hasOlderHistory),
    artifacts: baseParsed.artifacts || [],
    resumeCommand,
  };
}

// ============================================================================
// 4. FULL ON-DEMAND TRANSCRIPT & STRICT PATH ALLOWLIST VALIDATOR
// ============================================================================

function readFullSessionTranscript(summary) {
  if (!summary || typeof summary !== 'object') return null;
  const brand = summary.cliBrand;
  const pid = Number(summary.cliPid) || 0;
  const cwd = summary.cwd || '';

  if (brand === 'antigravity' && isSafeSessionId(summary.sessionId)) {
    return parseAntigravityConversation(summary.sessionId, {
      maxTailBytes: FULL_HISTORY_MAX_BYTES,
      maxFeedItems: FULL_MAX_FEED_ITEMS,
      useCache: false,
    });
  }
  if (brand === 'claude') {
    return analyzeClaudeSession(pid, cwd, 0, {
      maxTailBytes: FULL_HISTORY_MAX_BYTES,
      maxFeedItems: FULL_MAX_FEED_ITEMS,
      useCache: false,
    });
  }
  if (brand === 'codex') {
    return analyzeCodexSession(pid, cwd, 0, {
      maxTailBytes: FULL_HISTORY_MAX_BYTES,
      maxFeedItems: FULL_MAX_FEED_ITEMS,
      useCache: false,
    });
  }
  return null;
}

const VALID_BMP_DIB_SIZES = new Set([12, 40, 52, 56, 108, 124]);

let pngCrcTable = null;
function computePngCrc32(buf) {
  if (!pngCrcTable) {
    pngCrcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      pngCrcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = pngCrcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(tagAscii, dataBuf) {
  const tag = Buffer.from(tagAscii, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(dataBuf.length, 0);
  const crcInput = Buffer.concat([tag, dataBuf]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(computePngCrc32(crcInput), 0);
  return Buffer.concat([len, crcInput, crc]);
}

/**
 * Sniff actual binary magic bytes so pasted/uploaded screenshots (including XRDP `image/bmp`
 * or extensionless mobile blobs) never get saved with a mismatched file extension.
 */
function sniffBufferMediaFormat(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 8) return null;
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: '.png', mimeType: 'image/png', kind: 'image' };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: '.jpg', mimeType: 'image/jpeg', kind: 'image' };
  }
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { ext: '.webp', mimeType: 'image/webp', kind: 'image' };
  }
  if (
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    return { ext: '.gif', mimeType: 'image/gif', kind: 'image' };
  }
  if (buf[0] === 0x42 && buf[1] === 0x4d && buf.length >= 26) {
    const dibSize = buf.readUInt32LE(14);
    if (VALID_BMP_DIB_SIZES.has(dibSize)) {
      return { ext: '.bmp', mimeType: 'image/bmp', kind: 'image' };
    }
  }
  if (
    buf[0] === 0x25 &&
    buf[1] === 0x50 &&
    buf[2] === 0x44 &&
    buf[3] === 0x46 &&
    buf[4] === 0x2d
  ) {
    return { ext: '.pdf', mimeType: 'application/pdf', kind: 'pdf' };
  }
  return null;
}

function extractMaskedChannel(pixelU32, mask) {
  if (!mask) return 0;
  let shift = 0;
  let m = mask >>> 0;
  while ((m & 1) === 0 && shift < 32) {
    m >>>= 1;
    shift += 1;
  }
  if (!m) return 0;
  const val = (pixelU32 >>> shift) & m;
  return Math.round((val * 255) / m) & 0xff;
}

/**
 * Pure-Node converter for 24-bit and 32-bit Windows/XRDP BMP screenshots into valid PNG.
 * Safely handles Windows GDI / xrdp-chansrv 32-bit XRGB bitmaps where `rgbReserved` is 0x00.
 */
function convertBmpBufferToPng(buf) {
  try {
    if (!Buffer.isBuffer(buf) || buf.length < 54 || buf[0] !== 0x42 || buf[1] !== 0x4d) {
      return null;
    }
    const pixelOffset = buf.readUInt32LE(10);
    const dibSize = buf.readUInt32LE(14);
    if (dibSize < 40) return null;
    const width = buf.readInt32LE(18);
    const rawHeight = buf.readInt32LE(22);
    const planes = buf.readUInt16LE(26);
    const bpp = buf.readUInt16LE(28);
    const compression = buf.readUInt32LE(30);
    const topDown = rawHeight < 0;
    const height = Math.abs(rawHeight);

    if (
      planes !== 1 ||
      width <= 0 ||
      height <= 0 ||
      width > 16384 ||
      height > 16384 ||
      (bpp !== 24 && bpp !== 32) ||
      (compression !== 0 && !(compression === 3 && bpp === 32))
    ) {
      return null;
    }

    const rowStride = bpp === 24 ? Math.floor((width * 3 + 3) / 4) * 4 : width * 4;
    if (pixelOffset + rowStride * height > buf.length) {
      return null;
    }

    let rMask = 0x00ff0000;
    let gMask = 0x0000ff00;
    let bMask = 0x000000ff;
    let aMask = 0x00000000;
    if (compression === 3 && buf.length >= 14 + 52) {
      rMask = buf.readUInt32LE(54);
      gMask = buf.readUInt32LE(58);
      bMask = buf.readUInt32LE(62);
      if (dibSize >= 56 && buf.length >= 70) {
        aMask = buf.readUInt32LE(66);
      }
    }

    let hasMeaningfulAlpha = false;
    if (bpp === 32 && (compression === 0 || aMask !== 0)) {
      let sawNonZero = false;
      let sawPartial = false;
      for (let y = 0; y < height && !hasMeaningfulAlpha; y++) {
        const srcRow = pixelOffset + y * rowStride;
        for (let x = 0; x < width; x++) {
          const a =
            compression === 3
              ? extractMaskedChannel(buf.readUInt32LE(srcRow + x * 4), aMask)
              : buf[srcRow + x * 4 + 3];
          if (a !== 0) sawNonZero = true;
          if (a !== 0 && a !== 255) sawPartial = true;
          if (sawNonZero && sawPartial) {
            hasMeaningfulAlpha = true;
            break;
          }
        }
      }
    }

    const bytesPerOutPixel = hasMeaningfulAlpha ? 4 : 3;
    const rawScanlines = Buffer.alloc((1 + width * bytesPerOutPixel) * height);

    for (let outY = 0; outY < height; outY++) {
      const srcY = topDown ? outY : height - 1 - outY;
      const srcRow = pixelOffset + srcY * rowStride;
      const dstRow = outY * (1 + width * bytesPerOutPixel);
      rawScanlines[dstRow] = 0; // PNG filter type 0 (None)

      for (let x = 0; x < width; x++) {
        const dstPx = dstRow + 1 + x * bytesPerOutPixel;
        if (bpp === 24) {
          const srcPx = srcRow + x * 3;
          rawScanlines[dstPx] = buf[srcPx + 2];
          rawScanlines[dstPx + 1] = buf[srcPx + 1];
          rawScanlines[dstPx + 2] = buf[srcPx];
        } else if (compression === 3) {
          const px = buf.readUInt32LE(srcRow + x * 4);
          rawScanlines[dstPx] = extractMaskedChannel(px, rMask);
          rawScanlines[dstPx + 1] = extractMaskedChannel(px, gMask);
          rawScanlines[dstPx + 2] = extractMaskedChannel(px, bMask);
          if (hasMeaningfulAlpha) {
            rawScanlines[dstPx + 3] = extractMaskedChannel(px, aMask);
          }
        } else {
          const srcPx = srcRow + x * 4;
          rawScanlines[dstPx] = buf[srcPx + 2];
          rawScanlines[dstPx + 1] = buf[srcPx + 1];
          rawScanlines[dstPx + 2] = buf[srcPx];
          if (hasMeaningfulAlpha) {
            rawScanlines[dstPx + 3] = buf[srcPx + 3];
          }
        }
      }
    }

    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // 8-bit depth
    ihdr[9] = hasMeaningfulAlpha ? 6 : 2; // RGBA or RGB
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;

    const compressed = zlib.deflateSync(rawScanlines, { level: 6 });
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      makePngChunk('IHDR', ihdr),
      makePngChunk('IDAT', compressed),
      makePngChunk('IEND', Buffer.alloc(0)),
    ]);
  } catch {
    return null;
  }
}

function getClimatesSessionUploadDir(summary) {
  const cfgDir = process.env.CLIMATES_CONFIG_DIR || path.join(os.homedir(), '.config', 'climates');
  const rawKey =
    (summary && isSafeSessionId(summary.sessionId) && summary.sessionId) ||
    String((summary && summary.id) || 'default').replace(/[^A-Za-z0-9_-]/g, '_');
  return path.join(cfgDir, 'uploads', rawKey.slice(0, 80));
}

function stageSessionAttachment(
  summary,
  { fileName = '', dataBase64 = '', sourcePath = '', normalizeImageBuffer = null } = {}
) {
  if (!summary || typeof summary !== 'object') {
    return { ok: false, status: 404, error: 'Session not found' };
  }

  let rawBuffer = null;
  let origName = String(fileName || '').trim();

  if (sourcePath && typeof sourcePath === 'string') {
    try {
      const realSrc = fs.realpathSync(sourcePath);
      const st = fs.statSync(realSrc);
      if (!st.isFile()) {
        return { ok: false, status: 400, error: 'Selected path is not a regular file' };
      }
      if (st.size > MAX_AUTHORIZED_ASSET_BYTES) {
        return { ok: false, status: 413, error: 'Attachment exceeds 25 MiB limit' };
      }
      if (isSensitiveDeniedPath(realSrc)) {
        return { ok: false, status: 403, error: 'Forbidden: sensitive file blocked' };
      }
      rawBuffer = fs.readFileSync(realSrc);
      if (!origName) origName = path.basename(realSrc);
    } catch {
      return { ok: false, status: 404, error: 'Source file could not be read' };
    }
  } else if (dataBase64 && typeof dataBase64 === 'string') {
    const cleanB64 = dataBase64.replace(/^data:[^;]+;base64,/, '');
    rawBuffer = Buffer.from(cleanB64, 'base64');
    if (rawBuffer.length === 0 || rawBuffer.length > MAX_AUTHORIZED_ASSET_BYTES) {
      return { ok: false, status: 413, error: 'Invalid or oversized attachment payload (max 25 MiB)' };
    }
  } else {
    return { ok: false, status: 400, error: 'Missing attachment content' };
  }

  let sniffed = sniffBufferMediaFormat(rawBuffer);
  if (sniffed && sniffed.ext === '.bmp') {
    let pngConverted = null;
    if (typeof normalizeImageBuffer === 'function') {
      try {
        pngConverted = normalizeImageBuffer(rawBuffer, sniffed);
      } catch {
        pngConverted = null;
      }
    }
    if (!Buffer.isBuffer(pngConverted) || pngConverted.length === 0) {
      pngConverted = convertBmpBufferToPng(rawBuffer);
    }
    if (Buffer.isBuffer(pngConverted) && pngConverted.length > 0) {
      rawBuffer = pngConverted;
      sniffed = { ext: '.png', mimeType: 'image/png', kind: 'image' };
      if (origName && /\.bmp$/i.test(origName)) {
        origName = origName.replace(/\.bmp$/i, '.png');
      }
    }
  }

  const rawOrigExt = path.extname(origName || '').toLowerCase();
  let parsedExt = rawOrigExt || (sniffed ? sniffed.ext : '.png');
  // Ensure binary magic bytes and extension never disagree (e.g. JPEG/BMP bytes named `pasted.png`)
  if (sniffed && (!rawOrigExt || IMAGE_EXTS.has(rawOrigExt) || sniffed.kind === 'pdf')) {
    if (
      sniffed.ext !== parsedExt &&
      !(sniffed.ext === '.jpg' && (parsedExt === '.jpg' || parsedExt === '.jpeg'))
    ) {
      parsedExt = sniffed.ext;
    }
  }

  const safeBase =
    path
      .basename(origName || 'screenshot', rawOrigExt || '')
      .replace(/[^A-Za-z0-9._-]/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64) || 'screenshot';
  const uniqSuffix = `${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const finalName = `${safeBase}-${uniqSuffix}${parsedExt}`;

  // Note: Stage Antigravity attachments into CLImates's authorized session upload dir rather
  // than `~/.gemini/antigravity-cli/brain/<id>/.user_uploaded`, because `agy` writes its own
  // canonical `uploaded_media_<ts>.png` into `.user_uploaded` on ingestion (avoiding duplicates in Pictures!).
  let targetDir;
  if (summary.cliBrand === 'claude' && isSafeSessionId(summary.sessionId)) {
    targetDir = path.join(os.homedir(), '.claude', 'uploads', summary.sessionId);
  } else {
    targetDir = getClimatesSessionUploadDir(summary);
  }

  try {
    fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
    const destPath = path.join(targetDir, finalName);
    fs.writeFileSync(destPath, rawBuffer, { mode: 0o600 });
    const isImage = IMAGE_EXTS.has(parsedExt);
    return {
      ok: true,
      fileName: finalName,
      displayName: origName || finalName,
      filePath: destPath,
      ext: parsedExt,
      kind: isImage ? 'image' : parsedExt === '.pdf' ? 'pdf' : 'document',
      mimeType: MIME_BY_EXT[parsedExt] || 'application/octet-stream',
      size: rawBuffer.length,
    };
  } catch (err) {
    return { ok: false, status: 500, error: err.message || 'Failed to save attachment' };
  }
}

function isInsideDirectory(childRealPath, parentDirPath) {
  if (!childRealPath || !parentDirPath) return false;
  try {
    const parentReal = fs.realpathSync(parentDirPath);
    return (
      childRealPath === parentReal ||
      childRealPath.startsWith(parentReal.endsWith(path.sep) ? parentReal : parentReal + path.sep)
    );
  } catch {
    return false;
  }
}

function isSensitiveDeniedPath(realPath) {
  const home = os.homedir();
  const cfgDir = process.env.CLIMATES_CONFIG_DIR || path.join(home, '.config', 'climates');
  const blockedDirs = [
    path.join(home, '.ssh'),
    path.join(home, '.gnupg'),
    path.join(home, '.aws'),
    path.join(home, '.kube'),
    path.join(home, '.pki'),
    path.join(home, '.local', 'share', 'keyrings'),
  ];
  for (const d of blockedDirs) {
    if (realPath === d || realPath.startsWith(d + path.sep)) return true;
  }
  if (realPath === path.join(cfgDir, 'remote-auth.json')) return true;
  if (realPath === path.join(home, '.claude', '.credentials.json')) return true;
  if (realPath === path.join(home, '.codex', 'auth.json')) return true;
  if (realPath.includes(`${path.sep}.system_generated${path.sep}`)) return true;
  const base = path.basename(realPath);
  if (/^\.env(?:\.|$)/i.test(base)) return true;
  if (/\.(?:pem|key|p12|pfx|kdbx)$/i.test(base)) return true;
  return false;
}

/**
 * Strictly validate and resolve an artifact, picture, or attached document path
 * for a specific active CLI session (Antigravity, Claude Code, or Codex).
 */
function resolveAuthorizedSessionFile(summary, rawRequestedPath) {
  if (!summary || typeof summary !== 'object') {
    return { ok: false, status: 404, error: 'Session not found' };
  }
  if (!rawRequestedPath || typeof rawRequestedPath !== 'string' || rawRequestedPath.includes('\0')) {
    return { ok: false, status: 400, error: 'Invalid file path' };
  }

  const brainDir =
    summary.cliBrand === 'antigravity' && isSafeSessionId(summary.sessionId)
      ? path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain', summary.sessionId)
      : '';
  const baseDir = brainDir || summary.cwd || '';
  const normalized = normalizeFileUriOrPath(rawRequestedPath, baseDir);
  if (!normalized) {
    return { ok: false, status: 400, error: 'Unsupported path format' };
  }

  let realPath;
  let st;
  try {
    realPath = fs.realpathSync(normalized);
    st = fs.statSync(realPath);
  } catch {
    return { ok: false, status: 404, error: 'Artifact or image file not found' };
  }

  if (!st.isFile()) {
    return { ok: false, status: 400, error: 'Target is not a regular file' };
  }
  if (typeof process.getuid === 'function' && st.uid !== process.getuid()) {
    return { ok: false, status: 403, error: 'Forbidden: file not owned by active user' };
  }
  if (st.size > MAX_AUTHORIZED_ASSET_BYTES) {
    return { ok: false, status: 413, error: 'File exceeds 25 MiB preview limit' };
  }
  if (isSensitiveDeniedPath(realPath)) {
    return { ok: false, status: 403, error: 'Forbidden: sensitive path blocked' };
  }

  const ext = path.extname(realPath).toLowerCase();
  const isImage = IMAGE_EXTS.has(ext);
  const isDoc = DOC_ARTIFACT_EXTS.has(ext);
  if (!isImage && !isDoc) {
    return {
      ok: false,
      status: 403,
      error: 'Forbidden: file extension is not an allowed artifact or media type',
    };
  }

  let authorized = false;

  // 1. Antigravity brain folder
  if (brainDir && isInsideDirectory(realPath, brainDir)) {
    authorized = true;
  }

  // 2. Claude Code session uploads, plans, & materialized pasted images
  if (!authorized && summary.cliBrand === 'claude') {
    const claudePlansDir = path.join(os.homedir(), '.claude', 'plans');
    if (isInsideDirectory(realPath, claudePlansDir)) {
      authorized = true;
    }
    if (!authorized && isSafeSessionId(summary.sessionId)) {
      const claudeUploadDir = path.join(os.homedir(), '.claude', 'uploads', summary.sessionId);
      const claudeMediaCache = getSessionMediaCacheDir(summary.sessionId);
      if (
        isInsideDirectory(realPath, claudeUploadDir) ||
        isInsideDirectory(realPath, claudeMediaCache)
      ) {
        authorized = true;
      }
    }
  }

  // 3. OpenAI Codex generated_images & visualizations folders for this session
  if (!authorized && summary.cliBrand === 'codex' && isSafeSessionId(summary.sessionId)) {
    const codexImgDir = path.join(os.homedir(), '.codex', 'generated_images', summary.sessionId);
    const codexVizRoot = path.join(os.homedir(), '.codex', 'visualizations');
    if (
      isInsideDirectory(realPath, codexImgDir) ||
      (isInsideDirectory(realPath, codexVizRoot) &&
        realPath.includes(`${path.sep}${summary.sessionId}${path.sep}`))
    ) {
      authorized = true;
    }
  }

  // 3b. CLImates universal session upload staging folder
  if (!authorized) {
    const climatesUploadDir = getClimatesSessionUploadDir(summary);
    if (isInsideDirectory(realPath, climatesUploadDir)) {
      authorized = true;
    }
  }

  // 4. Explicit allowlist of artifacts, images & documents referenced in this session's transcript
  if (!authorized) {
    const allowedPaths = new Set();
    const collectPath = (p) => {
      if (!p) return;
      try {
        allowedPaths.add(fs.realpathSync(p));
      } catch {
        // ignore missing
      }
    };

    for (const art of summary.artifacts || []) {
      collectPath(art && art.path);
      if (art && art.kind === 'markdown' && art.path) {
        try {
          const artReal = fs.realpathSync(art.path);
          const artSt = fs.statSync(artReal);
          if (artSt.isFile() && artSt.size <= 512 * 1024) {
            const mdText = fs.readFileSync(artReal, 'utf8');
            for (const sub of extractMarkdownMediaRefs(mdText, path.dirname(artReal))) {
              collectPath(sub.path);
            }
          }
        } catch {
          // ignore
        }
      }
    }

    for (const item of summary.feed || []) {
      for (const att of (item && item.attachments) || []) {
        collectPath(att && att.path);
      }
      for (const tool of (item && item.tools) || []) {
        if (tool && (tool.isArtifact || tool.isImageRead) && tool.filePath) {
          collectPath(tool.filePath);
        }
      }
    }

    if (allowedPaths.has(realPath)) {
      authorized = true;
    }
  }

  if (!authorized) {
    return {
      ok: false,
      status: 403,
      error: 'Forbidden: file is not an authorized artifact or attachment of this session',
    };
  }

  return {
    ok: true,
    realPath,
    name: path.basename(realPath),
    ext,
    kind: isImage
      ? 'image'
      : ext === '.pdf'
        ? 'pdf'
        : ext === '.md' || ext === '.markdown'
          ? 'markdown'
          : 'text',
    mimeType: MIME_BY_EXT[ext] || 'application/octet-stream',
    size: st.size,
    mtimeMs: st.mtimeMs,
  };
}

// ============================================================================
// UNIFIED ENTRYPOINT FOR ANY TERMINAL TREE
// ============================================================================

function inspectMainCliForShell(
  shellPid,
  { cwd = '', procs = null, childrenMap = null, ptsMtimeMs = 0, isOsWindowFocused = false } = {}
) {
  if (!shellPid) return null;
  if (process.platform !== 'linux' && (!procs || !childrenMap)) return null;

  let localChildren = childrenMap;
  if (!localChildren && process.platform === 'linux') {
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
  if (!localChildren) return null;

  // Include shellPid itself in case Windows/macOS launched the CLI directly without an outer shell
  const queue = [shellPid, ...(localChildren.get(shellPid) || [])];
  const visited = new Set();
  let matchedBrand = null;
  let matchedPid = 0;
  let matchedNode = null;

  while (queue.length > 0) {
    const pid = queue.shift();
    if (visited.has(pid)) continue;
    visited.add(pid);

    let comm = '';
    const pNode = procs && procs.has(pid) ? procs.get(pid) : null;
    if (pNode) {
      comm = pNode.comm || '';
    } else if (process.platform === 'linux') {
      try {
        comm = fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
      } catch {
        // ignore
      }
    }

    const brand = classifyMainCliProcess(pid, comm, pNode ? pNode.argsList : null);
    if (brand) {
      matchedBrand = brand;
      matchedPid = pid;
      matchedNode = pNode;
      break;
    }

    for (const k of localChildren.get(pid) || []) {
      queue.push(k);
    }
  }

  if (!matchedBrand || !matchedPid) return null;

  let cliCwd = (matchedNode && matchedNode.cwd) || cwd;
  if (process.platform === 'linux') {
    try {
      cliCwd = fs.readlinkSync(`/proc/${matchedPid}/cwd`) || cliCwd;
    } catch {
      // ignore
    }
  }

  const activeChildCount = countActiveToolChildren(matchedPid, localChildren, procs);

  const attachFleet = (info, brand) => {
    if (!info) return null;
    const effectiveCwd = cliCwd || info.cwd || '';
    const fleet = inspectSessionFleet({
      cliBrand: brand,
      sessionId: info.sessionId || '',
      cwd: effectiveCwd,
      shellPid,
      cliPid: matchedPid,
      procs,
      childrenMap: localChildren,
    });
    return { ...info, cliPid: matchedPid, cwd: effectiveCwd, fleet };
  };

  if (matchedBrand === 'antigravity') {
    const info = analyzeAntigravitySession(matchedPid, {
      cwd: cliCwd,
      argsList: matchedNode ? matchedNode.argsList : null,
      activeChildCount,
      ptsMtimeMs,
      isOsWindowFocused,
    });
    return attachFleet(info, 'antigravity');
  }
  if (matchedBrand === 'claude') {
    const info = analyzeClaudeSession(matchedPid, cliCwd, activeChildCount);
    return attachFleet(info, 'claude');
  }
  if (matchedBrand === 'codex') {
    const info = analyzeCodexSession(matchedPid, cliCwd, activeChildCount);
    return attachFleet(info, 'codex');
  }
  return null;
}

function readConversationForReader(opts = {}) {
  return readConversationReaderPayload(opts, {
    parseAntigravityConversation,
    analyzeClaudeSession,
    analyzeCodexSession,
  });
}

module.exports = {
  inspectMainCliForShell,
  classifyMainCliProcess,
  analyzeAntigravitySession,
  parseAntigravityConversation,
  discoverAntigravityArtifacts,
  discoverSessionArtifacts,
  analyzeClaudeSession,
  analyzeCodexSession,
  readFullSessionTranscript,
  resolveAuthorizedSessionFile,
  stageSessionAttachment,
  sniffBufferMediaFormat,
  convertBmpBufferToPng,
  getClimatesSessionUploadDir,
  parseUserPromptRich,
  extractMarkdownMediaRefs,
  shellQuote,
  inspectSessionFleet,
  readFleetItemDetail,
  listConversationsCatalog,
  readConversationForReader,
};
