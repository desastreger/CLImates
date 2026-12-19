'use strict';

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ClimatesRichTranscript = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const ALERT_META = {
    NOTE: { icon: 'ℹ', label: 'Note', cls: 'rt-alert-note' },
    TIP: { icon: '💡', label: 'Tip', cls: 'rt-alert-tip' },
    IMPORTANT: { icon: '✦', label: 'Important', cls: 'rt-alert-important' },
    WARNING: { icon: '⚠', label: 'Warning', cls: 'rt-alert-warning' },
    CAUTION: { icon: '🛑', label: 'Caution', cls: 'rt-alert-caution' },
  };

  const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i;
  const PREVIEWABLE_DOC_EXT_RE =
    /\.(?:md|markdown|txt|json|csv|tsv|ya?ml|toml|pdf|diff|patch|mermaid|mmd)$/i;

  const assetDataCache = new Map(); // `${sessionId}:${path}` -> Promise<string>
  const openDrawerBySession = new Map(); // sessionId -> 'artifact' | 'picture' | 'document' | null

  function getShowToolsPref() {
    try {
      if (typeof localStorage !== 'undefined') {
        return localStorage.getItem('climates_show_tool_calls') !== 'false';
      }
    } catch {
      // ignore storage errors
    }
    return true;
  }

  function setShowToolsPref(val) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('climates_show_tool_calls', val ? 'true' : 'false');
      }
    } catch {
      // ignore
    }
  }

  function getThinkingDisplayPref() {
    try {
      if (typeof localStorage !== 'undefined') {
        const v = localStorage.getItem('climates_thinking_display');
        if (v === 'expanded' || v === 'hidden' || v === 'collapsed') return v;
      }
    } catch {
      // ignore
    }
    return 'collapsed';
  }

  function formatByteSize(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '';
    if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    if (n >= 1024) return `${Math.round(n / 1024)} KB`;
    return `${n} B`;
  }

  function findScrollContainer(el) {
    let cur = el && el.parentElement;
    while (cur) {
      if (
        cur.classList &&
        (cur.classList.contains('feed-scroll') ||
          cur.classList.contains('ext-feed-scroll') ||
          cur.classList.contains('rt-artifact-body'))
      ) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function scrollToBottom(containerEl) {
    if (!containerEl) return;
    containerEl._pinBottomUntil = Date.now() + 950;
    containerEl.scrollTop = containerEl.scrollHeight;
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        containerEl.scrollTop = containerEl.scrollHeight;
        requestAnimationFrame(() => {
          containerEl.scrollTop = containerEl.scrollHeight;
        });
      });
    }
  }

  function keepPinnedOnMediaLoad(imgEl) {
    if (!imgEl) return;
    imgEl.addEventListener('load', () => {
      const scroller = findScrollContainer(imgEl);
      if (!scroller) return;
      const distFromBottom =
        scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      if ((scroller._pinBottomUntil && Date.now() < scroller._pinBottomUntil) || distFromBottom < 280) {
        scroller.scrollTop = scroller.scrollHeight;
      }
    });
  }

  function posixDirname(p) {
    if (!p || typeof p !== 'string') return '';
    const idx = p.lastIndexOf('/');
    if (idx <= 0) return idx === 0 ? '/' : '';
    return p.slice(0, idx);
  }

  function posixBasename(p) {
    if (!p || typeof p !== 'string') return '';
    const clean = p.split('#')[0].split('?')[0].replace(/\/+$/, '');
    const idx = clean.lastIndexOf('/');
    return idx >= 0 ? clean.slice(idx + 1) : clean;
  }

  const SOURCE_FILE_EXT_SET = new Set([
    'js',
    'jsx',
    'ts',
    'tsx',
    'mjs',
    'cjs',
    'py',
    'rb',
    'go',
    'rs',
    'java',
    'kt',
    'c',
    'cc',
    'cpp',
    'h',
    'hpp',
    'cs',
    'php',
    'swift',
    'scala',
    'sh',
    'bash',
    'zsh',
    'json',
    'jsonl',
    'yaml',
    'yml',
    'toml',
    'md',
    'markdown',
    'txt',
    'css',
    'scss',
    'less',
    'html',
    'vue',
    'svelte',
    'sql',
    'xml',
    'proto',
    'lock',
    'log',
    'ini',
    'cfg',
    'conf',
    'png',
    'jpg',
    'jpeg',
    'gif',
    'webp',
    'svg',
    'pdf',
  ]);

  const NAVIGABLE_TLD_SET = new Set([
    'local',
    'lan',
    'home',
    'internal',
    'localhost',
    'test',
    'dev',
    'app',
    'com',
    'org',
    'net',
    'io',
    'ai',
    'co',
    'gg',
    'cloud',
    'edu',
    'gov',
    'me',
    'sh',
    'uk',
    'de',
    'fr',
    'es',
    'ar',
  ]);

  function isValidIpv4Host(host, hasPort = false) {
    const m = String(host || '').match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!m) return false;
    const octets = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    if (octets.some((n) => n < 0 || n > 255)) return false;
    // Bare `0.0.0.0` without `:port` or `255.255.255.*` subnet masks are not navigable hosts
    if (!hasPort && octets[0] === 0 && octets[1] === 0 && octets[2] === 0 && octets[3] === 0) {
      return false;
    }
    if (octets[0] === 255 && octets[1] === 255 && octets[2] === 255) {
      return false;
    }
    return true;
  }

  function rewriteLoopbackForRemoteIfNeeded(urlStr, remoteHost = '') {
    try {
      const u = new URL(urlStr);
      const cleanRemote = String(remoteHost || '')
        .trim()
        .replace(/^\[|\]$/g, '');
      const isRemoteNonLoopback =
        Boolean(cleanRemote) &&
        cleanRemote !== 'localhost' &&
        cleanRemote !== '127.0.0.1' &&
        cleanRemote !== '::1' &&
        cleanRemote !== '0.0.0.0';

      if (u.hostname === '0.0.0.0') {
        u.hostname = isRemoteNonLoopback ? cleanRemote : '127.0.0.1';
        return u.href.replace(/\/$/, urlStr.endsWith('/') ? '/' : '');
      }
      if (
        isRemoteNonLoopback &&
        (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]')
      ) {
        u.hostname = cleanRemote;
        return u.href.replace(/\/$/, urlStr.endsWith('/') ? '/' : '');
      }
      return urlStr;
    } catch {
      return urlStr;
    }
  }

  /**
   * Recognizes explicit `http(s)://` URLs, `mailto:`, bare IPv4 addresses (`100.64.65.42:7780`,
   * `192.168.1.50`, `127.0.0.1:3000`, `0.0.0.0:5173`), `localhost:<port>`, `[::1]:<port>`,
   * Tailscale MagicDNS (`*.ts.net`), mDNS (`*.local`), `www.*`, and `<domain>:<port>` while
   * rejecting dangerous schemes (`javascript:`) and source-file line numbers (`app.js:123`).
   */
  function parseNavigableAddress(rawHref, opts = {}) {
    if (!rawHref || typeof rawHref !== 'string') return '';
    const trimmed = rawHref.trim();
    if (!trimmed || /[\s<>"]/.test(trimmed)) return '';
    if (/^(?:javascript:|vbscript:|data:|blob:|file:|conversation:|sidecar:)/i.test(trimmed)) {
      return '';
    }
    if (/^mailto:[^\s<>"]+$/i.test(trimmed)) {
      return trimmed;
    }
    const remoteHost = (opts && opts.remoteHost) || '';
    if (/^https?:\/\/[^\s<>"]+$/i.test(trimmed)) {
      return rewriteLoopbackForRemoteIfNeeded(trimmed, remoteHost);
    }

    // Reject relative/absolute filesystem paths (`./foo`, `/home/...`, `~/...`)
    if (trimmed.startsWith('/') || trimmed.startsWith('./') || trimmed.startsWith('../') || trimmed.startsWith('~/')) {
      return '';
    }

    // Split `<host>[:<port>][/<path>?<query>#<hash>]`
    const addrMatch = trimmed.match(
      /^(\[::1\]|localhost|(?:\d{1,3}\.){3}\d{1,3}|[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+)(?::(\d{1,5}))?(\/[^\s<>"]*)?$/i
    );
    if (!addrMatch) return '';

    const host = addrMatch[1];
    const hostLower = host.toLowerCase();
    const portStr = addrMatch[2] || '';
    const pathTail = addrMatch[3] || '';
    const portNum = portStr ? Number(portStr) : 0;
    if (portStr && (portNum < 1 || portNum > 65535)) return '';

    const scheme = portNum === 443 || portNum === 8443 ? 'https' : 'http';

    // 1. `localhost:<port>` or `localhost/...` or `[::1]:<port>`
    if (hostLower === 'localhost' || hostLower === '[::1]') {
      if (!portStr && !pathTail) return '';
      const rawUrl = `${scheme}://${host}${portStr ? ':' + portStr : ''}${pathTail}`;
      return rewriteLoopbackForRemoteIfNeeded(rawUrl, remoteHost);
    }

    // 2. Bare IPv4 (`100.64.65.42:7780`, `192.168.1.50`, `127.0.0.1:3000`, `0.0.0.0:5173`, `10.0.0.5/admin`)
    if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostLower)) {
      if (!isValidIpv4Host(hostLower, Boolean(portStr))) return '';
      const rawUrl = `${scheme}://${hostLower}${portStr ? ':' + portStr : ''}${pathTail}`;
      return rewriteLoopbackForRemoteIfNeeded(rawUrl, remoteHost);
    }

    // 3. Dotted hostname (`nachoserver.tail1234.ts.net:7780`, `box.local`, `www.example.com`, `api.dev:8080`)
    const parts = hostLower.split('.');
    const tld = parts[parts.length - 1];

    // Guard against `<filename>.<ext>:<line>` like `app.js:120` or `cli-intelligence.js:45`
    if (SOURCE_FILE_EXT_SET.has(tld) && !(tld === 'sh' && (pathTail || parts.length >= 3))) {
      return '';
    }

    const isTailscaleOrMdns =
      hostLower.endsWith('.ts.net') ||
      hostLower.endsWith('.local') ||
      hostLower.endsWith('.localhost') ||
      hostLower.endsWith('.lan') ||
      hostLower.endsWith('.internal');
    const isWww = hostLower.startsWith('www.') && parts.length >= 3;

    if (isTailscaleOrMdns) {
      return `${scheme}://${host}${portStr ? ':' + portStr : ''}${pathTail}`;
    }
    if (isWww) {
      const wwwScheme = portStr ? scheme : 'https';
      return `${wwwScheme}://${host}${portStr ? ':' + portStr : ''}${pathTail}`;
    }
    if (portStr && NAVIGABLE_TLD_SET.has(tld)) {
      return `${scheme}://${host}:${portStr}${pathTail}`;
    }
    if (pathTail && NAVIGABLE_TLD_SET.has(tld)) {
      return `https://${host}${pathTail}`;
    }

    return '';
  }

  function resolveLocalPath(rawHref, baseDir) {
    if (!rawHref || typeof rawHref !== 'string') return null;
    const trimmed = rawHref.trim();
    if (!trimmed) return null;
    if (/^(?:https?:|mailto:|javascript:|vbscript:|data:|blob:|conversation:|sidecar:)/i.test(trimmed)) {
      return null;
    }
    if (!trimmed.startsWith('file://') && parseNavigableAddress(trimmed)) {
      return null;
    }

    let pathPart = trimmed;
    let lineAnchor = '';
    const hashIdx = pathPart.indexOf('#');
    if (hashIdx !== -1) {
      lineAnchor = pathPart.slice(hashIdx + 1);
      pathPart = pathPart.slice(0, hashIdx);
    }
    pathPart = pathPart.split('?')[0];

    if (pathPart.startsWith('file://')) {
      pathPart = pathPart.slice(7);
      try {
        pathPart = decodeURIComponent(pathPart);
      } catch {
        // keep as-is
      }
    }

    if (!pathPart) return null;
    if (!pathPart.startsWith('/') && !pathPart.startsWith('~/')) {
      if (!baseDir) return null;
      const cleanRel = pathPart.replace(/^\.\//, '');
      pathPart = `${baseDir.replace(/\/+$/, '')}/${cleanRel}`;
    }

    // Normalize simple ../ segments
    if (pathPart.startsWith('/')) {
      const parts = pathPart.split('/');
      const stack = [];
      for (const seg of parts) {
        if (!seg || seg === '.') continue;
        if (seg === '..') stack.pop();
        else stack.push(seg);
      }
      pathPart = '/' + stack.join('/');
    }

    return {
      filePath: pathPart,
      lineAnchor: /^L\d+(?:-L?\d+)?$/i.test(lineAnchor) ? lineAnchor.replace(/^L/i, '').replace(/-L/i, '-') : '',
    };
  }

  function sanitizeExternalUrl(rawHref, opts = {}) {
    return parseNavigableAddress(rawHref, opts);
  }

  // ==========================================================================
  // 1. PURE MARKDOWN BLOCK & INLINE AST PARSER (100% XSS-SAFE, NO RAW HTML)
  // ==========================================================================

  function splitTableCells(line) {
    let s = line.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);

    const cells = [];
    let cur = '';
    let inCode = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '`' && s[i - 1] !== '\\') {
        inCode = !inCode;
        cur += ch;
      } else if (ch === '\\' && s[i + 1] === '|') {
        cur += '|';
        i++;
      } else if (ch === '|' && !inCode) {
        cells.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cells.push(cur.trim());
    return cells;
  }

  function isTableDelimiterLine(line) {
    if (!line || !line.includes('-')) return false;
    const trimmed = line.trim();
    if (!trimmed.includes('|')) return false;
    const cells = splitTableCells(trimmed);
    if (cells.length < 1) return false;
    return cells.every((c) => /^:?-{3,}:?$/.test(c));
  }

  function parseTableAlignments(delimLine) {
    return splitTableCells(delimLine).map((c) => {
      const left = c.startsWith(':');
      const right = c.endsWith(':');
      if (left && right) return 'center';
      if (right) return 'right';
      if (left) return 'left';
      return '';
    });
  }

  function parseMarkdownBlocks(rawText) {
    if (!rawText || typeof rawText !== 'string') return [];
    const lines = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    const blocks = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i++;
        continue;
      }

      // 1. Fenced Code Block or Carousel (supports 3, 4, or more backticks / tildes)
      const fenceMatch = line.match(/^\s*(`{3,}|~{3,})([^\n`]*)$/);
      if (fenceMatch) {
        const fenceChars = fenceMatch[1];
        const fenceChar = fenceChars[0];
        const fenceLen = fenceChars.length;
        const lang = (fenceMatch[2] || '').trim().split(/\s+/)[0].toLowerCase();
        const codeLines = [];
        i++;
        const closeRe = new RegExp(`^\\s*\\${fenceChar}{${fenceLen},}\\s*$`);
        while (i < lines.length && !closeRe.test(lines[i])) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++; // consume closing fence
        const rawCode = codeLines.join('\n');

        if (lang === 'carousel') {
          const slideChunks = rawCode.split(/^\s*<!--\s*slide\s*-->\s*$/im);
          const slides = slideChunks
            .map((chunk) => parseMarkdownBlocks(chunk.trim()))
            .filter((b) => b.length > 0);
          if (slides.length > 0) {
            blocks.push({ type: 'carousel', slides });
            continue;
          }
        }

        blocks.push({
          type: 'fence',
          lang,
          code: rawCode,
        });
        continue;
      }

      // 2. ATX Heading (# .. ######)
      const headingMatch = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (headingMatch) {
        blocks.push({
          type: 'heading',
          level: headingMatch[1].length,
          text: headingMatch[2],
        });
        i++;
        continue;
      }

      // 3. Horizontal Rule (---, ***, ___)
      if (/^\s{0,3}(?:-\s*-\s*-[-\s]*|\*\s*\*\s*\*[\*\s]*|_\s*_\s*_[_\s]*)$/.test(line)) {
        blocks.push({ type: 'hr' });
        i++;
        continue;
      }

      // 4. Blockquote or GitHub Alert (> [!NOTE], > [!TIP], > [!IMPORTANT], > [!WARNING], > [!CAUTION])
      if (/^\s{0,3}>\s?/.test(line)) {
        const quoteLines = [];
        while (i < lines.length && /^\s{0,3}>\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^\s{0,3}>\s?/, ''));
          i++;
        }
        const firstLine = (quoteLines[0] || '').trim();
        const alertMatch = firstLine.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i);
        if (alertMatch) {
          const alertKind = alertMatch[1].toUpperCase();
          const inlineTitle = (alertMatch[2] || '').trim();
          const bodyLines = inlineTitle
            ? [inlineTitle, ...quoteLines.slice(1)]
            : quoteLines.slice(1);
          blocks.push({
            type: 'alert',
            alertKind,
            blocks: parseMarkdownBlocks(bodyLines.join('\n')),
          });
        } else {
          blocks.push({
            type: 'blockquote',
            blocks: parseMarkdownBlocks(quoteLines.join('\n')),
          });
        }
        continue;
      }

      // 5. GFM Table (Header row containing '|' followed by delimiter row)
      if (
        line.includes('|') &&
        i + 1 < lines.length &&
        isTableDelimiterLine(lines[i + 1])
      ) {
        const headers = splitTableCells(line);
        const aligns = parseTableAlignments(lines[i + 1]);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          if (/^\s*(`{3,}|~{3,})/.test(lines[i])) break;
          rows.push(splitTableCells(lines[i]));
          i++;
        }
        blocks.push({
          type: 'table',
          headers,
          aligns,
          rows,
        });
        continue;
      }

      // 6. Ordered or Unordered List (with nested indentation & task checklists)
      const listMatch = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
      if (listMatch) {
        const baseIndent = listMatch[1].length;
        const isOrdered = /^\d+\.$/.test(listMatch[2]);
        const startNum = isOrdered ? parseInt(listMatch[2], 10) || 1 : 1;
        const items = [];

        while (i < lines.length) {
          const curLine = lines[i];
          if (!curLine.trim()) {
            // Check if next non-empty line continues the list
            if (
              i + 1 < lines.length &&
              /^(\s*)([-*+]|\d+\.)\s+/.test(lines[i + 1])
            ) {
              i++;
              continue;
            }
            break;
          }
          if (/^\s*(`{3,}|~{3,}|#{1,6}\s|>)/.test(curLine)) break;

          const itemMatch = curLine.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
          if (!itemMatch) break;
          if (itemMatch[1].length < baseIndent) break;

          if (itemMatch[1].length > baseIndent && items.length > 0) {
            // Nested sub-list lines attached to previous item
            const subLines = [];
            while (i < lines.length) {
              const nl = lines[i];
              if (!nl.trim()) break;
              const nm = nl.match(/^(\s*)/);
              if ((nm ? nm[1].length : 0) <= baseIndent && /^(\s*)([-*+]|\d+\.)\s+/.test(nl)) {
                break;
              }
              if ((nm ? nm[1].length : 0) < baseIndent) break;
              subLines.push(nl.slice(Math.min(nl.length, baseIndent + 2)));
              i++;
            }
            items[items.length - 1].subBlocks.push(
              ...parseMarkdownBlocks(subLines.join('\n'))
            );
            continue;
          }

          let itemText = itemMatch[3];
          let checked = null;
          const taskMatch = itemText.match(/^\[([ xX\/-])\]\s+(.*)$/);
          if (taskMatch) {
            const flag = taskMatch[1].toLowerCase();
            checked = flag === 'x' ? true : flag === '/' || flag === '-' ? 'progress' : false;
            itemText = taskMatch[2];
          }

          const contLines = [itemText];
          const subBlocks = [];
          i++;

          // Gather indented continuation lines or fenced blocks inside list item
          while (i < lines.length) {
            const nextL = lines[i];
            if (!nextL.trim()) break;
            if (/^(\s*)([-*+]|\d+\.)\s+/.test(nextL)) break;
            if (/^\s{0,1}(#{1,6}\s|>)/.test(nextL)) break;

            const innerFence = nextL.match(/^\s{2,}(`{3,}|~{3,})([^\n`]*)$/);
            if (innerFence) {
              const fChars = innerFence[1];
              const fLang = (innerFence[2] || '').trim().split(/\s+/)[0].toLowerCase();
              const fLines = [];
              const closeInnerRe = new RegExp(`^\\s*\\${fChars[0]}{${fChars.length},}\\s*$`);
              i++;
              while (i < lines.length && !closeInnerRe.test(lines[i])) {
                fLines.push(lines[i].replace(/^\s{2,4}/, ''));
                i++;
              }
              if (i < lines.length) i++;
              subBlocks.push({ type: 'fence', lang: fLang, code: fLines.join('\n') });
              continue;
            }

            if (/^\s{2,}\S/.test(nextL)) {
              contLines.push(nextL.trim());
              i++;
            } else {
              break;
            }
          }

          items.push({
            checked,
            text: contLines.join('\n'),
            subBlocks,
          });
        }

        blocks.push({
          type: 'list',
          ordered: isOrdered,
          start: startNum,
          items,
        });
        continue;
      }

      // 7. Paragraph (stops before fence, heading, quote, list, hr, or table)
      const paraLines = [line];
      i++;
      while (i < lines.length) {
        const nl = lines[i];
        if (!nl.trim()) break;
        if (/^\s*(`{3,}|~{3,})/.test(nl)) break;
        if (/^\s{0,3}#{1,6}\s+/.test(nl)) break;
        if (/^\s{0,3}>\s?/.test(nl)) break;
        if (/^\s{0,3}(?:-\s*-\s*-[-\s]*|\*\s*\*\s*\*[\*\s]*|_\s*_\s*_[_\s]*)$/.test(nl)) break;
        if (/^(\s*)([-*+]|\d+\.)\s+/.test(nl)) break;
        if (nl.includes('|') && i + 1 < lines.length && isTableDelimiterLine(lines[i + 1])) break;
        paraLines.push(nl);
        i++;
      }
      blocks.push({
        type: 'paragraph',
        text: paraLines.join('\n'),
      });
    }

    return blocks;
  }

  /**
   * Tokenize inline Markdown without allowing raw HTML tags or mangling snake_case_identifiers.
   */
  function tokenizeInline(text, depth = 0) {
    if (!text) return [];
    if (depth > 4) return [{ type: 'text', value: text }];

    const tokens = [];
    let pos = 0;

    // Combined scanner for code spans, images, links, bold/italic, strikethrough, URLs, IPs, and localhost/host:port
    const masterRe =
      /(`+)([\s\S]*?)\1|!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\*\*\*([^\n*]+?)\*\*\*|\*\*([^\n*]+?)\*\*|~~([^\n~]+?)~~|\*([^\s*](?:[^\n*]*?[^\s*])?)\*|(?<![A-Za-z0-9])_([^\s_](?:[^\n_]*?[^\s_])?)_(?![A-Za-z0-9])|(https?:\/\/[^\s<>"'`]+[^\s<>"'`.,;:!?)}\]])|(?<![A-Za-z0-9._/@-])((?:\[::1\]|localhost)(?::\d{1,5})(?:\/[^\s<>"'`]*[^\s<>"'`.,;:!?)}\]])?|(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?(?:\/[^\s<>"'`]*[^\s<>"'`.,;:!?)}\]])?|(?:www\.[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+|[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\.(?:ts\.net|local|localhost|lan|internal)|[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+:\d{2,5})(?:\/[^\s<>"'`]*[^\s<>"'`.,;:!?)}\]])?)(?![A-Za-z0-9._-])/gi;

    let match;
    while ((match = masterRe.exec(text)) !== null) {
      if (match.index > pos) {
        tokens.push({ type: 'text', value: text.slice(pos, match.index) });
      }

      if (match[1]) {
        // Inline code span
        tokens.push({ type: 'code', code: match[2] });
      } else if (match[3] !== undefined && match[4] !== undefined) {
        // Image ![alt](src)
        tokens.push({ type: 'image', alt: match[3], src: match[4] });
      } else if (match[5] !== undefined && match[6] !== undefined) {
        // Link [label](href)
        tokens.push({
          type: 'link',
          label: match[5],
          children: tokenizeInline(match[5], depth + 1),
          href: match[6],
        });
      } else if (match[7] !== undefined) {
        tokens.push({ type: 'bold_italic', children: tokenizeInline(match[7], depth + 1) });
      } else if (match[8] !== undefined) {
        tokens.push({ type: 'bold', children: tokenizeInline(match[8], depth + 1) });
      } else if (match[9] !== undefined) {
        tokens.push({ type: 'strike', children: tokenizeInline(match[9], depth + 1) });
      } else if (match[10] !== undefined) {
        tokens.push({ type: 'italic', children: tokenizeInline(match[10], depth + 1) });
      } else if (match[11] !== undefined) {
        tokens.push({ type: 'italic', children: tokenizeInline(match[11], depth + 1) });
      } else if (match[12] !== undefined) {
        tokens.push({ type: 'autolink', href: match[12], display: match[12] });
      } else if (match[13] !== undefined) {
        const candidate = match[13];
        if (parseNavigableAddress(candidate)) {
          tokens.push({ type: 'autolink', href: candidate, display: candidate });
        } else {
          tokens.push({ type: 'text', value: candidate });
        }
      }

      pos = masterRe.lastIndex;
    }

    if (pos < text.length) {
      tokens.push({ type: 'text', value: text.slice(pos) });
    }

    return tokens;
  }

  // ==========================================================================
  // 2. BROWSER OVERLAY MODALS (ARTIFACT VIEWER SHEET & IMAGE LIGHTBOX)
  // ==========================================================================

  function getArtifactPagedPref() {
    try {
      if (typeof localStorage !== 'undefined') {
        return localStorage.getItem('climates_artifact_paged_mode') !== 'false';
      }
    } catch {
      // ignore
    }
    return true;
  }

  function setArtifactPagedPref(val) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('climates_artifact_paged_mode', val ? 'true' : 'false');
      }
    } catch {
      // ignore
    }
  }

  function tagFenceAwareLines(lines) {
    const tagged = [];
    let inFence = false;
    let fenceChar = '';
    let fenceLen = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!inFence) {
        const openMatch = line.match(/^\s*(`{3,}|~{3,})([^\n`]*)$/);
        if (openMatch) {
          inFence = true;
          fenceChar = openMatch[1][0];
          fenceLen = openMatch[1].length;
          tagged.push({ line, insideFence: true });
          continue;
        }
        tagged.push({ line, insideFence: false });
      } else {
        tagged.push({ line, insideFence: true });
        const closeRe = new RegExp(`^\\s*\\${fenceChar}{${fenceLen},}\\s*$`);
        if (closeRe.test(line)) {
          inFence = false;
          fenceChar = '';
          fenceLen = 0;
        }
      }
    }
    return tagged;
  }

  function chunkOversizedMarkdownPages(pages, targetChars = 2300, maxChars = 3200) {
    const out = [];
    for (const rawPage of pages) {
      const trimmed = String(rawPage || '').trim();
      if (!trimmed) continue;
      if (trimmed.length <= maxChars) {
        out.push(trimmed);
        continue;
      }
      const lines = trimmed.split('\n');
      const tagged = tagFenceAwareLines(lines);
      let curLines = [];
      let curLen = 0;
      for (let i = 0; i < tagged.length; i++) {
        const { line, insideFence } = tagged[i];
        const isBlank = !insideFence && line.trim() === '';
        if (isBlank && curLen >= targetChars && curLines.length > 0) {
          const chunk = curLines.join('\n').trim();
          if (chunk) out.push(chunk);
          curLines = [];
          curLen = 0;
          continue;
        }
        curLines.push(line);
        curLen += line.length + 1;
      }
      const rem = curLines.join('\n').trim();
      if (rem) out.push(rem);
    }
    return out.length > 0 ? out : [String(pages[0] || '')];
  }

  /**
   * Split a Markdown artifact into clean, fence-safe logical pages so users can flip pages
   * using Left/Right arrow keys or clickable ◀ / ▶ arrow icons.
   */
  function splitMarkdownIntoPages(rawMarkdown) {
    const text = String(rawMarkdown || '').replace(/\r\n/g, '\n');
    const trimmedAll = text.trim();
    if (!trimmedAll) return [''];

    // 1. Form-feed explicit breaks (\f)
    if (trimmedAll.includes('\f')) {
      const ffPages = trimmedAll
        .split('\f')
        .map((s) => s.trim())
        .filter(Boolean);
      if (ffPages.length > 1) return chunkOversizedMarkdownPages(ffPages);
    }

    const lines = text.split('\n');
    const tagged = tagFenceAwareLines(lines);

    // 2. Top-level <!-- page --> or <!-- slide --> markers (outside code/carousel fences!)
    const explicitMarkerRe = /^\s*<!--\s*(?:page|slide)\s*-->\s*$/i;
    if (tagged.some((t) => !t.insideFence && explicitMarkerRe.test(t.line))) {
      const chunks = [];
      let buf = [];
      for (const t of tagged) {
        if (!t.insideFence && explicitMarkerRe.test(t.line)) {
          const c = buf.join('\n').trim();
          if (c) chunks.push(c);
          buf = [];
        } else {
          buf.push(t.line);
        }
      }
      const tail = buf.join('\n').trim();
      if (tail) chunks.push(tail);
      if (chunks.length > 1) return chunkOversizedMarkdownPages(chunks);
    }

    // Detect optional leading YAML frontmatter (`--- ... ---`) at line 0 so we don't split on it
    let startIdx = 0;
    if (lines[0] && lines[0].trim() === '---') {
      for (let k = 1; k < Math.min(lines.length, 40); k++) {
        if (lines[k].trim() === '---') {
          startIdx = k + 1;
          break;
        }
      }
    }

    // 3. Top-level Horizontal Rule dividers (`---`, `***`, `___`) when document has substantial content
    const hrRe = /^\s*(?:-\s*-\s*-[- ]*|\*\s*\*\s*\*[* ]*|_\s*_\s*_[_ ]*)\s*$/;
    if (trimmedAll.length >= 480) {
      const hrChunks = [];
      let buf = lines.slice(0, startIdx);
      let sawHrSplit = false;
      for (let i = startIdx; i < tagged.length; i++) {
        const t = tagged[i];
        const prevLine = i > 0 ? tagged[i - 1].line.trim() : '';
        const isSetextUnderline =
          /^\s*-{3,}\s*$/.test(t.line) && prevLine !== '' && !/^[-*_>#`|]/.test(prevLine);
        if (!t.insideFence && !isSetextUnderline && hrRe.test(t.line)) {
          sawHrSplit = true;
          const c = buf.join('\n').trim();
          if (c) hrChunks.push(c);
          buf = [];
        } else {
          buf.push(t.line);
        }
      }
      const tail = buf.join('\n').trim();
      if (tail) hrChunks.push(tail);
      if (sawHrSplit && hrChunks.length > 1) {
        if (hrChunks[0].length < 220 && hrChunks.length >= 2) {
          hrChunks[1] = `${hrChunks[0]}\n\n---\n\n${hrChunks[1]}`;
          hrChunks.shift();
        }
        if (hrChunks.length > 1) {
          return chunkOversizedMarkdownPages(hrChunks);
        }
      }
    }

    // 4. Major `# ` / `## ` section headings for multi-section artifacts (>= 850 chars)
    if (trimmedAll.length >= 850) {
      const headingRe = /^\s{0,3}#{1,2}\s+\S/;
      const secChunks = [];
      let buf = [];
      for (let i = 0; i < tagged.length; i++) {
        const t = tagged[i];
        if (!t.insideFence && headingRe.test(t.line) && buf.join('\n').trim().length > 0) {
          secChunks.push(buf.join('\n').trim());
          buf = [t.line];
        } else {
          buf.push(t.line);
        }
      }
      const tail = buf.join('\n').trim();
      if (tail) secChunks.push(tail);
      if (secChunks.length > 1) {
        if (secChunks[0].length < 280 && secChunks.length >= 2) {
          secChunks[1] = `${secChunks[0]}\n\n${secChunks[1]}`;
          secChunks.shift();
        }
        if (secChunks.length > 1) {
          return chunkOversizedMarkdownPages(secChunks);
        }
      }
    }

    // 5. Fallback paragraph chunking for long unsectioned prose/documents
    return chunkOversizedMarkdownPages([trimmedAll]);
  }

  let modalsSingleton = null;

  function isEditableTarget(el) {
    if (!el || typeof el !== 'object') return false;
    const tag = String(el.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(el.isContentEditable);
  }

  function attachHorizontalSwipe(el, onStep) {
    let startX = 0;
    let startY = 0;
    let active = false;
    el.addEventListener(
      'touchstart',
      (e) => {
        if (!e.touches || e.touches.length !== 1) {
          active = false;
          return;
        }
        const scrollableCodeOrTable =
          e.target && e.target.closest && e.target.closest('pre, .rt-table-wrap, code');
        if (scrollableCodeOrTable && scrollableCodeOrTable.scrollWidth > scrollableCodeOrTable.clientWidth + 8) {
          active = false;
          return;
        }
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        active = true;
      },
      { passive: true }
    );
    el.addEventListener(
      'touchend',
      (e) => {
        if (!active || !e.changedTouches || e.changedTouches.length !== 1) return;
        active = false;
        const dx = e.changedTouches[0].clientX - startX;
        const dy = e.changedTouches[0].clientY - startY;
        if (Math.abs(dx) >= 54 && Math.abs(dx) > Math.abs(dy) * 1.55) {
          onStep(dx < 0 ? 1 : -1);
        }
      },
      { passive: true }
    );
  }

  function ensureModals() {
    if (typeof document === 'undefined') return null;
    if (modalsSingleton) return modalsSingleton;

    // 1. Image Lightbox Overlay
    const lightbox = document.createElement('div');
    lightbox.className = 'rt-lightbox hidden';
    lightbox.setAttribute('role', 'dialog');
    lightbox.setAttribute('aria-label', 'Image Preview');

    const lbToolbar = document.createElement('div');
    lbToolbar.className = 'rt-lightbox-bar';
    const lbTitle = document.createElement('div');
    lbTitle.className = 'rt-lightbox-title';
    const lbActions = document.createElement('div');
    lbActions.className = 'rt-lightbox-actions';

    const lbNavGroup = document.createElement('div');
    lbNavGroup.className = 'rt-pager-inline hidden';
    const lbPrevBtn = document.createElement('button');
    lbPrevBtn.type = 'button';
    lbPrevBtn.className = 'rt-btn rt-arrow-btn';
    lbPrevBtn.textContent = '◀';
    lbPrevBtn.title = 'Previous image (← Arrow)';
    const lbCountEl = document.createElement('span');
    lbCountEl.className = 'rt-pager-count';
    const lbNextBtn = document.createElement('button');
    lbNextBtn.type = 'button';
    lbNextBtn.className = 'rt-btn rt-arrow-btn';
    lbNextBtn.textContent = '▶';
    lbNextBtn.title = 'Next image (→ Arrow)';
    lbNavGroup.append(lbPrevBtn, lbCountEl, lbNextBtn);

    const lbZoomBtn = document.createElement('button');
    lbZoomBtn.type = 'button';
    lbZoomBtn.className = 'rt-btn';
    lbZoomBtn.textContent = '🔍 1:1 Zoom';

    const lbCloseBtn = document.createElement('button');
    lbCloseBtn.type = 'button';
    lbCloseBtn.className = 'rt-btn';
    lbCloseBtn.textContent = '✕ Close';

    lbActions.append(lbNavGroup, lbZoomBtn, lbCloseBtn);
    lbToolbar.append(lbTitle, lbActions);

    const lbStage = document.createElement('div');
    lbStage.className = 'rt-lightbox-stage';
    const lbSidePrev = document.createElement('button');
    lbSidePrev.type = 'button';
    lbSidePrev.className = 'rt-side-flip-btn is-prev is-lightbox hidden';
    lbSidePrev.textContent = '◀';
    lbSidePrev.title = 'Previous image (←)';
    const lbImg = document.createElement('img');
    lbImg.className = 'rt-lightbox-img';
    const lbSideNext = document.createElement('button');
    lbSideNext.type = 'button';
    lbSideNext.className = 'rt-side-flip-btn is-next is-lightbox hidden';
    lbSideNext.textContent = '▶';
    lbSideNext.title = 'Next image (→)';
    lbStage.append(lbSidePrev, lbImg, lbSideNext);
    lightbox.append(lbToolbar, lbStage);

    const lbState = {
      gallery: [],
      idx: 0,
      ctx: null,
      reqToken: 0,
    };

    const syncLightboxGalleryUi = () => {
      const total = lbState.gallery.length;
      const hasMulti = total > 1;
      lbNavGroup.classList.toggle('hidden', !hasMulti);
      lbSidePrev.classList.toggle('hidden', !hasMulti);
      lbSideNext.classList.toggle('hidden', !hasMulti);
      if (hasMulti) {
        lbCountEl.textContent = `${lbState.idx + 1} / ${total}`;
        const atStart = lbState.idx <= 0;
        const atEnd = lbState.idx >= total - 1;
        lbPrevBtn.disabled = atStart;
        lbSidePrev.disabled = atStart;
        lbNextBtn.disabled = atEnd;
        lbSideNext.disabled = atEnd;
      }
    };

    const stepLightbox = async (delta) => {
      if (lbState.gallery.length <= 1) return;
      const nextIdx = lbState.idx + delta;
      if (nextIdx < 0 || nextIdx >= lbState.gallery.length) return;
      lbState.idx = nextIdx;
      const item = lbState.gallery[nextIdx];
      const tok = ++lbState.reqToken;
      lbImg.classList.remove('is-zoomed');
      lbZoomBtn.textContent = '🔍 1:1 Zoom';
      lbTitle.textContent = item.caption || 'Image Preview';
      syncLightboxGalleryUi();
      let src = item.src || '';
      if (!src && item.path && lbState.ctx) {
        src = await resolveAssetSrc(lbState.ctx, item.path);
      }
      if (tok === lbState.reqToken && src) {
        item.src = src;
        lbImg.src = src;
      }
    };

    lbPrevBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      stepLightbox(-1);
    });
    lbNextBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      stepLightbox(1);
    });
    lbSidePrev.addEventListener('click', (e) => {
      e.stopPropagation();
      stepLightbox(-1);
    });
    lbSideNext.addEventListener('click', (e) => {
      e.stopPropagation();
      stepLightbox(1);
    });
    attachHorizontalSwipe(lbStage, (delta) => {
      if (!lbImg.classList.contains('is-zoomed')) {
        stepLightbox(delta);
      }
    });

    const closeLightbox = () => {
      lightbox.classList.add('hidden');
      lbImg.classList.remove('is-zoomed');
      lbImg.removeAttribute('src');
      lbState.gallery = [];
      lbState.idx = 0;
    };

    lbCloseBtn.addEventListener('click', closeLightbox);
    lbZoomBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const zoomed = lbImg.classList.toggle('is-zoomed');
      lbZoomBtn.textContent = zoomed ? '🔍 Fit Screen' : '🔍 1:1 Zoom';
    });
    lbImg.addEventListener('click', (e) => {
      e.stopPropagation();
      const zoomed = lbImg.classList.toggle('is-zoomed');
      lbZoomBtn.textContent = zoomed ? '🔍 Fit Screen' : '🔍 1:1 Zoom';
    });
    lbStage.addEventListener('click', (e) => {
      if (e.target === lbStage) closeLightbox();
    });

    // 2. Full Artifact Viewer Modal (with Page Flipping via Arrow Keys & Arrow Icons!)
    const artModal = document.createElement('div');
    artModal.className = 'rt-artifact-modal hidden';
    artModal.setAttribute('role', 'dialog');
    artModal.setAttribute('aria-label', 'Artifact Viewer');

    const artSheet = document.createElement('div');
    artSheet.className = 'rt-artifact-sheet';

    const artHeader = document.createElement('div');
    artHeader.className = 'rt-artifact-head';

    const artTitleWrap = document.createElement('div');
    artTitleWrap.className = 'rt-artifact-title-wrap';
    const artNameEl = document.createElement('div');
    artNameEl.className = 'rt-artifact-name';
    const artPathEl = document.createElement('div');
    artPathEl.className = 'rt-artifact-path';
    artTitleWrap.append(artNameEl, artPathEl);

    const artControls = document.createElement('div');
    artControls.className = 'rt-artifact-controls';

    const artFilePager = document.createElement('div');
    artFilePager.className = 'rt-pager-inline is-file-switcher hidden';
    const artFilePrevBtn = document.createElement('button');
    artFilePrevBtn.type = 'button';
    artFilePrevBtn.className = 'rt-btn rt-arrow-btn';
    artFilePrevBtn.textContent = '‹';
    artFilePrevBtn.title = 'Previous artifact file (Shift+←)';
    const artFileCountEl = document.createElement('span');
    artFileCountEl.className = 'rt-pager-count';
    const artFileNextBtn = document.createElement('button');
    artFileNextBtn.type = 'button';
    artFileNextBtn.className = 'rt-btn rt-arrow-btn';
    artFileNextBtn.textContent = '›';
    artFileNextBtn.title = 'Next artifact file (Shift+→)';
    artFilePager.append(artFilePrevBtn, artFileCountEl, artFileNextBtn);

    const artHeaderPager = document.createElement('div');
    artHeaderPager.className = 'rt-pager-inline hidden';
    const artHeadPrevBtn = document.createElement('button');
    artHeadPrevBtn.type = 'button';
    artHeadPrevBtn.className = 'rt-btn rt-arrow-btn';
    artHeadPrevBtn.textContent = '◀';
    artHeadPrevBtn.title = 'Previous page (← Arrow)';
    const artHeadCountEl = document.createElement('span');
    artHeadCountEl.className = 'rt-pager-count';
    const artHeadNextBtn = document.createElement('button');
    artHeadNextBtn.type = 'button';
    artHeadNextBtn.className = 'rt-btn rt-arrow-btn';
    artHeadNextBtn.textContent = '▶';
    artHeadNextBtn.title = 'Next page (→ Arrow)';
    artHeaderPager.append(artHeadPrevBtn, artHeadCountEl, artHeadNextBtn);

    const artPageModeBtn = document.createElement('button');
    artPageModeBtn.type = 'button';
    artPageModeBtn.className = 'rt-btn hidden';
    artPageModeBtn.textContent = '📜 Scroll';
    artPageModeBtn.title = 'Switch between Paged view (← / → flip) and Continuous Scroll';

    const artToggleRawBtn = document.createElement('button');
    artToggleRawBtn.type = 'button';
    artToggleRawBtn.className = 'rt-btn';
    artToggleRawBtn.textContent = 'Raw Source';

    const artCopyBtn = document.createElement('button');
    artCopyBtn.type = 'button';
    artCopyBtn.className = 'rt-btn';
    artCopyBtn.textContent = 'Copy';

    const artCloseBtn = document.createElement('button');
    artCloseBtn.type = 'button';
    artCloseBtn.className = 'rt-btn';
    artCloseBtn.textContent = '✕';

    artControls.append(
      artFilePager,
      artHeaderPager,
      artPageModeBtn,
      artToggleRawBtn,
      artCopyBtn,
      artCloseBtn
    );
    artHeader.append(artTitleWrap, artControls);

    const artStageWrap = document.createElement('div');
    artStageWrap.className = 'rt-artifact-stage-wrap';

    const artSidePrevBtn = document.createElement('button');
    artSidePrevBtn.type = 'button';
    artSidePrevBtn.className = 'rt-side-flip-btn is-prev hidden';
    artSidePrevBtn.textContent = '◀';
    artSidePrevBtn.title = 'Previous page (← Arrow)';

    const artBody = document.createElement('div');
    artBody.className = 'rt-artifact-body';

    const artSideNextBtn = document.createElement('button');
    artSideNextBtn.type = 'button';
    artSideNextBtn.className = 'rt-side-flip-btn is-next hidden';
    artSideNextBtn.textContent = '▶';
    artSideNextBtn.title = 'Next page (→ Arrow)';

    artStageWrap.append(artSidePrevBtn, artBody, artSideNextBtn);

    const artFooter = document.createElement('div');
    artFooter.className = 'rt-artifact-footer hidden';
    const artFootPrevBtn = document.createElement('button');
    artFootPrevBtn.type = 'button';
    artFootPrevBtn.className = 'rt-btn rt-foot-nav-btn';
    artFootPrevBtn.textContent = '◀ Prev';
    const artFootLabel = document.createElement('div');
    artFootLabel.className = 'rt-artifact-foot-label';
    const artFootNextBtn = document.createElement('button');
    artFootNextBtn.type = 'button';
    artFootNextBtn.className = 'rt-btn rt-foot-nav-btn';
    artFootNextBtn.textContent = 'Next ▶';
    artFooter.append(artFootPrevBtn, artFootLabel, artFootNextBtn);

    artSheet.append(artHeader, artStageWrap, artFooter);
    artModal.appendChild(artSheet);

    const artNavState = {
      stepPrimary: null,
      stepFile: null,
    };

    const triggerArtPrimaryStep = (delta) => {
      if (typeof artNavState.stepPrimary === 'function') {
        artNavState.stepPrimary(delta);
      }
    };
    const triggerArtFileStep = (delta) => {
      if (typeof artNavState.stepFile === 'function') {
        artNavState.stepFile(delta);
      }
    };

    artHeadPrevBtn.addEventListener('click', () => triggerArtPrimaryStep(-1));
    artHeadNextBtn.addEventListener('click', () => triggerArtPrimaryStep(1));
    artSidePrevBtn.addEventListener('click', () => triggerArtPrimaryStep(-1));
    artSideNextBtn.addEventListener('click', () => triggerArtPrimaryStep(1));
    artFootPrevBtn.addEventListener('click', () => triggerArtPrimaryStep(-1));
    artFootNextBtn.addEventListener('click', () => triggerArtPrimaryStep(1));
    artFilePrevBtn.addEventListener('click', () => triggerArtFileStep(-1));
    artFileNextBtn.addEventListener('click', () => triggerArtFileStep(1));
    attachHorizontalSwipe(artBody, (delta) => triggerArtPrimaryStep(delta));

    const closeArtModal = () => {
      artModal.classList.add('hidden');
      artBody.innerHTML = '';
      artHeaderPager.classList.add('hidden');
      artFilePager.classList.add('hidden');
      artPageModeBtn.classList.add('hidden');
      artSidePrevBtn.classList.add('hidden');
      artSideNextBtn.classList.add('hidden');
      artFooter.classList.add('hidden');
      artNavState.stepPrimary = null;
      artNavState.stepFile = null;
    };

    artCloseBtn.addEventListener('click', closeArtModal);
    artModal.addEventListener('click', (e) => {
      if (e.target === artModal) closeArtModal();
    });

    window.addEventListener(
      'keydown',
      (e) => {
        const lbOpen = !lightbox.classList.contains('hidden');
        const artOpen = !artModal.classList.contains('hidden');
        if (!lbOpen && !artOpen) return;

        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          if (lbOpen) closeLightbox();
          else closeArtModal();
          return;
        }

        if (isEditableTarget(e.target) || e.ctrlKey || e.altKey || e.metaKey) {
          return;
        }

        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          const delta = e.key === 'ArrowLeft' ? -1 : 1;
          if (lbOpen) {
            if (lbState.gallery.length > 1 && !lbImg.classList.contains('is-zoomed')) {
              e.preventDefault();
              e.stopPropagation();
              stepLightbox(delta);
            }
            return;
          }
          if (artOpen) {
            e.preventDefault();
            e.stopPropagation();
            if (e.shiftKey && typeof artNavState.stepFile === 'function') {
              artNavState.stepFile(delta);
            } else {
              triggerArtPrimaryStep(delta);
            }
          }
        }
      },
      true
    );

    document.body.append(artModal, lightbox);

    modalsSingleton = {
      lightbox,
      lbImg,
      lbTitle,
      lbZoomBtn,
      artModal,
      artNameEl,
      artPathEl,
      artBody,
      artHeaderPager,
      artHeadPrevBtn,
      artHeadCountEl,
      artHeadNextBtn,
      artFilePager,
      artFilePrevBtn,
      artFileCountEl,
      artFileNextBtn,
      artPageModeBtn,
      artSidePrevBtn,
      artSideNextBtn,
      artFooter,
      artFootPrevBtn,
      artFootLabel,
      artFootNextBtn,
      artNavState,
      artToggleRawBtn,
      artCopyBtn,
      openImage(src, caption, opts = {}) {
        if (!src) return;
        const ctx = opts && opts.ctx ? opts.ctx : null;
        const filePath = (opts && opts.filePath) || '';
        let gallery = Array.isArray(opts && opts.gallery) ? opts.gallery.slice() : [];
        if (gallery.length === 0 && ctx && Array.isArray(ctx.artifactsList)) {
          const pics = categorizeItems(ctx.artifactsList).picture;
          if (pics.length > 1) {
            gallery = pics.map((p) => ({
              path: p.path,
              src: p.path === filePath ? src : '',
              caption: p.name || posixBasename(p.path),
            }));
          }
        }
        let idx = 0;
        if (gallery.length > 0) {
          const foundIdx = gallery.findIndex(
            (g) => (filePath && g.path === filePath) || (src && g.src === src)
          );
          if (foundIdx >= 0) {
            idx = foundIdx;
            gallery[idx].src = src;
          } else {
            gallery.unshift({ src, path: filePath, caption: caption || 'Image Preview' });
            idx = 0;
          }
        } else {
          gallery = [{ src, path: filePath, caption: caption || 'Image Preview' }];
        }
        lbState.gallery = gallery;
        lbState.idx = idx;
        lbState.ctx = ctx;
        lbState.reqToken += 1;

        lbImg.classList.remove('is-zoomed');
        lbZoomBtn.textContent = '🔍 1:1 Zoom';
        lbImg.src = src;
        lbTitle.textContent = gallery[idx].caption || caption || 'Image Preview';
        syncLightboxGalleryUi();
        lightbox.classList.remove('hidden');
      },
    };
    return modalsSingleton;
  }

  async function resolveAssetSrc(ctx, filePath) {
    if (!ctx || typeof ctx.loadAssetUrl !== 'function' || !filePath) return '';
    const key = `${ctx.sessionId}:${filePath}`;
    if (assetDataCache.has(key)) {
      return assetDataCache.get(key);
    }
    const p = Promise.resolve(ctx.loadAssetUrl(ctx.sessionId, filePath)).catch(() => '');
    assetDataCache.set(key, p);
    const res = await p;
    if (!res) assetDataCache.delete(key);
    return res || '';
  }

  function copyWithButtonFeedback(ctx, text, btnEl, defaultLabel = 'Copy') {
    if (ctx && typeof ctx.onCopyText === 'function') {
      ctx.onCopyText(text);
    } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    if (btnEl) {
      btnEl.textContent = 'Copied ✓';
      setTimeout(() => {
        btnEl.textContent = defaultLabel;
      }, 1300);
    }
  }

  function resolveSiblingArtifacts(ctx, filePath, explicitSiblings = null) {
    if (Array.isArray(explicitSiblings) && explicitSiblings.length > 0) {
      return explicitSiblings;
    }
    if (!ctx || !Array.isArray(ctx.artifactsList) || ctx.artifactsList.length === 0) {
      return [];
    }
    const groups = categorizeItems(ctx.artifactsList);
    if (groups.artifact.some((a) => a.path === filePath)) return groups.artifact;
    if (groups.document.some((a) => a.path === filePath)) return groups.document;
    if (groups.picture.some((a) => a.path === filePath)) return groups.picture;
    const nonPics = [...groups.artifact, ...groups.document];
    return nonPics.length > 0 ? nonPics : ctx.artifactsList;
  }

  async function openArtifactModal(ctx, filePath, displayName = '', navOpts = {}) {
    const modals = ensureModals();
    if (!modals || !ctx || typeof ctx.readArtifact !== 'function') return;

    const siblings = resolveSiblingArtifacts(ctx, filePath, navOpts && navOpts.siblings);
    const siblingIdx = siblings.findIndex((item) => item && item.path === filePath);
    const hasMultiFiles = siblings.length > 1 && siblingIdx >= 0;

    modals.artNameEl.textContent = `📄 ${displayName || posixBasename(filePath) || 'Artifact'}`;
    modals.artPathEl.textContent = filePath;
    modals.artBody.innerHTML = '';
    const loading = document.createElement('div');
    loading.className = 'rt-loading';
    loading.textContent = 'Loading artifact…';
    modals.artBody.appendChild(loading);
    modals.artHeaderPager.classList.add('hidden');
    modals.artFilePager.classList.add('hidden');
    modals.artPageModeBtn.classList.add('hidden');
    modals.artSidePrevBtn.classList.add('hidden');
    modals.artSideNextBtn.classList.add('hidden');
    modals.artFooter.classList.add('hidden');
    modals.artToggleRawBtn.classList.add('hidden');
    modals.artCopyBtn.classList.add('hidden');
    modals.artNavState.stepPrimary = null;
    modals.artNavState.stepFile = null;
    modals.artModal.classList.remove('hidden');

    const stepSiblingFile = (delta) => {
      if (!hasMultiFiles) return false;
      const nextFileIdx = siblingIdx + delta;
      if (nextFileIdx < 0 || nextFileIdx >= siblings.length) return false;
      const target = siblings[nextFileIdx];
      if (!target || !target.path) return false;
      openArtifactModal(ctx, target.path, target.name || posixBasename(target.path), {
        siblings,
      });
      return true;
    };

    const bindSinglePageFileNavigation = () => {
      if (!hasMultiFiles) return;
      const atStart = siblingIdx <= 0;
      const atEnd = siblingIdx >= siblings.length - 1;
      const countText = `${siblingIdx + 1} / ${siblings.length}`;

      modals.artHeaderPager.classList.remove('hidden');
      modals.artHeadCountEl.textContent = countText;
      modals.artHeadPrevBtn.disabled = atStart;
      modals.artHeadNextBtn.disabled = atEnd;
      modals.artHeadPrevBtn.title = 'Previous artifact (← Arrow)';
      modals.artHeadNextBtn.title = 'Next artifact (→ Arrow)';

      modals.artSidePrevBtn.classList.remove('hidden');
      modals.artSideNextBtn.classList.remove('hidden');
      modals.artSidePrevBtn.disabled = atStart;
      modals.artSideNextBtn.disabled = atEnd;

      modals.artFooter.classList.remove('hidden');
      modals.artFootPrevBtn.disabled = atStart;
      modals.artFootNextBtn.disabled = atEnd;
      modals.artFootLabel.textContent = `Artifact ${siblingIdx + 1} of ${siblings.length}  ·  Use ← / → keys`;

      modals.artNavState.stepPrimary = (delta) => stepSiblingFile(delta);
      modals.artNavState.stepFile = (delta) => stepSiblingFile(delta);
    };

    try {
      const res = await ctx.readArtifact(ctx.sessionId, filePath);
      modals.artBody.innerHTML = '';

      if (!res || !res.ok) {
        const errEl = document.createElement('div');
        errEl.className = 'rt-error-box';
        errEl.textContent = (res && res.error) || 'Artifact could not be loaded.';
        modals.artBody.appendChild(errEl);
        bindSinglePageFileNavigation();
        return;
      }

      modals.artNameEl.textContent = `${res.kind === 'image' ? '🖼' : '📄'} ${res.name || displayName}`;
      modals.artPathEl.textContent = res.path || filePath;

      if (res.kind === 'image') {
        const imgUrl = res.dataUrl || res.assetUrl || (await resolveAssetSrc(ctx, res.path || filePath));
        const imgWrap = document.createElement('div');
        imgWrap.className = 'rt-art-image-center';
        const img = document.createElement('img');
        img.className = 'rt-art-full-img';
        img.src = imgUrl;
        img.alt = res.name || '';
        img.addEventListener('click', () =>
          modals.openImage(imgUrl, res.name, { ctx, filePath: res.path || filePath })
        );
        imgWrap.appendChild(img);
        modals.artBody.appendChild(imgWrap);
        bindSinglePageFileNavigation();
        return;
      }

      if (res.kind === 'pdf') {
        const pdfUrl = res.dataUrl || res.assetUrl || (await resolveAssetSrc(ctx, res.path || filePath));
        const note = document.createElement('div');
        note.className = 'rt-prose';
        const link = document.createElement('a');
        link.href = pdfUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.className = 'rt-file-pill';
        link.textContent = `📑 Open ${res.name} in PDF viewer ↗`;
        note.appendChild(link);
        modals.artBody.appendChild(note);
        bindSinglePageFileNavigation();
        return;
      }

      const rawContent = String(res.content || '');
      const artBaseDir = posixDirname(res.path || filePath);
      const artCtx = { ...ctx, baseDir: artBaseDir };
      const renderedEl = document.createElement('div');
      renderedEl.className = 'rt-prose rt-artifact-prose';

      const isMarkdown =
        res.kind === 'markdown' || /\.(?:md|markdown)$/i.test(res.name || filePath);
      const pages = isMarkdown ? splitMarkdownIntoPages(rawContent) : [rawContent];
      const hasMultiPages = isMarkdown && pages.length > 1;

      let pagedMode = hasMultiPages ? getArtifactPagedPref() : false;
      let pageIdx = 0;
      let showingRaw = false;

      const rawPre = document.createElement('pre');
      rawPre.className = 'rt-raw-source hidden';
      rawPre.textContent = rawContent;

      modals.artBody.append(renderedEl, rawPre);

      const renderActiveArtifactView = () => {
        renderedEl.innerHTML = '';
        if (isMarkdown) {
          const mdSlice = pagedMode && hasMultiPages ? pages[pageIdx] || '' : rawContent;
          renderMarkdownInto(renderedEl, mdSlice, artCtx);
        } else {
          renderedEl.appendChild(
            buildCodeFenceDom(
              { lang: (res.name || '').split('.').pop() || 'text', code: rawContent },
              artCtx
            )
          );
        }
        modals.artBody.scrollTop = 0;
        syncArtifactNavControls();
      };

      const syncArtifactNavControls = () => {
        const activePaged = Boolean(hasMultiPages && pagedMode && !showingRaw);

        modals.artPageModeBtn.classList.toggle('hidden', !hasMultiPages || showingRaw);
        if (hasMultiPages) {
          modals.artPageModeBtn.textContent = pagedMode ? '📜 All Pages' : `📖 Paged (${pages.length})`;
        }

        if (activePaged) {
          const atFirstPage = pageIdx <= 0;
          const atLastPage = pageIdx >= pages.length - 1;
          modals.artHeaderPager.classList.remove('hidden');
          modals.artHeadCountEl.textContent = `Page ${pageIdx + 1} / ${pages.length}`;
          modals.artHeadPrevBtn.disabled = atFirstPage;
          modals.artHeadNextBtn.disabled = atLastPage;
          modals.artHeadPrevBtn.title = 'Previous page (← Arrow)';
          modals.artHeadNextBtn.title = 'Next page (→ Arrow)';

          modals.artSidePrevBtn.classList.remove('hidden');
          modals.artSideNextBtn.classList.remove('hidden');
          modals.artSidePrevBtn.disabled = atFirstPage;
          modals.artSideNextBtn.disabled = atLastPage;

          modals.artFooter.classList.remove('hidden');
          modals.artFootPrevBtn.disabled = atFirstPage;
          modals.artFootNextBtn.disabled = atLastPage;
          modals.artFootLabel.textContent = `Page ${pageIdx + 1} of ${pages.length}  ·  Use ← / → arrow keys`;

          if (hasMultiFiles) {
            modals.artFilePager.classList.remove('hidden');
            modals.artFileCountEl.textContent = `📄 ${siblingIdx + 1}/${siblings.length}`;
            modals.artFilePrevBtn.disabled = siblingIdx <= 0;
            modals.artFileNextBtn.disabled = siblingIdx >= siblings.length - 1;
          } else {
            modals.artFilePager.classList.add('hidden');
          }
        } else if (hasMultiFiles) {
          modals.artFilePager.classList.add('hidden');
          const atStart = siblingIdx <= 0;
          const atEnd = siblingIdx >= siblings.length - 1;
          modals.artHeaderPager.classList.remove('hidden');
          modals.artHeadCountEl.textContent = `${siblingIdx + 1} / ${siblings.length}`;
          modals.artHeadPrevBtn.disabled = atStart;
          modals.artHeadNextBtn.disabled = atEnd;
          modals.artHeadPrevBtn.title = 'Previous artifact (← Arrow)';
          modals.artHeadNextBtn.title = 'Next artifact (→ Arrow)';

          modals.artSidePrevBtn.classList.remove('hidden');
          modals.artSideNextBtn.classList.remove('hidden');
          modals.artSidePrevBtn.disabled = atStart;
          modals.artSideNextBtn.disabled = atEnd;

          modals.artFooter.classList.remove('hidden');
          modals.artFootPrevBtn.disabled = atStart;
          modals.artFootNextBtn.disabled = atEnd;
          modals.artFootLabel.textContent = `Artifact ${siblingIdx + 1} of ${siblings.length}  ·  Use ← / → arrow keys`;
        } else {
          // Single-page or scroll-mode single artifact: check if an inline carousel exists inside renderedEl
          const innerCarousel = !showingRaw ? renderedEl.querySelector('.rt-carousel') : null;
          if (innerCarousel && typeof innerCarousel._getSlideInfo === 'function') {
            const info = innerCarousel._getSlideInfo();
            modals.artHeaderPager.classList.remove('hidden');
            modals.artHeadCountEl.textContent = `Slide ${info.index + 1} / ${info.total}`;
            modals.artHeadPrevBtn.disabled = info.index <= 0;
            modals.artHeadNextBtn.disabled = info.index >= info.total - 1;
            modals.artSidePrevBtn.classList.remove('hidden');
            modals.artSideNextBtn.classList.remove('hidden');
            modals.artSidePrevBtn.disabled = info.index <= 0;
            modals.artSideNextBtn.disabled = info.index >= info.total - 1;
            modals.artFooter.classList.remove('hidden');
            modals.artFootPrevBtn.disabled = info.index <= 0;
            modals.artFootNextBtn.disabled = info.index >= info.total - 1;
            modals.artFootLabel.textContent = `Slide ${info.index + 1} of ${info.total}  ·  Use ← / → arrow keys`;
          } else {
            modals.artHeaderPager.classList.add('hidden');
            modals.artFilePager.classList.add('hidden');
            modals.artSidePrevBtn.classList.add('hidden');
            modals.artSideNextBtn.classList.add('hidden');
            modals.artFooter.classList.add('hidden');
          }
        }
      };

      modals.artNavState.stepFile = (delta) => stepSiblingFile(delta);
      modals.artNavState.stepPrimary = (delta) => {
        // 1. If an embedded carousel on the current page can step in `delta` direction, advance its slide first
        if (!showingRaw) {
          const innerCarousel = renderedEl.querySelector('.rt-carousel');
          if (innerCarousel && typeof innerCarousel._stepSlide === 'function') {
            if (innerCarousel._stepSlide(delta)) {
              syncArtifactNavControls();
              return;
            }
          }
        }

        // 2. If in Paged Markdown mode, flip pages cleanly
        if (hasMultiPages && pagedMode && !showingRaw) {
          const nextPage = pageIdx + delta;
          if (nextPage >= 0 && nextPage < pages.length) {
            pageIdx = nextPage;
            renderActiveArtifactView();
          }
          return;
        }

        // 3. If multiple sibling artifacts exist, flip to previous/next artifact
        if (hasMultiFiles) {
          stepSiblingFile(delta);
          return;
        }

        // 4. Fallback for scrollable single-file Continuous / Raw / Data artifacts: viewport page step
        if (modals.artBody.scrollHeight > modals.artBody.clientHeight + 20) {
          modals.artBody.scrollBy({
            top: delta * Math.round(modals.artBody.clientHeight * 0.86),
            behavior: 'smooth',
          });
        }
      };

      modals.artPageModeBtn.onclick = () => {
        pagedMode = !pagedMode;
        setArtifactPagedPref(pagedMode);
        renderActiveArtifactView();
      };

      renderActiveArtifactView();

      modals.artToggleRawBtn.classList.toggle('hidden', !isMarkdown);
      modals.artToggleRawBtn.textContent = 'Raw Source';
      modals.artToggleRawBtn.onclick = () => {
        showingRaw = !showingRaw;
        renderedEl.classList.toggle('hidden', showingRaw);
        rawPre.classList.toggle('hidden', !showingRaw);
        modals.artToggleRawBtn.textContent = showingRaw ? 'Rendered View' : 'Raw Source';
        syncArtifactNavControls();
      };

      modals.artCopyBtn.classList.remove('hidden');
      modals.artCopyBtn.textContent = 'Copy';
      modals.artCopyBtn.onclick = () => {
        copyWithButtonFeedback(ctx, rawContent, modals.artCopyBtn, 'Copy');
      };
    } catch (err) {
      modals.artBody.innerHTML = '';
      const errEl = document.createElement('div');
      errEl.className = 'rt-error-box';
      errEl.textContent = err.message || 'Failed to read artifact.';
      modals.artBody.appendChild(errEl);
      bindSinglePageFileNavigation();
    }
  }

  // ==========================================================================
  // 3. SAFE DOM BUILDERS FOR BLOCK & INLINE NODES
  // ==========================================================================

  function appendTextWithBreaks(parent, value) {
    const parts = String(value || '').split('\n');
    parts.forEach((part, idx) => {
      if (part) parent.appendChild(document.createTextNode(part));
      if (idx < parts.length - 1) parent.appendChild(document.createElement('br'));
    });
  }

  function buildImageFigureDom(alt, rawSrc, ctx) {
    const fig = document.createElement('figure');
    fig.className = 'rt-img-card';

    const img = document.createElement('img');
    img.className = 'rt-inline-img';
    img.alt = alt || posixBasename(rawSrc) || 'CLI Image';
    img.loading = 'lazy';
    keepPinnedOnMediaLoad(img);

    const local = resolveLocalPath(rawSrc, ctx && ctx.baseDir);
    const extUrl = !local ? sanitizeExternalUrl(rawSrc) : '';

    if (local) {
      resolveAssetSrc(ctx, local.filePath).then((resolvedUrl) => {
        if (resolvedUrl) {
          img.src = resolvedUrl;
          img.addEventListener('click', () => {
            const modals = ensureModals();
            if (modals) {
              modals.openImage(resolvedUrl, alt || posixBasename(local.filePath), {
                ctx,
                filePath: local.filePath,
              });
            }
          });
        } else {
          fig.classList.add('is-broken');
        }
      });
    } else if (extUrl) {
      img.src = extUrl;
      img.addEventListener('click', () => {
        const modals = ensureModals();
        if (modals) modals.openImage(extUrl, alt || extUrl, { ctx });
      });
    }

    fig.appendChild(img);
    if (alt) {
      const cap = document.createElement('figcaption');
      cap.className = 'rt-img-caption';
      cap.textContent = alt;
      fig.appendChild(cap);
    }
    return fig;
  }

  function renderInlineTokensInto(parent, tokens, ctx) {
    for (const tok of tokens) {
      switch (tok.type) {
        case 'text':
          appendTextWithBreaks(parent, tok.value);
          break;

        case 'code': {
          const codeNavHref = parseNavigableAddress(String(tok.code || '').trim(), ctx);
          if (codeNavHref) {
            const a = document.createElement('a');
            a.className = 'rt-link rt-code-link';
            a.href = codeNavHref;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.title = `Open ${codeNavHref}`;
            const c = document.createElement('code');
            c.className = 'rt-inline-code';
            c.textContent = tok.code;
            a.appendChild(c);
            if (ctx && typeof ctx.onOpenExternalUrl === 'function') {
              a.addEventListener('click', (e) => {
                e.preventDefault();
                ctx.onOpenExternalUrl(codeNavHref);
              });
            }
            parent.appendChild(a);
            break;
          }
          const c = document.createElement('code');
          c.className = 'rt-inline-code';
          c.textContent = tok.code;
          parent.appendChild(c);
          break;
        }

        case 'bold': {
          const b = document.createElement('strong');
          renderInlineTokensInto(b, tok.children, ctx);
          parent.appendChild(b);
          break;
        }

        case 'italic': {
          const em = document.createElement('em');
          renderInlineTokensInto(em, tok.children, ctx);
          parent.appendChild(em);
          break;
        }

        case 'bold_italic': {
          const b = document.createElement('strong');
          const em = document.createElement('em');
          renderInlineTokensInto(em, tok.children, ctx);
          b.appendChild(em);
          parent.appendChild(b);
          break;
        }

        case 'strike': {
          const del = document.createElement('del');
          renderInlineTokensInto(del, tok.children, ctx);
          parent.appendChild(del);
          break;
        }

        case 'image': {
          parent.appendChild(buildImageFigureDom(tok.alt, tok.src, ctx));
          break;
        }

        case 'autolink': {
          const safeHref = sanitizeExternalUrl(tok.href, ctx);
          if (!safeHref) {
            appendTextWithBreaks(parent, tok.display || tok.href);
            break;
          }
          const a = document.createElement('a');
          a.className = 'rt-link';
          a.href = safeHref;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.title = `Open ${safeHref}`;
          a.textContent = tok.display || safeHref;
          if (ctx && typeof ctx.onOpenExternalUrl === 'function') {
            a.addEventListener('click', (e) => {
              e.preventDefault();
              ctx.onOpenExternalUrl(safeHref);
            });
          }
          parent.appendChild(a);
          break;
        }

        case 'link': {
          const local = resolveLocalPath(tok.href, ctx && ctx.baseDir);
          if (local) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'rt-file-pill';
            const base = posixBasename(local.filePath) || local.filePath;
            const isImg = IMAGE_EXT_RE.test(local.filePath);
            const isPreviewDoc = PREVIEWABLE_DOC_EXT_RE.test(local.filePath);
            const knownArtifact =
              ctx &&
              ctx.authorizedPathSet &&
              ctx.authorizedPathSet.has(local.filePath);
            const isBrainFile =
              local.filePath.includes('/antigravity-cli/brain/') ||
              local.filePath.includes('/.claude/plans/');

            const canPreviewInModal = (isImg || isPreviewDoc) && (knownArtifact || isBrainFile);
            btn.title = canPreviewInModal
              ? `Preview ${local.filePath}`
              : `${local.filePath}${local.lineAnchor ? ':' + local.lineAnchor : ''} (click to copy path)`;

            const iconSpan = document.createElement('span');
            iconSpan.className = 'rt-file-pill-icon';
            iconSpan.textContent = isImg ? '🖼' : canPreviewInModal ? '📄' : '⌘';

            const labelSpan = document.createElement('span');
            labelSpan.textContent =
              tok.label && tok.label !== local.filePath
                ? `${tok.label}${local.lineAnchor && !tok.label.includes(':') ? ':' + local.lineAnchor : ''}`
                : `${base}${local.lineAnchor ? ':' + local.lineAnchor : ''}`;

            btn.append(iconSpan, labelSpan);
            btn.addEventListener('click', () => {
              if (canPreviewInModal) {
                openArtifactModal(ctx, local.filePath, base);
              } else {
                const copyRef = local.lineAnchor
                  ? `${local.filePath}:${local.lineAnchor}`
                  : local.filePath;
                copyWithButtonFeedback(ctx, copyRef, labelSpan, labelSpan.textContent);
              }
            });
            parent.appendChild(btn);
            break;
          }

          const safeExt = sanitizeExternalUrl(tok.href, ctx);
          if (safeExt) {
            const a = document.createElement('a');
            a.className = 'rt-link';
            a.href = safeExt;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            renderInlineTokensInto(a, tok.children, ctx);
            if (ctx && typeof ctx.onOpenExternalUrl === 'function') {
              a.addEventListener('click', (e) => {
                e.preventDefault();
                ctx.onOpenExternalUrl(safeExt);
              });
            }
            parent.appendChild(a);
          } else {
            // Neutralize dangerous schemes like javascript: into plain text
            renderInlineTokensInto(parent, tok.children, ctx);
          }
          break;
        }
      }
    }
  }

  function buildCodeFenceDom(block, ctx) {
    const wrap = document.createElement('div');
    const lang = block.lang || '';
    const isDiff = lang === 'diff' || lang === 'patch';
    const isMermaid = lang === 'mermaid' || lang === 'mmd';
    wrap.className = `rt-code-block${isDiff ? ' is-diff' : ''}${isMermaid ? ' is-diagram' : ''}`;

    const head = document.createElement('div');
    head.className = 'rt-code-head';

    const langBadge = document.createElement('span');
    langBadge.className = 'rt-code-lang';
    const lineCount = block.code ? block.code.split('\n').length : 0;
    langBadge.textContent = isMermaid
      ? `◈ Mermaid Diagram · ${lineCount} lines`
      : `${lang || 'code'} · ${lineCount} line${lineCount === 1 ? '' : 's'}`;

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'rt-code-copy';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', () => {
      copyWithButtonFeedback(ctx, block.code, copyBtn, 'Copy');
    });

    head.append(langBadge, copyBtn);

    const pre = document.createElement('pre');
    pre.className = 'rt-code-pre';

    if (isDiff) {
      const codeEl = document.createElement('code');
      for (const dLine of block.code.split('\n')) {
        const lineSpan = document.createElement('span');
        lineSpan.className =
          dLine.startsWith('+') && !dLine.startsWith('+++')
            ? 'rt-diff-line rt-diff-add'
            : dLine.startsWith('-') && !dLine.startsWith('---')
              ? 'rt-diff-line rt-diff-del'
              : dLine.startsWith('@@')
                ? 'rt-diff-line rt-diff-hunk'
                : 'rt-diff-line';
        lineSpan.textContent = dLine + '\n';
        codeEl.appendChild(lineSpan);
      }
      pre.appendChild(codeEl);
    } else {
      const codeEl = document.createElement('code');
      const rawCode = String(block.code || '');
      if (!isMermaid) {
        const fenceUrlRe =
          /(https?:\/\/[^\s<>"'`]+[^\s<>"'`.,;:!?)}\]])|(?<![A-Za-z0-9._/@-])((?:\[::1\]|localhost):\d{1,5}(?:\/[^\s<>"'`]*[^\s<>"'`.,;:!?)}\]])?|(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})(?:\/[^\s<>"'`]*[^\s<>"'`.,;:!?)}\]])?)(?![A-Za-z0-9._-])/gi;
        let lastIdx = 0;
        let m;
        while ((m = fenceUrlRe.exec(rawCode)) !== null) {
          const hit = m[0];
          const navHref = parseNavigableAddress(hit, ctx);
          if (!navHref) continue;
          if (m.index > lastIdx) {
            codeEl.appendChild(document.createTextNode(rawCode.slice(lastIdx, m.index)));
          }
          const a = document.createElement('a');
          a.className = 'rt-link rt-fence-link';
          a.href = navHref;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.title = `Open ${navHref}`;
          a.textContent = hit;
          if (ctx && typeof ctx.onOpenExternalUrl === 'function') {
            a.addEventListener('click', (e) => {
              e.preventDefault();
              ctx.onOpenExternalUrl(navHref);
            });
          }
          codeEl.appendChild(a);
          lastIdx = fenceUrlRe.lastIndex;
        }
        if (lastIdx === 0) {
          codeEl.textContent = rawCode;
        } else if (lastIdx < rawCode.length) {
          codeEl.appendChild(document.createTextNode(rawCode.slice(lastIdx)));
        }
      } else {
        codeEl.textContent = rawCode;
      }
      pre.appendChild(codeEl);
    }

    wrap.append(head, pre);
    return wrap;
  }

  function buildCarouselDom(block, ctx) {
    const wrap = document.createElement('div');
    wrap.className = 'rt-carousel';
    wrap.tabIndex = 0;

    let activeIdx = 0;
    const total = block.slides.length;

    const nav = document.createElement('div');
    nav.className = 'rt-carousel-nav';

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'rt-btn';
    prevBtn.textContent = '◀ Prev';
    prevBtn.title = 'Previous slide (← Arrow)';

    const counter = document.createElement('span');
    counter.className = 'rt-carousel-count';

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'rt-btn';
    nextBtn.textContent = 'Next ▶';
    nextBtn.title = 'Next slide (→ Arrow)';

    nav.append(prevBtn, counter, nextBtn);

    const stage = document.createElement('div');
    stage.className = 'rt-carousel-stage';

    const slideEls = block.slides.map((slideBlocks) => {
      const sEl = document.createElement('div');
      sEl.className = 'rt-carousel-slide hidden';
      renderBlocksInto(sEl, slideBlocks, ctx);
      stage.appendChild(sEl);
      return sEl;
    });

    const syncSlide = () => {
      counter.textContent = `Slide ${activeIdx + 1} of ${total}`;
      prevBtn.disabled = activeIdx === 0;
      nextBtn.disabled = activeIdx === total - 1;
      slideEls.forEach((el, idx) => el.classList.toggle('hidden', idx !== activeIdx));
    };

    const stepSlide = (delta) => {
      const next = activeIdx + delta;
      if (next < 0 || next >= total) return false;
      activeIdx = next;
      syncSlide();
      return true;
    };

    wrap._stepSlide = stepSlide;
    wrap._getSlideInfo = () => ({ index: activeIdx, total });

    prevBtn.addEventListener('click', () => stepSlide(-1));
    nextBtn.addEventListener('click', () => stepSlide(1));
    wrap.addEventListener('keydown', (e) => {
      if (isEditableTarget(e.target) || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key === 'ArrowLeft') {
        if (stepSlide(-1)) {
          e.preventDefault();
          e.stopPropagation();
        }
      } else if (e.key === 'ArrowRight') {
        if (stepSlide(1)) {
          e.preventDefault();
          e.stopPropagation();
        }
      }
    });
    attachHorizontalSwipe(stage, (delta) => stepSlide(delta));

    syncSlide();
    wrap.append(nav, stage);
    return wrap;
  }

  function renderBlocksInto(container, blocks, ctx) {
    for (const block of blocks) {
      switch (block.type) {
        case 'heading': {
          const lvl = Math.max(1, Math.min(6, block.level));
          const h = document.createElement(`h${lvl}`);
          h.className = `rt-h rt-h${lvl}`;
          renderInlineTokensInto(h, tokenizeInline(block.text), ctx);
          container.appendChild(h);
          break;
        }

        case 'paragraph': {
          const p = document.createElement('p');
          p.className = 'rt-p';
          renderInlineTokensInto(p, tokenizeInline(block.text), ctx);
          container.appendChild(p);
          break;
        }

        case 'hr': {
          const hr = document.createElement('hr');
          hr.className = 'rt-hr';
          container.appendChild(hr);
          break;
        }

        case 'fence': {
          container.appendChild(buildCodeFenceDom(block, ctx));
          break;
        }

        case 'carousel': {
          container.appendChild(buildCarouselDom(block, ctx));
          break;
        }

        case 'alert': {
          const meta = ALERT_META[block.alertKind] || ALERT_META.NOTE;
          const box = document.createElement('div');
          box.className = `rt-alert ${meta.cls}`;
          const head = document.createElement('div');
          head.className = 'rt-alert-title';
          head.textContent = `${meta.icon} ${meta.label}`;
          const body = document.createElement('div');
          body.className = 'rt-alert-body';
          renderBlocksInto(body, block.blocks, ctx);
          box.append(head, body);
          container.appendChild(box);
          break;
        }

        case 'blockquote': {
          const bq = document.createElement('blockquote');
          bq.className = 'rt-blockquote';
          renderBlocksInto(bq, block.blocks, ctx);
          container.appendChild(bq);
          break;
        }

        case 'table': {
          const scrollWrap = document.createElement('div');
          scrollWrap.className = 'rt-table-wrap';
          const tbl = document.createElement('table');
          tbl.className = 'rt-table';

          const thead = document.createElement('thead');
          const trHead = document.createElement('tr');
          block.headers.forEach((hdrText, colIdx) => {
            const th = document.createElement('th');
            if (block.aligns[colIdx]) th.style.textAlign = block.aligns[colIdx];
            renderInlineTokensInto(th, tokenizeInline(hdrText), ctx);
            trHead.appendChild(th);
          });
          thead.appendChild(trHead);
          tbl.appendChild(thead);

          const tbody = document.createElement('tbody');
          for (const row of block.rows) {
            const tr = document.createElement('tr');
            block.headers.forEach((_h, colIdx) => {
              const td = document.createElement('td');
              if (block.aligns[colIdx]) td.style.textAlign = block.aligns[colIdx];
              renderInlineTokensInto(td, tokenizeInline(row[colIdx] || ''), ctx);
              tr.appendChild(td);
            });
            tbody.appendChild(tr);
          }
          tbl.appendChild(tbody);
          scrollWrap.appendChild(tbl);
          container.appendChild(scrollWrap);
          break;
        }

        case 'list': {
          const listEl = document.createElement(block.ordered ? 'ol' : 'ul');
          listEl.className = block.ordered ? 'rt-list rt-ol' : 'rt-list rt-ul';
          if (block.ordered && block.start > 1) listEl.start = block.start;

          for (const item of block.items) {
            const li = document.createElement('li');
            li.className = 'rt-li';
            if (item.checked !== null) {
              li.classList.add('rt-task-li');
              const chk = document.createElement('span');
              chk.className =
                item.checked === true
                  ? 'rt-task-box is-done'
                  : item.checked === 'progress'
                    ? 'rt-task-box is-progress'
                    : 'rt-task-box';
              chk.textContent =
                item.checked === true ? '✓' : item.checked === 'progress' ? '●' : '○';
              li.appendChild(chk);
            }
            const span = document.createElement('span');
            span.className = 'rt-li-content';
            renderInlineTokensInto(span, tokenizeInline(item.text), ctx);
            li.appendChild(span);

            if (item.subBlocks && item.subBlocks.length > 0) {
              const subWrap = document.createElement('div');
              subWrap.className = 'rt-li-sub';
              renderBlocksInto(subWrap, item.subBlocks, ctx);
              li.appendChild(subWrap);
            }
            listEl.appendChild(li);
          }
          container.appendChild(listEl);
          break;
        }
      }
    }
  }

  function renderMarkdownInto(container, markdownText, ctx = {}) {
    const blocks = parseMarkdownBlocks(markdownText);
    renderBlocksInto(container, blocks, ctx);
    return container;
  }

  // ==========================================================================
  // 4. STICKY CATEGORIZED TYPE DRAWERS, TOOL TOGGLE & COMPACTION CARDS
  // ==========================================================================

  function categorizeItems(artifacts) {
    const groups = {
      artifact: [],
      picture: [],
      document: [],
    };
    for (const item of artifacts || []) {
      if (!item || !item.path) continue;
      const cat =
        item.category === 'picture' || item.kind === 'image'
          ? 'picture'
          : item.category === 'document' || item.kind === 'pdf' || item.kind === 'data'
            ? 'document'
            : 'artifact';
      groups[cat].push(item);
    }
    return groups;
  }

  function countFeedTools(feedItems) {
    let total = 0;
    for (const f of feedItems || []) {
      if (!f) continue;
      if (Array.isArray(f.tools)) {
        const nonQ = f.tools.filter((t) => t && t.kind !== 'question' && t.kind !== 'artifact');
        total += nonQ.length;
      } else if (f.kind === 'tool') {
        total += 1;
      }
    }
    return total;
  }

  function buildStickyControlDockDom(containerEl, artifacts, feedItems, ctx) {
    const groups = categorizeItems(artifacts);
    const toolCount = countFeedTools(feedItems);
    const totalMedia =
      groups.artifact.length + groups.picture.length + groups.document.length;

    if (totalMedia === 0 && toolCount === 0 && (!feedItems || feedItems.length === 0)) {
      return null;
    }

    const dock = document.createElement('div');
    dock.className = 'rt-sticky-dock';

    const bar = document.createElement('div');
    bar.className = 'rt-toolbar-row';

    const tabsWrap = document.createElement('div');
    tabsWrap.className = 'rt-drawer-tabs';

    const drawerSpecs = [
      {
        key: 'artifact',
        icon: '📄',
        label: 'Artifacts',
        fullTitle: 'Artifacts & Plans',
        items: groups.artifact,
      },
      {
        key: 'picture',
        icon: '🖼',
        label: 'Pictures',
        fullTitle: 'Pictures & Diagrams',
        items: groups.picture,
      },
      {
        key: 'document',
        icon: '📎',
        label: 'Documents',
        fullTitle: 'Attached & Data Documents',
        items: groups.document,
      },
    ];

    const drawerHost = document.createElement('div');
    drawerHost.className = 'rt-type-drawer hidden';

    let activeDrawer = openDrawerBySession.get(ctx.sessionId) || null;
    if (activeDrawer && groups[activeDrawer] && groups[activeDrawer].length === 0) {
      activeDrawer = null;
      openDrawerBySession.set(ctx.sessionId, null);
    }

    const tabBtns = new Map();

    const renderOpenDrawer = () => {
      for (const [k, btn] of tabBtns.entries()) {
        btn.classList.toggle('is-open', k === activeDrawer);
      }
      if (!activeDrawer) {
        drawerHost.classList.add('hidden');
        drawerHost.innerHTML = '';
        return;
      }

      const spec = drawerSpecs.find((s) => s.key === activeDrawer);
      if (!spec || spec.items.length === 0) {
        drawerHost.classList.add('hidden');
        drawerHost.innerHTML = '';
        return;
      }

      drawerHost.classList.remove('hidden');
      drawerHost.innerHTML = '';

      const dHead = document.createElement('div');
      dHead.className = 'rt-drawer-head';
      const dTitle = document.createElement('span');
      dTitle.className = 'rt-drawer-title';
      dTitle.textContent = `${spec.icon} ${spec.fullTitle} (${spec.items.length})`;

      const dClose = document.createElement('button');
      dClose.type = 'button';
      dClose.className = 'rt-drawer-close';
      dClose.textContent = '✕ Close';
      dClose.addEventListener('click', () => {
        activeDrawer = null;
        openDrawerBySession.set(ctx.sessionId, null);
        renderOpenDrawer();
      });
      dHead.append(dTitle, dClose);

      const dBody = document.createElement('div');
      dBody.className =
        spec.key === 'picture' ? 'rt-drawer-grid is-pictures' : 'rt-drawer-grid is-docs';

      for (const art of spec.items) {
        if (spec.key === 'picture') {
          const card = document.createElement('button');
          card.type = 'button';
          card.className = 'rt-art-thumb-card';
          card.title = art.summary ? `${art.name} — ${art.summary}` : art.name;

          const thumb = document.createElement('img');
          thumb.className = 'rt-art-thumb-img';
          thumb.alt = art.name;
          resolveAssetSrc(ctx, art.path).then((url) => {
            if (url) thumb.src = url;
          });

          const label = document.createElement('span');
          label.className = 'rt-art-thumb-label';
          label.textContent = art.name;

          const meta = document.createElement('span');
          meta.className = 'rt-art-thumb-meta';
          const sz = formatByteSize(art.size);
          meta.textContent = `${art.source === 'uploaded' ? 'Uploaded' : 'Generated'}${
            sz ? ' · ' + sz : ''
          }`;

          card.append(thumb, label, meta);
          card.addEventListener('click', async () => {
            const url = await resolveAssetSrc(ctx, art.path);
            const modals = ensureModals();
            if (modals && url) {
              modals.openImage(url, art.name, {
                ctx,
                filePath: art.path,
                gallery: spec.items.map((p) => ({
                  path: p.path,
                  src: p.path === art.path ? url : '',
                  caption: p.name || posixBasename(p.path),
                })),
              });
            } else {
              openArtifactModal(ctx, art.path, art.name, { siblings: spec.items });
            }
          });
          dBody.appendChild(card);
        } else {
          const card = document.createElement('button');
          card.type = 'button';
          card.className = 'rt-art-doc-card';
          card.title = art.summary || art.path;

          const top = document.createElement('div');
          top.className = 'rt-art-doc-top';
          const icon = document.createElement('span');
          icon.textContent =
            art.kind === 'pdf' ? '📑' : spec.key === 'document' ? '📎' : '📄';
          const name = document.createElement('span');
          name.className = 'rt-art-doc-name';
          name.textContent = art.name;
          const sz = formatByteSize(art.size);
          top.append(icon, name);
          if (sz) {
            const szSpan = document.createElement('span');
            szSpan.className = 'rt-art-doc-size';
            szSpan.textContent = sz;
            top.appendChild(szSpan);
          }
          card.appendChild(top);

          if (art.summary) {
            const sub = document.createElement('div');
            sub.className = 'rt-art-doc-sub';
            sub.textContent = art.summary;
            card.appendChild(sub);
          }

          card.addEventListener('click', () => {
            openArtifactModal(ctx, art.path, art.name, { siblings: spec.items });
          });
          dBody.appendChild(card);
        }
      }

      drawerHost.append(dHead, dBody);
    };

    for (const spec of drawerSpecs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const count = spec.items.length;
      btn.className = `rt-drawer-pill${count === 0 ? ' is-empty' : ''}`;
      btn.disabled = count === 0;
      btn.dataset.drawerType = spec.key;

      const labelSpan = document.createElement('span');
      labelSpan.textContent = `${spec.icon} ${spec.label}`;
      const badgeSpan = document.createElement('span');
      badgeSpan.className = 'rt-drawer-count';
      badgeSpan.textContent = String(count);

      btn.append(labelSpan, badgeSpan);
      btn.title =
        count > 0
          ? `Toggle ${spec.fullTitle} drawer (${count})`
          : `No ${spec.label.toLowerCase()} in this session`;

      btn.addEventListener('click', () => {
        if (count === 0) return;
        activeDrawer = activeDrawer === spec.key ? null : spec.key;
        openDrawerBySession.set(ctx.sessionId, activeDrawer);
        renderOpenDrawer();
      });

      tabBtns.set(spec.key, btn);
      tabsWrap.appendChild(btn);
    }

    // Tool Calls Display Toggle
    const rightWrap = document.createElement('div');
    rightWrap.className = 'rt-toolbar-right';

    const toolToggleBtn = document.createElement('button');
    toolToggleBtn.type = 'button';
    toolToggleBtn.className = 'rt-tools-toggle-btn';

    const syncToolToggleUi = () => {
      const shown = getShowToolsPref();
      containerEl.classList.toggle('rt-hide-tools', !shown);
      toolToggleBtn.classList.toggle('is-on', shown);
      toolToggleBtn.classList.toggle('is-off', !shown);
      toolToggleBtn.textContent = shown
        ? `⚙ Tools: ON${toolCount > 0 ? ` (${toolCount})` : ''}`
        : `⚙ Tools: Hidden${toolCount > 0 ? ` (${toolCount})` : ''}`;
      toolToggleBtn.title = shown
        ? 'Click to hide tool calls and step checklists'
        : 'Click to display tool calls and step checklists';
    };

    toolToggleBtn.addEventListener('click', () => {
      const wasNearBottom =
        containerEl.scrollHeight - containerEl.scrollTop - containerEl.clientHeight < 120;
      const next = !getShowToolsPref();
      setShowToolsPref(next);
      syncToolToggleUi();
      if (wasNearBottom) {
        scrollToBottom(containerEl);
      }
    });

    syncToolToggleUi();
    rightWrap.appendChild(toolToggleBtn);

    bar.append(tabsWrap, rightWrap);
    dock.append(bar, drawerHost);
    renderOpenDrawer();
    return dock;
  }

  function buildCompactionCardDom(item, ctx) {
    const card = document.createElement('article');
    card.className = 'rt-turn-card kind-compaction';

    const details = document.createElement('details');
    details.className = 'rt-compaction-details';

    const summary = document.createElement('summary');
    summary.className = 'rt-compaction-summary';

    const left = document.createElement('div');
    left.className = 'rt-compaction-title-row';
    const icon = document.createElement('span');
    icon.textContent = '📦';
    const title = document.createElement('span');
    title.className = 'rt-compaction-label';
    title.textContent = item.label || 'Context Compressed · Archived Summary';
    left.append(icon, title);

    if (item.summaryMeta) {
      const badge = document.createElement('span');
      badge.className = 'rt-compaction-badge';
      badge.textContent = item.summaryMeta;
      left.appendChild(badge);
    }

    const hint = document.createElement('span');
    hint.className = 'rt-compaction-hint';
    hint.textContent = 'Expand ▾';

    summary.append(left, hint);
    details.appendChild(summary);

    if (item.text) {
      const body = document.createElement('div');
      body.className = 'rt-compaction-body rt-prose';
      renderMarkdownInto(body, item.text, ctx);
      details.appendChild(body);
    }

    details.addEventListener('toggle', () => {
      hint.textContent = details.open ? 'Collapse ▴' : 'Expand ▾';
    });

    card.appendChild(details);
    return card;
  }

  function buildAttachmentsGridDom(attachments, ctx) {
    if (!Array.isArray(attachments) || attachments.length === 0) return null;
    const grid = document.createElement('div');
    grid.className = 'rt-turn-attachments';

    for (const att of attachments) {
      if (att.kind === 'image' && att.previewUrl) {
        const fig = document.createElement('figure');
        fig.className = 'rt-img-card is-attachment';
        const img = document.createElement('img');
        img.className = 'rt-img-el';
        img.src = att.previewUrl;
        img.alt = att.name || 'attachment';
        fig.appendChild(img);
        grid.appendChild(fig);
      } else if (att.kind === 'image') {
        const fig = buildImageFigureDom(att.name, att.path, ctx);
        fig.classList.add('is-attachment');
        grid.appendChild(fig);
      } else {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rt-art-inline-callout';
        const title = document.createElement('div');
        title.className = 'rt-art-inline-title';
        title.textContent = `📄 ${att.name} — Open Artifact ↗`;
        btn.appendChild(title);
        if (att.summary) {
          const sum = document.createElement('div');
          sum.className = 'rt-art-inline-sub';
          sum.textContent = att.summary;
          btn.appendChild(sum);
        }
        btn.addEventListener('click', () => openArtifactModal(ctx, att.path, att.name));
        grid.appendChild(btn);
      }
    }
    return grid;
  }

  function buildStepsChecklistDom(stepsTool) {
    const box = document.createElement('div');
    box.className = 'rt-steps-card';

    const head = document.createElement('div');
    head.className = 'rt-steps-head';
    head.textContent = `📋 ${stepsTool.summary || 'Task Progress'}`;
    box.appendChild(head);

    const ul = document.createElement('div');
    ul.className = 'rt-steps-list';
    for (const s of stepsTool.steps || []) {
      const row = document.createElement('div');
      const st = s.status || 'pending';
      row.className = `rt-step-row status-${st}`;
      const badge = document.createElement('span');
      badge.className = 'rt-step-icon';
      badge.textContent =
        st === 'done' || st === 'completed'
          ? '✓'
          : st === 'in_progress'
            ? '●'
            : st === 'failed'
              ? '✕'
              : '○';
      const txt = document.createElement('span');
      txt.className = 'rt-step-title';
      txt.textContent = s.title;
      row.append(badge, txt);
      ul.appendChild(row);
    }
    box.appendChild(ul);
    return box;
  }

  // Persistent optimistic selection state for interactive CLI question cards across transcript re-renders
  const questionSelectionState = new Map(); // "${sessionId}::${questionKey}" -> { indices: Set<number>, customText?: string, skipped?: boolean, writeInOpen?: boolean, writeInDraft?: string, submittedAt: number, submitted?: boolean }

  function computeWriteInLeadPayload(optionsCount) {
    const count = Math.max(0, Number(optionsCount) || 0);
    const writeInNum = count + 1;
    if (writeInNum >= 1 && writeInNum <= 9) {
      return { leadChoice: String(writeInNum), leadKeys: [] };
    }
    return {
      leadChoice: '',
      leadKeys: [...Array(count).fill('Down'), 'Return'],
    };
  }

  function findActivePendingQuestion(sessionId, summary) {
    const s = summary || {};
    const isWaitingOnQuestion =
      s.phase === 'question' || /question waiting/i.test(String(s.statusReason || ''));
    if (!isWaitingOnQuestion) return null;
    const feed = Array.isArray(s.feed) ? s.feed : [];
    for (let fIdx = feed.length - 1; fIdx >= 0; fIdx--) {
      const item = feed[fIdx];
      if (!item || !Array.isArray(item.tools)) continue;
      for (let tIdx = item.tools.length - 1; tIdx >= 0; tIdx--) {
        const tool = item.tools[tIdx];
        if (!tool || tool.kind !== 'question' || !Array.isArray(tool.questions)) continue;
        const qs = tool.questions;
        const sessionKey = sessionId || s.id || 'session';
        const activeIdx = qs.findIndex((q, qIdx) => {
          if (q.answered) return false;
          const local = questionSelectionState.get(`${sessionKey}::${q.question || qIdx}`);
          return !(local && local.submitted);
        });
        if (activeIdx !== -1) {
          return {
            sessionKey,
            tool,
            questions: qs,
            question: qs[activeIdx],
            qIdx: activeIdx,
            totalQs: qs.length,
            stateKey: `${sessionKey}::${qs[activeIdx].question || activeIdx}`,
          };
        }
        return null;
      }
    }
    return null;
  }

  /**
   * If a structured CLI question is actively waiting and the user types an answer
   * (or option digit / "skip") into the bottom Studio composer, route it cleanly
   * into the active question's Write-in / Choice / Skip slot.
   */
  function resolvePendingQuestionComposerIntercept(sessionId, summary, rawText) {
    const trimmed = String(rawText || '').trim();
    if (!trimmed) return null;
    // Allow explicit slash commands (except /skip) to pass through untouched
    if (/^\/[a-zA-Z0-9_-]+/.test(trimmed) && !/^\/skip$/i.test(trimmed)) {
      return null;
    }
    const pending = findActivePendingQuestion(sessionId, summary);
    if (!pending) return null;

    const { question: q, qIdx, totalQs, stateKey } = pending;
    const isIntermediate = qIdx < totalQs - 1;
    const opts = Array.isArray(q.options) ? q.options : [];
    const isAgy = Boolean(
      summary && (summary.cliBrand === 'antigravity' || summary.fgCommand === 'agy')
    );

    if (/^(?:skip|\/skip)$/i.test(trimmed)) {
      questionSelectionState.set(stateKey, {
        indices: new Set(),
        skipped: true,
        customText: '',
        writeInOpen: false,
        writeInDraft: '',
        submittedAt: Date.now(),
        submitted: true,
      });
      return {
        handled: true,
        rawKey: 'Escape',
        repeatCount: 1,
        isIntermediateQuestion: isIntermediate,
        triggersTurnResume: !isIntermediate,
      };
    }

    if (!q.multiSelect && /^\d+$/.test(trimmed)) {
      const choiceNum = Number(trimmed);
      if (choiceNum >= 1 && choiceNum <= opts.length) {
        questionSelectionState.set(stateKey, {
          indices: new Set([choiceNum - 1]),
          skipped: false,
          customText: '',
          writeInOpen: false,
          writeInDraft: '',
          submittedAt: Date.now(),
          submitted: true,
        });
        if (isAgy && choiceNum <= 9) {
          return {
            handled: true,
            text: String(choiceNum),
            submit: false,
            submitKey: 'Return',
            isIntermediateQuestion: isIntermediate,
            triggersTurnResume: !isIntermediate,
          };
        }
        if (isAgy && choiceNum > 9) {
          return {
            handled: true,
            text: '',
            submit: true,
            submitKey: 'Return',
            leadKeys: Array(choiceNum - 1).fill('Down'),
            isIntermediateQuestion: isIntermediate,
            triggersTurnResume: !isIntermediate,
          };
        }
        return {
          handled: true,
          text: String(choiceNum),
          submit: true,
          submitKey: 'Return',
          isIntermediateQuestion: isIntermediate,
          triggersTurnResume: !isIntermediate,
        };
      }
    }

    // Free-form custom answer -> route via Write-in (Option N + 1)
    const { leadChoice, leadKeys } = computeWriteInLeadPayload(opts.length);
    questionSelectionState.set(stateKey, {
      indices: new Set(),
      skipped: false,
      customText: trimmed,
      writeInOpen: false,
      writeInDraft: '',
      submittedAt: Date.now(),
      submitted: true,
    });
    return {
      handled: true,
      text: trimmed,
      submit: true,
      submitKey: 'Return',
      leadChoice,
      leadKeys,
      isIntermediateQuestion: isIntermediate,
      triggersTurnResume: !isIntermediate,
    };
  }

  function buildQuestionsInteractiveDom(questionTool, ctx) {
    const wrap = document.createElement('div');
    wrap.className = 'rt-question-card';
    const sessionKey = (ctx && ctx.sessionId) || 'session';
    const summary = (ctx && ctx.summary) || {};
    const isAgy = Boolean(summary.cliBrand === 'antigravity' || summary.fgCommand === 'agy');
    const questions = Array.isArray(questionTool.questions) ? questionTool.questions : [];
    const totalQs = questions.length;

    const getStateKey = (q, qIdx) => `${sessionKey}::${q.question || qIdx}`;

    const isQuestionLocallyOrConfirmedDone = (q, qIdx) => {
      if (q.answered) return true;
      const local = questionSelectionState.get(getStateKey(q, qIdx));
      return Boolean(local && local.submitted);
    };

    const renderWizard = () => {
      wrap.innerHTML = '';

      // Sync cache when ground-truth transcript answers arrive
      questions.forEach((q, qIdx) => {
        const stateKey = getStateKey(q, qIdx);
        if (q.answered) {
          const isSkipped = Boolean(
            q.skipped || /^user skipped$/i.test(String(q.answerText || '').trim())
          );
          const hasSelectedOpts =
            !isSkipped &&
            Array.isArray(q.selectedOptionIndices) &&
            q.selectedOptionIndices.length > 0;
          const customAns =
            !isSkipped && !hasSelectedOpts && q.answerText ? String(q.answerText).trim() : '';
          questionSelectionState.set(stateKey, {
            indices: new Set(hasSelectedOpts ? q.selectedOptionIndices : []),
            skipped: isSkipped,
            customText: customAns,
            writeInOpen: false,
            writeInDraft: '',
            submittedAt: 0,
            submitted: true,
            confirmed: true,
          });
        }
      });

      const allDone = questions.every((q, idx) => isQuestionLocallyOrConfirmedDone(q, idx));
      const activeWizardIdx = allDone
        ? -1
        : questions.findIndex((q, idx) => !isQuestionLocallyOrConfirmedDone(q, idx));
      const remainingUnansweredCount = questions.filter(
        (q, idx) => !isQuestionLocallyOrConfirmedDone(q, idx)
      ).length;

      questions.forEach((q, qIdx) => {
        const stateKey = getStateKey(q, qIdx);
        const isMulti = Boolean(q.multiSelect);
        const local = questionSelectionState.get(stateKey);
        const confirmedSkipped = Boolean(
          q.skipped || (q.answered && /^user skipped$/i.test(String(q.answerText || '').trim()))
        );
        const isSkipped = Boolean(confirmedSkipped || (local && local.skipped));
        const confirmedSet = new Set(
          !confirmedSkipped && Array.isArray(q.selectedOptionIndices) ? q.selectedOptionIndices : []
        );
        const activeSet =
          confirmedSet.size > 0
            ? confirmedSet
            : local && local.indices instanceof Set
              ? local.indices
              : new Set();
        const customAnswerText =
          !isSkipped && confirmedSet.size === 0 && q.answered && q.answerText
            ? String(q.answerText).trim()
            : local && local.customText
              ? String(local.customText).trim()
              : '';

        // In multi-question mode while still answering, show one active question at a time:
        // earlier answered/skipped questions collapse into crisp summary rows; later pending questions wait their turn.
        if (!allDone && totalQs > 1) {
          if (qIdx < activeWizardIdx) {
            const doneRow = document.createElement('div');
            doneRow.className = `rt-q-wizard-done-row${isSkipped ? ' is-skipped' : ''}`;
            const badge = document.createElement('span');
            badge.className = `rt-q-status-pill ${isSkipped ? 'is-skipped' : 'is-confirmed'}`;
            badge.textContent = isSkipped
              ? `⏭ Q${qIdx + 1} Skipped`
              : customAnswerText
                ? `✓ Q${qIdx + 1} Custom`
                : `✓ Q${qIdx + 1} Answered`;
            const summaryTxt = document.createElement('span');
            summaryTxt.className = 'rt-q-wizard-done-text';
            const chosenLabels = Array.from(activeSet)
              .sort((a, b) => a - b)
              .map((i) => (q.options && q.options[i]) || `#${i + 1}`)
              .join(', ');
            summaryTxt.textContent = isSkipped
              ? q.question || 'Skipped'
              : customAnswerText || chosenLabels || q.answerText || q.question || '';
            doneRow.append(badge, summaryTxt);
            wrap.appendChild(doneRow);
            return;
          }
          if (qIdx > activeWizardIdx) {
            return;
          }
        }

        const qBlock = document.createElement('div');
        qBlock.className = 'rt-q-item';

        const headerRow = document.createElement('div');
        headerRow.className = 'rt-q-header';

        const qTitle = document.createElement('div');
        qTitle.className = 'rt-q-prompt';
        const stepPrefix = totalQs > 1 && !allDone ? `(${qIdx + 1}/${totalQs}) ` : '';
        const multiSuffix =
          isMulti && !/select all/i.test(String(q.question || ''))
            ? ' (select all that apply)'
            : '';
        qTitle.textContent = `❓ ${stepPrefix}${q.question || 'Select an option'}${multiSuffix}`;
        headerRow.appendChild(qTitle);

        const headerActions = document.createElement('div');
        headerActions.className = 'rt-q-header-actions';

        const statusPill = document.createElement('span');
        statusPill.className = 'rt-q-status-pill';
        headerActions.appendChild(statusPill);

        const isDoneNow = isQuestionLocallyOrConfirmedDone(q, qIdx);
        const triggerSkipSingle = () => {
          if (!ctx || typeof ctx.onSendInput !== 'function') return;
          const isIntermediate = qIdx < totalQs - 1;
          questionSelectionState.set(stateKey, {
            indices: new Set(),
            skipped: true,
            customText: '',
            writeInOpen: false,
            writeInDraft: '',
            submittedAt: Date.now(),
            submitted: true,
          });
          ctx.onSendInput('', false, 'Return', {
            rawKey: 'Escape',
            repeatCount: 1,
            isIntermediateQuestion: isIntermediate,
            triggersTurnResume: !isIntermediate,
          });
          renderWizard();
        };

        const triggerSkipAllRemaining = () => {
          if (!ctx || typeof ctx.onSendInput !== 'function') return;
          let skippedCount = 0;
          questions.forEach((rq, rqIdx) => {
            if (!isQuestionLocallyOrConfirmedDone(rq, rqIdx)) {
              skippedCount += 1;
              questionSelectionState.set(getStateKey(rq, rqIdx), {
                indices: new Set(),
                skipped: true,
                customText: '',
                writeInOpen: false,
                writeInDraft: '',
                submittedAt: Date.now(),
                submitted: true,
              });
            }
          });
          if (skippedCount > 0) {
            ctx.onSendInput('', false, 'Return', {
              rawKey: 'Escape',
              repeatCount: skippedCount,
              isIntermediateQuestion: false,
              triggersTurnResume: true,
            });
          }
          renderWizard();
        };

        if (!isDoneNow) {
          const hdrSkipBtn = document.createElement('button');
          hdrSkipBtn.type = 'button';
          hdrSkipBtn.className = 'rt-q-skip-btn is-compact';
          hdrSkipBtn.textContent = '⏭ Skip';
          hdrSkipBtn.title = 'Skip this question (Esc)';
          hdrSkipBtn.addEventListener('click', triggerSkipSingle);
          headerActions.appendChild(hdrSkipBtn);
        }

        headerRow.appendChild(headerActions);
        qBlock.appendChild(headerRow);

        const btnRefs = [];
        let writeInBtnRef = null;

        const syncVisualSelection = (animateIdx = -1) => {
          const curLocal = questionSelectionState.get(stateKey);
          const curSkipped = Boolean(confirmedSkipped || (curLocal && curLocal.skipped));
          const curCustom =
            !curSkipped && confirmedSet.size === 0 && q.answered && q.answerText
              ? String(q.answerText).trim()
              : curLocal && curLocal.customText
                ? String(curLocal.customText).trim()
                : '';
          const curActiveSet =
            confirmedSet.size > 0
              ? confirmedSet
              : curLocal && curLocal.indices instanceof Set
                ? curLocal.indices
                : new Set();
          const isSubmitted = Boolean(q.answered || (curLocal && curLocal.submitted));
          const writeInOpen = Boolean(!isSubmitted && curLocal && curLocal.writeInOpen);
          const hasChoice = isSubmitted || curActiveSet.size > 0 || writeInOpen;

          qBlock.classList.toggle('has-selection', hasChoice);
          qBlock.classList.toggle('is-answered', isSubmitted && !curSkipped);
          qBlock.classList.toggle('is-skipped', curSkipped);

          if (curSkipped) {
            statusPill.className = 'rt-q-status-pill is-skipped';
            statusPill.textContent = '⏭ Skipped';
          } else if (isSubmitted && curCustom) {
            statusPill.className = 'rt-q-status-pill is-confirmed';
            statusPill.textContent = '✓ Answered (Custom)';
          } else if (isSubmitted) {
            statusPill.className = 'rt-q-status-pill is-confirmed';
            const nums = Array.from(curActiveSet)
              .sort((a, b) => a - b)
              .map((i) => `#${i + 1}`)
              .join(', ');
            statusPill.textContent = nums ? `✓ Answered (${nums})` : '✓ Answered';
          } else if (writeInOpen) {
            statusPill.className = 'rt-q-status-pill is-submitted';
            statusPill.textContent = '✎ Writing custom answer';
          } else if (curActiveSet.size > 0) {
            statusPill.className = 'rt-q-status-pill is-submitted';
            const nums = Array.from(curActiveSet)
              .sort((a, b) => a - b)
              .map((i) => `#${i + 1}`)
              .join(', ');
            statusPill.textContent = `Selected ${nums}`;
          } else {
            statusPill.className = 'rt-q-status-pill';
            statusPill.textContent =
              totalQs > 1 && !allDone
                ? `Question ${qIdx + 1} of ${totalQs}`
                : isMulti
                  ? 'Select one or more'
                  : 'Choose, write, or skip';
          }

          btnRefs.forEach(({ btn, numBadge, stateBadge, idx }) => {
            const selected = !curSkipped && !curCustom && curActiveSet.has(idx);
            const confirmed = isSubmitted && selected;
            btn.classList.toggle('is-selected', selected);
            btn.classList.toggle('is-sent', selected);
            btn.classList.toggle('is-confirmed', confirmed);
            btn.classList.toggle('is-dimmed', hasChoice && !selected);
            btn.setAttribute('aria-pressed', selected ? 'true' : 'false');

            numBadge.textContent = selected ? '✓' : String(idx + 1);
            if (confirmed) {
              stateBadge.textContent = 'Answered';
              stateBadge.className = 'rt-q-opt-badge is-confirmed';
            } else if (selected) {
              stateBadge.textContent = 'Selected';
              stateBadge.className = 'rt-q-opt-badge is-submitted';
            } else {
              stateBadge.textContent = '';
              stateBadge.className = 'rt-q-opt-badge hidden';
            }

            if (animateIdx === idx) {
              btn.classList.remove('just-submitted');
              void btn.offsetWidth;
              btn.classList.add('just-submitted');
            }
          });

          if (writeInBtnRef) {
            const isWriteSelected = Boolean(!curSkipped && (curCustom || writeInOpen));
            const isWriteConfirmed = Boolean(isSubmitted && curCustom);
            writeInBtnRef.btn.classList.toggle('is-selected', isWriteSelected);
            writeInBtnRef.btn.classList.toggle('is-confirmed', isWriteConfirmed);
            writeInBtnRef.btn.classList.toggle('is-dimmed', hasChoice && !isWriteSelected);
            writeInBtnRef.numBadge.textContent = isWriteConfirmed
              ? '✓'
              : writeInOpen
                ? '✎'
                : String((q.options ? q.options.length : 0) + 1);
            if (isWriteConfirmed) {
              writeInBtnRef.labelSpan.textContent = `Custom answer: ${curCustom}`;
              writeInBtnRef.stateBadge.textContent = 'Answered';
              writeInBtnRef.stateBadge.className = 'rt-q-opt-badge is-confirmed';
            } else {
              writeInBtnRef.labelSpan.textContent = writeInOpen
                ? '✎ Write instead — type your answer below'
                : '✎ Write instead… (type your own custom response)';
              writeInBtnRef.stateBadge.textContent = writeInOpen ? 'Editing' : 'Custom';
              writeInBtnRef.stateBadge.className = writeInOpen
                ? 'rt-q-opt-badge is-submitted'
                : 'rt-q-opt-badge is-hint';
            }
          }
        };

        const optsList = Array.isArray(q.options) ? q.options : [];
        const optsWrap = document.createElement('div');
        optsWrap.className = 'rt-q-options';

        optsList.forEach((optText, idx) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'rt-q-opt-btn';

          const numBadge = document.createElement('span');
          numBadge.className = 'rt-q-opt-num';
          numBadge.textContent = String(idx + 1);

          const labelSpan = document.createElement('span');
          labelSpan.className = 'rt-q-opt-text';
          labelSpan.textContent = optText;

          const stateBadge = document.createElement('span');
          stateBadge.className = 'rt-q-opt-badge hidden';

          btn.append(numBadge, labelSpan, stateBadge);
          btn.title = `Submit option ${idx + 1}`;
          btn.addEventListener('click', () => {
            if (!ctx || typeof ctx.onSendInput !== 'function') return;
            const isIntermediate = qIdx < totalQs - 1;
            if (isMulti) {
              const prev = questionSelectionState.get(stateKey);
              const nextSet =
                prev && prev.indices instanceof Set ? new Set(prev.indices) : new Set();
              if (nextSet.has(idx)) nextSet.delete(idx);
              else nextSet.add(idx);
              questionSelectionState.set(stateKey, {
                indices: nextSet,
                skipped: false,
                customText: '',
                writeInOpen: false,
                writeInDraft: (prev && prev.writeInDraft) || '',
                submittedAt: Date.now(),
                submitted: false,
              });
              ctx.onSendInput(String(idx + 1), false, 'Return', { isIntermediateQuestion: true });
              syncVisualSelection(idx);
            } else {
              questionSelectionState.set(stateKey, {
                indices: new Set([idx]),
                skipped: false,
                customText: '',
                writeInOpen: false,
                writeInDraft: '',
                submittedAt: Date.now(),
                submitted: true,
              });
              if (isAgy && idx + 1 <= 9) {
                ctx.onSendInput(String(idx + 1), false, 'Return', {
                  isIntermediateQuestion: isIntermediate,
                  triggersTurnResume: !isIntermediate,
                });
              } else if (isAgy && idx + 1 > 9) {
                ctx.onSendInput('', true, 'Return', {
                  leadKeys: Array(idx).fill('Down'),
                  isIntermediateQuestion: isIntermediate,
                  triggersTurnResume: !isIntermediate,
                });
              } else {
                ctx.onSendInput(String(idx + 1), true, 'Return', {
                  isIntermediateQuestion: isIntermediate,
                  triggersTurnResume: !isIntermediate,
                });
              }
              if (totalQs > 1 && isIntermediate) {
                renderWizard();
              } else {
                syncVisualSelection(idx);
              }
            }
          });
          btnRefs.push({ btn, numBadge, stateBadge, idx });
          optsWrap.appendChild(btn);
        });

        // Option (N + 1): "Write instead…" custom free-form response row
        if (!isDoneNow || customAnswerText) {
          const writeBtn = document.createElement('button');
          writeBtn.type = 'button';
          writeBtn.className = 'rt-q-opt-btn is-writein-opt';

          const wNumBadge = document.createElement('span');
          wNumBadge.className = 'rt-q-opt-num';
          wNumBadge.textContent = String(optsList.length + 1);

          const wLabelSpan = document.createElement('span');
          wLabelSpan.className = 'rt-q-opt-text';
          wLabelSpan.textContent = '✎ Write instead… (type your own custom response)';

          const wStateBadge = document.createElement('span');
          wStateBadge.className = 'rt-q-opt-badge is-hint';
          wStateBadge.textContent = 'Custom';

          writeBtn.append(wNumBadge, wLabelSpan, wStateBadge);
          writeBtn.title = 'Write a custom free-form answer instead of picking a preset option';
          if (!isDoneNow) {
            writeBtn.addEventListener('click', () => {
              const prev = questionSelectionState.get(stateKey) || {};
              const nextOpen = !prev.writeInOpen;
              questionSelectionState.set(stateKey, {
                indices: prev.indices instanceof Set ? prev.indices : new Set(),
                skipped: false,
                customText: '',
                writeInOpen: nextOpen,
                writeInDraft: prev.writeInDraft || '',
                submittedAt: prev.submittedAt || 0,
                submitted: false,
              });
              renderWizard();
            });
          }
          writeInBtnRef = {
            btn: writeBtn,
            numBadge: wNumBadge,
            labelSpan: wLabelSpan,
            stateBadge: wStateBadge,
          };
          optsWrap.appendChild(writeBtn);
        }

        if (optsWrap.childNodes.length > 0) {
          qBlock.appendChild(optsWrap);
        }

        // Inline Write-in Composer (when user clicked "Write instead…")
        const curStateForEditor = questionSelectionState.get(stateKey);
        if (!isDoneNow && curStateForEditor && curStateForEditor.writeInOpen) {
          const writeBox = document.createElement('div');
          writeBox.className = 'rt-q-writein-box';

          const writeInput = document.createElement('textarea');
          writeInput.className = 'rt-q-writein-input';
          writeInput.rows = 2;
          writeInput.placeholder =
            'Type your custom answer… (Enter submits · Shift+Enter newline · Esc cancels)';
          writeInput.value = curStateForEditor.writeInDraft || '';

          const submitCustomWriteIn = () => {
            if (!ctx || typeof ctx.onSendInput !== 'function') return;
            const customVal = writeInput.value.trim();
            if (!customVal) {
              writeInput.focus();
              return;
            }
            const isIntermediate = qIdx < totalQs - 1;
            const { leadChoice, leadKeys } = computeWriteInLeadPayload(optsList.length);
            questionSelectionState.set(stateKey, {
              indices: new Set(),
              skipped: false,
              customText: customVal,
              writeInOpen: false,
              writeInDraft: '',
              submittedAt: Date.now(),
              submitted: true,
            });
            ctx.onSendInput(customVal, true, 'Return', {
              leadChoice,
              leadKeys,
              isIntermediateQuestion: isIntermediate,
              triggersTurnResume: !isIntermediate,
            });
            renderWizard();
          };

          const cancelCustomWriteIn = () => {
            const prev = questionSelectionState.get(stateKey) || {};
            questionSelectionState.set(stateKey, {
              ...prev,
              writeInOpen: false,
            });
            renderWizard();
          };

          writeInput.addEventListener('input', () => {
            const prev = questionSelectionState.get(stateKey) || {};
            prev.writeInDraft = writeInput.value;
            questionSelectionState.set(stateKey, prev);
          });

          writeInput.addEventListener('keydown', (e) => {
            if (e.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              e.stopPropagation();
              submitCustomWriteIn();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              cancelCustomWriteIn();
            }
          });

          const writeActions = document.createElement('div');
          writeActions.className = 'rt-q-writein-actions';

          const btnCancelWrite = document.createElement('button');
          btnCancelWrite.type = 'button';
          btnCancelWrite.className = 'rt-q-skip-btn';
          btnCancelWrite.textContent = 'Cancel';
          btnCancelWrite.addEventListener('click', cancelCustomWriteIn);

          const btnSubmitWrite = document.createElement('button');
          btnSubmitWrite.type = 'button';
          btnSubmitWrite.className = 'rt-q-multi-submit-btn';
          btnSubmitWrite.textContent =
            qIdx < totalQs - 1 ? 'Send & Next Question →' : 'Send Answer ↵';
          btnSubmitWrite.addEventListener('click', submitCustomWriteIn);

          writeActions.append(btnCancelWrite, btnSubmitWrite);
          writeBox.append(writeInput, writeActions);
          qBlock.appendChild(writeBox);

          setTimeout(() => {
            if (writeInput.isConnected) {
              writeInput.focus();
              writeInput.setSelectionRange(writeInput.value.length, writeInput.value.length);
            }
          }, 10);
        }

        // Bottom Action Footer: Multi-select Confirm + Skip Question + Skip All
        if (!isDoneNow) {
          const footerBar = document.createElement('div');
          footerBar.className = 'rt-q-actions-bar';

          const leftCluster = document.createElement('div');
          leftCluster.className = 'rt-q-actions-left';

          if (isMulti) {
            const confirmMultiBtn = document.createElement('button');
            confirmMultiBtn.type = 'button';
            confirmMultiBtn.className = 'rt-q-multi-submit-btn';
            confirmMultiBtn.textContent =
              qIdx < totalQs - 1 ? 'Confirm & Next Question →' : 'Submit Selected Options ↵';
            confirmMultiBtn.addEventListener('click', () => {
              if (!ctx || typeof ctx.onSendInput !== 'function') return;
              const isIntermediate = qIdx < totalQs - 1;
              const prev = questionSelectionState.get(stateKey);
              questionSelectionState.set(stateKey, {
                indices: prev && prev.indices instanceof Set ? prev.indices : new Set(),
                skipped: false,
                customText: '',
                writeInOpen: false,
                writeInDraft: '',
                submittedAt: Date.now(),
                submitted: true,
              });
              ctx.onSendInput('', true, 'Return', {
                isIntermediateQuestion: isIntermediate,
                triggersTurnResume: !isIntermediate,
              });
              renderWizard();
            });
            leftCluster.appendChild(confirmMultiBtn);
          }

          const rightCluster = document.createElement('div');
          rightCluster.className = 'rt-q-actions-right';

          const skipOneBtn = document.createElement('button');
          skipOneBtn.type = 'button';
          skipOneBtn.className = 'rt-q-skip-btn';
          skipOneBtn.textContent =
            totalQs > 1 ? `⏭ Skip question (${qIdx + 1}/${totalQs})` : '⏭ Skip question';
          skipOneBtn.title = 'Skip this question without picking an option (Esc)';
          skipOneBtn.addEventListener('click', triggerSkipSingle);
          rightCluster.appendChild(skipOneBtn);

          if (remainingUnansweredCount > 1) {
            const skipAllBtn = document.createElement('button');
            skipAllBtn.type = 'button';
            skipAllBtn.className = 'rt-q-skip-btn';
            skipAllBtn.textContent = `⏭ Skip all (${remainingUnansweredCount})`;
            skipAllBtn.title = 'Skip all remaining questions';
            skipAllBtn.addEventListener('click', triggerSkipAllRemaining);
            rightCluster.appendChild(skipAllBtn);
          }

          footerBar.append(leftCluster, rightCluster);
          qBlock.appendChild(footerBar);
        }

        syncVisualSelection();
        wrap.appendChild(qBlock);
      });
    };

    renderWizard();
    return wrap;
  }

  function buildToolsSectionDom(tools, ctx, { expandedByDefault = false } = {}) {
    if (!Array.isArray(tools) || tools.length === 0) return null;

    const frag = document.createDocumentFragment();
    const regularTools = [];

    for (const t of tools) {
      if (t.kind === 'steps' && Array.isArray(t.steps) && t.steps.length > 0) {
        frag.appendChild(buildStepsChecklistDom(t));
      } else if (t.kind === 'question' && Array.isArray(t.questions) && t.questions.length > 0) {
        frag.appendChild(buildQuestionsInteractiveDom(t, ctx));
      } else if (t.kind === 'artifact' && t.filePath) {
        const artBtn = document.createElement('button');
        artBtn.type = 'button';
        artBtn.className = 'rt-art-inline-callout';
        const title = document.createElement('div');
        title.className = 'rt-art-inline-title';
        title.textContent = `📄 Artifact: ${t.fileName || posixBasename(t.filePath)} — Preview ↗`;
        artBtn.appendChild(title);
        if (t.summary) {
          const sub = document.createElement('div');
          sub.className = 'rt-art-inline-sub';
          sub.textContent = t.summary;
          artBtn.appendChild(sub);
        }
        artBtn.addEventListener('click', () =>
          openArtifactModal(ctx, t.filePath, t.fileName || posixBasename(t.filePath))
        );
        frag.appendChild(artBtn);
      } else {
        regularTools.push(t);
      }
    }

    if (regularTools.length > 0) {
      const details = document.createElement('details');
      details.className = 'rt-tools-drawer';
      if (expandedByDefault || regularTools.some((t) => t.isError)) {
        details.open = true;
      }

      const summary = document.createElement('summary');
      summary.className = 'rt-tools-summary';

      const iconMap = {
        command: '$',
        file_edit: '✎',
        file_write: '＋',
        file_read: '📖',
        search: '⌕',
        subagent: '🤖',
        generic: '⚙',
      };

      if (regularTools.length === 1) {
        const t0 = regularTools[0];
        summary.textContent = `${iconMap[t0.kind] || '⚙'} ${t0.summary || t0.name}${
          t0.isError ? ' (failed)' : ''
        }`;
      } else {
        const previewSummaries = regularTools
          .slice(0, 2)
          .map((t) => t.fileName || t.summary || t.name)
          .join(', ');
        summary.textContent = `⚙ ${regularTools.length} tool actions · ${previewSummaries}${
          regularTools.length > 2 ? '…' : ''
        }`;
      }
      details.appendChild(summary);

      const list = document.createElement('div');
      list.className = 'rt-tools-list';

      for (const t of regularTools) {
        const item = document.createElement('div');
        item.className = `rt-tool-entry${t.isError ? ' is-error' : ''}`;

        const head = document.createElement('div');
        head.className = 'rt-tool-entry-head';
        head.textContent = `${iconMap[t.kind] || '⚙'} ${t.summary || t.name}`;
        item.appendChild(head);

        if (t.command) {
          const cmdPre = document.createElement('pre');
          cmdPre.className = 'rt-tool-cmd';
          cmdPre.textContent = `$ ${t.command}`;
          item.appendChild(cmdPre);
        } else if (t.filePath) {
          const pathLine = document.createElement('div');
          pathLine.className = 'rt-tool-path';
          pathLine.textContent = `${t.filePath}${t.range ? ':' + t.range : ''}`;
          item.appendChild(pathLine);
        }

        if (t.output) {
          const outDetails = document.createElement('details');
          outDetails.className = 'rt-tool-output-details';
          if (t.isError) outDetails.open = true;
          const outSum = document.createElement('summary');
          outSum.textContent = t.isError ? '✕ Command error / output' : '▸ View command output';
          const outPre = document.createElement('pre');
          outPre.className = 'rt-tool-output';
          outPre.textContent = t.output;
          outDetails.append(outSum, outPre);
          item.appendChild(outDetails);
        }

        list.appendChild(item);
      }

      details.appendChild(list);
      frag.appendChild(details);
    }

    return frag;
  }

  function resolveInterruptAction(summary, { forceSigint = false } = {}) {
    const s = summary || {};
    const brand = String(s.cliBrand || '').toLowerCase();
    const cmd = String(s.fgCommand || '').trim().toLowerCase();
    const isAiCli =
      brand === 'antigravity' ||
      brand === 'claude' ||
      brand === 'codex' ||
      /^(?:agy|claude|codex)(?:\s|$)/.test(cmd);
    const useEsc = isAiCli && !forceSigint;
    return {
      isAiCli,
      key: useEsc ? 'Escape' : 'ctrl+c',
      ptyData: useEsc ? '\x1b' : '\x03',
      signal: useEsc ? '' : 'SIGINT',
      keyLabel: useEsc ? 'Esc' : 'Ctrl+C',
      title: isAiCli
        ? 'Interrupt active agent turn (Esc) · Shift+Click to send Ctrl+C'
        : 'Interrupt running command (Ctrl+C / SIGINT)',
    };
  }

  function buildLiveWorkingIndicatorDom(summary, onInterrupt) {
    const row = document.createElement('div');
    row.className = 'rt-live-working';
    row.setAttribute('role', 'status');
    row.setAttribute('aria-live', 'polite');

    const dots = document.createElement('span');
    dots.className = 'rt-working-dots';
    dots.setAttribute('aria-hidden', 'true');
    dots.append(
      document.createElement('span'),
      document.createElement('span'),
      document.createElement('span')
    );

    const reason = String((summary && summary.statusReason) || '');
    const cliPhase = String((summary && summary.cliPhase) || '');
    const isToolWork =
      cliPhase === 'tool_running' ||
      (Boolean(reason) && !/thinking|reasoning/i.test(reason) && !/^idle$/i.test(reason));

    const label = document.createElement('span');
    label.className = 'rt-working-label';
    label.textContent = isToolWork ? 'Working' : 'Thinking';

    row.append(dots, label);

    if (typeof onInterrupt === 'function') {
      const action = resolveInterruptAction(summary);
      const stopBtn = document.createElement('button');
      stopBtn.type = 'button';
      stopBtn.className = 'rt-working-interrupt-btn';
      stopBtn.textContent = '⏹ Interrupt';
      stopBtn.title = action.title;
      stopBtn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        stopBtn.disabled = true;
        stopBtn.textContent = '⏹ Stopping…';
        onInterrupt({ forceSigint: Boolean(ev.shiftKey) });
      });
      row.appendChild(stopBtn);
    }

    return row;
  }

  function computeIsSessionWorking(summary, isOptimisticWorking = false) {
    if (isOptimisticWorking) return true;
    const s = summary || {};
    if (s.cliBrand) {
      return Boolean(
        s.isMidTurn || s.cliPhase === 'thinking' || s.cliPhase === 'tool_running'
      );
    }
    return Boolean(s.isMidTurn || (s.status === 'running' && s.category !== 'server'));
  }

  function shouldTriggerOptimisticWorking(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return false;
    if (
      /^\/(usage|cost|help|clear|new|status|doctor|memory|diff|approval|init|model|effort)(?:\s|$)/i.test(
        trimmed
      )
    ) {
      // Allow one-shot `/model <slug> <prompt>` (3+ tokens) to trigger optimistic working
      if (/^\/model\s+\S+\s+\S+/i.test(trimmed)) return true;
      return false;
    }
    return true;
  }

  function normalizePendingPromptText(raw) {
    const s = String(raw || '').replace(/\r\n/g, '\n').trim();
    if (!s) return '';
    // Strip leading @path / @"path" attachment mention lines added by Studio composer
    const withoutMentions = s.replace(/^(?:@(?:"[^"]+"|\S+)\s*)+\n?/, '');
    return (withoutMentions || s).replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function isNonTurnUtilitySlashCommand(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed.startsWith('/')) return false;
    return /^\/(compact|clear|new|usage|cost|help|status|doctor|memory|diff|approval|init)\b/i.test(
      trimmed
    );
  }

  function createPendingSendEntry({
    text = '',
    rawUserText = '',
    attachments = [],
    feedItems = [],
    summary = null,
  } = {}) {
    const displayUserText = String(rawUserText || text || '').trim();
    const attList = Array.isArray(attachments) ? attachments : [];
    if (!displayUserText && attList.length === 0) return null;
    if (attList.length === 0 && isNonTurnUtilitySlashCommand(displayUserText)) return null;

    const list = Array.isArray(feedItems) ? feedItems : [];
    let baseUserCount = 0;
    for (const item of list) {
      if (item && item.kind === 'user') baseUserCount += 1;
    }

    return {
      id: `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      kind: 'user',
      label: 'You',
      pendingState: 'sending',
      text: displayUserText,
      submittedText: String(text || '').trim(),
      normSig: normalizePendingPromptText(displayUserText || text),
      attachments: attList.length > 0 ? attList : undefined,
      createdAt: Date.now(),
      transportDoneAt: 0,
      baseUserCount,
      baseFeedTotalCount:
        (summary && Number(summary.feedTotalCount)) || list.length,
      baseStepCursor: (summary && Number(summary.stepCursor)) || 0,
    };
  }

  function reconcilePendingMessages(pendingList, feedItems = [], summary = null) {
    if (!Array.isArray(pendingList) || pendingList.length === 0) return [];
    const now = Date.now();
    const s = summary || {};
    const isAiSession = Boolean(s.cliBrand);
    const list = Array.isArray(feedItems) ? feedItems : [];
    const userItems = [];
    for (const item of list) {
      if (item && item.kind === 'user') userItems.push(item);
    }
    const curFeedTotal = Number(s.feedTotalCount) || list.length;
    const sessionWorking = computeIsSessionWorking(s, false);
    const queuedInCli = Number(s.pendingInputCount) || 0;
    const maxTtlMs = sessionWorking ? 180000 : 8000;
    const consumedRealIndices = new Set();

    const kept = [];
    for (const entry of pendingList) {
      if (!entry || now - (entry.createdAt || 0) > maxTtlMs) {
        continue;
      }
      // If transport delivery already finished and the session is clearly idle/parked
      // (not working and zero queued prompts in CLI), never keep a stuck "Sending…" bubble!
      if (
        entry.transportDoneAt &&
        !sessionWorking &&
        queuedInCli === 0 &&
        now - entry.transportDoneAt >= 3000
      ) {
        continue;
      }
      if (
        entry.transportDoneAt &&
        s.cliBrand === 'antigravity' &&
        queuedInCli === 0 &&
        (Number(s.stepCursor) || 0) > (Number(entry.baseStepCursor) || 0) &&
        now - entry.transportDoneAt >= 2500
      ) {
        continue;
      }
      // Plain non-AI shells don't emit structured user cards in transcript JSONL
      if (!isAiSession && list.length === 0) {
        if (entry.transportDoneAt && now - entry.transportDoneAt >= 900) {
          continue;
        }
        kept.push(entry);
        continue;
      }

      const startIdx = Math.max(
        0,
        Math.min(userItems.length, Number(entry.baseUserCount) || 0)
      );
      let matchedReal = false;

      // 1. Check any user turns added after `baseUserCount`
      for (let ui = startIdx; ui < userItems.length; ui++) {
        if (consumedRealIndices.has(ui)) continue;
        const realItem = userItems[ui];
        const realNorm = normalizePendingPromptText(realItem && realItem.text);
        if (
          (entry.normSig &&
            realNorm &&
            (realNorm === entry.normSig ||
              (entry.normSig.length >= 6 &&
                (realNorm.includes(entry.normSig) || entry.normSig.includes(realNorm))))) ||
          (!entry.normSig &&
            Array.isArray(entry.attachments) &&
            entry.attachments.length > 0 &&
            Array.isArray(realItem && realItem.attachments) &&
            realItem.attachments.length > 0)
        ) {
          consumedRealIndices.add(ui);
          matchedReal = true;
          break;
        }
      }

      // 2. If a slash prompt (e.g. `/plan ...` or `/goal ...`) expanded into a skill prompt,
      // clear once a new user turn appeared in the transcript after submission.
      if (!matchedReal && userItems.length > startIdx) {
        for (let ui = startIdx; ui < userItems.length; ui++) {
          if (!consumedRealIndices.has(ui)) {
            consumedRealIndices.add(ui);
            matchedReal = true;
            break;
          }
        }
      }

      // 3. Sliding window fallback if `feedItems` hit `maxFeedItems` cap while `feedTotalCount` grew
      if (!matchedReal && curFeedTotal > (entry.baseFeedTotalCount || 0) && userItems.length > 0) {
        const tailUser = userItems[userItems.length - 1];
        const tailNorm = normalizePendingPromptText(tailUser && tailUser.text);
        if (entry.normSig && tailNorm && tailNorm === entry.normSig) {
          matchedReal = true;
        }
      }

      if (!matchedReal) {
        kept.push(entry);
      }
    }

    pendingList.splice(0, pendingList.length, ...kept);
    return kept;
  }

  function buildFeedTurnCardDom(item, ctx) {
    if (item.kind === 'compaction') {
      return buildCompactionCardDom(item, ctx);
    }
    const kind = item.kind || 'assistant';
    const isPendingSend = item.pendingState === 'sending';
    const card = document.createElement('article');
    card.className = `rt-turn-card kind-${kind}${isPendingSend ? ' is-pending-send' : ''}`;

    const header = document.createElement('div');
    header.className = 'rt-turn-head';

    const role = document.createElement('span');
    role.className = 'rt-turn-role';
    role.textContent = item.label || kind;
    header.appendChild(role);

    if (isPendingSend) {
      const sendBadge = document.createElement('span');
      sendBadge.className = 'rt-turn-sending-badge';
      sendBadge.setAttribute('aria-live', 'polite');
      const dot = document.createElement('span');
      dot.className = 'rt-sending-dot';
      dot.setAttribute('aria-hidden', 'true');
      const txt = document.createElement('span');
      txt.textContent = 'Sending…';
      sendBadge.append(dot, txt);
      header.appendChild(sendBadge);
    } else if (item.text && item.text.length > 80) {
      const copyTurnBtn = document.createElement('button');
      copyTurnBtn.type = 'button';
      copyTurnBtn.className = 'rt-turn-copy-btn';
      copyTurnBtn.textContent = 'Copy';
      copyTurnBtn.title = 'Copy raw message text';
      copyTurnBtn.addEventListener('click', () => {
        copyWithButtonFeedback(ctx, item.text, copyTurnBtn, 'Copy');
      });
      header.appendChild(copyTurnBtn);
    }
    card.appendChild(header);

    const thinkingMode = getThinkingDisplayPref();
    if (item.thinking && thinkingMode !== 'hidden') {
      const thinkDetails = document.createElement('details');
      thinkDetails.className = 'rt-thinking-details';
      if (thinkingMode === 'expanded') {
        thinkDetails.open = true;
      }
      const thinkSum = document.createElement('summary');
      thinkSum.className = 'rt-thinking-summary';
      thinkSum.textContent = '💭 Reasoning';
      const thinkBody = document.createElement('div');
      thinkBody.className = 'rt-thinking-body';
      renderMarkdownInto(thinkBody, item.thinking, ctx);
      thinkDetails.append(thinkSum, thinkBody);
      card.appendChild(thinkDetails);
    }

    if (item.text) {
      const prose = document.createElement('div');
      prose.className = 'rt-prose';
      renderMarkdownInto(prose, item.text, ctx);
      card.appendChild(prose);
    }

    // Filter out attachments that are already rendered inline as `![...](path)` in `item.text`
    if (Array.isArray(item.attachments) && item.attachments.length > 0) {
      const textStr = item.text || '';
      const extraAtts = item.attachments.filter((att) => {
        if (att.kind === 'image' && att.path && textStr.includes(att.path)) {
          return false;
        }
        return true;
      });
      if (extraAtts.length > 0) {
        const attGrid = buildAttachmentsGridDom(extraAtts, ctx);
        if (attGrid) card.appendChild(attGrid);
      }
    }

    if (Array.isArray(item.tools) && item.tools.length > 0) {
      const toolsFrag = buildToolsSectionDom(item.tools, ctx, {
        expandedByDefault: false,
      });
      if (toolsFrag) card.appendChild(toolsFrag);
    }

    return card;
  }

  /**
   * High-level session transcript renderer shared by Mobile/Web Feed and Desktop Transcript tab.
   */
  function renderSessionTranscript(containerEl, opts = {}) {
    if (!containerEl) return;
    const summary = opts.summary || {};
    const artifacts = Array.isArray(opts.artifactsOverride || summary.artifacts)
      ? opts.artifactsOverride || summary.artifacts
      : [];
    const feedItems = Array.isArray(opts.fullFeedOverride || summary.feed)
      ? opts.fullFeedOverride || summary.feed
      : [];

    const authorizedPathSet = new Set();
    for (const a of artifacts) {
      if (a && a.path) authorizedPathSet.add(a.path);
    }
    for (const f of feedItems) {
      for (const att of (f && f.attachments) || []) {
        if (att && att.path) authorizedPathSet.add(att.path);
      }
    }

    const ctx = {
      sessionId: opts.sessionId || summary.id || '',
      summary,
      baseDir: summary.cwd || '',
      remoteHost: opts.remoteHost || '',
      artifactsList: artifacts,
      authorizedPathSet,
      loadAssetUrl: opts.loadAssetUrl,
      readArtifact: opts.readArtifact,
      onCopyText: opts.onCopyText,
      onSendInput: opts.onSendInput,
      onOpenExternalUrl: opts.onOpenExternalUrl,
    };

    containerEl.innerHTML = '';
    containerEl.classList.toggle('rt-hide-tools', !getShowToolsPref());

    // 1. Sticky Categorized Drawers (Artifacts, Pictures, Documents) + Tool Calls Toggle
    const stickyDock = buildStickyControlDockDom(containerEl, artifacts, feedItems, ctx);
    if (stickyDock) {
      containerEl.appendChild(stickyDock);
    }

    // Optional top meta banner (e.g. Desktop OS terminal sub-header)
    if (opts.headerBannerText) {
      const banner = document.createElement('div');
      banner.className = 'rt-session-banner';
      banner.textContent = opts.headerBannerText;
      containerEl.appendChild(banner);
    }

    // 2. Fallback button only for >6 MiB gigantic logs that exceeded the default full window
    const hasOlder =
      Boolean(summary.hasOlderHistory) && !Array.isArray(opts.fullFeedOverride);
    if (hasOlder && typeof opts.onRequestFullHistory === 'function') {
      const histBtn = document.createElement('button');
      histBtn.type = 'button';
      histBtn.className = 'rt-load-history-btn';
      histBtn.disabled = Boolean(opts.loadingFullHistory);
      histBtn.textContent = opts.loadingFullHistory
        ? 'Loading earlier archived turns…'
        : '↑ Load earlier archived turns';
      histBtn.addEventListener('click', () => opts.onRequestFullHistory());
      containerEl.appendChild(histBtn);
    }

    const isWorking = computeIsSessionWorking(summary, Boolean(opts.isWorking));

    const activePending = Array.isArray(opts.pendingMessages)
      ? reconcilePendingMessages(opts.pendingMessages, feedItems, summary)
      : [];

    // 3. Full Untruncated Conversation Feed + Pending Outbound ("Sending…") Bubbles
    if (feedItems.length > 0 || activePending.length > 0) {
      for (const item of feedItems) {
        containerEl.appendChild(buildFeedTurnCardDom(item, ctx));
      }
      for (const pItem of activePending) {
        containerEl.appendChild(buildFeedTurnCardDom(pItem, ctx));
      }
      if (isWorking) {
        containerEl.appendChild(buildLiveWorkingIndicatorDom(summary, opts.onInterrupt));
      }
      return;
    }

    // 4. Fallback for plain non-AI shells or freshly opened terminals
    if (opts.plainTailText) {
      const card = document.createElement('div');
      card.className = 'rt-turn-card kind-tail';
      const head = document.createElement('div');
      head.className = 'rt-turn-head';
      const role = document.createElement('span');
      role.className = 'rt-turn-role';
      role.textContent = 'Recent Terminal Output';
      head.appendChild(role);
      const pre = document.createElement('pre');
      pre.className = 'rt-tail-pre';
      pre.textContent = opts.plainTailText;
      card.append(head, pre);
      containerEl.appendChild(card);
    } else if (opts.emptyFallbackText) {
      const card = document.createElement('div');
      card.className = 'rt-turn-card kind-assistant';
      const head = document.createElement('div');
      head.className = 'rt-turn-head';
      const role = document.createElement('span');
      role.className = 'rt-turn-role';
      role.textContent = opts.emptyFallbackTitle || 'Session Status';
      head.appendChild(role);
      const body = document.createElement('div');
      body.className = 'rt-prose';
      const p = document.createElement('p');
      p.className = 'rt-p';
      p.textContent = opts.emptyFallbackText;
      body.appendChild(p);
      card.append(head, body);
      containerEl.appendChild(card);
    }
    if (isWorking) {
      containerEl.appendChild(buildLiveWorkingIndicatorDom(summary, opts.onInterrupt));
    }
  }

  return {
    parseMarkdownBlocks,
    tokenizeInline,
    parseNavigableAddress,
    renderMarkdownInto,
    renderSessionTranscript,
    resolveInterruptAction,
    computeIsSessionWorking,
    shouldTriggerOptimisticWorking,
    createPendingSendEntry,
    reconcilePendingMessages,
    resolvePendingQuestionComposerIntercept,
    computeWriteInLeadPayload,
    getShowToolsPref,
    setShowToolsPref,
    splitMarkdownIntoPages,
    openArtifactModal,
    scrollToBottom,
  };
});
