'use strict';

/**
 * CLImates — Per-Session Metadata, Same-Folder Multi-Session Disambiguation, & Spawn Specs
 * Shared UMD module used by Electron Main, Headless Remote, Desktop Renderer, Remote Web, and Tests.
 */
(function initClimatesSessionMeta(root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  }
  if (root) {
    root.ClimatesSessionMeta = factory();
  }
})(typeof window !== 'undefined' ? window : globalThis, function createSessionMetaModule() {
  const CLI_BRAND_SPECS = {
    antigravity: {
      brand: 'antigravity',
      label: 'Antigravity',
      shortLabel: 'AGY',
      icon: '✦',
      command: 'agy',
      role: 'ai',
    },
    claude: {
      brand: 'claude',
      label: 'Claude Code',
      shortLabel: 'Claude',
      icon: '✳',
      command: 'claude',
      role: 'ai',
    },
    codex: {
      brand: 'codex',
      label: 'Codex',
      shortLabel: 'Codex',
      icon: '◈',
      command: 'codex',
      role: 'ai',
    },
    shell: {
      brand: '',
      label: 'Shell',
      shortLabel: 'Shell',
      icon: '🐚',
      command: '',
      role: 'shell',
    },
  };

  function sanitizeMetaEntry(entry) {
    if (!entry || typeof entry !== 'object') {
      return {
        customTitle: '',
        color: 'system',
        colorPinned: false,
        note: '',
        roleOverride: '',
      };
    }
    const customTitle =
      typeof entry.customTitle === 'string'
        ? entry.customTitle.trim().slice(0, 120)
        : typeof entry.title === 'string'
          ? entry.title.trim().slice(0, 120)
          : '';
    const rawColor = typeof entry.color === 'string' && entry.color ? entry.color : 'system';
    const colorPinned =
      typeof entry.colorPinned === 'boolean'
        ? Boolean(entry.colorPinned && rawColor !== 'system')
        : rawColor !== 'system';
    const color = colorPinned ? rawColor : 'system';
    const note = typeof entry.note === 'string' ? entry.note.trim().slice(0, 200) : '';
    const roleOverride =
      typeof entry.roleOverride === 'string' ? entry.roleOverride.trim().slice(0, 32) : '';
    return {
      customTitle,
      color,
      colorPinned,
      note,
      roleOverride,
    };
  }

  function hasMeaningfulMeta(entry) {
    if (!entry || typeof entry !== 'object') return false;
    const clean = sanitizeMetaEntry(entry);
    return Boolean(
      clean.customTitle ||
        (clean.colorPinned && clean.color !== 'system') ||
        clean.note ||
        clean.roleOverride
    );
  }

  /**
   * Resolve stable per-session keys for an external OS terminal summary.
   * Priority:
   *   1. `session:<sessionId>` — survives window restarts & session resume across terminals
   *   2. `id:<extId>` — per-PTS/shell-PID key for plain shells & newly spawned terminals pre-conversation
   */
  function getExternalMetaKeys(summary) {
    const s = summary && typeof summary === 'object' ? summary : {};
    const sessionId = typeof s.sessionId === 'string' ? s.sessionId.trim() : '';
    const extId = typeof s.id === 'string' ? s.id.trim() : '';
    const cwd = typeof s.cwd === 'string' ? s.cwd.trim() : '';
    return {
      sessionKey: sessionId ? `session:${sessionId}` : '',
      extIdKey: extId ? `id:${extId}` : '',
      legacyCwdKey: cwd || '',
    };
  }

  function countSiblingsInSameCwd(summaries, cwd) {
    if (!cwd || !Array.isArray(summaries)) return 1;
    let count = 0;
    for (const item of summaries) {
      const s = item && item.summary ? item.summary : item;
      if (s && s.cwd === cwd) count += 1;
    }
    return count || 1;
  }

  /**
   * Look up custom metadata for a specific external terminal session without cross-contaminating
   * multiple sessions open in the exact same working directory (`cwd`).
   *
   * If `mutate` is true:
   * - Promotes `id:<extId>` metadata onto `session:<sessionId>` once `sessionId` appears.
   * - Migrates legacy bare-path `metaMap[cwd]` onto the single unambiguous session in `cwd`
   *   and removes the bare `cwd` key so opening a 2nd session in that folder starts fresh.
   */
  function lookupExternalSessionMeta(metaMap, summary, opts = {}) {
    if (!metaMap || typeof metaMap !== 'object' || !summary) {
      return sanitizeMetaEntry(null);
    }
    const { sessionKey, extIdKey, legacyCwdKey } = getExternalMetaKeys(summary);
    const allSummaries = Array.isArray(opts.allSummaries) ? opts.allSummaries : null;
    const siblingCount =
      typeof opts.siblingCount === 'number'
        ? opts.siblingCount
        : allSummaries
          ? countSiblingsInSameCwd(allSummaries, legacyCwdKey)
          : 1;
    const mutate = Boolean(opts.mutate);

    if (sessionKey && metaMap[sessionKey]) {
      const merged = sanitizeMetaEntry({
        ...(extIdKey && metaMap[extIdKey] ? metaMap[extIdKey] : {}),
        ...metaMap[sessionKey],
      });
      if (mutate) {
        metaMap[sessionKey] = merged;
        if (extIdKey && metaMap[extIdKey]) {
          delete metaMap[extIdKey];
        }
        if (siblingCount <= 1 && legacyCwdKey && metaMap[legacyCwdKey]) {
          delete metaMap[legacyCwdKey];
        }
      }
      return merged;
    }

    if (extIdKey && metaMap[extIdKey]) {
      const clean = sanitizeMetaEntry(metaMap[extIdKey]);
      if (mutate && sessionKey) {
        metaMap[sessionKey] = clean;
        delete metaMap[extIdKey];
      }
      if (mutate && siblingCount <= 1 && legacyCwdKey && metaMap[legacyCwdKey]) {
        delete metaMap[legacyCwdKey];
      }
      return clean;
    }

    // Legacy fallback: bare `cwd` path key from older workspace.json files.
    // Only apply when at most 1 session exists in that folder so a 2nd session never inherits it!
    if (
      siblingCount <= 1 &&
      legacyCwdKey &&
      !legacyCwdKey.startsWith('session:') &&
      !legacyCwdKey.startsWith('id:') &&
      metaMap[legacyCwdKey]
    ) {
      const clean = sanitizeMetaEntry(metaMap[legacyCwdKey]);
      if (mutate && (sessionKey || extIdKey)) {
        const targetKey = sessionKey || extIdKey;
        if (hasMeaningfulMeta(clean)) {
          metaMap[targetKey] = clean;
        }
        delete metaMap[legacyCwdKey];
      }
      return clean;
    }

    return sanitizeMetaEntry(null);
  }

  /**
   * Write/update custom metadata for a specific external session.
   * Mutates a shallow copy of `metaMap` and returns `{ metaMap: nextMap, entry, primaryKey }`.
   */
  function writeExternalSessionMeta(metaMap, summary, patch = {}, opts = {}) {
    const nextMap = metaMap && typeof metaMap === 'object' ? { ...metaMap } : {};
    if (!summary) {
      return { metaMap: nextMap, entry: sanitizeMetaEntry(patch), primaryKey: '' };
    }
    const { sessionKey, extIdKey, legacyCwdKey } = getExternalMetaKeys(summary);
    const primaryKey = sessionKey || extIdKey;
    const prev = lookupExternalSessionMeta(nextMap, summary, {
      allSummaries: opts.allSummaries,
      siblingCount: opts.siblingCount,
      mutate: true,
    });

    const nextRaw = { ...prev };
    if (typeof patch.customTitle === 'string') {
      nextRaw.customTitle = patch.customTitle.trim().slice(0, 120);
    } else if (typeof patch.title === 'string') {
      nextRaw.customTitle = patch.title.trim().slice(0, 120);
    }
    if (typeof patch.note === 'string') {
      nextRaw.note = patch.note.trim().slice(0, 200);
    }
    if (typeof patch.roleOverride === 'string') {
      nextRaw.roleOverride = patch.roleOverride.trim().slice(0, 32);
    }
    if (typeof patch.color === 'string') {
      const c = patch.color || 'system';
      const pinned =
        typeof patch.colorPinned === 'boolean' ? Boolean(patch.colorPinned && c !== 'system') : c !== 'system';
      nextRaw.color = pinned ? c : 'system';
      nextRaw.colorPinned = pinned;
    } else if (typeof patch.colorPinned === 'boolean' && !patch.colorPinned) {
      nextRaw.color = 'system';
      nextRaw.colorPinned = false;
    }

    const entry = sanitizeMetaEntry(nextRaw);

    if (sessionKey && extIdKey && nextMap[extIdKey]) {
      delete nextMap[extIdKey];
    }
    // Always remove legacy bare-cwd entry if it belonged to this folder when writing explicit per-session meta
    const siblingCount =
      typeof opts.siblingCount === 'number'
        ? opts.siblingCount
        : Array.isArray(opts.allSummaries)
          ? countSiblingsInSameCwd(opts.allSummaries, legacyCwdKey)
          : 1;
    if (
      siblingCount <= 1 &&
      legacyCwdKey &&
      !legacyCwdKey.startsWith('session:') &&
      !legacyCwdKey.startsWith('id:') &&
      nextMap[legacyCwdKey]
    ) {
      delete nextMap[legacyCwdKey];
    }

    if (primaryKey) {
      if (hasMeaningfulMeta(entry)) {
        nextMap[primaryKey] = entry;
      } else {
        delete nextMap[primaryKey];
      }
    }

    return { metaMap: nextMap, entry, primaryKey };
  }

  /**
   * Determine the 1-based ordinal for sessions that share the exact same `cwd` and base auto-title,
   * so opening a 2nd session in `~/Documents/StafferDesk` automatically displays `StafferDesk #2`
   * until the user gives either session a custom name.
   */
  function computeAutoTitleOrdinal(targetRec, orderedRecords, computeBaseTitleFn) {
    if (!targetRec || (targetRec.customTitle && targetRec.customTitle.trim())) {
      return 1;
    }
    const targetSummary = targetRec.summary || {};
    const cwd = targetSummary.cwd || '';
    if (!cwd || !Array.isArray(orderedRecords) || typeof computeBaseTitleFn !== 'function') {
      return 1;
    }
    const targetBase = computeBaseTitleFn(targetRec);
    const matching = [];
    for (const rec of orderedRecords) {
      if (!rec) continue;
      if (rec.customTitle && rec.customTitle.trim()) continue;
      const s = rec.summary || {};
      if (s.cwd === cwd && computeBaseTitleFn(rec) === targetBase) {
        matching.push(rec.id);
      }
    }
    if (matching.length <= 1) return 1;
    const idx = matching.indexOf(targetRec.id);
    return idx >= 0 ? idx + 1 : 1;
  }

  function detectCliSpecForRecord(recOrSummary) {
    const s =
      recOrSummary && recOrSummary.summary
        ? recOrSummary.summary
        : recOrSummary && typeof recOrSummary === 'object'
          ? recOrSummary
          : {};
    const brand = String(s.cliBrand || '').toLowerCase();
    if (brand && CLI_BRAND_SPECS[brand]) {
      return CLI_BRAND_SPECS[brand];
    }
    const fg = String(s.fgCommand || '')
      .trim()
      .split(/\s+/)[0]
      .toLowerCase();
    if (fg === 'agy' || fg === 'antigravity') return CLI_BRAND_SPECS.antigravity;
    if (fg === 'claude') return CLI_BRAND_SPECS.claude;
    if (fg === 'codex') return CLI_BRAND_SPECS.codex;
    return CLI_BRAND_SPECS.shell;
  }

  /**
   * Build the launch options to open a brand-new independent session in the exact same folder
   * as an existing session (never passing `--resume` / `-c` so conversations stay independent).
   */
  function buildSameFolderLaunchSpec(recOrSummary, overrideBrand = '') {
    const s =
      recOrSummary && recOrSummary.summary
        ? recOrSummary.summary
        : recOrSummary && typeof recOrSummary === 'object'
          ? recOrSummary
          : {};
    const spec =
      overrideBrand && CLI_BRAND_SPECS[overrideBrand]
        ? CLI_BRAND_SPECS[overrideBrand]
        : detectCliSpecForRecord(s);
    return {
      cwd: s.cwd || '',
      initialCommand: spec.command,
      roleOverride: spec.role,
      cliSpec: spec,
    };
  }

  return {
    CLI_BRAND_SPECS,
    sanitizeMetaEntry,
    hasMeaningfulMeta,
    getExternalMetaKeys,
    countSiblingsInSameCwd,
    lookupExternalSessionMeta,
    writeExternalSessionMeta,
    computeAutoTitleOrdinal,
    detectCliSpecForRecord,
    buildSameFolderLaunchSpec,
  };
});
