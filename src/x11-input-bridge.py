#!/usr/bin/env python3
"""
Persistent serialized X11 input & clipboard paste bridge for CLImates.
Delivers full prompts atomically via X11 clipboard paste + delayed Return
(so ANSI bracketed paste completes before Return submits in Antigravity,
Claude Code, Codex, and shells), and single-key choices via direct key events.
"""

import ctypes
import json
import os
import select
import shutil
import subprocess
import sys
import tempfile
import time

SAFE_X11_KEYS = frozenset({
    'Return',
    'BackSpace',
    'Escape',
    'Tab',
    'shift+Tab',
    'ISO_Left_Tab',
    'Up',
    'Down',
    'Left',
    'Right',
    'Home',
    'End',
    'Prior',
    'Next',
    'Delete',
    'space',
    'ctrl+c',
    'ctrl+shift+v',
    'shift+Insert',
    'ctrl+u',
    'ctrl+w',
    'ctrl+d',
    'ctrl+z',
    'ctrl+l',
    'ctrl+r',
    'ctrl+e',
    'ctrl+a',
    'ctrl+k',
    'ctrl+v',
    'ctrl+j',
    'alt+m',
})

SAFE_SUBMIT_KEYS = frozenset({
    'Return',
    'alt+m',
})

HAS_XCLIP = bool(shutil.which('xclip'))
HAS_XSEL = bool(shutil.which('xsel'))
CONVERT_BIN = shutil.which('convert') or ''


def _valid_xid(val):
    try:
        n = int(val or 0)
        return n if 0 < n <= 0xFFFFFFFF else 0
    except Exception:
        return 0


def _read_x11_clipboard():
    try:
        if HAS_XCLIP:
            res = subprocess.run(
                ['xclip', '-selection', 'clipboard', '-o'],
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                timeout=0.35,
            )
            if res.returncode == 0:
                return res.stdout
        elif HAS_XSEL:
            res = subprocess.run(
                ['xsel', '--clipboard', '--output'],
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                timeout=0.35,
            )
            if res.returncode == 0:
                return res.stdout
    except Exception:
        pass
    return None


def _write_x11_clipboard(raw_bytes):
    if raw_bytes is None:
        return False
    try:
        if HAS_XCLIP:
            # IMPORTANT: stdout/stderr must be DEVNULL because xclip forks a background
            # selection-owner child that inherits stdout/stderr descriptors.
            proc = subprocess.Popen(
                ['xclip', '-selection', 'clipboard', '-i'],
                stdin=subprocess.PIPE,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            proc.communicate(input=raw_bytes, timeout=0.5)
            return proc.returncode == 0
        if HAS_XSEL:
            proc = subprocess.Popen(
                ['xsel', '--clipboard', '--input'],
                stdin=subprocess.PIPE,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            proc.communicate(input=raw_bytes, timeout=0.5)
            return proc.returncode == 0
    except Exception:
        pass
    return False


def _sniff_image_magic(img_path):
    try:
        with open(img_path, 'rb') as f:
            head = f.read(16)
    except Exception:
        return ''
    if head.startswith(b'\x89PNG\r\n\x1a\n'):
        return 'image/png'
    if head.startswith(b'\xff\xd8\xff'):
        return 'image/jpeg'
    if len(head) >= 12 and head[:4] == b'RIFF' and head[8:12] == b'WEBP':
        return 'image/webp'
    if head.startswith((b'GIF87a', b'GIF89a')):
        return 'image/gif'
    if head.startswith(b'BM'):
        return 'image/bmp'
    return ''


def _detect_image_mime(img_path):
    if not img_path or not os.path.isfile(str(img_path)):
        return ''
    magic_mime = _sniff_image_magic(str(img_path))
    if magic_mime:
        return magic_mime
    ext = str(img_path).lower()
    if ext.endswith('.png'):
        return 'image/png'
    if ext.endswith('.jpg') or ext.endswith('.jpeg'):
        return 'image/jpeg'
    if ext.endswith('.webp'):
        return 'image/webp'
    if ext.endswith('.gif'):
        return 'image/gif'
    if ext.endswith('.bmp'):
        return 'image/bmp'
    return ''


def _prepare_clipboard_image(img_path):
    """
    Antigravity, Claude Code (`xclip -t image/png -o`), and Codex all expect `image/png`
    on the X11 clipboard when `Ctrl+V` is pressed. If `img_path` is already genuine PNG,
    use it directly; otherwise transcode frame 0 to a temporary PNG via ImageMagick `convert`
    when available, falling back to its native MIME type.
    """
    mime = _detect_image_mime(img_path)
    if not mime:
        return ('', '', '')
    if mime == 'image/png':
        return (str(img_path), 'image/png', '')
    if CONVERT_BIN:
        fd, tmp_png = tempfile.mkstemp(prefix='climates_xclip_', suffix='.png')
        os.close(fd)
        try:
            os.chmod(tmp_png, 0o600)
            res = subprocess.run(
                [CONVERT_BIN, f'{img_path}[0]', f'png:{tmp_png}'],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=3.0,
            )
            if res.returncode == 0 and os.path.isfile(tmp_png) and os.path.getsize(tmp_png) > 0:
                return (tmp_png, 'image/png', tmp_png)
        except Exception:
            pass
        try:
            os.unlink(tmp_png)
        except Exception:
            pass
    if mime == 'image/bmp':
        return ('', '', '')
    return (str(img_path), mime, '')


def _detect_paste_shortcut(xid):
    try:
        res = subprocess.run(
            ['xprop', '-id', str(xid), 'WM_CLASS'],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=0.25,
        )
        cls_lower = res.stdout.decode('utf-8', errors='ignore').lower()
        if '"xterm"' in cls_lower or 'urxvt' in cls_lower:
            return 'shift+Insert'
    except Exception:
        pass
    return 'ctrl+shift+v'


class X11LiveBridge:
    def __init__(self):
        self.x11 = ctypes.cdll.LoadLibrary('libX11.so.6')
        self.x11.XOpenDisplay.argtypes = [ctypes.c_char_p]
        self.x11.XOpenDisplay.restype = ctypes.c_void_p
        self.x11.XSetInputFocus.argtypes = [
            ctypes.c_void_p,
            ctypes.c_ulong,
            ctypes.c_int,
            ctypes.c_ulong,
        ]
        self.x11.XGetInputFocus.argtypes = [
            ctypes.c_void_p,
            ctypes.POINTER(ctypes.c_ulong),
            ctypes.POINTER(ctypes.c_int),
        ]
        self.x11.XRaiseWindow.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
        self.x11.XSync.argtypes = [ctypes.c_void_p, ctypes.c_int]

        err_handler_type = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p)
        self._err_cb = err_handler_type(lambda _d, _e: 0)
        self.x11.XSetErrorHandler(self._err_cb)

        self.dpy = self.x11.XOpenDisplay(None)
        if not self.dpy:
            raise RuntimeError('Failed to open X11 display')

    def get_current_focus(self):
        win = ctypes.c_ulong(0)
        rev = ctypes.c_int(0)
        try:
            self.x11.XGetInputFocus(self.dpy, ctypes.byref(win), ctypes.byref(rev))
            return win.value if win.value > 1 else 0
        except Exception:
            return 0

    def focus_window(self, xid):
        self.x11.XSetInputFocus(self.dpy, xid, 1, 0)
        self.x11.XSync(self.dpy, 0)
        if self.get_current_focus() == xid:
            return False
        # Target window is minimized/unmapped (IsUnMapped -> XSetInputFocus BadMatch)
        # or on another workspace; activate via EWMH so the WM maps and focuses it.
        try:
            subprocess.run(
                ['xdotool', 'windowactivate', '--sync', str(xid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=0.9,
            )
        except Exception:
            pass
        self.x11.XSetInputFocus(self.dpy, xid, 1, 0)
        self.x11.XSync(self.dpy, 0)
        return True

    def _paste_image_with_handshake(self, target, img_path):
        """
        Place an image on the X11 clipboard as `image/png` (unlimited selection reads so clipboard
        managers, xrdp-chansrv, and multi-pass CLI readers never exhaust the selection) and trigger
        `ctrl+v` with byte-size-scaled ingestion settle time.
        """
        if not HAS_XCLIP:
            return False
        src_path, mime, tmp_cleanup = _prepare_clipboard_image(img_path)
        if not src_path or not mime:
            return False
        try:
            file_bytes = 0
            try:
                file_bytes = os.path.getsize(src_path)
            except Exception:
                file_bytes = 0
            proc = subprocess.Popen(
                ['xclip', '-selection', 'clipboard', '-t', mime, '-i', str(src_path)],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            proc.wait(timeout=1.2)
            if proc.returncode != 0:
                return False
            time.sleep(0.04)
            if self.get_current_focus() != target:
                self.focus_window(target)
                time.sleep(0.025)
            subprocess.run(
                ['xdotool', 'key', '--clearmodifiers', 'ctrl+v'],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            # Scale ingestion wait with image payload size (0.44s..1.04s) so Antigravity,
            # Claude Code, and Codex finish `xclip -t image/png -o` even under heavy CPU load.
            settle_sec = 0.44 + min(0.60, float(file_bytes) / 3500000.0)
            time.sleep(settle_sec)
            return True
        except Exception:
            return False
        finally:
            if tmp_cleanup:
                try:
                    os.unlink(tmp_cleanup)
                except Exception:
                    pass

    def _paste_single_line_with_handshake(self, target, line_str, paste_key, settle_sec=0.095):
        """
        Paste a single newline-free line (`\\n` and `\\r` stripped).
        Note: `xfce4-terminal` reads the clipboard TWICE on Ctrl+Shift+V (first to check
        `strchr(text, '\\n')`/`'\\r'` for unsafe-paste, second inside `vte_terminal_paste_clipboard`),
        and `xrdp-chansrv`/clipboard managers also sample the selection, so `xclip` must serve
        unlimited reads (no `-l 1`) while keeping the payload 100% newline-free so the
        "Warning: Potentially Unsafe Paste" ("Paste?") dialog never triggers!
        """
        clean_line = str(line_str or '').replace('\r', '').replace('\n', '')
        if not clean_line:
            return True

        if _write_x11_clipboard(clean_line.encode('utf-8')):
            time.sleep(0.03)
            if self.get_current_focus() != target:
                self.focus_window(target)
                time.sleep(0.025)
            subprocess.run(
                ['xdotool', 'key', '--clearmodifiers', paste_key],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            time.sleep(settle_sec)
            return True

        if self.get_current_focus() != target:
            self.focus_window(target)
            time.sleep(0.02)
        subprocess.run(
            ['xdotool', 'type', '--clearmodifiers', '--delay', '10', '--', clean_line],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        time.sleep(0.04)
        return False

    def process_batch(self, messages):
        if not messages:
            return

        initial_focus = self.get_current_focus()
        current_target = 0
        explicit_return = 0
        keep_return_on_top = False
        used_ewmh_activate = False

        for msg in messages:
            if not isinstance(msg, dict):
                continue

            target = _valid_xid(msg.get('targetXid'))
            ret_xid = _valid_xid(msg.get('returnXid'))
            if ret_xid:
                explicit_return = ret_xid
            if msg.get('keepReturnOnTop'):
                keep_return_on_top = True

            if not target:
                continue

            kind = msg.get('type')
            if kind == 'raise':
                self.x11.XRaiseWindow(self.dpy, target)
                self.x11.XSync(self.dpy, 0)
                continue

            if target != current_target:
                if self.focus_window(target):
                    used_ewmh_activate = True
                    time.sleep(0.055)
                else:
                    time.sleep(0.035)
                current_target = target

            if kind == 'submit_text' or kind == 'text':
                txt = str(msg.get('text') or '').replace('\x00', '')[:32768]
                do_submit = bool(msg.get('submit', False)) if kind == 'submit_text' else False
                raw_submit_key = str(msg.get('submitKey') or 'Return').strip()
                submit_key = raw_submit_key if raw_submit_key in SAFE_SUBMIT_KEYS else 'Return'
                img_paths = msg.get('imagePaths') if isinstance(msg.get('imagePaths'), list) else []
                lead_choice = str(msg.get('leadChoice') or '').strip()
                lead_keys = msg.get('leadKeys') if isinstance(msg.get('leadKeys'), list) else []

                if len(lead_choice) == 1 and lead_choice.isdigit() and lead_choice != '0':
                    subprocess.run(
                        ['xdotool', 'type', '--clearmodifiers', '--delay', '15', '--', lead_choice],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                    )
                    time.sleep(0.095)
                elif lead_keys:
                    for lk in lead_keys[:20]:
                        k_str = str(lk or '').strip()
                        if k_str in SAFE_X11_KEYS:
                            subprocess.run(
                                ['xdotool', 'key', '--clearmodifiers', k_str],
                                stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL,
                            )
                            time.sleep(0.035)
                    time.sleep(0.075)

                prev_clip = (
                    _read_x11_clipboard() if (img_paths or len(txt) > 1) else None
                )
                touched_clipboard = False

                if img_paths and HAS_XCLIP:
                    for raw_ip in img_paths[:6]:
                        ip = str(raw_ip or '').strip()
                        if ip and self._paste_image_with_handshake(target, ip):
                            touched_clipboard = True

                if txt:
                    # Single-char quick menu choices (y, n, 1-9 when using Return) send real keystrokes
                    # so raw single-key TUI confirmation prompts work even if they ignore bracketed paste.
                    is_single_choice = (
                        len(txt) == 1
                        and txt.isalnum()
                        and txt.isascii()
                        and not img_paths
                        and (txt.lower() in ('y', 'n') or submit_key == 'Return')
                    )
                    if is_single_choice:
                        choice_submit_key = 'Return' if txt.lower() in ('y', 'n') else submit_key
                        subprocess.run(
                            ['xdotool', 'type', '--clearmodifiers', '--delay', '15', '--', txt],
                            stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL,
                        )
                        if do_submit:
                            time.sleep(0.065)
                            subprocess.run(
                                ['xdotool', 'key', '--clearmodifiers', choice_submit_key],
                                stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL,
                            )
                    else:
                        paste_key = _detect_paste_shortcut(target)
                        norm_txt = txt.replace('\r\n', '\n').replace('\r', '\n')
                        lines = norm_txt.split('\n')
                        is_ai_cli = bool(msg.get('isAiCli', True)) or submit_key == 'alt+m'
                        newline_key = 'ctrl+j' if is_ai_cli else 'Return'

                        line_settle = 0.14 if (len(lines) == 1 and do_submit) else 0.085
                        for idx, line_str in enumerate(lines):
                            if line_str:
                                if self._paste_single_line_with_handshake(
                                    target, line_str, paste_key, settle_sec=line_settle
                                ):
                                    touched_clipboard = True
                            if idx < len(lines) - 1:
                                if self.get_current_focus() != target:
                                    self.focus_window(target)
                                    time.sleep(0.02)
                                subprocess.run(
                                    ['xdotool', 'key', '--clearmodifiers', newline_key],
                                    stdout=subprocess.DEVNULL,
                                    stderr=subprocess.DEVNULL,
                                )
                                time.sleep(0.03)

                        if do_submit:
                            time.sleep(0.075)
                            # Re-verify target focus before sending submit_key so dockAlwaysOnTop /
                            # mouse movement never steals Alt+M / Return.
                            if self.get_current_focus() != target:
                                self.focus_window(target)
                                time.sleep(0.025)
                            subprocess.run(
                                ['xdotool', 'key', '--clearmodifiers', submit_key],
                                stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL,
                            )

                elif do_submit:
                    if self.get_current_focus() != target:
                        self.focus_window(target)
                        time.sleep(0.025)
                    subprocess.run(
                        ['xdotool', 'key', '--clearmodifiers', submit_key],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                    )

                if touched_clipboard and prev_clip:
                    time.sleep(0.16 if img_paths and not txt else 0.07)
                    _write_x11_clipboard(prev_clip)

            elif kind == 'key':
                key_name = str(msg.get('key') or '').strip()
                try:
                    repeat_count = max(1, min(12, int(msg.get('repeatCount') or 1)))
                except Exception:
                    repeat_count = 1
                if key_name in SAFE_X11_KEYS:
                    for rep_i in range(repeat_count):
                        subprocess.run(
                            ['xdotool', 'key', '--clearmodifiers', key_name],
                            stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL,
                        )
                        if rep_i + 1 < repeat_count:
                            time.sleep(0.075)

        if current_target:
            time.sleep(0.055)
            restore_xid = explicit_return if explicit_return else initial_focus
            if restore_xid and restore_xid != current_target:
                if used_ewmh_activate and keep_return_on_top:
                    try:
                        subprocess.run(
                            ['xdotool', 'windowactivate', '--sync', str(restore_xid)],
                            stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL,
                            timeout=0.8,
                        )
                    except Exception:
                        pass
                else:
                    if keep_return_on_top:
                        self.x11.XRaiseWindow(self.dpy, restore_xid)
                    self.x11.XSetInputFocus(self.dpy, restore_xid, 1, 0)
                    self.x11.XSync(self.dpy, 0)


def main():
    bridge = X11LiveBridge()
    buf = ''
    fd = sys.stdin.fileno()

    while True:
        r, _, _ = select.select([fd], [], [])
        if not r:
            continue
        chunk = sys.stdin.buffer.read1(16384)
        if not chunk:
            break
        buf += chunk.decode('utf-8', errors='replace')

        if select.select([fd], [], [], 0.010)[0]:
            more = sys.stdin.buffer.read1(16384)
            if more:
                buf += more.decode('utf-8', errors='replace')

        lines = buf.split('\n')
        buf = lines.pop()
        batch = []
        for line in lines:
            line = line.strip()
            if not line or len(line) > 65536:
                continue
            try:
                batch.append(json.loads(line))
            except Exception:
                pass
        if batch:
            bridge.process_batch(batch)


if __name__ == '__main__':
    main()
