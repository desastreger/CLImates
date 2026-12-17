/* global window, document, localStorage, matchMedia */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ClimatesSettings = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function hexToRgba(hex, alpha) {
    const clean = String(hex || '').replace('#', '').trim();
    if (clean.length !== 6) return `rgba(79, 143, 247, ${alpha})`;
    const r = parseInt(clean.slice(0, 2), 16) || 0;
    const g = parseInt(clean.slice(2, 4), 16) || 0;
    const b = parseInt(clean.slice(4, 6), 16) || 0;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function makeXtermPalette(bg, fg, accent, ansi) {
    return {
      background: bg,
      foreground: fg,
      cursor: accent,
      cursorAccent: bg,
      selectionBackground: hexToRgba(accent, 0.28),
      black: ansi[0],
      red: ansi[1],
      green: ansi[2],
      yellow: ansi[3],
      blue: ansi[4],
      magenta: ansi[5],
      cyan: ansi[6],
      white: ansi[7],
      brightBlack: ansi[8],
      brightRed: ansi[9],
      brightGreen: ansi[10],
      brightYellow: ansi[11],
      brightBlue: ansi[12],
      brightMagenta: ansi[13],
      brightCyan: ansi[14],
      brightWhite: ansi[15],
    };
  }

  const COLOR_SCHEMES = {
    default: {
      id: 'default',
      label: 'System / Default',
      desc: 'Follows your OS toolkit on Desktop or clean Slate/Daylight on Web',
      preview: ['#1e2128', '#2563eb', '#f7f8fa'],
      variants: null, // Uses native system-theme.js on desktop or styles.css base on remote
    },
    oled: {
      id: 'oled',
      label: 'OLED Midnight',
      desc: 'True pitch-black surfaces for zero glare & OLED battery efficiency',
      preview: ['#000000', '#38bdf8', '#0c0e14'],
      lockedMode: 'dark',
      variants: {
        dark: {
          bgApp: '#000000',
          bgTopbar: '#050608',
          bgPanel: '#07090d',
          bgSurface: '#0e1117',
          bgSurfaceHover: '#171b24',
          bgButton: '#12161f',
          bgButtonHover: '#1c2230',
          bgPane: '#000000',
          bgPaneHeader: '#090b10',
          bgInput: '#05070a',
          bgTerm: '#000000',
          bgSubtle: 'rgba(255, 255, 255, 0.055)',
          bgSubtleHover: 'rgba(255, 255, 255, 0.11)',
          borderSubtle: 'rgba(255, 255, 255, 0.13)',
          borderStrong: 'rgba(255, 255, 255, 0.26)',
          textPrimary: '#f4f6fa',
          textSecondary: '#b8c0cc',
          textMuted: '#7d8694',
          accent: '#38bdf8',
          accentText: '#7dd3fc',
          accentOn: '#041019',
          xterm: makeXtermPalette('#000000', '#f1f5f9', '#38bdf8', [
            '#1e293b', '#f87171', '#4ade80', '#facc15', '#38bdf8', '#c084fc', '#22d3ee', '#e2e8f0',
            '#64748b', '#fca5a5', '#86efac', '#fde047', '#7dd3fc', '#d8b4fe', '#67e8f9', '#ffffff',
          ]),
        },
      },
    },
    nord: {
      id: 'nord',
      label: 'Nord Frost',
      desc: 'Calm arctic blue-slate palette built for long, low-fatigue sessions',
      preview: ['#2e3440', '#88c0d0', '#eceff4'],
      variants: {
        dark: {
          bgApp: '#242933',
          bgTopbar: '#292e39',
          bgPanel: '#2e3440',
          bgSurface: '#3b4252',
          bgSurfaceHover: '#434c5e',
          bgButton: '#3b4252',
          bgButtonHover: '#4c566a',
          bgPane: '#2e3440',
          bgPaneHeader: '#353c4a',
          bgInput: '#262b35',
          bgTerm: '#2e3440',
          bgSubtle: 'rgba(216, 222, 233, 0.06)',
          bgSubtleHover: 'rgba(216, 222, 233, 0.12)',
          borderSubtle: 'rgba(216, 222, 233, 0.12)',
          borderStrong: 'rgba(216, 222, 233, 0.24)',
          textPrimary: '#eceff4',
          textSecondary: '#d8dee9',
          textMuted: '#9aa5b8',
          accent: '#88c0d0',
          accentText: '#8fbcbb',
          accentOn: '#1d222b',
          xterm: makeXtermPalette('#2e3440', '#d8dee9', '#88c0d0', [
            '#3b4252', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#88c0d0', '#e5e9f0',
            '#4c566a', '#d08770', '#b5d19c', '#f0d59c', '#8cafd2', '#c89fc1', '#8fbcbb', '#eceff4',
          ]),
        },
        light: {
          bgApp: '#d8dee9',
          bgTopbar: '#cfd6e3',
          bgPanel: '#e5e9f0',
          bgSurface: '#eceff4',
          bgSurfaceHover: '#e0e5ee',
          bgButton: '#eceff4',
          bgButtonHover: '#dce2ec',
          bgPane: '#f5f7fa',
          bgPaneHeader: '#e5e9f0',
          bgInput: '#ffffff',
          bgTerm: '#f5f7fa',
          bgSubtle: 'rgba(46, 52, 64, 0.06)',
          bgSubtleHover: 'rgba(46, 52, 64, 0.11)',
          borderSubtle: 'rgba(46, 52, 64, 0.14)',
          borderStrong: 'rgba(46, 52, 64, 0.28)',
          textPrimary: '#2e3440',
          textSecondary: '#434c5e',
          textMuted: '#677389',
          accent: '#5e81ac',
          accentText: '#4c6d96',
          accentOn: '#ffffff',
          xterm: makeXtermPalette('#f5f7fa', '#2e3440', '#5e81ac', [
            '#3b4252', '#bf616a', '#4f8a4c', '#b37d14', '#5e81ac', '#9a6090', '#39869c', '#4c566a',
            '#677389', '#c94f59', '#3f763d', '#94660b', '#496c96', '#834a79', '#2b7085', '#2e3440',
          ]),
        },
      },
    },
    solarized: {
      id: 'solarized',
      label: 'Solarized',
      desc: 'Ethan Schoonover precision lab lightness contrast (Dark & Light)',
      preview: ['#002b36', '#268bd2', '#fdf6e3'],
      variants: {
        dark: {
          bgApp: '#00212b',
          bgTopbar: '#002631',
          bgPanel: '#002b36',
          bgSurface: '#073642',
          bgSurfaceHover: '#0c4250',
          bgButton: '#073642',
          bgButtonHover: '#0f4857',
          bgPane: '#002b36',
          bgPaneHeader: '#073642',
          bgInput: '#00232c',
          bgTerm: '#002b36',
          bgSubtle: 'rgba(147, 161, 161, 0.08)',
          bgSubtleHover: 'rgba(147, 161, 161, 0.14)',
          borderSubtle: 'rgba(147, 161, 161, 0.16)',
          borderStrong: 'rgba(147, 161, 161, 0.30)',
          textPrimary: '#eee8d5',
          textSecondary: '#93a1a1',
          textMuted: '#6c8286',
          accent: '#268bd2',
          accentText: '#57aadd',
          accentOn: '#ffffff',
          xterm: makeXtermPalette('#002b36', '#93a1a1', '#268bd2', [
            '#073642', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5',
            '#586e75', '#cb4b16', '#859900', '#b58900', '#6c71c4', '#d33682', '#2aa198', '#fdf6e3',
          ]),
        },
        light: {
          bgApp: '#eee8d5',
          bgTopbar: '#e7e0cb',
          bgPanel: '#f5efdc',
          bgSurface: '#fdf6e3',
          bgSurfaceHover: '#f2ebd7',
          bgButton: '#fdf6e3',
          bgButtonHover: '#ebe4cf',
          bgPane: '#fdf6e3',
          bgPaneHeader: '#eee8d5',
          bgInput: '#fffbf0',
          bgTerm: '#fdf6e3',
          bgSubtle: 'rgba(88, 110, 117, 0.08)',
          bgSubtleHover: 'rgba(88, 110, 117, 0.14)',
          borderSubtle: 'rgba(88, 110, 117, 0.18)',
          borderStrong: 'rgba(88, 110, 117, 0.32)',
          textPrimary: '#073642',
          textSecondary: '#586e75',
          textMuted: '#788b90',
          accent: '#268bd2',
          accentText: '#1a6da8',
          accentOn: '#ffffff',
          xterm: makeXtermPalette('#fdf6e3', '#586e75', '#268bd2', [
            '#073642', '#dc322f', '#5f7a00', '#966f00', '#268bd2', '#d33682', '#1d827a', '#eee8d5',
            '#586e75', '#cb4b16', '#4d6300', '#7a5a00', '#6c71c4', '#b8256c', '#156b64', '#002b36',
          ]),
        },
      },
    },
    catppuccin: {
      id: 'catppuccin',
      label: 'Catppuccin',
      desc: 'Soothing pastel Mocha (Dark) & Latte (Light) developer theme',
      preview: ['#1e1e2e', '#cba6f7', '#eff1f5'],
      variants: {
        dark: {
          bgApp: '#11111b',
          bgTopbar: '#181825',
          bgPanel: '#181825',
          bgSurface: '#1e1e2e',
          bgSurfaceHover: '#28293d',
          bgButton: '#313244',
          bgButtonHover: '#45475a',
          bgPane: '#1e1e2e',
          bgPaneHeader: '#181825',
          bgInput: '#141420',
          bgTerm: '#1e1e2e',
          bgSubtle: 'rgba(205, 214, 244, 0.06)',
          bgSubtleHover: 'rgba(205, 214, 244, 0.11)',
          borderSubtle: 'rgba(205, 214, 244, 0.12)',
          borderStrong: 'rgba(205, 214, 244, 0.24)',
          textPrimary: '#cdd6f4',
          textSecondary: '#bac2de',
          textMuted: '#7f849c',
          accent: '#89b4fa',
          accentText: '#b4befe',
          accentOn: '#11111b',
          xterm: makeXtermPalette('#1e1e2e', '#cdd6f4', '#f5e0dc', [
            '#45475a', '#f38ba8', '#a6e3a1', '#f9e2af', '#89b4fa', '#f5c2e7', '#94e2d5', '#bac2de',
            '#585b70', '#f38ba8', '#a6e3a1', '#f9e2af', '#89b4fa', '#f5c2e7', '#94e2d5', '#a6adc8',
          ]),
        },
        light: {
          bgApp: '#dce0e8',
          bgTopbar: '#e6e9ef',
          bgPanel: '#e6e9ef',
          bgSurface: '#eff1f5',
          bgSurfaceHover: '#e3e6ee',
          bgButton: '#eff1f5',
          bgButtonHover: '#ccd0da',
          bgPane: '#fafbfd',
          bgPaneHeader: '#e6e9ef',
          bgInput: '#ffffff',
          bgTerm: '#eff1f5',
          bgSubtle: 'rgba(76, 79, 105, 0.06)',
          bgSubtleHover: 'rgba(76, 79, 105, 0.11)',
          borderSubtle: 'rgba(76, 79, 105, 0.14)',
          borderStrong: 'rgba(76, 79, 105, 0.26)',
          textPrimary: '#4c4f69',
          textSecondary: '#5c5f77',
          textMuted: '#7c7f93',
          accent: '#1e66f5',
          accentText: '#1752c7',
          accentOn: '#ffffff',
          xterm: makeXtermPalette('#eff1f5', '#4c4f69', '#dc8a78', [
            '#5c5f77', '#d20f39', '#40a02b', '#df8e1d', '#1e66f5', '#ea76cb', '#179299', '#acb0be',
            '#6c6f85', '#d20f39', '#40a02b', '#df8e1d', '#1e66f5', '#ea76cb', '#179299', '#4c4f69',
          ]),
        },
      },
    },
    dracula: {
      id: 'dracula',
      label: 'Dracula',
      desc: 'Crisp dark purple-slate contrast with vibrant syntax colors',
      preview: ['#282a36', '#bd93f9', '#50fa7b'],
      lockedMode: 'dark',
      variants: {
        dark: {
          bgApp: '#1e1f29',
          bgTopbar: '#21222c',
          bgPanel: '#21222c',
          bgSurface: '#282a36',
          bgSurfaceHover: '#343746',
          bgButton: '#343746',
          bgButtonHover: '#44475a',
          bgPane: '#282a36',
          bgPaneHeader: '#21222c',
          bgInput: '#1b1c25',
          bgTerm: '#282a36',
          bgSubtle: 'rgba(248, 248, 242, 0.06)',
          bgSubtleHover: 'rgba(248, 248, 242, 0.12)',
          borderSubtle: 'rgba(248, 248, 242, 0.13)',
          borderStrong: 'rgba(189, 147, 249, 0.34)',
          textPrimary: '#f8f8f2',
          textSecondary: '#d6d6e6',
          textMuted: '#8b93b8',
          accent: '#bd93f9',
          accentText: '#d6bcfa',
          accentOn: '#191a21',
          xterm: makeXtermPalette('#282a36', '#f8f8f2', '#bd93f9', [
            '#21222c', '#ff5555', '#50fa7b', '#f1fa8c', '#bd93f9', '#ff79c6', '#8be9fd', '#f8f8f2',
            '#6272a4', '#ff6e6e', '#69ff94', '#ffffa5', '#d6acff', '#ff92df', '#a4ffff', '#ffffff',
          ]),
        },
      },
    },
    gruvbox: {
      id: 'gruvbox',
      label: 'Gruvbox',
      desc: 'Warm retro groove palette easy on eyes during late-night coding',
      preview: ['#282828', '#fe8019', '#fbf1c7'],
      variants: {
        dark: {
          bgApp: '#1d2021',
          bgTopbar: '#222222',
          bgPanel: '#282828',
          bgSurface: '#32302f',
          bgSurfaceHover: '#3c3836',
          bgButton: '#3c3836',
          bgButtonHover: '#504945',
          bgPane: '#282828',
          bgPaneHeader: '#32302f',
          bgInput: '#1d2021',
          bgTerm: '#282828',
          bgSubtle: 'rgba(235, 219, 178, 0.06)',
          bgSubtleHover: 'rgba(235, 219, 178, 0.12)',
          borderSubtle: 'rgba(235, 219, 178, 0.14)',
          borderStrong: 'rgba(235, 219, 178, 0.28)',
          textPrimary: '#ebdbb2',
          textSecondary: '#d5c4a1',
          textMuted: '#a89984',
          accent: '#83a598',
          accentText: '#9ec0b3',
          accentOn: '#1d2021',
          xterm: makeXtermPalette('#282828', '#ebdbb2', '#fe8019', [
            '#282828', '#cc241d', '#98971a', '#d79921', '#458588', '#b16286', '#689d6a', '#a89984',
            '#928374', '#fb4934', '#b8bb26', '#fabd2f', '#83a598', '#d3869b', '#8ec07c', '#ebdbb2',
          ]),
        },
        light: {
          bgApp: '#ebdbb2',
          bgTopbar: '#e2d2a8',
          bgPanel: '#f2e5bc',
          bgSurface: '#fbf1c7',
          bgSurfaceHover: '#f0e3b9',
          bgButton: '#fbf1c7',
          bgButtonHover: '#e6d5a8',
          bgPane: '#fbf1c7',
          bgPaneHeader: '#ebdbb2',
          bgInput: '#fff9df',
          bgTerm: '#fbf1c7',
          bgSubtle: 'rgba(60, 56, 54, 0.06)',
          bgSubtleHover: 'rgba(60, 56, 54, 0.12)',
          borderSubtle: 'rgba(60, 56, 54, 0.16)',
          borderStrong: 'rgba(60, 56, 54, 0.32)',
          textPrimary: '#3c3836',
          textSecondary: '#504945',
          textMuted: '#7c6f64',
          accent: '#076678',
          accentText: '#055160',
          accentOn: '#ffffff',
          xterm: makeXtermPalette('#fbf1c7', '#3c3836', '#af3a03', [
            '#fbf1c7', '#cc241d', '#79740e', '#b57614', '#076678', '#8f3f71', '#427b58', '#7c6f64',
            '#928374', '#9d0006', '#79740e', '#b57614', '#076678', '#8f3f71', '#427b58', '#282828',
          ]),
        },
      },
    },
    'high-contrast': {
      id: 'high-contrast',
      label: 'High Contrast (AAA)',
      desc: 'Maximum WCAG AAA contrast ratios and crisp structural borders',
      preview: ['#000000', '#facc15', '#ffffff'],
      variants: {
        dark: {
          bgApp: '#000000',
          bgTopbar: '#000000',
          bgPanel: '#050505',
          bgSurface: '#0d0d0d',
          bgSurfaceHover: '#1a1a1a',
          bgButton: '#141414',
          bgButtonHover: '#262626',
          bgPane: '#000000',
          bgPaneHeader: '#0a0a0a',
          bgInput: '#000000',
          bgTerm: '#000000',
          bgSubtle: 'rgba(255, 255, 255, 0.10)',
          bgSubtleHover: 'rgba(255, 255, 255, 0.18)',
          borderSubtle: 'rgba(255, 255, 255, 0.45)',
          borderStrong: 'rgba(255, 255, 255, 0.85)',
          textPrimary: '#ffffff',
          textSecondary: '#f0f0f0',
          textMuted: '#cccccc',
          accent: '#38bdf8',
          accentText: '#7dd3fc',
          accentOn: '#000000',
          xterm: makeXtermPalette('#000000', '#ffffff', '#ffff00', [
            '#000000', '#ff5555', '#55ff55', '#ffff55', '#55aaff', '#ff55ff', '#55ffff', '#ffffff',
            '#888888', '#ff8888', '#88ff88', '#ffff88', '#88ccff', '#ff88ff', '#88ffff', '#ffffff',
          ]),
        },
        light: {
          bgApp: '#f0f0f0',
          bgTopbar: '#ffffff',
          bgPanel: '#ffffff',
          bgSurface: '#ffffff',
          bgSurfaceHover: '#eaeaea',
          bgButton: '#ffffff',
          bgButtonHover: '#e2e2e2',
          bgPane: '#ffffff',
          bgPaneHeader: '#f2f2f2',
          bgInput: '#ffffff',
          bgTerm: '#ffffff',
          bgSubtle: 'rgba(0, 0, 0, 0.08)',
          bgSubtleHover: 'rgba(0, 0, 0, 0.15)',
          borderSubtle: 'rgba(0, 0, 0, 0.50)',
          borderStrong: 'rgba(0, 0, 0, 0.90)',
          textPrimary: '#000000',
          textSecondary: '#111111',
          textMuted: '#333333',
          accent: '#0044cc',
          accentText: '#003399',
          accentOn: '#ffffff',
          xterm: makeXtermPalette('#ffffff', '#000000', '#0044cc', [
            '#000000', '#b00000', '#006600', '#7a5200', '#0033aa', '#7a007a', '#005c66', '#444444',
            '#555555', '#cc0000', '#007700', '#8f6000', '#0044cc', '#990099', '#00707c', '#000000',
          ]),
        },
      },
    },
  };

  const ACCENT_OVERRIDES = {
    default: { id: 'default', label: 'Theme Default', light: '', dark: '' },
    blue: { id: 'blue', label: 'Ocean Blue', light: '#2563eb', dark: '#4f8ff7' },
    teal: { id: 'teal', label: 'Teal', light: '#0d9488', dark: '#2dd4bf' },
    violet: { id: 'violet', label: 'Violet', light: '#7c3aed', dark: '#a78bfa' },
    amber: { id: 'amber', label: 'Amber', light: '#d97706', dark: '#fbbf24' },
    emerald: { id: 'emerald', label: 'Emerald', light: '#16a34a', dark: '#4ade80' },
    rose: { id: 'rose', label: 'Rose', light: '#e11d48', dark: '#fb7185' },
  };

  /**
   * Color Vision Deficiency (Colorblind) Safe Palettes
   * Based on Okabe-Ito & Paul Tol accessible color scales so Red / Green / Amber
   * never collide under Deuteranopia, Protanopia, Tritanopia, or Achromatopsia.
   */
  const COLORBLIND_PALETTES = {
    none: {
      id: 'none',
      label: 'Standard Colors',
      desc: 'Default green / amber / red status & diff indicators',
    },
    'red-green': {
      id: 'red-green',
      label: 'Deuteranopia / Protanopia Safe',
      desc: 'Okabe-Ito scale — replaces Red/Green with Sky Blue (OK/+), Vivid Orange (Action), & Magenta-Crimson (Error/-)',
      dark: {
        ok: '#38bdf8',
        okText: '#7dd3fc',
        warn: '#f59e0b',
        warnText: '#fde047',
        err: '#e879f9',
        errText: '#f5d0fe',
      },
      light: {
        ok: '#0072b2',
        okText: '#005689',
        warn: '#d97706',
        warnText: '#8c4600',
        err: '#b83280',
        errText: '#871e5b',
      },
    },
    'blue-yellow': {
      id: 'blue-yellow',
      label: 'Tritanopia Safe',
      desc: 'Avoids blue/yellow confusion using Emerald-Teal (OK/+), Coral-Amber (Action), & Deep Ruby (Error/-)',
      dark: {
        ok: '#2dd4bf',
        okText: '#99f6e4',
        warn: '#fb923c',
        warnText: '#fed7aa',
        err: '#fb7185',
        errText: '#fecdd3',
      },
      light: {
        ok: '#0f766e',
        okText: '#115e59',
        warn: '#c2410c',
        warnText: '#9a3412',
        err: '#be123c',
        errText: '#881337',
      },
    },
    monochrome: {
      id: 'monochrome',
      label: 'Monochrome + Pattern Shapes',
      desc: 'Pure high-contrast grayscale luminance paired with distinct geometric borders & symbols',
      dark: {
        ok: '#e5e7eb',
        okText: '#f9fafb',
        warn: '#d1d5db',
        warnText: '#ffffff',
        err: '#9ca3af',
        errText: '#f3f4f6',
      },
      light: {
        ok: '#1f2937',
        okText: '#111827',
        warn: '#374151',
        warnText: '#030712',
        err: '#4b5563',
        errText: '#111827',
      },
    },
  };

  const FONT_PRESETS = {
    system: {
      id: 'system',
      label: 'System Default',
      sans: '',
      mono: '',
    },
    modern: {
      id: 'modern',
      label: 'Modern Sans & JetBrains Mono',
      sans: "'Inter', 'SF Pro Text', 'Segoe UI Variable', 'Noto Sans', system-ui, sans-serif",
      mono: "'JetBrains Mono', 'Cascadia Mono', 'SF Mono', 'DejaVu Sans Mono', monospace",
    },
    'mono-all': {
      id: 'mono-all',
      label: 'Monospace Everywhere',
      sans: "'JetBrains Mono', 'Cascadia Mono', 'SF Mono', 'DejaVu Sans Mono', ui-monospace, monospace",
      mono: "'JetBrains Mono', 'Cascadia Mono', 'SF Mono', 'DejaVu Sans Mono', ui-monospace, monospace",
    },
    dyslexia: {
      id: 'dyslexia',
      label: 'Dyslexia-Friendly (OpenDyslexic / Hyperlegible)',
      sans: "'OpenDyslexic', 'Atkinson Hyperlegible', 'Lexend', 'Comic Sans MS', 'Verdana', sans-serif",
      mono: "'OpenDyslexicMono', 'JetBrains Mono', 'Comic Mono', 'DejaVu Sans Mono', monospace",
    },
  };

  const MANAGED_CSS_VARS = [
    '--bg-app',
    '--bg-topbar',
    '--bg-topbar-gradient',
    '--bg-sidebar',
    '--bg-panel',
    '--bg-surface',
    '--bg-surface-hover',
    '--bg-button',
    '--bg-button-gradient',
    '--bg-button-hover',
    '--bg-elevated',
    '--bg-pane',
    '--bg-pane-header',
    '--bg-input',
    '--bg-term',
    '--bg-subtle',
    '--bg-subtle-hover',
    '--border-subtle',
    '--border-strong',
    '--text-primary',
    '--text-secondary',
    '--text-muted',
    '--wm-title',
    '--sys-accent',
    '--sys-accent-text',
    '--sys-accent-on',
    '--sys-accent-soft',
    '--sys-accent-border',
    '--accent',
    '--accent-soft',
    '--accent-border',
    '--accent-on',
    '--status-ok',
    '--status-ok-bg',
    '--status-ok-border',
    '--status-ok-text',
    '--status-warn',
    '--status-warn-bg',
    '--status-warn-border',
    '--status-warn-text',
    '--status-err',
    '--status-err-bg',
    '--status-err-border',
    '--status-err-text',
    '--ok',
    '--ok-bg',
    '--ok-border',
    '--ok-text',
    '--warn',
    '--warn-bg',
    '--warn-border',
    '--warn-text',
    '--err',
    '--err-bg',
    '--err-border',
    '--err-text',
    '--rt-accent',
    '--rt-accent-soft',
    '--rt-accent-border',
    '--rt-ok',
    '--rt-ok-bg',
    '--rt-ok-border',
    '--rt-ok-text',
    '--rt-warn',
    '--rt-warn-bg',
    '--rt-warn-border',
    '--rt-warn-text',
    '--rt-err',
    '--rt-err-bg',
    '--rt-err-border',
    '--rt-err-text',
    '--rt-panel',
    '--rt-code-bg',
    '--ui-font-size',
    '--font-sans',
    '--font-mono',
  ];

  function getDefaultSettings(platform = 'desktop') {
    const isRemote = platform === 'remote';
    return {
      themeMode: 'system', // 'system' | 'light' | 'dark'
      colorScheme: 'default',
      accentColor: 'default',
      uiFontSize: isRemote ? 14 : 13,
      termFontSize: 13,
      fontPreset: 'system',
      density: 'comfortable', // 'compact' | 'comfortable' | 'spacious'
      cursorStyle: 'block', // 'block' | 'bar' | 'underline'
      cursorBlink: true,
      termScrollback: 5000,
      colorblindMode: 'none', // 'none' | 'red-green' | 'blue-yellow' | 'monochrome'
      statusShapes: false,
      highContrastBorders: false,
      reduceMotion: false,
      dyslexiaSpacing: false,
      agyEnterBehavior: 'instant', // 'instant' (Alt+M) | 'return'
      defaultSessionView: 'feed', // 'feed' (Studio) | 'term' (Terminal)
      showToolsByDefault: true,
      thinkingDisplay: 'collapsed', // 'collapsed' | 'expanded' | 'hidden'
      desktopNotifications: true,
      soundAlerts: false,
      quotaNotifications: true,
      hapticFeedback: true,
      fitRemotePty: true,
    };
  }

  function sanitizeSettings(raw, platform = 'desktop') {
    const base = getDefaultSettings(platform);
    const src = raw && typeof raw === 'object' ? raw : {};

    const pickEnum = (val, allowed, fallback) =>
      allowed.includes(val) ? val : fallback;
    const clampInt = (val, min, max, fallback) => {
      const n = Number(val);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
    };
    const pickBool = (val, fallback) => (typeof val === 'boolean' ? val : fallback);

    return {
      themeMode: pickEnum(src.themeMode, ['system', 'light', 'dark'], base.themeMode),
      colorScheme: pickEnum(src.colorScheme, Object.keys(COLOR_SCHEMES), base.colorScheme),
      accentColor: pickEnum(src.accentColor, Object.keys(ACCENT_OVERRIDES), base.accentColor),
      uiFontSize: clampInt(src.uiFontSize, 11, 20, base.uiFontSize),
      termFontSize: clampInt(src.termFontSize, 10, 22, base.termFontSize),
      fontPreset: pickEnum(src.fontPreset, Object.keys(FONT_PRESETS), base.fontPreset),
      density: pickEnum(src.density, ['compact', 'comfortable', 'spacious'], base.density),
      cursorStyle: pickEnum(src.cursorStyle, ['block', 'bar', 'underline'], base.cursorStyle),
      cursorBlink: pickBool(src.cursorBlink, base.cursorBlink),
      termScrollback: pickEnum(Number(src.termScrollback), [2000, 5000, 10000], base.termScrollback),
      colorblindMode: pickEnum(
        src.colorblindMode,
        Object.keys(COLORBLIND_PALETTES),
        base.colorblindMode
      ),
      statusShapes: pickBool(src.statusShapes, base.statusShapes),
      highContrastBorders: pickBool(src.highContrastBorders, base.highContrastBorders),
      reduceMotion: pickBool(src.reduceMotion, base.reduceMotion),
      dyslexiaSpacing: pickBool(src.dyslexiaSpacing, base.dyslexiaSpacing),
      agyEnterBehavior: pickEnum(
        src.agyEnterBehavior,
        ['instant', 'return'],
        base.agyEnterBehavior
      ),
      defaultSessionView: pickEnum(
        src.defaultSessionView,
        ['feed', 'term'],
        base.defaultSessionView
      ),
      showToolsByDefault: pickBool(src.showToolsByDefault, base.showToolsByDefault),
      thinkingDisplay: pickEnum(
        src.thinkingDisplay,
        ['collapsed', 'expanded', 'hidden'],
        base.thinkingDisplay
      ),
      desktopNotifications: pickBool(src.desktopNotifications, base.desktopNotifications),
      soundAlerts: pickBool(src.soundAlerts, base.soundAlerts),
      quotaNotifications: pickBool(src.quotaNotifications, base.quotaNotifications),
      hapticFeedback: pickBool(src.hapticFeedback, base.hapticFeedback),
      fitRemotePty: pickBool(src.fitRemotePty, base.fitRemotePty),
    };
  }

  function detectSystemModeFallback(baseThemeState) {
    if (baseThemeState && (baseThemeState.mode === 'dark' || baseThemeState.mode === 'light')) {
      return baseThemeState.mode;
    }
    if (typeof window !== 'undefined' && typeof matchMedia === 'function') {
      try {
        return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      } catch {
        // ignore
      }
    }
    return 'dark';
  }

  /**
   * Computes the resolved CSS variables, effective dark/light mode, and xterm.js configuration
   * from a sanitized settings object + optional desktop baseThemeState.
   */
  function computeResolvedAppearance(rawSettings, { platform = 'desktop', baseThemeState = null } = {}) {
    const s = sanitizeSettings(rawSettings, platform);
    const scheme = COLOR_SCHEMES[s.colorScheme] || COLOR_SCHEMES.default;

    let effectiveMode =
      s.themeMode === 'dark' || s.themeMode === 'light'
        ? s.themeMode
        : detectSystemModeFallback(baseThemeState);

    if (scheme.lockedMode) {
      effectiveMode = scheme.lockedMode;
    }

    const cssVars = {};

    // 1. Start from desktop system-theme base variables if present
    if (baseThemeState && baseThemeState.cssVars && typeof baseThemeState.cssVars === 'object') {
      Object.assign(cssVars, baseThemeState.cssVars);
    }

    // 2. Overlay custom color scheme variables when non-default scheme is active
    let xtermTheme = (baseThemeState && baseThemeState.xtermTheme) || null;
    if (scheme.variants) {
      const v = scheme.variants[effectiveMode] || scheme.variants.dark || scheme.variants.light;
      if (v) {
        cssVars['--bg-app'] = v.bgApp;
        cssVars['--bg-topbar'] = v.bgTopbar;
        cssVars['--bg-topbar-gradient'] = v.bgTopbar;
        cssVars['--bg-sidebar'] = v.bgPanel;
        cssVars['--bg-panel'] = v.bgPanel;
        cssVars['--bg-surface'] = v.bgSurface;
        cssVars['--bg-surface-hover'] = v.bgSurfaceHover;
        cssVars['--bg-button'] = v.bgButton;
        cssVars['--bg-button-gradient'] = v.bgButton;
        cssVars['--bg-button-hover'] = v.bgButtonHover;
        cssVars['--bg-elevated'] = v.bgSurface;
        cssVars['--bg-pane'] = v.bgPane;
        cssVars['--bg-pane-header'] = v.bgPaneHeader;
        cssVars['--bg-input'] = v.bgInput;
        cssVars['--bg-term'] = v.bgTerm;
        cssVars['--bg-subtle'] = v.bgSubtle;
        cssVars['--bg-subtle-hover'] = v.bgSubtleHover;
        cssVars['--border-subtle'] = v.borderSubtle;
        cssVars['--border-strong'] = v.borderStrong;
        cssVars['--text-primary'] = v.textPrimary;
        cssVars['--text-secondary'] = v.textSecondary;
        cssVars['--text-muted'] = v.textMuted;
        cssVars['--wm-title'] = v.textPrimary;
        cssVars['--sys-accent'] = v.accent;
        cssVars['--sys-accent-text'] = v.accentText;
        cssVars['--sys-accent-on'] = v.accentOn;
        cssVars['--sys-accent-soft'] = hexToRgba(v.accent, effectiveMode === 'dark' ? 0.18 : 0.13);
        cssVars['--sys-accent-border'] = hexToRgba(v.accent, 0.46);
        cssVars['--accent'] = v.accent;
        cssVars['--accent-soft'] = hexToRgba(v.accent, effectiveMode === 'dark' ? 0.18 : 0.13);
        cssVars['--accent-border'] = hexToRgba(v.accent, 0.46);
        cssVars['--accent-on'] = v.accentOn;
        cssVars['--rt-panel'] = v.bgPanel;
        cssVars['--rt-code-bg'] = v.bgTerm;
        if (v.xterm) {
          xtermTheme = { ...v.xterm };
        }
      }
    }

    // 3. Custom Accent Override
    const acc = ACCENT_OVERRIDES[s.accentColor];
    if (acc && acc.id !== 'default') {
      const hex = effectiveMode === 'dark' ? acc.dark : acc.light;
      if (hex) {
        const soft = hexToRgba(hex, effectiveMode === 'dark' ? 0.18 : 0.13);
        const border = hexToRgba(hex, 0.46);
        cssVars['--sys-accent'] = hex;
        cssVars['--sys-accent-text'] = hex;
        cssVars['--sys-accent-on'] = '#ffffff';
        cssVars['--sys-accent-soft'] = soft;
        cssVars['--sys-accent-border'] = border;
        cssVars['--accent'] = hex;
        cssVars['--accent-soft'] = soft;
        cssVars['--accent-border'] = border;
        cssVars['--accent-on'] = '#ffffff';
        cssVars['--rt-accent'] = hex;
        cssVars['--rt-accent-soft'] = soft;
        cssVars['--rt-accent-border'] = border;
        if (xtermTheme) {
          xtermTheme = {
            ...xtermTheme,
            cursor: hex,
            selectionBackground: hexToRgba(hex, 0.28),
          };
        }
      }
    } else if (cssVars['--accent'] || cssVars['--sys-accent']) {
      const effAcc = cssVars['--accent'] || cssVars['--sys-accent'];
      cssVars['--rt-accent'] = effAcc;
      cssVars['--rt-accent-soft'] =
        cssVars['--accent-soft'] || cssVars['--sys-accent-soft'] || hexToRgba(effAcc, 0.16);
      cssVars['--rt-accent-border'] =
        cssVars['--accent-border'] || cssVars['--sys-accent-border'] || hexToRgba(effAcc, 0.45);
    }

    // 4. Colorblind Semantic Status Palette Override
    const cb = COLORBLIND_PALETTES[s.colorblindMode];
    if (cb && cb.id !== 'none') {
      const pal = effectiveMode === 'dark' ? cb.dark : cb.light;
      if (pal) {
        const okBg = hexToRgba(pal.ok, effectiveMode === 'dark' ? 0.16 : 0.12);
        const okBorder = hexToRgba(pal.ok, 0.46);
        const warnBg = hexToRgba(pal.warn, effectiveMode === 'dark' ? 0.17 : 0.13);
        const warnBorder = hexToRgba(pal.warn, 0.48);
        const errBg = hexToRgba(pal.err, effectiveMode === 'dark' ? 0.17 : 0.12);
        const errBorder = hexToRgba(pal.err, 0.48);

        cssVars['--status-ok'] = pal.ok;
        cssVars['--status-ok-bg'] = okBg;
        cssVars['--status-ok-border'] = okBorder;
        cssVars['--status-ok-text'] = pal.okText;
        cssVars['--ok'] = pal.ok;
        cssVars['--ok-bg'] = okBg;
        cssVars['--ok-border'] = okBorder;
        cssVars['--ok-text'] = pal.okText;
        cssVars['--rt-ok'] = pal.ok;
        cssVars['--rt-ok-bg'] = okBg;
        cssVars['--rt-ok-border'] = okBorder;
        cssVars['--rt-ok-text'] = pal.okText;

        cssVars['--status-warn'] = pal.warn;
        cssVars['--status-warn-bg'] = warnBg;
        cssVars['--status-warn-border'] = warnBorder;
        cssVars['--status-warn-text'] = pal.warnText;
        cssVars['--warn'] = pal.warn;
        cssVars['--warn-bg'] = warnBg;
        cssVars['--warn-border'] = warnBorder;
        cssVars['--warn-text'] = pal.warnText;
        cssVars['--rt-warn'] = pal.warn;
        cssVars['--rt-warn-bg'] = warnBg;
        cssVars['--rt-warn-border'] = warnBorder;
        cssVars['--rt-warn-text'] = pal.warnText;

        cssVars['--status-err'] = pal.err;
        cssVars['--status-err-bg'] = errBg;
        cssVars['--status-err-border'] = errBorder;
        cssVars['--status-err-text'] = pal.errText;
        cssVars['--err'] = pal.err;
        cssVars['--err-bg'] = errBg;
        cssVars['--err-border'] = errBorder;
        cssVars['--err-text'] = pal.errText;
        cssVars['--rt-err'] = pal.err;
        cssVars['--rt-err-bg'] = errBg;
        cssVars['--rt-err-border'] = errBorder;
        cssVars['--rt-err-text'] = pal.errText;
      }
    }

    // 5. Typography & Font Presets
    cssVars['--ui-font-size'] = `${s.uiFontSize}px`;
    const fp = FONT_PRESETS[s.fontPreset] || FONT_PRESETS.system;
    if (fp.sans) {
      cssVars['--font-sans'] = fp.sans;
    }
    if (fp.mono) {
      cssVars['--font-mono'] = fp.mono;
    }

    const resolvedMonoFont =
      fp.mono ||
      (baseThemeState && baseThemeState.xtermOptions && baseThemeState.xtermOptions.fontFamily) ||
      "'JetBrains Mono', 'DejaVu Sans Mono', 'Ubuntu Mono', monospace";

    return {
      settings: s,
      effectiveMode,
      cssVars,
      xtermTheme,
      xtermOptions: {
        fontFamily: resolvedMonoFont,
        fontSize: s.termFontSize,
        cursorStyle: s.cursorStyle,
        cursorBlink: s.cursorBlink,
        scrollback: s.termScrollback,
      },
    };
  }

  /**
   * Applies resolved settings directly onto `document.documentElement` (CSS vars, data attributes,
   * root font-size scaling, and shared Studio localStorage preferences).
   */
  function applySettingsToDocument(rawSettings, opts = {}) {
    const resolved = computeResolvedAppearance(rawSettings, opts);
    const { settings: s, effectiveMode, cssVars } = resolved;

    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem('climates_thinking_display', s.thinkingDisplay);
        localStorage.setItem('climates_show_tool_calls', s.showToolsByDefault ? 'true' : 'false');
      } catch {
        // ignore
      }
    }

    if (typeof document !== 'undefined' && document.documentElement) {
      const root = document.documentElement;
      root.dataset.theme = effectiveMode;
      root.dataset.colorScheme = s.colorScheme;
      root.dataset.colorblind = s.colorblindMode;
      root.dataset.density = s.density;
      root.dataset.statusShapes =
        s.statusShapes || s.colorblindMode === 'monochrome' ? 'true' : 'false';
      root.dataset.highContrastBorders =
        s.highContrastBorders || s.colorScheme === 'high-contrast' ? 'true' : 'false';
      root.dataset.reduceMotion = s.reduceMotion ? 'true' : 'false';
      root.dataset.dyslexia =
        s.dyslexiaSpacing || s.fontPreset === 'dyslexia' ? 'true' : 'false';

      // Clear previously managed inline properties first so switching back to Default/System is clean
      for (const prop of MANAGED_CSS_VARS) {
        root.style.removeProperty(prop);
      }
      for (const [k, v] of Object.entries(cssVars)) {
        if (v !== undefined && v !== null && v !== '') {
          root.style.setProperty(k, String(v));
        }
      }
      root.style.fontSize = `${s.uiFontSize}px`;
      if (document.body) {
        document.body.style.fontSize = `${s.uiFontSize}px`;
      }
    }

    return resolved;
  }

  function utf8ToBase64(str) {
    const raw = String(str || '');
    if (typeof Buffer === 'function') {
      return Buffer.from(raw, 'utf8').toString('base64');
    }
    if (typeof window !== 'undefined' && typeof window.btoa === 'function') {
      return window.btoa(unescape(encodeURIComponent(raw)));
    }
    return '';
  }

  async function writeClipboardUniversal(text, customCopyFn) {
    const val = String(text || '');
    if (!val) return false;
    if (typeof customCopyFn === 'function') {
      try {
        await customCopyFn(val);
        return true;
      } catch {
        // fall through to browser clipboard
      }
    }
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      try {
        await navigator.clipboard.writeText(val);
        return true;
      } catch {
        // fall through to execCommand fallback (needed over plain HTTP 100.x Tailscale IPs)
      }
    }
    if (typeof document !== 'undefined' && document.body) {
      const ta = document.createElement('textarea');
      ta.value = val;
      ta.setAttribute('readonly', 'readonly');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      let ok = false;
      try {
        ok = Boolean(document.execCommand && document.execCommand('copy'));
      } catch {
        ok = false;
      }
      ta.remove();
      return ok;
    }
    return false;
  }

  function classifyCodeChar(ch) {
    if (ch >= '0' && ch <= '9') return 'is-digit';
    if (ch >= 'A' && ch <= 'Z') return 'is-upper';
    if (ch >= 'a' && ch <= 'z') return 'is-lower';
    return 'is-sym';
  }

  /**
   * Renders any Sync Code / Access Token in large, numbered, unwrapped 4-character blocks
   * with distinct visual styling for Digits (0-9), UPPERCASE (A-Z), lowercase (a-z), and symbols (_/-),
   * plus click-to-check-off (`✓`) progress tracking while transcribing onto another device.
   */
  function buildTranscriptionBlocks(codeStr, { groupSize = 4, large = false, showLegend = true } = {}) {
    const val = String(codeStr || '').trim();
    const container = document.createElement('div');
    container.className = `clm-tx-wrap${large ? ' is-large' : ''}`;

    if (!val) {
      const empty = document.createElement('div');
      empty.className = 'clm-tx-url';
      empty.textContent = 'Loading…';
      container.appendChild(empty);
      return container;
    }

    // Split naturally on hyphens for XXXX-XXXX-XXXX codes, or into fixed 4-char blocks for full tokens
    const rawParts =
      /^[A-Z0-9]{3,6}(?:-[A-Z0-9]{3,6})+$/i.test(val)
        ? val.split('-')
        : (() => {
            const chunks = [];
            for (let i = 0; i < val.length; i += groupSize) {
              chunks.push(val.slice(i, i + groupSize));
            }
            return chunks;
          })();

    if (showLegend) {
      const legend = document.createElement('div');
      legend.className = 'clm-tx-legend';
      const items = [
        { cls: 'is-digit', txt: '0-9 digit' },
        { cls: 'is-upper', txt: 'A-Z UPPER (underlined)' },
        { cls: 'is-lower', txt: 'a-z lower' },
        { cls: 'is-sym', txt: '_ / - symbol' },
      ];
      for (const it of items) {
        const badge = document.createElement('span');
        badge.className = `clm-tx-leg-item ${it.cls}`;
        badge.textContent = it.txt;
        legend.appendChild(badge);
      }
      const resetTicks = document.createElement('button');
      resetTicks.type = 'button';
      resetTicks.className = 'clm-tx-leg-reset';
      resetTicks.textContent = '↺ Clear ✓';
      resetTicks.title = 'Clear checked-off blocks';
      resetTicks.addEventListener('click', () => {
        for (const el of container.querySelectorAll('.clm-tx-block.is-checked')) {
          el.classList.remove('is-checked');
        }
      });
      legend.appendChild(resetTicks);
      container.appendChild(legend);
    }

    const grid = document.createElement('div');
    grid.className = 'clm-tx-grid';

    rawParts.forEach((part, idx) => {
      const block = document.createElement('button');
      block.type = 'button';
      block.className = 'clm-tx-block';
      block.title = `Group #${idx + 1}: "${part}" — click to mark ✓ done while typing`;

      const numRow = document.createElement('span');
      numRow.className = 'clm-tx-idx';
      numRow.textContent = `#${idx + 1}`;
      block.appendChild(numRow);

      const charsRow = document.createElement('span');
      charsRow.className = 'clm-tx-chars';
      for (const ch of Array.from(part)) {
        const cell = document.createElement('span');
        cell.className = `clm-tx-ch ${classifyCodeChar(ch)}`;
        cell.textContent = ch;
        charsRow.appendChild(cell);
      }
      block.appendChild(charsRow);

      block.addEventListener('click', () => {
        block.classList.toggle('is-checked');
      });

      grid.appendChild(block);
    });

    container.appendChild(grid);
    return container;
  }

  /**
   * Renders a complete URL or Session ID wrapped across multiple lines with zero truncation
   * (`word-break: break-all`) and highlighted host:port so every character is immediately readable.
   */
  function buildTranscribableUrlEl(urlStr, { large = false } = {}) {
    const raw = String(urlStr || '').trim();
    const box = document.createElement('div');
    box.className = `clm-tx-url${large ? ' is-large' : ''}`;
    if (!raw) {
      box.textContent = 'Loading…';
      return box;
    }
    const m = raw.match(/^(https?:\/\/)([^/?#]+)([\s\S]*)$/i);
    if (m) {
      const proto = document.createElement('span');
      proto.className = 'clm-tx-url-proto';
      proto.textContent = m[1];
      const host = document.createElement('span');
      host.className = 'clm-tx-url-host';
      host.textContent = m[2];
      box.append(proto, host);
      if (m[3]) {
        const tail = document.createElement('span');
        tail.className = 'clm-tx-url-path';
        tail.textContent = m[3];
        box.appendChild(tail);
      }
    } else {
      box.textContent = raw;
    }
    return box;
  }

  /**
   * Opens a full-viewport, zoomable Transcription Popup Overlay (used on Web/Mobile or when
   * expanding inline without spawning a separate OS process).
   */
  function openLargeTranscribeOverlay(syncSnap, activeSess = null, { onCopyText } = {}) {
    if (typeof document === 'undefined') return;
    const prev = document.getElementById('climatesTranscribePopup');
    if (prev) prev.remove();

    let zoom = 1.15;
    const pop = document.createElement('div');
    pop.id = 'climatesTranscribePopup';
    pop.className = 'clm-tx-popup-overlay';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-modal', 'true');
    pop.setAttribute('aria-label', 'Large Sync Code and URL Readout');

    const card = document.createElement('div');
    card.className = 'clm-tx-popup-card';
    pop.appendChild(card);

    const closePopup = () => pop.remove();

    const makeCopyBtn = (lbl, val) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'clm-mini-btn';
      b.textContent = lbl;
      b.addEventListener('click', async () => {
        const ok = await writeClipboardUniversal(val, onCopyText);
        b.textContent = ok ? '✓ Copied' : 'Failed';
        setTimeout(() => {
          b.textContent = lbl;
        }, 1300);
      });
      return b;
    };

    const renderPopup = () => {
      card.innerHTML = '';
      card.style.setProperty('--clm-tx-scale', String(Math.round(zoom * 100) / 100));

      const head = document.createElement('div');
      head.className = 'clm-settings-head';
      const tWrap = document.createElement('div');
      const h = document.createElement('h3');
      h.className = 'clm-settings-title';
      h.textContent = '🔍 Large Transcription Readout — Sync URL & Code';
      const sub = document.createElement('div');
      sub.className = 'clm-settings-sub';
      sub.textContent = 'Every character shown in full · Click any 4-char block to check off ✓ as you type';
      tWrap.append(h, sub);

      const hRight = document.createElement('div');
      hRight.className = 'clm-set-controls';
      const zOut = document.createElement('button');
      zOut.type = 'button';
      zOut.className = 'clm-mini-btn';
      zOut.textContent = 'A−';
      zOut.addEventListener('click', () => {
        zoom = Math.max(0.85, zoom - 0.14);
        renderPopup();
      });
      const zIn = document.createElement('button');
      zIn.type = 'button';
      zIn.className = 'clm-mini-btn';
      zIn.textContent = 'A+';
      zIn.addEventListener('click', () => {
        zoom = Math.min(1.75, zoom + 0.14);
        renderPopup();
      });
      const xBtn = document.createElement('button');
      xBtn.type = 'button';
      xBtn.className = 'clm-close-btn';
      xBtn.textContent = '✕';
      xBtn.addEventListener('click', closePopup);
      hRight.append(zOut, zIn, xBtn);
      head.append(tWrap, hRight);
      card.appendChild(head);

      const body = document.createElement('div');
      body.className = 'clm-settings-body';

      const baseUrl = `${syncSnap.baseUrl || 'http://127.0.0.1:7780'}/`;
      const secUrl = document.createElement('div');
      secUrl.className = 'clm-tx-section';
      const uHead = document.createElement('div');
      uHead.className = 'clm-tx-head';
      const uTitle = document.createElement('span');
      uTitle.className = 'clm-tx-title';
      uTitle.textContent = '1. Sync Session URL';
      uHead.append(uTitle, makeCopyBtn('Copy URL', baseUrl));
      secUrl.append(uHead, buildTranscribableUrlEl(baseUrl, { large: true }));
      body.appendChild(secUrl);

      if (syncSnap.shortCode) {
        const secShort = document.createElement('div');
        secShort.className = 'clm-tx-section';
        const sHead = document.createElement('div');
        sHead.className = 'clm-tx-head';
        const sTitle = document.createElement('span');
        sTitle.className = 'clm-tx-title';
        sTitle.textContent = '2. Easy Sync Code (12 unambiguous chars — zero 0/O/1/I/L, case & dashes optional)';
        sHead.append(sTitle, makeCopyBtn('Copy Easy Code', syncSnap.shortCode));
        secShort.append(
          sHead,
          buildTranscriptionBlocks(syncSnap.shortCode, { large: true, showLegend: false })
        );
        body.appendChild(secShort);
      }

      if (syncSnap.accessToken) {
        const secFull = document.createElement('div');
        secFull.className = 'clm-tx-section';
        const fHead = document.createElement('div');
        fHead.className = 'clm-tx-head';
        const fTitle = document.createElement('span');
        fTitle.className = 'clm-tx-title';
        fTitle.textContent = `Full Access Token (${syncSnap.accessToken.length} chars)`;
        fHead.append(fTitle, makeCopyBtn('Copy Full Token', syncSnap.accessToken));
        secFull.append(
          fHead,
          buildTranscriptionBlocks(syncSnap.accessToken, { large: true, showLegend: true })
        );
        body.appendChild(secFull);
      }

      if (activeSess && activeSess.id) {
        const deep = `${syncSnap.baseUrl}/#session=${encodeURIComponent(activeSess.id)}`;
        const secSess = document.createElement('div');
        secSess.className = 'clm-tx-section';
        const aHead = document.createElement('div');
        aHead.className = 'clm-tx-head';
        const aTitle = document.createElement('span');
        aTitle.className = 'clm-tx-title';
        aTitle.textContent = `Active Session URL — ${activeSess.title || activeSess.id}`;
        aHead.append(aTitle, makeCopyBtn('Copy Session URL', deep));
        secSess.append(aHead, buildTranscribableUrlEl(deep, { large: false }));
        body.appendChild(secSess);
      }

      card.appendChild(body);
    };

    pop.addEventListener('mousedown', (e) => {
      if (e.target === pop) closePopup();
    });
    document.body.appendChild(pop);
    renderPopup();
  }

  /**
   * Mounts a unified, accessible Settings Modal (Appearance, Typography, Accessibility, Behavior, Sync & QR)
   * usable on both Desktop CLImates and Tailscale Mobile/Web, with Sync Code & URL available at all times.
   */
  function mountSettingsModal(opts = {}) {
    const {
      platform = 'desktop', // 'desktop' | 'remote'
      getSettings,
      onUpdateSettings, // (partialOrFullSettings) => void
      onTestSound,
      onRequestBrowserNotif,
      getSyncInfo, // optional () => syncStatus
      onFetchSyncInfo, // optional async ({ forceRefresh }) => syncStatus
      onToggleSyncServer, // optional async ({ enabled, port }) => syncStatus
      onRotateSyncToken, // optional async () => syncStatus
      onOpenDedicatedSyncWindow, // optional () => void (opens dedicated OS BrowserWindow on Desktop)
      getActiveSessionInfo, // optional () => { id, title, cwd, cliBrand, sessionId, resumeCommand }
      onCopyText, // optional (text) => void
    } = opts;

    if (typeof document === 'undefined') return null;

    let activeTab = 'appearance';
    let latestSyncInfo = typeof getSyncInfo === 'function' ? getSyncInfo() : null;
    let hideSyncCode = false;
    let preferDirectIpQr = false;
    let syncBusy = false;
    let draftPort = '';

    const overlay = document.createElement('div');
    overlay.id = 'climatesSettingsOverlay';
    overlay.className = 'clm-settings-overlay hidden';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'CLImates Settings & Accessibility');

    const sheet = document.createElement('div');
    sheet.className = 'clm-settings-sheet';
    overlay.appendChild(sheet);
    document.body.appendChild(overlay);

    function close() {
      overlay.classList.add('hidden');
    }

    async function refreshSyncFromHost(forceRefresh = false) {
      if (typeof onFetchSyncInfo !== 'function') return latestSyncInfo;
      syncBusy = true;
      if (isOpen() && activeTab === 'sync') render();
      try {
        const next = await onFetchSyncInfo({ forceRefresh });
        if (next && typeof next === 'object') {
          latestSyncInfo = next;
          if (next.port) draftPort = String(next.port);
        }
      } catch {
        // keep last known sync info
      } finally {
        syncBusy = false;
        if (isOpen()) render();
      }
      return latestSyncInfo;
    }

    function updateSyncInfo(nextSync) {
      if (nextSync && typeof nextSync === 'object') {
        latestSyncInfo = nextSync;
        if (nextSync.port && !draftPort) draftPort = String(nextSync.port);
        if (isOpen()) render();
      }
    }

    function resolveEffectiveSyncSnapshot() {
      const fromGetter = typeof getSyncInfo === 'function' ? getSyncInfo() : null;
      const st = latestSyncInfo || fromGetter || {};
      const fallbackOrigin =
        typeof window !== 'undefined' &&
        window.location &&
        /^https?:\/\//i.test(window.location.origin || '')
          ? window.location.origin
          : 'http://127.0.0.1:7780';
      const baseUrl = st.baseUrl || fallbackOrigin;
      const ipUrl = st.ipUrl || baseUrl;
      const localUrl = st.localUrl || 'http://127.0.0.1:7780';
      const accessToken = st.accessToken || '';
      const shortCode = st.shortCode || '';
      const pairUrl =
        st.pairUrl ||
        (accessToken ? `${baseUrl}/pair?token=${encodeURIComponent(accessToken)}` : `${baseUrl}/`);
      const ipPairUrl =
        st.ipPairUrl ||
        (accessToken ? `${ipUrl}/pair?token=${encodeURIComponent(accessToken)}` : `${ipUrl}/`);
      const shortPairUrl =
        st.shortPairUrl ||
        (shortCode ? `${baseUrl}/pair?code=${encodeURIComponent(shortCode)}` : pairUrl);
      const ipShortPairUrl =
        st.ipShortPairUrl ||
        (shortCode ? `${ipUrl}/pair?code=${encodeURIComponent(shortCode)}` : ipPairUrl);
      return {
        running: st.running !== undefined ? Boolean(st.running) : platform === 'remote',
        port: Number(st.port) || 7780,
        tailscaleBound: Boolean(st.tailscaleBound),
        tailscale: st.tailscale || {},
        connectedClients: Number(st.connectedClients) || 0,
        baseUrl,
        ipUrl,
        localUrl,
        pairUrl,
        ipPairUrl,
        shortPairUrl,
        ipShortPairUrl,
        accessToken,
        shortCode,
        qrSvg: st.qrSvg || '',
        lastError: st.lastError || '',
      };
    }

    function makeCopyButton(label, getValueFn, extraClass = '') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `clm-mini-btn clm-copy-btn${extraClass ? ` ${extraClass}` : ''}`;
      btn.textContent = label;
      btn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const val = typeof getValueFn === 'function' ? getValueFn() : String(getValueFn || '');
        if (!val) return;
        const ok = await writeClipboardUniversal(val, onCopyText);
        const orig = label;
        btn.textContent = ok ? '✓ Copied' : 'Copy Failed';
        btn.classList.toggle('is-active', ok);
        setTimeout(() => {
          btn.textContent = orig;
          btn.classList.remove('is-active');
        }, 1400);
      });
      return btn;
    }

    function buildCopyFieldRow({ label, sub = '', value = '', masked = false, actions = [] }) {
      const wrap = document.createElement('div');
      wrap.className = 'clm-sync-field';

      const top = document.createElement('div');
      top.className = 'clm-sync-field-head';
      const lbl = document.createElement('span');
      lbl.className = 'clm-sync-field-label';
      lbl.textContent = label;
      top.appendChild(lbl);
      if (sub) {
        const subEl = document.createElement('span');
        subEl.className = 'clm-sync-field-sub';
        subEl.textContent = sub;
        top.appendChild(subEl);
      }
      wrap.appendChild(top);

      const inputRow = document.createElement('div');
      inputRow.className = 'clm-sync-input-row';

      const inp = document.createElement('input');
      inp.className = 'clm-sync-input';
      inp.type = masked ? 'password' : 'text';
      inp.readOnly = true;
      inp.value = value || 'Loading…';
      inp.addEventListener('click', () => inp.select());
      inputRow.appendChild(inp);

      for (const act of actions) {
        if (act) inputRow.appendChild(act);
      }
      wrap.appendChild(inputRow);
      return wrap;
    }

    function triggerDedicatedReadout(syncSnap) {
      if (typeof onOpenDedicatedSyncWindow === 'function') {
        onOpenDedicatedSyncWindow();
        return;
      }
      const activeSess =
        typeof getActiveSessionInfo === 'function' ? getActiveSessionInfo() : null;
      openLargeTranscribeOverlay(syncSnap, activeSess, { onCopyText });
    }

    function buildPinnedSyncQuickBar(syncSnap) {
      const bar = document.createElement('div');
      bar.className = 'clm-sync-quickbar';

      const statusBadge = document.createElement('span');
      statusBadge.className = `clm-sync-dot-pill ${
        syncSnap.running
          ? syncSnap.tailscaleBound || platform === 'remote'
            ? 'is-live'
            : 'is-local'
          : 'is-stopped'
      }`;
      statusBadge.textContent = syncSnap.running
        ? syncSnap.tailscaleBound || platform === 'remote'
          ? '● Sync Live'
          : '● Local Sync'
        : '○ Sync Off';

      const displayUrl = `${(preferDirectIpQr ? syncSnap.ipUrl : syncSnap.baseUrl) || syncSnap.baseUrl}/`;
      const urlItem = document.createElement('div');
      urlItem.className = 'clm-sync-qitem';
      const urlTag = document.createElement('span');
      urlTag.className = 'clm-sync-qlabel';
      urlTag.textContent = 'URL:';
      const urlCode = document.createElement('code');
      urlCode.className = 'clm-sync-qval is-unclipped';
      urlCode.textContent = displayUrl;
      urlItem.append(urlTag, urlCode);

      const codeToShow = syncSnap.shortCode || syncSnap.accessToken || '';
      const codeItem = document.createElement('div');
      codeItem.className = 'clm-sync-qitem';
      const codeTag = document.createElement('span');
      codeTag.className = 'clm-sync-qlabel';
      codeTag.textContent = 'Code:';
      const codeVal = document.createElement('code');
      codeVal.className = 'clm-sync-qval is-unclipped is-code-highlight';
      codeVal.textContent = !codeToShow
        ? 'Loading…'
        : hideSyncCode
          ? '••••-••••-••••'
          : codeToShow;
      codeItem.append(codeTag, codeVal);

      const actionsWrap = document.createElement('div');
      actionsWrap.className = 'clm-sync-qactions';

      const popBtn = document.createElement('button');
      popBtn.type = 'button';
      popBtn.className = 'clm-mini-btn is-accent';
      popBtn.textContent =
        typeof onOpenDedicatedSyncWindow === 'function' ? '🗗 Popup Window' : '🔍 Large Readout';
      popBtn.title = 'Open dedicated large readout window to easily read & transcribe full URL and code';
      popBtn.addEventListener('click', () => triggerDedicatedReadout(syncSnap));

      const qrJumpBtn = document.createElement('button');
      qrJumpBtn.type = 'button';
      qrJumpBtn.className = 'clm-mini-btn';
      qrJumpBtn.textContent = '▦ All Codes & QR';
      qrJumpBtn.addEventListener('click', () => {
        activeTab = 'sync';
        render();
      });

      actionsWrap.append(popBtn, qrJumpBtn);
      bar.append(statusBadge, urlItem, codeItem, actionsWrap);
      return bar;
    }

    function open(initialTab = '') {
      if (initialTab) activeTab = initialTab;
      if (typeof getSyncInfo === 'function') {
        const cur = getSyncInfo();
        if (cur) latestSyncInfo = cur;
      }
      render();
      overlay.classList.remove('hidden');
      refreshSyncFromHost(false);
    }

    function isOpen() {
      return !overlay.classList.contains('hidden');
    }

    function emitPatch(patch) {
      const cur = sanitizeSettings(typeof getSettings === 'function' ? getSettings() : {}, platform);
      const next = sanitizeSettings({ ...cur, ...patch }, platform);
      if ('showToolsByDefault' in patch && typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(
            'climates_show_tool_calls',
            next.showToolsByDefault ? 'true' : 'false'
          );
        } catch {
          // ignore
        }
      }
      if (typeof onUpdateSettings === 'function') {
        onUpdateSettings(next, patch);
      }
      render();
    }

    function buildSegmentedControl(optionsList, currentValue, onSelect) {
      const group = document.createElement('div');
      group.className = 'clm-seg-group';
      for (const opt of optionsList) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `clm-seg-btn${opt.value === currentValue ? ' is-active' : ''}`;
        btn.textContent = opt.label;
        if (opt.title) btn.title = opt.title;
        btn.addEventListener('click', () => onSelect(opt.value));
        group.appendChild(btn);
      }
      return group;
    }

    function buildToggleRow({ title, desc, checked, onChange, extraActionEl = null }) {
      const row = document.createElement('div');
      row.className = 'clm-set-row';

      const info = document.createElement('div');
      info.className = 'clm-set-info';
      const tEl = document.createElement('div');
      tEl.className = 'clm-set-title';
      tEl.textContent = title;
      info.appendChild(tEl);
      if (desc) {
        const dEl = document.createElement('div');
        dEl.className = 'clm-set-desc';
        dEl.textContent = desc;
        info.appendChild(dEl);
      }

      const right = document.createElement('div');
      right.className = 'clm-set-controls';
      if (extraActionEl) right.appendChild(extraActionEl);

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = `clm-switch-btn${checked ? ' is-on' : ''}`;
      toggleBtn.setAttribute('role', 'switch');
      toggleBtn.setAttribute('aria-checked', checked ? 'true' : 'false');
      const knob = document.createElement('span');
      knob.className = 'clm-switch-knob';
      toggleBtn.appendChild(knob);
      toggleBtn.addEventListener('click', () => onChange(!checked));
      right.appendChild(toggleBtn);

      row.append(info, right);
      return row;
    }

    function buildStepperRow({ title, desc, value, min, max, unit = 'px', presets = [], onChange }) {
      const row = document.createElement('div');
      row.className = 'clm-set-row';

      const info = document.createElement('div');
      info.className = 'clm-set-info';
      const tEl = document.createElement('div');
      tEl.className = 'clm-set-title';
      tEl.textContent = title;
      info.appendChild(tEl);
      if (desc) {
        const dEl = document.createElement('div');
        dEl.className = 'clm-set-desc';
        dEl.textContent = desc;
        info.appendChild(dEl);
      }

      const right = document.createElement('div');
      right.className = 'clm-set-controls';

      if (presets.length > 0) {
        for (const p of presets) {
          const pBtn = document.createElement('button');
          pBtn.type = 'button';
          pBtn.className = `clm-mini-btn${value === p.value ? ' is-active' : ''}`;
          pBtn.textContent = p.label;
          pBtn.addEventListener('click', () => onChange(p.value));
          right.appendChild(pBtn);
        }
      }

      const stepper = document.createElement('div');
      stepper.className = 'clm-stepper';

      const minus = document.createElement('button');
      minus.type = 'button';
      minus.className = 'clm-step-btn';
      minus.textContent = '−';
      minus.disabled = value <= min;
      minus.addEventListener('click', () => onChange(Math.max(min, value - 1)));

      const valSpan = document.createElement('span');
      valSpan.className = 'clm-step-val';
      valSpan.textContent = `${value}${unit}`;

      const plus = document.createElement('button');
      plus.type = 'button';
      plus.className = 'clm-step-btn';
      plus.textContent = '＋';
      plus.disabled = value >= max;
      plus.addEventListener('click', () => onChange(Math.min(max, value + 1)));

      stepper.append(minus, valSpan, plus);
      right.appendChild(stepper);

      row.append(info, right);
      return row;
    }

    function render() {
      const s = sanitizeSettings(typeof getSettings === 'function' ? getSettings() : {}, platform);
      sheet.innerHTML = '';

      // Header
      const head = document.createElement('div');
      head.className = 'clm-settings-head';
      const titleWrap = document.createElement('div');
      const hTitle = document.createElement('h3');
      hTitle.className = 'clm-settings-title';
      hTitle.textContent = '⚙ Settings & Accessibility';
      const hSub = document.createElement('div');
      hSub.className = 'clm-settings-sub';
      hSub.textContent =
        platform === 'remote'
          ? 'Saved for this mobile / remote browser — changes apply live'
          : 'Saved to your desktop workspace — changes apply live';
      titleWrap.append(hTitle, hSub);

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'clm-close-btn';
      closeBtn.textContent = '✕';
      closeBtn.title = 'Close Settings (Esc)';
      closeBtn.addEventListener('click', close);
      head.append(titleWrap, closeBtn);
      sheet.appendChild(head);

      // Tabs
      const tabsBar = document.createElement('div');
      tabsBar.className = 'clm-settings-tabs';
      tabsBar.setAttribute('role', 'tablist');
      const TABS = [
        { id: 'appearance', label: '🎨 Appearance' },
        { id: 'typography', label: 'Aa Fonts & Size' },
        { id: 'accessibility', label: '👁 Accessibility' },
        { id: 'behavior', label: '⚡ Studio & Alerts' },
        { id: 'sync', label: '📡 Sync & QR' },
      ];
      for (const t of TABS) {
        const tBtn = document.createElement('button');
        tBtn.type = 'button';
        tBtn.className = `clm-tab-btn${activeTab === t.id ? ' is-active' : ''}`;
        tBtn.textContent = t.label;
        tBtn.addEventListener('click', () => {
          activeTab = t.id;
          render();
        });
        tabsBar.appendChild(tBtn);
      }
      sheet.appendChild(tabsBar);

      const syncSnap = resolveEffectiveSyncSnapshot();
      // Keep Sync Session Code & URL available at all times across every Settings tab!
      if (activeTab !== 'sync') {
        sheet.appendChild(buildPinnedSyncQuickBar(syncSnap));
      }

      // Body
      const body = document.createElement('div');
      body.className = 'clm-settings-body';

      if (activeTab === 'appearance') {
        // 1. Theme Mode
        const modeRow = document.createElement('div');
        modeRow.className = 'clm-set-row';
        const modeInfo = document.createElement('div');
        modeInfo.className = 'clm-set-info';
        const modeTitle = document.createElement('div');
        modeTitle.className = 'clm-set-title';
        modeTitle.textContent = 'Light / Dark Mode';
        const modeDesc = document.createElement('div');
        modeDesc.className = 'clm-set-desc';
        const activeScheme = COLOR_SCHEMES[s.colorScheme] || COLOR_SCHEMES.default;
        modeDesc.textContent = activeScheme.lockedMode
          ? `${activeScheme.label} is a dedicated ${activeScheme.lockedMode} palette`
          : 'Follow your OS appearance automatically or lock Light / Dark';
        modeInfo.append(modeTitle, modeDesc);
        modeRow.append(
          modeInfo,
          buildSegmentedControl(
            [
              { value: 'system', label: '◐ Auto / OS' },
              { value: 'light', label: '☀ Light' },
              { value: 'dark', label: '☾ Dark' },
            ],
            s.themeMode,
            (val) => emitPatch({ themeMode: val })
          )
        );
        body.appendChild(modeRow);

        // 2. Color Scheme Grid
        const schemeSec = document.createElement('div');
        schemeSec.className = 'clm-set-block';
        const schemeHead = document.createElement('div');
        schemeHead.className = 'clm-set-title';
        schemeHead.textContent = 'Color Scheme (UI & Terminal ANSI Palette)';
        schemeSec.appendChild(schemeHead);

        const grid = document.createElement('div');
        grid.className = 'clm-scheme-grid';
        for (const sc of Object.values(COLOR_SCHEMES)) {
          const card = document.createElement('button');
          card.type = 'button';
          card.className = `clm-scheme-card${s.colorScheme === sc.id ? ' is-selected' : ''}`;

          const topLine = document.createElement('div');
          topLine.className = 'clm-scheme-top';

          const swatches = document.createElement('span');
          swatches.className = 'clm-scheme-swatches';
          for (const hex of sc.preview) {
            const dot = document.createElement('span');
            dot.className = 'clm-swatch-dot';
            dot.style.background = hex;
            swatches.appendChild(dot);
          }

          const nameEl = document.createElement('span');
          nameEl.className = 'clm-scheme-name';
          nameEl.textContent = sc.label;

          topLine.append(swatches, nameEl);

          const descEl = document.createElement('div');
          descEl.className = 'clm-scheme-desc';
          descEl.textContent = sc.desc;

          card.append(topLine, descEl);
          card.addEventListener('click', () => emitPatch({ colorScheme: sc.id }));
          grid.appendChild(card);
        }
        schemeSec.appendChild(grid);
        body.appendChild(schemeSec);

        // 3. Accent Color Override
        const accSec = document.createElement('div');
        accSec.className = 'clm-set-row';
        const accInfo = document.createElement('div');
        accInfo.className = 'clm-set-info';
        const accT = document.createElement('div');
        accT.className = 'clm-set-title';
        accT.textContent = 'Accent Highlight Color';
        const accD = document.createElement('div');
        accD.className = 'clm-set-desc';
        accD.textContent = 'Active tabs, focus rings, prompts, and cursor tint';
        accInfo.append(accT, accD);

        const accChips = document.createElement('div');
        accChips.className = 'clm-accent-row';
        for (const ac of Object.values(ACCENT_OVERRIDES)) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `clm-accent-pill${s.accentColor === ac.id ? ' is-active' : ''}`;
          if (ac.dark) {
            const dot = document.createElement('span');
            dot.className = 'clm-swatch-dot';
            dot.style.background = ac.dark;
            btn.appendChild(dot);
          }
          const lbl = document.createElement('span');
          lbl.textContent = ac.label;
          btn.appendChild(lbl);
          btn.addEventListener('click', () => emitPatch({ accentColor: ac.id }));
          accChips.appendChild(btn);
        }
        accSec.append(accInfo, accChips);
        body.appendChild(accSec);
      } else if (activeTab === 'typography') {
        // 1. UI & Studio Font Size
        body.appendChild(
          buildStepperRow({
            title: 'Studio & Interface Font Size',
            desc: 'Scales Studio Markdown, options, drawers, sidebar cards, and menus',
            value: s.uiFontSize,
            min: 11,
            max: 20,
            presets: [
              { label: 'S', value: 12 },
              { label: 'Default', value: platform === 'remote' ? 14 : 13 },
              { label: 'L', value: 15 },
              { label: 'XL', value: 17 },
            ],
            onChange: (val) => emitPatch({ uiFontSize: val }),
          })
        );

        // 2. Terminal xterm.js Font Size
        body.appendChild(
          buildStepperRow({
            title: 'Terminal (PTY) Font Size',
            desc: 'Monospace character size inside live xterm.js terminal consoles',
            value: s.termFontSize,
            min: 10,
            max: 22,
            presets: [
              { label: '12px', value: 12 },
              { label: '13px', value: 13 },
              { label: '15px', value: 15 },
              { label: '18px', value: 18 },
            ],
            onChange: (val) => emitPatch({ termFontSize: val }),
          })
        );

        // 3. Font Family Preset
        const fontRow = document.createElement('div');
        fontRow.className = 'clm-set-row';
        const fontInfo = document.createElement('div');
        fontInfo.className = 'clm-set-info';
        const fTitle = document.createElement('div');
        fTitle.className = 'clm-set-title';
        fTitle.textContent = 'Font Family';
        const fDesc = document.createElement('div');
        fDesc.className = 'clm-set-desc';
        fDesc.textContent = 'Choose system fonts, all-monospace, or dyslexia-friendly legibility';
        fontInfo.append(fTitle, fDesc);

        const fontSelect = document.createElement('select');
        fontSelect.className = 'clm-select';
        for (const fp of Object.values(FONT_PRESETS)) {
          const o = document.createElement('option');
          o.value = fp.id;
          o.textContent = fp.label;
          o.selected = s.fontPreset === fp.id;
          fontSelect.appendChild(o);
        }
        fontSelect.addEventListener('change', () =>
          emitPatch({ fontPreset: fontSelect.value })
        );
        fontRow.append(fontInfo, fontSelect);
        body.appendChild(fontRow);

        // 4. Layout & Reading Density
        const densRow = document.createElement('div');
        densRow.className = 'clm-set-row';
        const densInfo = document.createElement('div');
        densInfo.className = 'clm-set-info';
        const dTitle = document.createElement('div');
        dTitle.className = 'clm-set-title';
        dTitle.textContent = 'Studio Spacing & Density';
        const dDesc = document.createElement('div');
        dDesc.className = 'clm-set-desc';
        dDesc.textContent = 'Adjust message padding, line-height, and option button spacing';
        densInfo.append(dTitle, dDesc);
        densRow.append(
          densInfo,
          buildSegmentedControl(
            [
              { value: 'compact', label: 'Compact' },
              { value: 'comfortable', label: 'Comfortable' },
              { value: 'spacious', label: 'Spacious' },
            ],
            s.density,
            (val) => emitPatch({ density: val })
          )
        );
        body.appendChild(densRow);

        // 5. Terminal Cursor Style & Blink + Scrollback
        const curRow = document.createElement('div');
        curRow.className = 'clm-set-row';
        const curInfo = document.createElement('div');
        curInfo.className = 'clm-set-info';
        const cTitle = document.createElement('div');
        cTitle.className = 'clm-set-title';
        cTitle.textContent = 'Terminal Cursor Shape';
        const cDesc = document.createElement('div');
        cDesc.className = 'clm-set-desc';
        cDesc.textContent = 'Cursor style in live PTY terminal views';
        curInfo.append(cTitle, cDesc);
        curRow.append(
          curInfo,
          buildSegmentedControl(
            [
              { value: 'block', label: '█ Block' },
              { value: 'bar', label: '│ Bar' },
              { value: 'underline', label: '▁ Underline' },
            ],
            s.cursorStyle,
            (val) => emitPatch({ cursorStyle: val })
          )
        );
        body.appendChild(curRow);

        body.appendChild(
          buildToggleRow({
            title: 'Blinking Terminal Cursor',
            desc: 'Disable if a blinking cursor is distracting',
            checked: s.cursorBlink,
            onChange: (val) => emitPatch({ cursorBlink: val }),
          })
        );

        const sbRow = document.createElement('div');
        sbRow.className = 'clm-set-row';
        const sbInfo = document.createElement('div');
        sbInfo.className = 'clm-set-info';
        const sbT = document.createElement('div');
        sbT.className = 'clm-set-title';
        sbT.textContent = 'Terminal Scrollback History';
        const sbD = document.createElement('div');
        sbD.className = 'clm-set-desc';
        sbD.textContent = 'Maximum lines retained per xterm.js buffer';
        sbInfo.append(sbT, sbD);
        sbRow.append(
          sbInfo,
          buildSegmentedControl(
            [
              { value: 2000, label: '2k' },
              { value: 5000, label: '5k' },
              { value: 10000, label: '10k' },
            ],
            s.termScrollback,
            (val) => emitPatch({ termScrollback: val })
          )
        );
        body.appendChild(sbRow);
      } else if (activeTab === 'accessibility') {
        // 1. Live Semantic Status Preview Strip
        const previewStrip = document.createElement('div');
        previewStrip.className = 'clm-a11y-preview';
        const prevLabel = document.createElement('span');
        prevLabel.className = 'clm-a11y-prev-label';
        prevLabel.textContent = 'Live Status & Diff Preview:';

        const pillOk = document.createElement('span');
        pillOk.className = 'clm-prev-pill is-ok';
        pillOk.textContent = '✓ Ready / Answered';

        const pillWarn = document.createElement('span');
        pillWarn.className = 'clm-prev-pill is-warn';
        pillWarn.textContent = '⚡ Needs Action';

        const pillErr = document.createElement('span');
        pillErr.className = 'clm-prev-pill is-err';
        pillErr.textContent = '✕ Error / Failed';

        const diffAdd = document.createElement('span');
        diffAdd.className = 'clm-prev-diff rt-diff-add';
        diffAdd.textContent = '+ added line';

        const diffDel = document.createElement('span');
        diffDel.className = 'clm-prev-diff rt-diff-del';
        diffDel.textContent = '- removed line';

        previewStrip.append(prevLabel, pillOk, pillWarn, pillErr, diffAdd, diffDel);
        body.appendChild(previewStrip);

        // 2. Colorblind Palette Cards
        const cbSec = document.createElement('div');
        cbSec.className = 'clm-set-block';
        const cbHead = document.createElement('div');
        cbHead.className = 'clm-set-title';
        cbHead.textContent = 'Colorblind-Safe Semantic Palette';
        cbSec.appendChild(cbHead);

        const cbGrid = document.createElement('div');
        cbGrid.className = 'clm-cb-list';
        for (const cb of Object.values(COLORBLIND_PALETTES)) {
          const item = document.createElement('button');
          item.type = 'button';
          item.className = `clm-cb-card${s.colorblindMode === cb.id ? ' is-selected' : ''}`;
          const top = document.createElement('div');
          top.className = 'clm-scheme-top';
          const radio = document.createElement('span');
          radio.className = 'clm-cb-radio';
          radio.textContent = s.colorblindMode === cb.id ? '◉' : '○';
          const nm = document.createElement('span');
          nm.className = 'clm-scheme-name';
          nm.textContent = cb.label;
          top.append(radio, nm);

          const ds = document.createElement('div');
          ds.className = 'clm-scheme-desc';
          ds.textContent = cb.desc;

          item.append(top, ds);
          item.addEventListener('click', () => emitPatch({ colorblindMode: cb.id }));
          cbGrid.appendChild(item);
        }
        cbSec.appendChild(cbGrid);
        body.appendChild(cbSec);

        // 3. Accessibility Toggles
        body.appendChild(
          buildToggleRow({
            title: 'Reinforce Status & Diffs with Distinct Shapes / Borders',
            desc: 'Adds left accent bars on diffs, dashed borders on warnings, and bold icons so meaning never relies on color alone',
            checked: s.statusShapes || s.colorblindMode === 'monochrome',
            onChange: (val) => emitPatch({ statusShapes: val }),
          })
        );

        body.appendChild(
          buildToggleRow({
            title: 'High-Contrast Borders & Keyboard Focus Rings',
            desc: 'Sharpens card/button outlines and shows bold 2.5px focus indicators when navigating with Tab / arrows',
            checked: s.highContrastBorders,
            onChange: (val) => emitPatch({ highContrastBorders: val }),
          })
        );

        body.appendChild(
          buildToggleRow({
            title: 'Reduce Motion & Animations',
            desc: 'Turns off pulsing dots, option submit bounce, and smooth-scroll motion',
            checked: s.reduceMotion,
            onChange: (val) => emitPatch({ reduceMotion: val }),
          })
        );

        body.appendChild(
          buildToggleRow({
            title: 'Dyslexia-Friendly Reading Spacing',
            desc: 'Widens letter & word spacing and increases paragraph line-height (1.68) across Studio',
            checked: s.dyslexiaSpacing,
            onChange: (val) => emitPatch({ dyslexiaSpacing: val }),
          })
        );
      } else if (activeTab === 'behavior') {
        // 1. Antigravity Enter Key Behavior
        const enterRow = document.createElement('div');
        enterRow.className = 'clm-set-row';
        const enterInfo = document.createElement('div');
        enterInfo.className = 'clm-set-info';
        const eTitle = document.createElement('div');
        eTitle.className = 'clm-set-title';
        eTitle.textContent = 'Antigravity Prompt Enter Key';
        const eDesc = document.createElement('div');
        eDesc.className = 'clm-set-desc';
        eDesc.textContent =
          'Instant Send (Alt+M) delivers prompts immediately even mid-turn; Standard Return queues';
        enterInfo.append(eTitle, eDesc);
        enterRow.append(
          enterInfo,
          buildSegmentedControl(
            [
              { value: 'instant', label: '⚡ Instant (Alt+M)' },
              { value: 'return', label: '↵ Standard Return' },
            ],
            s.agyEnterBehavior,
            (val) => emitPatch({ agyEnterBehavior: val })
          )
        );
        body.appendChild(enterRow);

        // 2. Default Session View
        const viewRow = document.createElement('div');
        viewRow.className = 'clm-set-row';
        const viewInfo = document.createElement('div');
        viewInfo.className = 'clm-set-info';
        const vTitle = document.createElement('div');
        vTitle.className = 'clm-set-title';
        vTitle.textContent = 'Default View When Opening a CLI';
        const vDesc = document.createElement('div');
        vDesc.className = 'clm-set-desc';
        vDesc.textContent = 'Open sessions in unified ✦ Studio or directly in 📺 Terminal';
        viewInfo.append(vTitle, vDesc);
        viewRow.append(
          viewInfo,
          buildSegmentedControl(
            [
              { value: 'feed', label: '✦ Studio' },
              { value: 'term', label: '📺 Terminal' },
            ],
            s.defaultSessionView,
            (val) => emitPatch({ defaultSessionView: val })
          )
        );
        body.appendChild(viewRow);

        // 3. Thinking / Reasoning Blocks Display
        const thinkRow = document.createElement('div');
        thinkRow.className = 'clm-set-row';
        const thinkInfo = document.createElement('div');
        thinkInfo.className = 'clm-set-info';
        const thTitle = document.createElement('div');
        thTitle.className = 'clm-set-title';
        thTitle.textContent = 'AI Reasoning / Thinking Blocks';
        const thDesc = document.createElement('div');
        thDesc.className = 'clm-set-desc';
        thDesc.textContent = 'How internal model thinking steps appear inside ✦ Studio';
        thinkInfo.append(thTitle, thDesc);
        thinkRow.append(
          thinkInfo,
          buildSegmentedControl(
            [
              { value: 'collapsed', label: '💭 Collapsed' },
              { value: 'expanded', label: '▾ Expanded' },
              { value: 'hidden', label: '✕ Hidden' },
            ],
            s.thinkingDisplay,
            (val) => emitPatch({ thinkingDisplay: val })
          )
        );
        body.appendChild(thinkRow);

        // 4. Show Tool Calls by Default
        body.appendChild(
          buildToggleRow({
            title: 'Show Tool Calls (⚙ Tools) by Default in Studio',
            desc: 'Display file reads, edits, and shell commands inline without clicking ⚙ Tools: ON',
            checked: s.showToolsByDefault,
            onChange: (val) => emitPatch({ showToolsByDefault: val }),
          })
        );

        // 5. Platform-specific Notifications / Sound / Haptics
        if (platform === 'desktop') {
          body.appendChild(
            buildToggleRow({
              title: 'OS Desktop Notifications',
              desc: 'Show system notification when a background CLI needs action while unfocused',
              checked: s.desktopNotifications,
              onChange: (val) => emitPatch({ desktopNotifications: val }),
            })
          );

          let testChimeBtn = null;
          if (typeof onTestSound === 'function') {
            testChimeBtn = document.createElement('button');
            testChimeBtn.type = 'button';
            testChimeBtn.className = 'clm-mini-btn';
            testChimeBtn.textContent = '▶ Test';
            testChimeBtn.addEventListener('click', () => onTestSound());
          }
          body.appendChild(
            buildToggleRow({
              title: 'Subtle Alert Chime',
              desc: 'Play a soft two-tone chime when an agent finishes or asks a question',
              checked: s.soundAlerts,
              extraActionEl: testChimeBtn,
              onChange: (val) => emitPatch({ soundAlerts: val }),
            })
          );

          body.appendChild(
            buildToggleRow({
              title: 'Hourly Quota Reset & <24h Unused Token Alerts',
              desc: 'Notify when 5h/Weekly limits replenish or when multi-day tokens will expire within 24h',
              checked: s.quotaNotifications,
              onChange: (val) => emitPatch({ quotaNotifications: val }),
            })
          );
        } else {
          let permBtn = null;
          if (typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
            permBtn = document.createElement('button');
            permBtn.type = 'button';
            permBtn.className = 'clm-mini-btn';
            permBtn.textContent = 'Enable in Browser';
            permBtn.addEventListener('click', async () => {
              if (typeof onRequestBrowserNotif === 'function') {
                await onRequestBrowserNotif();
              } else if (Notification.requestPermission) {
                await Notification.requestPermission();
              }
              render();
            });
          }
          body.appendChild(
            buildToggleRow({
              title: 'Browser / PWA Notifications',
              desc: 'Notify when a remote CLI needs attention or a quota window replenishes while tab is hidden',
              checked: s.desktopNotifications,
              extraActionEl: permBtn,
              onChange: (val) => emitPatch({ desktopNotifications: val }),
            })
          );

          body.appendChild(
            buildToggleRow({
              title: 'Mobile Haptic Vibration',
              desc: 'Gentle vibration pulse on Needs Action and quota alerts',
              checked: s.hapticFeedback,
              onChange: (val) => emitPatch({ hapticFeedback: val }),
            })
          );

          body.appendChild(
            buildToggleRow({
              title: 'Fit Local PTY Columns to My Screen',
              desc: 'Automatically resize headless PTY terminals to match your phone or browser width',
              checked: s.fitRemotePty,
              onChange: (val) => emitPatch({ fitRemotePty: val }),
            })
          );
        }
      } else if (activeTab === 'sync') {
        // 1. Server Status & Start / Stop / Refresh Controls
        const srvRow = document.createElement('div');
        srvRow.className = 'clm-set-row';

        const srvInfo = document.createElement('div');
        srvInfo.className = 'clm-set-info';

        const badgeRow = document.createElement('div');
        badgeRow.className = 'clm-sync-status-line';
        const badge = document.createElement('span');
        badge.className = `clm-sync-dot-pill ${
          syncSnap.running
            ? syncSnap.tailscaleBound || platform === 'remote'
              ? 'is-live'
              : 'is-local'
            : 'is-stopped'
        }`;
        if (syncSnap.running && (syncSnap.tailscaleBound || platform === 'remote')) {
          badge.textContent = `● Live on Tailscale (${syncSnap.connectedClients} connected)`;
        } else if (syncSnap.running) {
          badge.textContent = '● Running on 127.0.0.1 only (Waiting for Tailscale)';
        } else {
          badge.textContent = '○ Sync Server Stopped (URL & Code ready below)';
        }
        badgeRow.appendChild(badge);
        srvInfo.appendChild(badgeRow);

        const tsInfo = syncSnap.tailscale || {};
        const bindDesc = document.createElement('div');
        bindDesc.className = 'clm-set-desc';
        bindDesc.textContent = tsInfo.ipv4
          ? `Tailscale IP: ${tsInfo.ipv4}${tsInfo.dnsName ? ` · ${tsInfo.dnsName}` : ''} · Port ${syncSnap.port}`
          : `Localhost: 127.0.0.1:${syncSnap.port} — connect Tailscale to expose over 100.x`;
        srvInfo.appendChild(bindDesc);

        if (syncSnap.lastError) {
          const errEl = document.createElement('div');
          errEl.className = 'clm-sync-err';
          errEl.textContent = syncSnap.lastError;
          srvInfo.appendChild(errEl);
        }

        const srvControls = document.createElement('div');
        srvControls.className = 'clm-set-controls';

        const popWinBtn = document.createElement('button');
        popWinBtn.type = 'button';
        popWinBtn.className = 'clm-mini-btn is-accent';
        popWinBtn.textContent =
          typeof onOpenDedicatedSyncWindow === 'function'
            ? '🗗 Dedicated Sync Window'
            : '🔍 Large Readout Popup';
        popWinBtn.title = 'Open a dedicated large transcription window outside this dialog';
        popWinBtn.addEventListener('click', () => triggerDedicatedReadout(syncSnap));
        srvControls.appendChild(popWinBtn);

        if (typeof onToggleSyncServer === 'function') {
          const portInput = document.createElement('input');
          portInput.type = 'number';
          portInput.min = '1024';
          portInput.max = '65535';
          portInput.className = 'clm-sync-port-input';
          portInput.value = draftPort || String(syncSnap.port || 7780);
          portInput.title = 'Remote sync HTTP/WebSocket port';
          portInput.addEventListener('change', () => {
            draftPort = portInput.value;
          });
          srvControls.appendChild(portInput);
        }

        if (typeof onFetchSyncInfo === 'function') {
          const refBtn = document.createElement('button');
          refBtn.type = 'button';
          refBtn.className = 'clm-mini-btn';
          refBtn.textContent = syncBusy ? '…' : '↻ Refresh';
          refBtn.disabled = syncBusy;
          refBtn.addEventListener('click', () => refreshSyncFromHost(true));
          srvControls.appendChild(refBtn);
        }

        if (typeof onToggleSyncServer === 'function') {
          const toggleSrvBtn = document.createElement('button');
          toggleSrvBtn.type = 'button';
          toggleSrvBtn.className = `clm-mini-btn ${syncSnap.running ? '' : 'is-accent'}`;
          toggleSrvBtn.textContent = syncSnap.running ? 'Stop Server' : 'Start Sync Server';
          toggleSrvBtn.disabled = syncBusy;
          toggleSrvBtn.addEventListener('click', async () => {
            syncBusy = true;
            render();
            try {
              const p = Number(draftPort) || syncSnap.port || 7780;
              const next = await onToggleSyncServer({ enabled: !syncSnap.running, port: p });
              if (next) latestSyncInfo = next;
            } finally {
              syncBusy = false;
              render();
            }
          });
          srvControls.appendChild(toggleSrvBtn);
        }

        srvRow.append(srvInfo, srvControls);
        body.appendChild(srvRow);

        // 2. Main QR Code + Unwrapped Sync URL & Easy 12-Char Sync Code
        const mainCard = document.createElement('div');
        mainCard.className = 'clm-sync-card';

        const qrCol = document.createElement('div');
        qrCol.className = 'clm-sync-qr-col';
        if (syncSnap.qrSvg) {
          const qrFrame = document.createElement('div');
          qrFrame.className = 'clm-sync-qr-frame';
          const qrImg = document.createElement('img');
          qrImg.width = 144;
          qrImg.height = 144;
          qrImg.alt = 'Sync Session Pairing QR Code';
          qrImg.src = `data:image/svg+xml;base64,${utf8ToBase64(syncSnap.qrSvg)}`;
          qrFrame.appendChild(qrImg);
          qrCol.appendChild(qrFrame);
        } else {
          const qrPlaceholder = document.createElement('div');
          qrPlaceholder.className = 'clm-sync-qr-empty';
          qrPlaceholder.textContent = syncBusy ? 'Loading QR…' : 'QR Ready on Refresh';
          qrCol.appendChild(qrPlaceholder);
        }
        const qrCap = document.createElement('div');
        qrCap.className = 'clm-sync-qr-cap';
        qrCap.textContent = 'Scan on phone or tablet (Tailscale active)';
        qrCol.appendChild(qrCap);

        if (syncSnap.ipUrl && syncSnap.ipUrl !== syncSnap.baseUrl) {
          qrCol.appendChild(
            buildSegmentedControl(
              [
                { value: 'dns', label: 'Host URL' },
                { value: 'ip', label: '100.x IP' },
              ],
              preferDirectIpQr ? 'ip' : 'dns',
              (v) => {
                preferDirectIpQr = v === 'ip';
                render();
              }
            )
          );
        }

        const fieldsCol = document.createElement('div');
        fieldsCol.className = 'clm-sync-fields-col';

        const activeBaseUrl = `${preferDirectIpQr ? syncSnap.ipUrl : syncSnap.baseUrl}/`;
        const activePairUrl = preferDirectIpQr ? syncSnap.ipPairUrl : syncSnap.pairUrl;
        const activeShortPairUrl = preferDirectIpQr
          ? syncSnap.ipShortPairUrl
          : syncSnap.shortPairUrl;

        // 2a. Full Unwrapped Sync URL
        const urlSec = document.createElement('div');
        urlSec.className = 'clm-tx-section';
        const urlHead = document.createElement('div');
        urlHead.className = 'clm-tx-head';
        const urlLbl = document.createElement('span');
        urlLbl.className = 'clm-tx-title';
        urlLbl.textContent = '1. Sync Session URL';
        urlHead.append(urlLbl, makeCopyButton('Copy URL', () => activeBaseUrl));
        urlSec.append(urlHead, buildTranscribableUrlEl(activeBaseUrl, { large: true }));
        if (syncSnap.ipUrl && syncSnap.ipUrl !== syncSnap.baseUrl) {
          const altSub = document.createElement('div');
          altSub.className = 'clm-sync-field-sub';
          altSub.textContent = preferDirectIpQr
            ? `Host URL: ${syncSnap.baseUrl}/`
            : `Direct 100.x IP URL: ${syncSnap.ipUrl}/`;
          urlSec.appendChild(altSub);
        }
        fieldsCol.appendChild(urlSec);

        // 2b. Easy 12-Character Sync Code (Unambiguous, no 0/O/1/I/L)
        if (syncSnap.shortCode) {
          const shortSec = document.createElement('div');
          shortSec.className = 'clm-tx-section';
          const shortHead = document.createElement('div');
          shortHead.className = 'clm-tx-head';
          const shortLbl = document.createElement('span');
          shortLbl.className = 'clm-tx-title';
          shortLbl.textContent = '2. Easy Sync Code (12 chars — zero 0/O/1/I/L, case & dashes optional)';

          const shortActs = document.createElement('div');
          shortActs.className = 'clm-set-controls';
          shortActs.appendChild(makeCopyButton('Copy Easy Code', () => syncSnap.shortCode));
          if (typeof onRotateSyncToken === 'function') {
            const rotBtn = document.createElement('button');
            rotBtn.type = 'button';
            rotBtn.className = 'clm-mini-btn';
            rotBtn.textContent = '↻ Rotate';
            rotBtn.title = 'Generate a new sync code and sign out existing paired browsers';
            rotBtn.addEventListener('click', async () => {
              syncBusy = true;
              render();
              try {
                const next = await onRotateSyncToken();
                if (next) latestSyncInfo = next;
              } finally {
                syncBusy = false;
                render();
              }
            });
            shortActs.appendChild(rotBtn);
          }
          shortHead.append(shortLbl, shortActs);
          shortSec.append(
            shortHead,
            buildTranscriptionBlocks(syncSnap.shortCode, { large: true, showLegend: false })
          );

          if (activeShortPairUrl) {
            const spRow = document.createElement('div');
            spRow.className = 'clm-tx-suburl-row';
            const spTxt = document.createElement('span');
            spTxt.className = 'clm-sync-field-sub';
            spTxt.textContent = 'Short One-Step Pairing URL:';
            spRow.append(spTxt, makeCopyButton('Copy Short URL', () => activeShortPairUrl));
            shortSec.append(spRow, buildTranscribableUrlEl(activeShortPairUrl, { large: false }));
          }
          fieldsCol.appendChild(shortSec);
        }

        mainCard.append(qrCol, fieldsCol);
        body.appendChild(mainCard);

        // 3. Entire Full Access Token (`clm_...`) in Numbered 4-Character Color-Coded Blocks
        const fullTokSec = document.createElement('div');
        fullTokSec.className = 'clm-tx-section';
        const fullHead = document.createElement('div');
        fullHead.className = 'clm-tx-head';
        const fullLbl = document.createElement('span');
        fullLbl.className = 'clm-tx-title';
        fullLbl.textContent = syncSnap.accessToken
          ? `Full Access Token (${syncSnap.accessToken.length} chars — every character shown below)`
          : 'Full Access Token';
        const fullActs = document.createElement('div');
        fullActs.className = 'clm-set-controls';
        const toggleMaskBtn = document.createElement('button');
        toggleMaskBtn.type = 'button';
        toggleMaskBtn.className = 'clm-mini-btn';
        toggleMaskBtn.textContent = hideSyncCode ? '👁 Reveal All' : 'Hide';
        toggleMaskBtn.addEventListener('click', () => {
          hideSyncCode = !hideSyncCode;
          render();
        });
        fullActs.append(
          toggleMaskBtn,
          makeCopyButton('Copy Full Token', () => syncSnap.accessToken)
        );
        fullHead.append(fullLbl, fullActs);
        fullTokSec.appendChild(fullHead);

        if (hideSyncCode) {
          const maskedBox = document.createElement('div');
          maskedBox.className = 'clm-tx-url';
          maskedBox.textContent = '•••• •••• •••• •••• (Click "👁 Reveal All" to read every character)';
          fullTokSec.appendChild(maskedBox);
        } else {
          fullTokSec.appendChild(
            buildTranscriptionBlocks(syncSnap.accessToken, { large: false, showLegend: true })
          );
          const fpRow = document.createElement('div');
          fpRow.className = 'clm-tx-suburl-row';
          const fpLbl = document.createElement('span');
          fpLbl.className = 'clm-sync-field-sub';
          fpLbl.textContent = 'Full One-Tap Pairing URL:';
          fpRow.append(fpLbl, makeCopyButton('Copy Pair URL', () => activePairUrl));
          fullTokSec.append(fpRow, buildTranscribableUrlEl(activePairUrl, { large: false }));
        }
        body.appendChild(fullTokSec);

        // 4. Active CLI Session Deep-Link URL & Session ID / Resume Command
        const activeSess =
          typeof getActiveSessionInfo === 'function' ? getActiveSessionInfo() : null;
        if (activeSess && activeSess.id) {
          const sessCard = document.createElement('div');
          sessCard.className = 'clm-tx-section';

          const sessHead = document.createElement('div');
          sessHead.className = 'clm-tx-head';
          const sessTitle = document.createElement('span');
          sessTitle.className = 'clm-tx-title';
          sessTitle.textContent = `Active Session Sync — ${activeSess.title || activeSess.id}`;
          const deepLinkUrl = `${preferDirectIpQr ? syncSnap.ipUrl : syncSnap.baseUrl}/#session=${encodeURIComponent(
            activeSess.id
          )}`;
          sessHead.append(
            sessTitle,
            makeCopyButton('Copy Session URL', () => deepLinkUrl)
          );
          sessCard.appendChild(sessHead);

          if (activeSess.cwd) {
            const sessSub = document.createElement('div');
            sessSub.className = 'clm-set-desc';
            sessSub.textContent = `${activeSess.cliBrand || activeSess.fgCommand || 'shell'} · ${activeSess.cwd}`;
            sessCard.appendChild(sessSub);
          }

          sessCard.appendChild(buildTranscribableUrlEl(deepLinkUrl, { large: false }));

          if (activeSess.sessionId) {
            const sidRow = document.createElement('div');
            sidRow.className = 'clm-tx-suburl-row';
            const sidLbl = document.createElement('span');
            sidLbl.className = 'clm-sync-field-sub';
            sidLbl.textContent = 'CLI Conversation / Session ID:';
            sidRow.append(sidLbl, makeCopyButton('Copy Session ID', () => activeSess.sessionId));
            sessCard.append(sidRow, buildTranscribableUrlEl(activeSess.sessionId, { large: false }));
          }

          if (activeSess.resumeCommand) {
            const cmdRow = document.createElement('div');
            cmdRow.className = 'clm-tx-suburl-row';
            const cmdLbl = document.createElement('span');
            cmdLbl.className = 'clm-sync-field-sub';
            cmdLbl.textContent = 'CLI Terminal Launch / Resume Command:';
            cmdRow.append(cmdLbl, makeCopyButton('Copy Command', () => activeSess.resumeCommand));
            sessCard.append(cmdRow, buildTranscribableUrlEl(activeSess.resumeCommand, { large: false }));
          }

          body.appendChild(sessCard);
        }
      }

      sheet.appendChild(body);

      // Footer
      const foot = document.createElement('div');
      foot.className = 'clm-settings-foot';

      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'clm-reset-btn';
      resetBtn.textContent = '↺ Reset to Defaults';
      resetBtn.addEventListener('click', () => {
        const defaults = getDefaultSettings(platform);
        emitPatch(defaults);
      });

      const shortcutHint = document.createElement('span');
      shortcutHint.className = 'clm-foot-hint';
      shortcutHint.textContent =
        platform === 'desktop' ? 'Shortcut: Ctrl + ,  ·  Esc to close' : 'Tap Done or Esc to close';

      const doneBtn = document.createElement('button');
      doneBtn.type = 'button';
      doneBtn.className = 'clm-done-btn';
      doneBtn.textContent = 'Done';
      doneBtn.addEventListener('click', close);

      foot.append(resetBtn, shortcutHint, doneBtn);
      sheet.appendChild(foot);
    }

    overlay.addEventListener('mousedown', (e) => {
      if (e.target === overlay) close();
    });

    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key === ',') {
        e.preventDefault();
        if (isOpen()) close();
        else open();
        return;
      }
      if (e.key === 'Escape' && isOpen()) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    });

    return {
      open,
      close,
      isOpen,
      render,
      updateSyncInfo,
    };
  }

  return {
    COLOR_SCHEMES,
    ACCENT_OVERRIDES,
    COLORBLIND_PALETTES,
    FONT_PRESETS,
    getDefaultSettings,
    sanitizeSettings,
    computeResolvedAppearance,
    applySettingsToDocument,
    buildTranscriptionBlocks,
    buildTranscribableUrlEl,
    openLargeTranscribeOverlay,
    mountSettingsModal,
  };
});
