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

const DISTRO_DEFAULT_ACCENTS = {
  ubuntu: '#e95420',
  pop: '#48b9c7',
  linuxmint: '#68b723',
  fedora: '#3584e4',
  debian: '#d70a53',
  arch: '#1793d1',
  manjaro: '#16a085',
  opensuse: '#73ba25',
  elementary: '#3689e6',
};

// Comprehensive single-shot Linux desktop probe (GTK3 StyleContext, Xfconf XML, Fontconfig, X11 WM)
const LINUX_DESKTOP_PROBE_PY = `
import json, os, re, subprocess, sys
import xml.etree.ElementTree as ET

out = {
    'wmName': '',
    'gtkTheme': '',
    'iconTheme': '',
    'uiFontRaw': '',
    'monoFontRaw': '',
    'titleFontRaw': '',
    'uiFontFamily': '',
    'monoFontFamily': '',
    'decorationLayout': '',
    'xfwmButtonLayout': '',
    'titleAlignment': '',
    'doubleClickAction': '',
    'middleClickAction': '',
    'dialogsUseHeader': None,
    'cursorBlink': True,
    'cursorBlinkTime': 1200,
    'enableAnimations': True,
    'showFrameShadow': True,
    'borderlessMaximize': True,
    'xftDpi': 0,
    'textScale': 1.0,
    'antialias': '',
    'rgbaOrder': '',
    'preferDark': False,
    'colors': {},
    'widgets': {},
    'terminalProfile': {},
}

def run_cmd(args, timeout=0.6):
    try:
        return subprocess.check_output(args, text=True, stderr=subprocess.DEVNULL, timeout=timeout).strip()
    except Exception:
        return ''

def fc_match(family_hint):
    q = (family_hint or '').strip()
    if not q:
        return ''
    res = run_cmd(['fc-match', '-f', '%{family}', q], 0.5)
    if res:
        return res.split(',')[0].strip()
    return ''

# 1. Active X11 Window Manager (_NET_SUPPORTING_WM_CHECK -> _NET_WM_NAME)
root_chk = run_cmd(['xprop', '-root', '_NET_SUPPORTING_WM_CHECK'], 0.4)
m_wid = re.search(r'0x[0-9a-fA-F]+', root_chk)
if m_wid and m_wid.group(0) != '0x0':
    wm_prop = run_cmd(['xprop', '-id', m_wid.group(0), '_NET_WM_NAME', 'WM_CLASS'], 0.4)
    m_name = re.search(r'_NET_WM_NAME\\([^)]+\\)\\s*=\\s*"([^"]+)"', wm_prop)
    if m_name:
        out['wmName'] = m_name.group(1).strip()

# 2. XFCE xfconf XML files (fast direct read, <1ms)
home = os.path.expanduser('~')
xfconf_dir = os.path.join(home, '.config', 'xfce4', 'xfconf', 'xfce-perchannel-xml')

xset = {}
xfwm = {}
for base_dir in ('/etc/xdg/xfce4/xfconf/xfce-perchannel-xml', xfconf_dir):
    if os.path.isdir(base_dir):
        def parse_dir_xml(bdir, filename):
            vals = {}
            fpath = os.path.join(bdir, filename)
            if not os.path.isfile(fpath):
                return vals
            try:
                tree = ET.parse(fpath)
                def walk(node, prefix=''):
                    for p in node.findall('property'):
                        name = p.attrib.get('name', '')
                        full = f'{prefix}/{name}' if prefix else name
                        if 'value' in p.attrib:
                            vals[full] = p.attrib['value']
                        walk(p, full)
                walk(tree.getroot())
            except Exception:
                pass
            return vals
        xset.update(parse_dir_xml(base_dir, 'xsettings.xml'))
        xfwm.update(parse_dir_xml(base_dir, 'xfwm4.xml'))

if xset.get('Net/ThemeName'):
    out['gtkTheme'] = xset['Net/ThemeName']
if xset.get('Net/IconThemeName'):
    out['iconTheme'] = xset['Net/IconThemeName']
if xset.get('Gtk/FontName'):
    out['uiFontRaw'] = xset['Gtk/FontName']
if xset.get('Gtk/MonospaceFontName'):
    out['monoFontRaw'] = xset['Gtk/MonospaceFontName']
if xset.get('Gtk/DecorationLayout'):
    out['decorationLayout'] = xset['Gtk/DecorationLayout']
if xset.get('Gtk/TitlebarMiddleClick'):
    out['middleClickAction'] = xset['Gtk/TitlebarMiddleClick']
if xset.get('Xft/RGBA'):
    out['rgbaOrder'] = xset['Xft/RGBA']

if xfwm.get('general/button_layout'):
    out['xfwmButtonLayout'] = xfwm['general/button_layout']
if xfwm.get('general/title_alignment'):
    out['titleAlignment'] = xfwm['general/title_alignment']
if xfwm.get('general/title_font'):
    out['titleFontRaw'] = xfwm['general/title_font']
if xfwm.get('general/double_click_action'):
    out['doubleClickAction'] = xfwm['general/double_click_action']
if 'general/show_frame_shadow' in xfwm:
    out['showFrameShadow'] = xfwm['general/show_frame_shadow'].lower() == 'true'
if 'general/borderless_maximize' in xfwm:
    out['borderlessMaximize'] = xfwm['general/borderless_maximize'].lower() == 'true'

# 3. GTK3 StyleContext & Gtk.Settings live inspection
try:
    import gi
    gi.require_version('Gtk', '3.0')
    from gi.repository import Gtk

    s = Gtk.Settings.get_default()
    if s:
        out['gtkTheme'] = s.get_property('gtk-theme-name') or out['gtkTheme']
        out['iconTheme'] = s.get_property('gtk-icon-theme-name') or out['iconTheme']
        out['uiFontRaw'] = s.get_property('gtk-font-name') or out['uiFontRaw']
        out['decorationLayout'] = s.get_property('gtk-decoration-layout') or out['decorationLayout']
        out['dialogsUseHeader'] = bool(s.get_property('gtk-dialogs-use-header'))
        out['cursorBlink'] = bool(s.get_property('gtk-cursor-blink'))
        out['cursorBlinkTime'] = int(s.get_property('gtk-cursor-blink-time') or 1200)
        out['enableAnimations'] = bool(s.get_property('gtk-enable-animations'))
        out['xftDpi'] = int(s.get_property('gtk-xft-dpi') or 0)
        out['preferDark'] = bool(s.get_property('gtk-application-prefer-dark-theme'))

    win = Gtk.Window()
    w_sc = win.get_style_context()

    def c_hex(c):
        r = max(0, min(255, int(round(c.red * 255))))
        g = max(0, min(255, int(round(c.green * 255))))
        b = max(0, min(255, int(round(c.blue * 255))))
        return f'#{r:02x}{g:02x}{b:02x}'

    for key in (
        'theme_bg_color', 'theme_base_color', 'theme_fg_color', 'theme_text_color',
        'theme_selected_bg_color', 'theme_selected_fg_color',
        'insensitive_bg_color', 'insensitive_fg_color',
        'theme_unfocused_bg_color', 'theme_unfocused_fg_color',
        'borders', 'unfocused_borders',
        'warning_color', 'error_color', 'success_color', 'link_color',
        'wm_bg', 'wm_title', 'wm_unfocused_title'
    ):
        ok, col = w_sc.lookup_color(key)
        if ok:
            out['colors'][key] = c_hex(col)

    for wname, cls in (('window', Gtk.Window), ('headerbar', Gtk.HeaderBar), ('button', Gtk.Button), ('entry', Gtk.Entry)):
        w = cls()
        sc = w.get_style_context()
        rad = sc.get_property('border-radius', Gtk.StateFlags.NORMAL)
        bdr = sc.get_border(Gtk.StateFlags.NORMAL)
        pad = sc.get_padding(Gtk.StateFlags.NORMAL)
        out['widgets'][wname] = {
            'radius': int(rad) if isinstance(rad, (int, float)) else 0,
            'borderWidth': int(max(bdr.top, bdr.left)),
            'padV': int(pad.top),
            'padH': int(pad.left),
        }
except Exception:
    pass

# 4. GNOME gsettings fallbacks (monospace font, text-scaling-factor, accent-color, WM actions)
if not out['monoFontRaw']:
    gs_mono = run_cmd(['gsettings', 'get', 'org.gnome.desktop.interface', 'monospace-font-name'], 0.4).strip("'\\"")
    if gs_mono:
        out['monoFontRaw'] = gs_mono

gs_scale = run_cmd(['gsettings', 'get', 'org.gnome.desktop.interface', 'text-scaling-factor'], 0.4)
try:
    if gs_scale:
        val = float(gs_scale.split()[-1])
        if 0.5 <= val <= 3.0:
            out['textScale'] = val
except Exception:
    pass

gs_scheme = run_cmd(['gsettings', 'get', 'org.gnome.desktop.interface', 'color-scheme'], 0.4)
if 'prefer-dark' in gs_scheme:
    out['preferDark'] = True

gs_accent = run_cmd(['gsettings', 'get', 'org.gnome.desktop.interface', 'accent-color'], 0.4).strip("'\\"")
if gs_accent:
    out['gnomeAccent'] = gs_accent

if not out['doubleClickAction']:
    gs_dc = run_cmd(['gsettings', 'get', 'org.gnome.desktop.wm.preferences', 'action-double-click-titlebar'], 0.4).strip("'\\"")
    if gs_dc:
        out['doubleClickAction'] = gs_dc

if not out['middleClickAction']:
    gs_mc = run_cmd(['gsettings', 'get', 'org.gnome.desktop.wm.preferences', 'action-middle-click-titlebar'], 0.4).strip("'\\"")
    if gs_mc:
        out['middleClickAction'] = gs_mc

# 5. User terminalrc (xfce4-terminal) optional custom font / palette
termrc = os.path.join(home, '.config', 'xfce4', 'terminal', 'terminalrc')
if os.path.isfile(termrc):
    try:
        kv = {}
        with open(termrc, 'r', encoding='utf-8', errors='ignore') as fh:
            for line in fh:
                if '=' in line and not line.lstrip().startswith('#'):
                    k, v = line.split('=', 1)
                    kv[k.strip()] = v.strip()
        if kv.get('FontUseSystem', 'TRUE').upper() == 'FALSE' and kv.get('FontName'):
            out['terminalProfile']['fontRaw'] = kv['FontName']
        if kv.get('ColorUseTheme', 'TRUE').upper() == 'FALSE':
            if kv.get('ColorBackground'):
                out['terminalProfile']['bg'] = kv['ColorBackground']
            if kv.get('ColorForeground'):
                out['terminalProfile']['fg'] = kv['ColorForeground']
            if kv.get('ColorPalette'):
                out['terminalProfile']['palette'] = [x.strip() for x in kv['ColorPalette'].split(';') if x.strip()]
        if kv.get('MiscCursorShape'):
            out['terminalProfile']['cursorShape'] = kv['MiscCursorShape']
        if 'MiscCursorBlinks' in kv:
            out['terminalProfile']['cursorBlink'] = kv['MiscCursorBlinks'].upper() == 'TRUE'
    except Exception:
        pass

# 6. Resolve concrete UI & Monospace font family names via Fontconfig
def strip_size(font_desc):
    if not font_desc:
        return ''
    parts = font_desc.strip().split()
    while parts and re.match(r'^(\\d+(\\.\\d+)?|Regular|Medium|Bold|Light|SemiBold|Book|Oblique|Italic)$', parts[-1], re.I):
        parts.pop()
    return ' '.join(parts).strip()

ui_fam_hint = strip_size(out['uiFontRaw']) or 'Sans'
mono_raw = out['terminalProfile'].get('fontRaw') or out['monoFontRaw'] or 'Monospace 10'
mono_fam_hint = strip_size(mono_raw) or 'Monospace'

out['uiFontFamily'] = fc_match(ui_fam_hint) or ui_fam_hint
out['monoFontFamily'] = fc_match(mono_fam_hint) or mono_fam_hint
out['effectiveMonoRaw'] = mono_raw

print(json.dumps(out))
`;

function execFileText(cmd, args, timeout = 1500) {
  return new Promise((resolve) => {
    execFile(cmd, args, { encoding: 'utf8', timeout }, (err, stdout) => {
      if (err) resolve('');
      else resolve((stdout || '').trim());
    });
  });
}

function readOsRelease() {
  const info = { id: 'linux', idLike: [], name: 'Linux', prettyName: 'Linux' };
  try {
    if (!fs.existsSync('/etc/os-release')) return info;
    const raw = fs.readFileSync('/etc/os-release', 'utf8');
    for (const line of raw.split('\n')) {
      const m = line.match(/^([A-Z_]+)=(.*)$/);
      if (!m) continue;
      const key = m[1];
      const val = m[2].replace(/^['"]|['"]$/g, '').trim();
      if (key === 'ID') info.id = val.toLowerCase();
      else if (key === 'ID_LIKE') info.idLike = val.toLowerCase().split(/\s+/).filter(Boolean);
      else if (key === 'NAME') info.name = val;
      else if (key === 'PRETTY_NAME') info.prettyName = val;
    }
  } catch {
    // ignore
  }
  return info;
}

function readKdeGlobals() {
  const res = { colors: {}, uiFontRaw: '', monoFontRaw: '', accentHex: '', buttonsLeft: '', buttonsRight: '' };
  try {
    const kdePath = path.join(os.homedir(), '.config', 'kdeglobals');
    if (fs.existsSync(kdePath)) {
      const raw = fs.readFileSync(kdePath, 'utf8');
      let section = '';
      for (const ln of raw.split('\n')) {
        const secMatch = ln.match(/^\[([^\]]+)\]/);
        if (secMatch) {
          section = secMatch[1];
          continue;
        }
        const kv = ln.match(/^([^=#]+)=(.*)$/);
        if (!kv) continue;
        const k = kv[1].trim();
        const v = kv[2].trim();
        const parseRgbVal = (s) => {
          const m = s.match(/^(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
          return m ? rgbToHex({ r: Number(m[1]), g: Number(m[2]), b: Number(m[3]) }) : '';
        };
        if (section === 'General') {
          if (k === 'font') {
            const parts = v.split(',');
            if (parts[0]) res.uiFontRaw = `${parts[0]} ${parts[1] || 10}`;
          } else if (k === 'fixed') {
            const parts = v.split(',');
            if (parts[0]) res.monoFontRaw = `${parts[0]} ${parts[1] || 10}`;
          } else if (k === 'AccentColor') {
            res.accentHex = parseRgbVal(v);
          }
        } else if (section === 'Colors:Window' && k === 'BackgroundNormal') {
          res.colors.theme_bg_color = parseRgbVal(v);
        } else if (section === 'Colors:Window' && k === 'ForegroundNormal') {
          res.colors.theme_fg_color = parseRgbVal(v);
        } else if (section === 'Colors:View' && k === 'BackgroundNormal') {
          res.colors.theme_base_color = parseRgbVal(v);
        } else if (section === 'Colors:View' && k === 'ForegroundNormal') {
          res.colors.theme_text_color = parseRgbVal(v);
        } else if (section === 'Colors:Selection' && k === 'BackgroundNormal') {
          res.colors.theme_selected_bg_color = parseRgbVal(v);
        } else if (section === 'Colors:Selection' && k === 'ForegroundNormal') {
          res.colors.theme_selected_fg_color = parseRgbVal(v);
        }
      }
    }
    const kwinPath = path.join(os.homedir(), '.config', 'kwinrc');
    if (fs.existsSync(kwinPath)) {
      const raw = fs.readFileSync(kwinPath, 'utf8');
      const mL = raw.match(/^ButtonsOnLeft=(.*)$/m);
      const mR = raw.match(/^ButtonsOnRight=(.*)$/m);
      if (mL) res.buttonsLeft = mL[1].trim();
      if (mR) res.buttonsRight = mR[1].trim();
    }
  } catch {
    // ignore
  }
  return res;
}

function classifyDesktopEnvironment(probe, osRelease) {
  const wm = (probe.wmName || '').toLowerCase();
  const xdg = `${process.env.XDG_CURRENT_DESKTOP || ''} ${process.env.DESKTOP_SESSION || ''}`.toLowerCase();

  if (
    wm.includes('i3') ||
    wm.includes('bspwm') ||
    wm.includes('awesome') ||
    wm.includes('dwm') ||
    wm.includes('xmonad') ||
    wm.includes('qtile') ||
    process.env.SWAYSOCK ||
    process.env.HYPRLAND_INSTANCE_SIGNATURE ||
    /\b(i3|sway|hyprland|bspwm|awesome|qtile|niri|river)\b/.test(xdg)
  ) {
    return { de: 'tiling', label: probe.wmName || 'Tiling WM' };
  }
  if (wm.includes('xfwm') || xdg.includes('xfce')) {
    return { de: 'xfce', label: 'XFCE' };
  }
  if (wm.includes('kwin') || /\b(kde|plasma)\b/.test(xdg)) {
    return { de: 'kde', label: 'KDE Plasma' };
  }
  if (wm.includes('cosmic') || xdg.includes('cosmic')) {
    return { de: 'cosmic', label: 'COSMIC' };
  }
  if (wm.includes('muffin') || xdg.includes('cinnamon')) {
    return { de: 'cinnamon', label: 'Cinnamon' };
  }
  if (wm.includes('marco') || xdg.includes('mate')) {
    return { de: 'mate', label: 'MATE' };
  }
  if (wm.includes('gnome') || wm.includes('mutter') || /\b(gnome|ubuntu|pantheon|budgie)\b/.test(xdg)) {
    return { de: 'gnome', label: xdg.includes('ubuntu') ? 'Ubuntu GNOME' : 'GNOME' };
  }
  if (osRelease.id === 'ubuntu') return { de: 'gnome', label: 'Ubuntu' };
  return { de: 'gtk', label: probe.wmName || osRelease.name || 'Linux Desktop' };
}

function parseFontSpec(rawFont, dpiScale = 1.0, fallbackPt = 10) {
  const s = String(rawFont || '').trim();
  const sizeMatch = s.match(/(\d+(?:\.\d+)?)\s*$/);
  const pt = sizeMatch ? Math.max(7.5, Math.min(22, Number(sizeMatch[1]))) : fallbackPt;
  const px = Math.round(pt * (96 / 72) * dpiScale * 10) / 10;
  const isBold = /\b(bold|semibold|demibold|heavy)\b/i.test(s);
  return { pt, px, weight: isBold ? 700 : 400 };
}

function parseWindowControls(probe, deInfo, kdeInfo) {
  if (deInfo.de === 'tiling') {
    return { left: [], right: [] };
  }

  // KDE kwinrc format e.g. ButtonsOnLeft=MS, ButtonsOnRight=IAX (I=minimize, A=maximize, X=close)
  if (deInfo.de === 'kde' && (kdeInfo.buttonsLeft || kdeInfo.buttonsRight)) {
    const mapKde = (str) => {
      const list = [];
      for (const ch of str || '') {
        if (ch === 'I') list.push('minimize');
        else if (ch === 'A') list.push('maximize');
        else if (ch === 'X') list.push('close');
      }
      return list;
    };
    const left = mapKde(kdeInfo.buttonsLeft);
    const right = mapKde(kdeInfo.buttonsRight || 'IAX');
    if (left.length || right.length) return { left, right };
  }

  // GTK decoration layout e.g. "menu:minimize,maximize,close" or "appmenu:close" or "close,minimize,maximize:"
  const gtkLayout = (probe.decorationLayout || '').trim();
  if (gtkLayout && gtkLayout.includes(':')) {
    const [rawL, rawR] = gtkLayout.split(':', 2);
    const parseSide = (part) =>
      part
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter((t) => t === 'minimize' || t === 'maximize' || t === 'close');
    const left = parseSide(rawL);
    const right = parseSide(rawR);
    if (left.length || right.length) {
      return { left, right };
    }
  }

  // Xfwm4 button_layout e.g. "O|SHMC" where '|' is title, H=Hide(minimize), M=Maximize, C=Close
  if (probe.xfwmButtonLayout && probe.xfwmButtonLayout.includes('|')) {
    const [rawL, rawR] = probe.xfwmButtonLayout.split('|', 2);
    const mapXfwm = (part) => {
      const list = [];
      for (const ch of part || '') {
        if (ch === 'H') list.push('minimize');
        else if (ch === 'M') list.push('maximize');
        else if (ch === 'C') list.push('close');
      }
      return list;
    };
    const left = mapXfwm(rawL);
    const right = mapXfwm(rawR);
    if (left.length || right.length) return { left, right };
  }

  if (deInfo.de === 'gnome') {
    return { left: [], right: ['close'] };
  }
  return { left: [], right: ['minimize', 'maximize', 'close'] };
}

function normalizeTitlebarAction(raw, fallback = 'maximize') {
  const s = String(raw || '').toLowerCase().trim();
  if (!s) return fallback;
  if (s.includes('maximize')) return 'maximize';
  if (s.includes('minimize') || s === 'hide') return 'minimize';
  if (s.includes('lower')) return 'lower';
  if (s === 'none' || s === 'nothing') return 'none';
  return fallback;
}

function parseHexRgb(hex) {
  if (typeof hex !== 'string') return null;
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return {
      r: parseInt(clean[0] + clean[0], 16),
      g: parseInt(clean[1] + clean[1], 16),
      b: parseInt(clean[2] + clean[2], 16),
    };
  }
  if (/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(clean)) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
  }
  const rgbMatch = hex.match(/rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    return {
      r: Number(rgbMatch[1]),
      g: Number(rgbMatch[2]),
      b: Number(rgbMatch[3]),
    };
  }
  return null;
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
  const rgb = parseHexRgb(hex) || { r: 57, g: 142, b: 231 };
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

function ensureReadableAccent(rawHex, isDark, distroId = '') {
  const distroFallback = DISTRO_DEFAULT_ACCENTS[distroId] || (isDark ? '#4f8ff7' : '#2b7de9');
  const rgb = parseHexRgb(rawHex);
  if (!rgb) {
    return {
      accent: distroFallback,
      accentText: isDark ? mixHex(distroFallback, '#ffffff', 0.26) : mixHex(distroFallback, '#000000', 0.22),
      onAccent: relativeLuminance(distroFallback) > 0.44 ? '#111827' : '#ffffff',
    };
  }

  const maxC = Math.max(rgb.r, rgb.g, rgb.b);
  const minC = Math.min(rgb.r, rgb.g, rgb.b);
  if (maxC - minC < 12) {
    return {
      accent: distroFallback,
      accentText: isDark ? mixHex(distroFallback, '#ffffff', 0.26) : mixHex(distroFallback, '#000000', 0.22),
      onAccent: '#ffffff',
    };
  }

  let accent = rgbToHex(rgb);
  const lum = relativeLuminance(accent);
  if (isDark && lum < 0.13) {
    accent = mixHex(accent, '#ffffff', 0.28);
  } else if (!isDark && lum > 0.58) {
    accent = mixHex(accent, '#000000', 0.24);
  }

  const accentText = isDark ? mixHex(accent, '#ffffff', 0.26) : mixHex(accent, '#000000', 0.24);
  const onAccent = relativeLuminance(accent) > 0.44 ? '#111827' : '#ffffff';
  return { accent, accentText, onAccent };
}

function buildXtermTheme({ isDark, bgPane, fgText, accent, gtkColors, terminalProfile }) {
  const prof = terminalProfile || {};
  const customBg = prof.bg && parseHexRgb(prof.bg) ? rgbToHex(parseHexRgb(prof.bg)) : null;
  const customFg = prof.fg && parseHexRgb(prof.fg) ? rgbToHex(parseHexRgb(prof.fg)) : null;
  const bg = customBg || bgPane;
  const bgIsDark = relativeLuminance(bg) < 0.35;
  const fg =
    customFg ||
    (bgIsDark === isDark ? fgText : bgIsDark ? '#e5e5e5' : '#212121');

  const pal = Array.isArray(prof.palette) && prof.palette.length >= 16 ? prof.palette : null;
  if (pal) {
    const norm = (c, fb) => (parseHexRgb(c) ? rgbToHex(parseHexRgb(c)) : fb);
    return {
      background: bg,
      foreground: fg,
      cursor: accent,
      cursorAccent: bg,
      selectionBackground: hexAlpha(accent, bgIsDark ? 0.32 : 0.24),
      black: norm(pal[0], '#2e3436'),
      red: norm(pal[1], '#cc0000'),
      green: norm(pal[2], '#4e9a06'),
      yellow: norm(pal[3], '#c4a000'),
      blue: norm(pal[4], '#3465a4'),
      magenta: norm(pal[5], '#75507b'),
      cyan: norm(pal[6], '#06989a'),
      white: norm(pal[7], '#d3d7cf'),
      brightBlack: norm(pal[8], '#555753'),
      brightRed: norm(pal[9], '#ef2929'),
      brightGreen: norm(pal[10], '#8ae234'),
      brightYellow: norm(pal[11], '#fce94f'),
      brightBlue: norm(pal[12], '#729fcf'),
      brightMagenta: norm(pal[13], '#ad7fa8'),
      brightCyan: norm(pal[14], '#34e2e2'),
      brightWhite: norm(pal[15], '#eeeeec'),
    };
  }

  // Native Linux GTK / Tango-inspired palette harmonized with the user's actual GTK colors
  const errRed = (gtkColors && gtkColors.error_color) || (bgIsDark ? '#ef2929' : '#cc0000');
  const okGreen = (gtkColors && gtkColors.success_color) || (bgIsDark ? '#8ae234' : '#4e9a06');
  const warnOrange = (gtkColors && gtkColors.warning_color) || (bgIsDark ? '#fcaf3e' : '#b57600');

  if (bgIsDark) {
    return {
      background: bg,
      foreground: fg,
      cursor: accent,
      cursorAccent: bg,
      selectionBackground: hexAlpha(accent, 0.32),
      black: '#2e3436',
      red: mixHex(errRed, '#ffffff', 0.20),
      green: mixHex(okGreen, '#ffffff', 0.18),
      yellow: mixHex(warnOrange, '#fde047', 0.35),
      blue: mixHex(accent, '#729fcf', 0.45),
      magenta: '#ad7fa8',
      cyan: '#34d2d2',
      white: '#d3d7cf',
      brightBlack: '#6c706d',
      brightRed: '#f87171',
      brightGreen: '#8ae234',
      brightYellow: '#fce94f',
      brightBlue: '#93c5fd',
      brightMagenta: '#c9a0c5',
      brightCyan: '#5ce1e6',
      brightWhite: '#eeeeec',
    };
  }

  return {
    background: bg,
    foreground: fg,
    cursor: accent,
    cursorAccent: '#ffffff',
    selectionBackground: hexAlpha(accent, 0.24),
    black: '#2e3436',
    red: mixHex(errRed, '#000000', 0.06),
    green: mixHex(okGreen, '#000000', 0.12),
    yellow: mixHex(warnOrange, '#000000', 0.22),
    blue: mixHex(accent, '#204a87', 0.45),
    magenta: '#75507b',
    cyan: '#06797b',
    white: '#555753',
    brightBlack: '#6c6f6b',
    brightRed: '#a40000',
    brightGreen: '#3b7804',
    brightYellow: '#8f5902',
    brightBlue: '#204a87',
    brightMagenta: '#5c3566',
    brightCyan: '#045f61',
    brightWhite: '#2e3436',
  };
}

let cachedProbeBundle = null;
let lastProbeAt = 0;

async function probeDesktopEnvironment() {
  const osRelease = readOsRelease();
  if (process.platform === 'darwin') {
    return {
      osRelease: { id: 'macos', name: 'macOS' },
      probe: {
        uiFontFamily: '-apple-system, BlinkMacSystemFont, SF Pro Text',
        monoFontFamily: 'SF Mono, Menlo',
        decorationLayout: 'close,minimize,maximize:',
        titleAlignment: 'center',
      },
      kde: { colors: {} },
      deInfo: { de: 'macos', label: 'macOS Aqua' },
    };
  }
  if (process.platform === 'win32') {
    return {
      osRelease: { id: 'windows', name: 'Windows' },
      probe: {
        uiFontFamily: 'Segoe UI Variable, Segoe UI',
        monoFontFamily: 'Cascadia Mono, Consolas',
        decorationLayout: ':minimize,maximize,close',
        titleAlignment: 'left',
      },
      kde: { colors: {} },
      deInfo: { de: 'windows', label: 'Windows Fluent' },
    };
  }
  if (process.platform !== 'linux') {
    return { osRelease, probe: {}, kde: { colors: {} }, deInfo: { de: 'generic', label: os.platform() } };
  }
  const raw = await execFileText('python3', ['-c', LINUX_DESKTOP_PROBE_PY], 1500);
  let probe = {};
  if (raw && raw.startsWith('{')) {
    try {
      probe = JSON.parse(raw);
    } catch {
      probe = {};
    }
  }
  const kde = readKdeGlobals();
  const deInfo = classifyDesktopEnvironment(probe, osRelease);
  return { osRelease, probe, kde, deInfo };
}

async function resolveSystemThemeState({
  nativeTheme,
  systemPreferences,
  themePreference = 'system',
  forceProbe = false,
} = {}) {
  const now = Date.now();
  if (!cachedProbeBundle || forceProbe || now - lastProbeAt > 15000) {
    cachedProbeBundle = await probeDesktopEnvironment();
    lastProbeAt = now;
  }

  const { osRelease, probe, kde, deInfo } = cachedProbeBundle;
  const mergedColors = {
    ...(kde.colors || {}),
    ...(probe.colors || {}),
  };

  // Determine OS Dark vs Light directly from GTK/KDE theme luminance + portal
  let gtkIsDark = null;
  if (mergedColors.theme_base_color) {
    gtkIsDark = relativeLuminance(mergedColors.theme_base_color) < 0.35;
  } else if (mergedColors.theme_bg_color) {
    gtkIsDark = relativeLuminance(mergedColors.theme_bg_color) < 0.35;
  }

  let systemIsDark = Boolean(nativeTheme && nativeTheme.shouldUseDarkColors);
  if (probe.preferDark) {
    systemIsDark = true;
  } else if (typeof gtkIsDark === 'boolean') {
    systemIsDark = gtkIsDark;
  }

  const pref = ['system', 'light', 'dark'].includes(themePreference) ? themePreference : 'system';
  const isDark = pref === 'dark' ? true : pref === 'light' ? false : systemIsDark;

  // Accent precedence: GTK selected_bg -> KDE AccentColor -> GNOME accent-color -> Electron systemPreferences -> Distro signature accent
  const gnomeAccentHex = probe.gnomeAccent ? GNOME_ACCENT_MAP[probe.gnomeAccent.toLowerCase()] || '' : '';
  let osAccent = mergedColors.theme_selected_bg_color || kde.accentHex || gnomeAccentHex || '';
  if (!osAccent && systemPreferences && typeof systemPreferences.getAccentColor === 'function') {
    try {
      const raw = systemPreferences.getAccentColor();
      if (raw && raw.length >= 6) osAccent = `#${raw.slice(0, 6)}`;
    } catch {
      // ignore
    }
  }

  const { accent, accentText, onAccent } = ensureReadableAccent(osAccent, isDark, osRelease.id);
  const selectedFg =
    mergedColors.theme_selected_fg_color && gtkIsDark === isDark
      ? mergedColors.theme_selected_fg_color
      : onAccent;

  // Authentic Toolkit Color Mapping:
  // When the user's GTK/KDE theme matches the active light/dark polarity, use its ACTUAL colors directly!
  const useNativeToolkitColors = typeof gtkIsDark === 'boolean' && gtkIsDark === isDark;

  let bgTopbar;
  let bgSidebar;
  let bgApp;
  let bgSurface;
  let bgSurfaceHover;
  let bgButton;
  let bgButtonHover;
  let bgElevated;
  let bgPane;
  let bgPaneHeader;
  let bgInput;
  let textPrimary;
  let textSecondary;
  let textMuted;
  let wmTitleColor;
  let wmUnfocusedTitleColor;
  let borderSubtle;
  let borderStrong;

  if (useNativeToolkitColors) {
    const rawBg = mergedColors.theme_bg_color || (isDark ? '#242424' : '#e5e5e5');
    const rawBase = mergedColors.theme_base_color || (isDark ? '#1e1e1e' : '#ffffff');
    const rawFg = mergedColors.theme_fg_color || (isDark ? '#e5e5e5' : '#333333');
    const rawText = mergedColors.theme_text_color || rawFg;
    const rawMuted = mergedColors.insensitive_fg_color || mixHex(rawFg, rawBase, 0.45);
    const rawBorder = mergedColors.borders || mixHex(rawBg, rawFg, 0.25);

    // Preserve authentic GTK chrome vs base contrast (e.g. Greybird #cecece/#dcdcdc chrome + #fcfcfc base!)
    bgTopbar = mixHex(rawBg, rawBase, isDark ? 0.05 : 0.14);
    bgSidebar = mixHex(rawBg, rawBase, isDark ? 0.12 : 0.36);
    bgApp = mixHex(rawBg, rawBase, isDark ? 0.08 : 0.22);
    bgSurface = rawBase;
    bgSurfaceHover = mixHex(rawBase, rawBg, isDark ? 0.45 : 0.28);
    bgButton =
      deInfo.de === 'xfce' || deInfo.de === 'mate' || deInfo.de === 'cinnamon'
        ? mixHex(rawBase, rawBg, isDark ? 0.35 : 0.20)
        : rawBase;
    bgButtonHover = mixHex(bgButton, accent, isDark ? 0.14 : 0.08);
    bgElevated = rawBase;
    bgPane = rawBase;
    bgPaneHeader = mixHex(rawBg, rawBase, isDark ? 0.18 : 0.44);
    bgInput = rawBase;

    textPrimary = rawText;
    textSecondary = mixHex(rawFg, rawText, 0.35);
    textMuted = isDark ? mixHex(rawMuted, '#ffffff', 0.12) : mixHex(rawMuted, '#000000', 0.18);
    wmTitleColor = mergedColors.wm_title ? mixHex(mergedColors.wm_title, rawText, 0.55) : textPrimary;
    wmUnfocusedTitleColor = mergedColors.wm_unfocused_title || textMuted;

    borderSubtle = hexAlpha(rawBorder, isDark ? 0.34 : 0.32);
    borderStrong = hexAlpha(rawBorder, isDark ? 0.58 : 0.55);
  } else if (isDark) {
    // Clean neutral dark fallback (e.g. user manually forced Dark mode on a Light GTK desktop)
    bgTopbar = '#222428';
    bgSidebar = '#27292e';
    bgApp = '#1f2124';
    bgSurface = '#2e3137';
    bgSurfaceHover = '#363a41';
    bgButton = '#32353c';
    bgButtonHover = '#3b3f47';
    bgElevated = '#2e3137';
    bgPane = '#1b1d20';
    bgPaneHeader = '#25272c';
    bgInput = '#191b1e';
    textPrimary = '#ededef';
    textSecondary = '#b4b7be';
    textMuted = '#848892';
    wmTitleColor = '#ededef';
    wmUnfocusedTitleColor = '#848892';
    borderSubtle = 'rgba(255, 255, 255, 0.11)';
    borderStrong = 'rgba(255, 255, 255, 0.22)';
  } else {
    bgTopbar = '#e3e5e8';
    bgSidebar = '#eceef1';
    bgApp = '#e6e8eb';
    bgSurface = '#ffffff';
    bgSurfaceHover = '#f1f3f6';
    bgButton = '#f7f8fa';
    bgButtonHover = '#eef1f5';
    bgElevated = '#ffffff';
    bgPane = '#ffffff';
    bgPaneHeader = '#f0f2f5';
    bgInput = '#ffffff';
    textPrimary = '#1f2328';
    textSecondary = '#4b525c';
    textMuted = '#6e7681';
    wmTitleColor = '#1f2328';
    wmUnfocusedTitleColor = '#7d8590';
    borderSubtle = 'rgba(31, 35, 40, 0.14)';
    borderStrong = 'rgba(31, 35, 40, 0.26)';
  }

  // Semantic colors derived from GTK's own warning_color, error_color, success_color
  const rawWarn = mergedColors.warning_color || (isDark ? '#f59e0b' : '#f57900');
  const rawErr = mergedColors.error_color || (isDark ? '#ef4444' : '#cc0000');
  const rawOk = mergedColors.success_color || (isDark ? '#22c55e' : '#4e9a06');

  const warnText = isDark ? mixHex(rawWarn, '#ffffff', 0.35) : mixHex(rawWarn, '#000000', 0.34);
  const errText = isDark ? mixHex(rawErr, '#ffffff', 0.38) : mixHex(rawErr, '#000000', 0.22);
  const okText = isDark ? mixHex(rawOk, '#ffffff', 0.35) : mixHex(rawOk, '#000000', 0.26);

  // Widget & Window Geometry shaped by the Desktop Environment + GTK theme metrics
  const gtkBtnRad = probe.widgets && probe.widgets.button ? probe.widgets.button.radius : null;
  const gtkEntryRad = probe.widgets && probe.widgets.entry ? probe.widgets.entry.radius : null;
  const gtkWinRad = probe.widgets && probe.widgets.window ? probe.widgets.window.radius : null;

  let radiusWindow;
  let radiusControl;
  let radiusInput;
  let radiusCard;
  let radiusPane;
  let radiusModal;
  let radiusWinBtn;
  let topbarHeight;
  let buttonGradient;

  if (deInfo.de === 'tiling') {
    radiusWindow = 0;
    radiusControl = 0;
    radiusInput = 0;
    radiusCard = 0;
    radiusPane = 0;
    radiusModal = 2;
    radiusWinBtn = '0px';
    topbarHeight = '34px';
    buttonGradient = bgButton;
  } else if (deInfo.de === 'gnome') {
    radiusWindow = typeof gtkWinRad === 'number' && gtkWinRad > 0 ? gtkWinRad : 12;
    radiusControl = typeof gtkBtnRad === 'number' && gtkBtnRad > 0 ? gtkBtnRad : 7;
    radiusInput = typeof gtkEntryRad === 'number' && gtkEntryRad > 0 ? gtkEntryRad : 7;
    radiusCard = Math.max(8, radiusControl + 2);
    radiusPane = Math.max(8, radiusControl + 2);
    radiusModal = 12;
    radiusWinBtn = '999px';
    topbarHeight = '42px';
    buttonGradient = bgButton;
  } else if (deInfo.de === 'kde') {
    radiusWindow = 4;
    radiusControl = typeof gtkBtnRad === 'number' ? gtkBtnRad : 4;
    radiusInput = typeof gtkEntryRad === 'number' ? gtkEntryRad : 4;
    radiusCard = 4;
    radiusPane = 4;
    radiusModal = 6;
    radiusWinBtn = '999px';
    topbarHeight = '38px';
    buttonGradient = bgButton;
  } else if (deInfo.de === 'macos') {
    radiusWindow = 10;
    radiusControl = 6;
    radiusInput = 6;
    radiusCard = 8;
    radiusPane = 8;
    radiusModal = 12;
    radiusWinBtn = '999px';
    topbarHeight = '40px';
    buttonGradient = bgButton;
  } else if (deInfo.de === 'windows') {
    radiusWindow = 8;
    radiusControl = 5;
    radiusInput = 5;
    radiusCard = 7;
    radiusPane = 7;
    radiusModal = 8;
    radiusWinBtn = '4px';
    topbarHeight = '38px';
    buttonGradient = bgButton;
  } else if (deInfo.de === 'cosmic') {
    radiusWindow = 8;
    radiusControl = 8;
    radiusInput = 8;
    radiusCard = 8;
    radiusPane = 8;
    radiusModal = 12;
    radiusWinBtn = '999px';
    topbarHeight = '40px';
    buttonGradient = bgButton;
  } else {
    // XFCE / MATE / Cinnamon / Traditional GTK (e.g. Greybird: window=0, button=3, entry=3!)
    radiusWindow = typeof gtkWinRad === 'number' ? gtkWinRad : 0;
    radiusControl = typeof gtkBtnRad === 'number' ? gtkBtnRad : 3;
    radiusInput = typeof gtkEntryRad === 'number' ? gtkEntryRad : 3;
    radiusCard = Math.max(2, Math.min(6, radiusControl + 1));
    radiusPane = Math.max(2, Math.min(6, radiusControl + 1));
    radiusModal = Math.max(3, Math.min(8, radiusControl + 2));
    radiusWinBtn = `${radiusControl}px`;
    topbarHeight = '38px';
    // Classic XFCE / Greybird subtle tactile GTK button bevel on light themes
    buttonGradient = !isDark
      ? `linear-gradient(180deg, ${mixHex(bgSurface, '#ffffff', 0.5)}, ${mixHex(bgButton, bgTopbar, 0.35)})`
      : `linear-gradient(180deg, ${mixHex(bgButton, '#ffffff', 0.04)}, ${bgButton})`;
  }

  // Fonts & DPI Scaling
  const xftDpi = probe.xftDpi > 0 ? probe.xftDpi / 1024 : 96;
  const dpiScale = Math.max(0.85, Math.min(1.75, (xftDpi / 96) * (probe.textScale || 1.0)));

  const uiRaw = probe.uiFontRaw || kde.uiFontRaw || 'Sans 10';
  const monoRaw = probe.effectiveMonoRaw || kde.monoFontRaw || 'Monospace 10';
  const uiSpec = parseFontSpec(uiRaw, dpiScale, 10);
  const monoSpec = parseFontSpec(monoRaw, dpiScale, 10);

  const uiFamilyClean = (probe.uiFontFamily || '').replace(/['"]/g, '').trim();
  const monoFamilyClean = (probe.monoFontFamily || '').replace(/['"]/g, '').trim();

  const fontSansStack = uiFamilyClean
    ? `'${uiFamilyClean}', system-ui, -apple-system, sans-serif`
    : `system-ui, -apple-system, 'Noto Sans', 'Cantarell', sans-serif`;
  const fontMonoStack = monoFamilyClean
    ? `'${monoFamilyClean}', monospace`
    : `'DejaVu Sans Mono', 'Ubuntu Mono', monospace`;

  const windowControls = parseWindowControls(probe, deInfo, kde);
  const doubleClickTitlebar = normalizeTitlebarAction(probe.doubleClickAction, 'maximize');
  const middleClickTitlebar = normalizeTitlebarAction(probe.middleClickAction, 'none');

  const enableAnimations = probe.enableAnimations !== false;
  const showShadows = probe.showFrameShadow !== false;
  const cursorShapeRaw = String((probe.terminalProfile && probe.terminalProfile.cursorShape) || '').toLowerCase();
  const cursorStyle = cursorShapeRaw.includes('ibeam') || cursorShapeRaw.includes('bar')
    ? 'bar'
    : cursorShapeRaw.includes('underline')
      ? 'underline'
      : 'block';
  const cursorBlink =
    probe.terminalProfile && typeof probe.terminalProfile.cursorBlink === 'boolean'
      ? probe.terminalProfile.cursorBlink
      : probe.cursorBlink !== false;

  const topbarBgStyle =
    deInfo.de === 'xfce' && !isDark
      ? `linear-gradient(180deg, ${mixHex(bgTopbar, '#ffffff', 0.26)}, ${bgTopbar})`
      : bgTopbar;

  const cssVars = {
    '--bg-app': bgApp,
    '--bg-topbar': bgTopbar,
    '--bg-topbar-gradient': topbarBgStyle,
    '--bg-sidebar': bgSidebar,
    '--bg-surface': bgSurface,
    '--bg-surface-hover': bgSurfaceHover,
    '--bg-button': bgButton,
    '--bg-button-gradient': buttonGradient,
    '--bg-button-hover': bgButtonHover,
    '--bg-elevated': bgElevated,
    '--bg-pane': bgPane,
    '--bg-pane-header': bgPaneHeader,
    '--bg-input': bgInput,
    '--bg-subtle': isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.055)',
    '--bg-subtle-hover': isDark ? 'rgba(255, 255, 255, 0.11)' : 'rgba(0, 0, 0, 0.10)',
    '--border-subtle': borderSubtle,
    '--border-strong': borderStrong,
    '--text-primary': textPrimary,
    '--text-secondary': textSecondary,
    '--text-muted': textMuted,
    '--wm-title': wmTitleColor,
    '--wm-unfocused-title': wmUnfocusedTitleColor,
    '--sys-accent': accent,
    '--sys-accent-text': accentText,
    '--sys-accent-on': selectedFg,
    '--sys-accent-soft': hexAlpha(accent, isDark ? 0.18 : 0.13),
    '--sys-accent-border': hexAlpha(accent, isDark ? 0.48 : 0.42),
    '--status-warn': rawWarn,
    '--status-warn-bg': hexAlpha(rawWarn, isDark ? 0.15 : 0.11),
    '--status-warn-border': hexAlpha(rawWarn, isDark ? 0.40 : 0.36),
    '--status-warn-text': warnText,
    '--status-err': rawErr,
    '--status-err-bg': hexAlpha(rawErr, isDark ? 0.15 : 0.10),
    '--status-err-border': hexAlpha(rawErr, isDark ? 0.40 : 0.34),
    '--status-err-text': errText,
    '--status-ok': rawOk,
    '--status-ok-bg': hexAlpha(rawOk, isDark ? 0.14 : 0.10),
    '--status-ok-border': hexAlpha(rawOk, isDark ? 0.36 : 0.32),
    '--status-ok-text': okText,
    '--overlay-backdrop': isDark ? 'rgba(0, 0, 0, 0.56)' : 'rgba(0, 0, 0, 0.28)',
    '--radius-window': `${radiusWindow}px`,
    '--radius-control': `${radiusControl}px`,
    '--radius-input': `${radiusInput}px`,
    '--radius-card': `${radiusCard}px`,
    '--radius-pane': `${radiusPane}px`,
    '--radius-modal': `${radiusModal}px`,
    '--radius-win-btn': radiusWinBtn,
    '--topbar-height': topbarHeight,
    '--font-sans': fontSansStack,
    '--font-mono': fontMonoStack,
    '--ui-font-size': `${Math.max(11.5, Math.min(16, uiSpec.px))}px`,
    '--anim-fast': enableAnimations ? '0.11s' : '0s',
    '--shadow-card':
      !showShadows || deInfo.de === 'xfce' || deInfo.de === 'tiling'
        ? 'none'
        : isDark
          ? '0 1px 2px rgba(0, 0, 0, 0.22)'
          : '0 1px 2px rgba(0, 0, 0, 0.05)',
    '--shadow-pane-focus': `0 0 0 1px ${accent}`,
    '--shadow-elevated': showShadows
      ? isDark
        ? '0 12px 32px rgba(0, 0, 0, 0.52)'
        : '0 8px 24px rgba(0, 0, 0, 0.16)'
      : 'none',
  };

  const xtermTheme = buildXtermTheme({
    isDark,
    bgPane,
    fgText: textPrimary,
    accent,
    gtkColors: mergedColors,
    terminalProfile: probe.terminalProfile,
  });

  const profileSummary = [
    deInfo.label,
    probe.gtkTheme || '',
    uiFamilyClean ? `${uiFamilyClean} ${uiSpec.pt}pt` : '',
    monoFamilyClean ? `${monoFamilyClean} ${monoSpec.pt}pt` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return {
    preference: pref,
    mode: isDark ? 'dark' : 'light',
    isDark,
    de: deInfo.de,
    deLabel: deInfo.label,
    distroId: osRelease.id,
    distroName: osRelease.name,
    gtkTheme: probe.gtkTheme || '',
    profileSummary,
    accent,
    accentText,
    bgApp,
    bgPane,
    enableAnimations,
    windowControls,
    titleAlignment: probe.titleAlignment || (deInfo.de === 'xfce' || deInfo.de === 'gnome' ? 'center' : 'left'),
    doubleClickTitlebar,
    middleClickTitlebar,
    xtermOptions: {
      fontFamily: fontMonoStack,
      fontSize: Math.max(11, Math.min(20, Math.round(monoSpec.px))),
      cursorBlink,
      cursorStyle,
    },
    cssVars,
    xtermTheme,
  };
}

function watchDesktopSettings(onChange) {
  if (process.platform !== 'linux' || typeof onChange !== 'function') {
    return () => {};
  }
  const home = os.homedir();
  const watchDirs = [
    path.join(home, '.config', 'xfce4', 'xfconf', 'xfce-perchannel-xml'),
    path.join(home, '.config', 'xfce4', 'terminal'),
    path.join(home, '.config', 'gtk-3.0'),
    path.join(home, '.config', 'gtk-4.0'),
    path.join(home, '.config', 'cosmic'),
  ];
  const watchers = [];
  let debounce = null;
  const trigger = () => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => onChange(), 220);
  };

  for (const d of watchDirs) {
    try {
      if (fs.existsSync(d)) {
        watchers.push(fs.watch(d, trigger));
      }
    } catch {
      // ignore
    }
  }
  const kdeFile = path.join(home, '.config', 'kdeglobals');
  try {
    if (fs.existsSync(kdeFile)) {
      watchers.push(fs.watch(kdeFile, trigger));
    }
  } catch {
    // ignore
  }

  return () => {
    if (debounce) clearTimeout(debounce);
    for (const w of watchers) {
      try {
        w.close();
      } catch {
        // ignore
      }
    }
  };
}

module.exports = {
  resolveSystemThemeState,
  watchDesktopSettings,
  parseWindowControls,
};
