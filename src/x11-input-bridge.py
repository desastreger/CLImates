#!/usr/bin/env python3
"""
Persistent serialized X11 input & clipboard paste bridge for CLImates.
Delivers full prompts atomically via X11 clipboard paste + delayed Return
(so ANSI bracketed paste completes before Return submits in Antigravity,
Claude Code, Codex, and shells), and single-key choices via direct key events.
"""

import ctypes
import json
import select
import shutil
import subprocess
import sys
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
    'alt+m',
})

SAFE_SUBMIT_KEYS = frozenset({
    'Return',
    'alt+m',
})

HAS_XCLIP = bool(shutil.which('xclip'))
HAS_XSEL = bool(shutil.which('xsel'))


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


def _write_x11_image_clipboard(img_path):
    if not HAS_XCLIP or not img_path:
        return False
    ext = str(img_path).lower()
    mime = 'image/png'
    if ext.endswith('.jpg') or ext.endswith('.jpeg'):
        mime = 'image/jpeg'
    elif ext.endswith('.webp'):
        mime = 'image/webp'
    elif ext.endswith('.gif'):
        mime = 'image/gif'
    elif not ext.endswith('.png'):
        return False
    try:
        proc = subprocess.Popen(
            ['xclip', '-selection', 'clipboard', '-t', mime, '-i', str(img_path)],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        proc.wait(timeout=0.6)
        return proc.returncode == 0
    except Exception:
        return False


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

                if img_paths and HAS_XCLIP:
                    prev_before_img = _read_x11_clipboard()
                    for raw_ip in img_paths[:6]:
                        ip = str(raw_ip or '').strip()
                        if ip and _write_x11_image_clipboard(ip):
                            time.sleep(0.03)
                            subprocess.run(
                                ['xdotool', 'key', '--clearmodifiers', 'ctrl+v'],
                                stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL,
                            )
                            time.sleep(0.16)
                    if prev_before_img is not None and not txt:
                        _write_x11_clipboard(prev_before_img)

                if txt:
                    # Single-char quick menu choices (y, n, 1-9 when using Return) send real keystrokes
                    # so raw single-key TUI confirmation prompts work even if they ignore bracketed paste.
                    is_single_choice = (
                        len(txt) == 1
                        and txt.isalnum()
                        and txt.isascii()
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
                        prev_clip = _read_x11_clipboard()
                        pasted = False
                        if _write_x11_clipboard(txt.encode('utf-8')):
                            time.sleep(0.03)
                            if self.get_current_focus() != target:
                                self.focus_window(target)
                                time.sleep(0.025)
                            paste_key = _detect_paste_shortcut(target)
                            subprocess.run(
                                ['xdotool', 'key', '--clearmodifiers', paste_key],
                                stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL,
                            )
                            pasted = True
                            # Wait for terminal to finish X11 clipboard fetch & close bracketed paste (\x1b[201~)
                            time.sleep(0.18 if do_submit else 0.09)
                        else:
                            if self.get_current_focus() != target:
                                self.focus_window(target)
                                time.sleep(0.025)
                            subprocess.run(
                                ['xdotool', 'type', '--clearmodifiers', '--delay', '12', '--', txt],
                                stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL,
                            )
                            time.sleep(0.14 if do_submit else 0.03)

                        if do_submit:
                            # Re-verify target focus before sending submit_key so dockAlwaysOnTop /
                            # mouse movement during the 180ms paste window never steals Alt+M / Return.
                            if self.get_current_focus() != target:
                                self.focus_window(target)
                                time.sleep(0.025)
                            subprocess.run(
                                ['xdotool', 'key', '--clearmodifiers', submit_key],
                                stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL,
                            )

                        if pasted and prev_clip is not None:
                            time.sleep(0.16)
                            _write_x11_clipboard(prev_clip)

                elif do_submit:
                    subprocess.run(
                        ['xdotool', 'key', '--clearmodifiers', submit_key],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                    )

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
