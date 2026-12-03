'use strict';

const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const GNOME_ACCENT_MAP = {
  blue: '#3584e4',
  teal: '#2190a4',
  green: '#3a944a',
  yellow: '#c88800',
  orange: '#ed5b00',
  red: '#e62d42',
  pink: '#d56199',
  purple: '#9141ac',
  slate: '#6f8396',
};

const GTK_PROBE_SCRIPT = `
import json, sys
try:
    import gi
    gi.require_version('Gtk', '3.0')
    from gi.repository import Gtk
    win = Gtk.Window()
    sc = win.get_style_context()
    out = {}
    for k in ('theme_bg_color', 'theme_base_color', 'theme_fg_color', 'theme_text_color', 'theme_selected_bg_color', 'borders'):
        ok, c = sc.lookup_color(k)
        if ok:
            r = max(0, min(255, int(round(c.red * 255))))
            g = max(0, min(255, int(round(c.green * 255))))
            b = max(0, min(255, int(round(c.blue * 255))))
            out[k] = f'#{r:02x}{g:02x}{b:02x}'
    print(json.dumps(out))
except Exception:
    print('{}')
`;

function execFileText(cmd, args, timeout = 1200) {
  return new Promise((resolve) => {
    execFile(cmd, args, { encoding: 'utf8', timeout }, (err, stdout) => {
      if (err) resolve('');
      else resolve((stdout || '').trim());
    });
  });
}

function parseHexRgb(hex) {
  if (typeof hex !== 'string') return null;
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(clean)) return null;
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHex({ r, g, b }) {
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return `#${clamp(r).toString(16).padStart(2, '0')}${clamp(g)
    .toString(16)
    .padStart(2, '0')}${clamp(b).toString(16).padStart(2, '0')}`;
}

function mixHex(hexA, hexB, weightB = 0.5) {
  const a = parseHexRgb(hexA);
  const b = parseHexRgb(hexB);
  if (!a) return hexB;
  if (!b) return hexA;
  const w = Math.max(0, Math.min(1, weightB));
  return rgbToHex({
    r: a.r * (1 - w) + b.r * w,
    g: a.g * (1 - w) + b.g * w,
    b: a.b * (1 - w) + b.b * w,
  });
}

function hexAlpha(hex, alpha) {
  const rgb = parseHexRgb(hex) || { r: 59, g: 130, b: 246 };
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
}

function relativeLuminance(hex) {
  const rgb = parseHexRgb(hex);
  if (!rgb) return 0.5;
  const lin = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g) + 0.0722 * lin(rgb.b);
}

function normalizeAccentForMode(rawHex, isDark) {
  const fallback = isDark ? '#4f8ff7' : '#2563eb';
  const rgb = parseHexRgb(rawHex);
  if (!rgb) return { accent: fallback, accentText: isDark ? '#7ab0ff' : '#1d4ed8', onAccent: '#ffffff' };

  // Ignore pure grayscale "accents" (e.g. #000000 / #ffffff / #808080) if reported by unconfigured themes
  const maxC = Math.max(rgb.r, rgb.g, rgb.b);
  const minC = Math.min(rgb.r, rgb.g, rgb.b);
  if (maxC - minC < 14) {
    return { accent: fallback, accentText: isDark ? '#7ab0ff' : '#1d4ed8', onAccent: '#ffffff' };
  }

  let accent = rgbToHex(rgb);
  const lum = relativeLuminance(accent);

  if (isDark && lum < 0.14) {
    accent = mixHex(accent, '#ffffff', 0.28);
  } else if (!isDark && lum > 0.58) {
    accent = mixHex(accent, '#000000', 0.25);
  }

  const accentText = isDark ? mixHex(accent, '#ffffff', 0.28) : mixHex(accent, '#000000', 0.22);
  const finalLum = relativeLuminance(accent);
  const onAccent = finalLum > 0.44 ? '#111827' : '#ffffff';

  return { accent, accentText, onAccent };
}

function readKdeGlobalsAccent() {
  try {
    const p = path.join(os.homedir(), '.config', 'kdeglobals');
    if (!fs.existsSync(p)) return '';
    const raw = fs.readFileSync(p, 'utf8');
    const m = raw.match(/^AccentColor\s*=\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/m);
    if (m) {
      return rgbToHex({ r: Number(m[1]), g: Number(m[2]), b: Number(m[3]) });
    }
  } catch {
    // ignore
  }
  return '';
}

async function detectLinuxDesktopPalette() {
  if (process.platform !== 'linux') return {};
  const [gtkJsonRaw, gnomeAccentRaw, gnomeSchemeRaw] = await Promise.all([
    execFileText('python3', ['-c', GTK_PROBE_SCRIPT], 1200),
    execFileText('gsettings', ['get', 'org.gnome.desktop.interface', 'accent-color'], 800),
    execFileText('gsettings', ['get', 'org.gnome.desktop.interface', 'color-scheme'], 800),
  ]);

  let gtk = {};
  if (gtkJsonRaw && gtkJsonRaw.startsWith('{')) {
    try {
      gtk = JSON.parse(gtkJsonRaw);
    } catch {
      gtk = {};
    }
  }

  const cleanGnomeAccent = gnomeAccentRaw.replace(/^['"]|['"]$/g, '').trim().toLowerCase();
  const gnomeAccentHex = GNOME_ACCENT_MAP[cleanGnomeAccent] || '';
  const kdeAccentHex = readKdeGlobalsAccent();
  const prefersDarkPortal = gnomeSchemeRaw.includes('prefer-dark');

  let gtkIsDark = null;
  if (gtk.theme_base_color) {
    gtkIsDark = relativeLuminance(gtk.theme_base_color) < 0.35;
  } else if (gtk.theme_bg_color) {
    gtkIsDark = relativeLuminance(gtk.theme_bg_color) < 0.35;
  }

  return {
    accentHex: gtk.theme_selected_bg_color || gnomeAccentHex || kdeAccentHex || '',
    bgChrome: gtk.theme_bg_color || '',
    bgBase: gtk.theme_base_color || '',
    fgPrimary: gtk.theme_text_color || gtk.theme_fg_color || '',
    gtkIsDark,
    prefersDarkPortal,
  };
}

let cachedDesktopPalette = null;
let lastProbeAt = 0;

async function resolveSystemThemeState({
  nativeTheme,
  systemPreferences,
  themePreference = 'system',
  forceProbe = false,
} = {}) {
  const now = Date.now();
  if (!cachedDesktopPalette || forceProbe || now - lastProbeAt > 15000) {
    cachedDesktopPalette = await detectLinuxDesktopPalette();
    lastProbeAt = now;
  }

  let osAccent = cachedDesktopPalette.accentHex || '';
  if (!osAccent && systemPreferences && typeof systemPreferences.getAccentColor === 'function') {
    try {
      const raw = systemPreferences.getAccentColor();
      if (raw && raw.length >= 6) {
        osAccent = `#${raw.slice(0, 6)}`;
      }
    } catch {
      // ignore
    }
  }

  let systemIsDark = Boolean(nativeTheme && nativeTheme.shouldUseDarkColors);
  if (cachedDesktopPalette.prefersDarkPortal) {
    systemIsDark = true;
  } else if (typeof cachedDesktopPalette.gtkIsDark === 'boolean' && !nativeTheme?.shouldUseDarkColors) {
    systemIsDark = cachedDesktopPalette.gtkIsDark;
  }

  const pref = ['system', 'light', 'dark'].includes(themePreference) ? themePreference : 'system';
  const isDark = pref === 'dark' ? true : pref === 'light' ? false : systemIsDark;

  const { accent, accentText, onAccent } = normalizeAccentForMode(osAccent, isDark);

  // Subtly tint neutral surfaces with the OS GTK theme when the light/dark polarity matches,
  // so the app feels native to the desktop without looking washed-out or bringing jarring colors.
  const canTintFromGtk =
    typeof cachedDesktopPalette.gtkIsDark === 'boolean' && cachedDesktopPalette.gtkIsDark === isDark;

  let bgApp;
  let bgSidebar;
  let bgSurface;
  let bgSurfaceHover;
  let bgElevated;
  let bgPane;
  let bgPaneHeader;
  let bgInput;

  if (isDark) {
    bgApp = canTintFromGtk && cachedDesktopPalette.bgChrome
      ? mixHex('#16171a', cachedDesktopPalette.bgChrome, 0.22)
      : '#16171a';
    bgSidebar = canTintFromGtk && cachedDesktopPalette.bgChrome
      ? mixHex('#1c1d21', cachedDesktopPalette.bgChrome, 0.20)
      : '#1c1d21';
    bgSurface = canTintFromGtk && cachedDesktopPalette.bgBase
      ? mixHex('#24262b', cachedDesktopPalette.bgBase, 0.18)
      : '#24262b';
    bgSurfaceHover = mixHex(bgSurface, '#ffffff', 0.055);
    bgElevated = mixHex(bgSurface, '#ffffff', 0.03);
    bgPane = canTintFromGtk && cachedDesktopPalette.bgBase
      ? mixHex('#18191d', cachedDesktopPalette.bgBase, 0.22)
      : '#18191d';
    bgPaneHeader = mixHex(bgPane, '#ffffff', 0.035);
    bgInput = mixHex(bgApp, '#000000', 0.16);
  } else {
    bgApp = canTintFromGtk && cachedDesktopPalette.bgChrome
      ? mixHex('#f2f3f5', cachedDesktopPalette.bgChrome, 0.16)
      : '#f2f3f5';
    bgSidebar = canTintFromGtk && cachedDesktopPalette.bgChrome
      ? mixHex('#f7f8fa', cachedDesktopPalette.bgChrome, 0.12)
      : '#f7f8fa';
    bgSurface = '#ffffff';
    bgSurfaceHover = mixHex('#f2f3f5', accent, 0.05);
    bgElevated = '#ffffff';
    bgPane = canTintFromGtk && cachedDesktopPalette.bgBase
      ? mixHex('#ffffff', cachedDesktopPalette.bgBase, 0.35)
      : '#ffffff';
    bgPaneHeader = mixHex(bgPane, bgApp, 0.55);
    bgInput = '#ffffff';
  }

  const cssVars = {
    '--bg-app': bgApp,
    '--bg-sidebar': bgSidebar,
    '--bg-surface': bgSurface,
    '--bg-surface-hover': bgSurfaceHover,
    '--bg-elevated': bgElevated,
    '--bg-pane': bgPane,
    '--bg-pane-header': bgPaneHeader,
    '--bg-input': bgInput,
    '--bg-subtle': isDark ? 'rgba(255, 255, 255, 0.055)' : 'rgba(15, 23, 42, 0.05)',
    '--bg-subtle-hover': isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(15, 23, 42, 0.09)',
    '--border-subtle': isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(15, 23, 42, 0.10)',
    '--border-strong': isDark ? 'rgba(255, 255, 255, 0.17)' : 'rgba(15, 23, 42, 0.19)',
    '--text-primary': isDark ? '#f3f4f6' : '#18181b',
    '--text-secondary': isDark ? '#a1a1aa' : '#52525b',
    '--text-muted': isDark ? '#71717a' : '#71717a',
    '--sys-accent': accent,
    '--sys-accent-text': accentText,
    '--sys-accent-on': onAccent,
    '--sys-accent-soft': hexAlpha(accent, isDark ? 0.16 : 0.11),
    '--sys-accent-border': hexAlpha(accent, isDark ? 0.42 : 0.32),
    '--status-warn': isDark ? '#f59e0b' : '#d97706',
    '--status-warn-bg': isDark ? 'rgba(245, 158, 11, 0.14)' : 'rgba(217, 119, 6, 0.10)',
    '--status-warn-border': isDark ? 'rgba(245, 158, 11, 0.36)' : 'rgba(217, 119, 6, 0.30)',
    '--status-warn-text': isDark ? '#fcd34d' : '#92400e',
    '--status-err': isDark ? '#ef4444' : '#dc2626',
    '--status-err-bg': isDark ? 'rgba(239, 68, 68, 0.14)' : 'rgba(220, 38, 38, 0.09)',
    '--status-err-border': isDark ? 'rgba(239, 68, 68, 0.36)' : 'rgba(220, 38, 38, 0.28)',
    '--status-err-text': isDark ? '#fca5a5' : '#991b1b',
    '--status-ok': isDark ? '#22c55e' : '#16a34a',
    '--status-ok-bg': isDark ? 'rgba(34, 197, 94, 0.13)' : 'rgba(22, 163, 74, 0.09)',
    '--status-ok-border': isDark ? 'rgba(34, 197, 94, 0.30)' : 'rgba(22, 163, 74, 0.26)',
    '--status-ok-text': isDark ? '#86efac' : '#166534',
    '--overlay-backdrop': isDark ? 'rgba(9, 9, 11, 0.62)' : 'rgba(15, 23, 42, 0.32)',
    '--shadow-pane-focus': isDark
      ? `0 0 0 1px ${accent}, 0 8px 22px rgba(0, 0, 0, 0.38)`
      : `0 0 0 1px ${accent}, 0 6px 18px rgba(15, 23, 42, 0.08)`,
    '--shadow-elevated': isDark
      ? '0 18px 42px rgba(0, 0, 0, 0.55)'
      : '0 16px 38px rgba(15, 23, 42, 0.16)',
  };

  const xtermTheme = isDark
    ? {
        background: bgPane,
        foreground: '#e4e4e7',
        cursor: accent,
        cursorAccent: bgPane,
        selectionBackground: hexAlpha(accent, 0.30),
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
      }
    : {
        background: bgPane,
        foreground: '#1f2328',
        cursor: accent,
        cursorAccent: '#ffffff',
        selectionBackground: hexAlpha(accent, 0.22),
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

  return {
    preference: pref,
    mode: isDark ? 'dark' : 'light',
    isDark,
    accent,
    accentText,
    bgApp,
    bgPane,
    cssVars,
    xtermTheme,
  };
}

module.exports = {
  resolveSystemThemeState,
};
