#!/usr/bin/env python3
"""
Persistent low-latency X11 focus + xdotool bridge for TermDeck.
Replicates live keystrokes, Backspace, navigation keys, and text into X11/winit
terminals while keeping TermDeck focused.
"""

import ctypes
import json
import select
import subprocess
import sys
import time

SAFE_X11_KEYS = frozenset({
    'Return',
    'BackSpace',
    'Escape',
    'Tab',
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
    'ctrl+u',
    'ctrl+w',
    'ctrl+d',
    'ctrl+z',
    'ctrl+l',
    'ctrl+r',
    'ctrl+e',
    'ctrl+a',
    'ctrl+k',
})


def _valid_xid(val):
    try:
        n = int(val or 0)
        return n if 0 < n <= 0xFFFFFFFF else 0
    except Exception:
        return 0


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
        self.x11.XRaiseWindow.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
        self.x11.XSync.argtypes = [ctypes.c_void_p, ctypes.c_int]

        err_handler_type = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p)
        self._err_cb = err_handler_type(lambda _d, _e: 0)
        self.x11.XSetErrorHandler(self._err_cb)

        self.dpy = self.x11.XOpenDisplay(None)
        if not self.dpy:
            raise RuntimeError('Failed to open X11 display')

    def process_batch(self, messages):
        if not messages:
            return

        # Coalesce consecutive 'text' ops for the same targetXid
        coalesced = []
        for msg in messages:
            if not isinstance(msg, dict):
                continue
            if (
                coalesced
                and msg.get('type') == 'text'
                and coalesced[-1].get('type') == 'text'
                and coalesced[-1].get('targetXid') == msg.get('targetXid')
            ):
                coalesced[-1]['text'] = str(coalesced[-1].get('text') or '') + str(
                    msg.get('text') or ''
                )
                if msg.get('returnXid'):
                    coalesced[-1]['returnXid'] = msg.get('returnXid')
            else:
                coalesced.append(dict(msg))

        current_target = 0
        final_return = 0
        keep_return_on_top = False

        for msg in coalesced:
            target = _valid_xid(msg.get('targetXid'))
            ret_xid = _valid_xid(msg.get('returnXid'))
            if ret_xid:
                final_return = ret_xid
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
                self.x11.XSetInputFocus(self.dpy, target, 1, 0)
                self.x11.XSync(self.dpy, 0)
                time.sleep(0.018)
                current_target = target

            if kind == 'text':
                txt = str(msg.get('text') or '').replace('\x00', '')[:16384]
                if txt:
                    subprocess.run(
                        ['xdotool', 'type', '--clearmodifiers', '--delay', '5', '--', txt],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                    )
            elif kind == 'key':
                key_name = str(msg.get('key') or '').strip()
                if key_name in SAFE_X11_KEYS:
                    subprocess.run(
                        ['xdotool', 'key', '--clearmodifiers', key_name],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                    )

        if current_target:
            time.sleep(0.025)
            if final_return and final_return != current_target:
                if keep_return_on_top:
                    self.x11.XRaiseWindow(self.dpy, final_return)
                self.x11.XSetInputFocus(self.dpy, final_return, 1, 0)
                self.x11.XSync(self.dpy, 0)


def main():
    bridge = X11LiveBridge()
    buf = ''
    fd = sys.stdin.fileno()

    while True:
        r, _, _ = select.select([fd], [], [])
        if not r:
            continue
        chunk = sys.stdin.buffer.read1(8192)
        if not chunk:
            break
        buf += chunk.decode('utf-8', errors='replace')

        # Coalesce rapid keystrokes arriving within 12ms
        if select.select([fd], [], [], 0.012)[0]:
            more = sys.stdin.buffer.read1(8192)
            if more:
                buf += more.decode('utf-8', errors='replace')

        lines = buf.split('\n')
        buf = lines.pop()
        batch = []
        for line in lines:
            line = line.strip()
            if not line or len(line) > 32768:
                continue
            try:
                batch.append(json.loads(line))
            except Exception:
                pass
        if batch:
            bridge.process_batch(batch)


if __name__ == '__main__':
    main()
