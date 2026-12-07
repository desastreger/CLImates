'use strict';

const crypto = require('crypto');
const { EventEmitter } = require('events');

const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const DEFAULT_MAX_PAYLOAD = 1024 * 1024; // 1 MiB

function encodeWsFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return payloadBuf.length > 0 ? Buffer.concat([header, payloadBuf]) : header;
}

class WsConnection extends EventEmitter {
  constructor(socket, { maxPayload = DEFAULT_MAX_PAYLOAD, meta = {} } = {}) {
    super();
    this.socket = socket;
    this.maxPayload = maxPayload;
    this.meta = meta;
    this.readyState = 1; // OPEN
    this.isAlive = true;

    this._buf = Buffer.alloc(0);
    this._fragments = [];
    this._fragOpcode = 0;
    this._fragBytes = 0;

    socket.setNoDelay(true);
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._markClosed(1006));
    socket.on('end', () => this._markClosed(1000));
    socket.on('error', (err) => {
      if (this.listenerCount('error') > 0) {
        this.emit('error', err);
      }
      this._markClosed(1006);
    });
  }

  sendText(str) {
    if (this.readyState !== 1) return false;
    const payload = Buffer.from(String(str), 'utf8');
    return this._writeRaw(encodeWsFrame(0x01, payload));
  }

  sendJson(obj) {
    return this.sendText(JSON.stringify(obj));
  }

  ping() {
    if (this.readyState !== 1) return false;
    return this._writeRaw(encodeWsFrame(0x09, Buffer.alloc(0)));
  }

  close(code = 1000, reason = '') {
    if (this.readyState !== 1) return;
    this.readyState = 2; // CLOSING
    const reasonBuf = reason ? Buffer.from(String(reason).slice(0, 120), 'utf8') : Buffer.alloc(0);
    const payload = Buffer.allocUnsafe(2 + reasonBuf.length);
    payload.writeUInt16BE(code, 0);
    if (reasonBuf.length > 0) reasonBuf.copy(payload, 2);
    this._writeRaw(encodeWsFrame(0x08, payload));
    setTimeout(() => {
      if (!this.socket.destroyed) this.socket.destroy();
    }, 350).unref?.();
    this._markClosed(code);
  }

  _writeRaw(frame) {
    try {
      if (this.socket.destroyed || !this.socket.writable) return false;
      this.socket.write(frame);
      return true;
    } catch {
      this._markClosed(1006);
      return false;
    }
  }

  _markClosed(code) {
    if (this.readyState === 3) return;
    this.readyState = 3; // CLOSED
    this._buf = Buffer.alloc(0);
    this._fragments = [];
    this.emit('close', code);
  }

  _protocolFail(code = 1002, reason = 'Protocol error') {
    this.close(code, reason);
    if (!this.socket.destroyed) this.socket.destroy();
  }

  _onData(chunk) {
    if (this.readyState !== 1) return;
    this._buf = this._buf.length === 0 ? chunk : Buffer.concat([this._buf, chunk]);

    while (this.readyState === 1 && this._buf.length >= 2) {
      const b0 = this._buf[0];
      const b1 = this._buf[1];

      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;

      if (rsv !== 0) {
        this._protocolFail(1002, 'RSV bits unsupported');
        return;
      }
      // RFC 6455: all client-to-server frames MUST be masked
      if (!masked) {
        this._protocolFail(1002, 'Client frames must be masked');
        return;
      }

      let offset = 2;
      if (payloadLen === 126) {
        if (this._buf.length < 4) return;
        payloadLen = this._buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this._buf.length < 10) return;
        const bigLen = this._buf.readBigUInt64BE(2);
        if (bigLen > BigInt(this.maxPayload)) {
          this._protocolFail(1009, 'Payload too large');
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > this.maxPayload) {
        this._protocolFail(1009, 'Payload too large');
        return;
      }

      // Control frames cannot be fragmented or > 125 bytes
      if (opcode >= 0x08 && (!fin || payloadLen > 125)) {
        this._protocolFail(1002, 'Invalid control frame');
        return;
      }

      const totalFrameLen = offset + 4 + payloadLen;
      if (this._buf.length < totalFrameLen) return;

      const maskKey = this._buf.subarray(offset, offset + 4);
      const payload = Buffer.allocUnsafe(payloadLen);
      const encStart = offset + 4;
      for (let i = 0; i < payloadLen; i++) {
        payload[i] = this._buf[encStart + i] ^ maskKey[i & 3];
      }

      this._buf =
        this._buf.length === totalFrameLen
          ? Buffer.alloc(0)
          : Buffer.from(this._buf.subarray(totalFrameLen));

      this.isAlive = true;

      if (opcode === 0x08) {
        // Close
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1000;
        this.close(code);
        return;
      }
      if (opcode === 0x09) {
        // Ping -> Pong with identical payload
        this._writeRaw(encodeWsFrame(0x0a, payload));
        continue;
      }
      if (opcode === 0x0a) {
        // Pong
        this.emit('pong');
        continue;
      }

      if (opcode === 0x00) {
        // Continuation frame
        if (!this._fragOpcode) {
          this._protocolFail(1002, 'Unexpected continuation');
          return;
        }
        this._fragBytes += payload.length;
        if (this._fragBytes > this.maxPayload) {
          this._protocolFail(1009, 'Fragmented message too large');
          return;
        }
        this._fragments.push(payload);
        if (fin) {
          const full = Buffer.concat(this._fragments, this._fragBytes);
          const msgOp = this._fragOpcode;
          this._fragments = [];
          this._fragOpcode = 0;
          this._fragBytes = 0;
          this._deliverMessage(msgOp, full);
        }
      } else if (opcode === 0x01 || opcode === 0x02) {
        if (this._fragOpcode) {
          this._protocolFail(1002, 'Interleaved data frame');
          return;
        }
        if (fin) {
          this._deliverMessage(opcode, payload);
        } else {
          this._fragOpcode = opcode;
          this._fragments = [payload];
          this._fragBytes = payload.length;
        }
      } else {
        this._protocolFail(1003, 'Unsupported opcode');
        return;
      }
    }
  }

  _deliverMessage(opcode, buf) {
    if (opcode === 0x01) {
      this.emit('message', buf.toString('utf8'), false);
    } else {
      this.emit('message', buf, true);
    }
  }
}

function acceptWebSocketUpgrade(req, socket, head, opts = {}) {
  socket.on('error', () => {});
  const key = req.headers['sec-websocket-key'];
  const version = req.headers['sec-websocket-version'];
  if (!key || typeof key !== 'string' || version !== '13') {
    socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return null;
  }

  const accept = crypto.createHash('sha1').update(key.trim() + WS_MAGIC).digest('base64');
  const responseHeaders = [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '\r\n',
  ];
  socket.write(responseHeaders.join('\r\n'));

  const conn = new WsConnection(socket, opts);
  if (head && head.length > 0) {
    conn._onData(head);
  }
  return conn;
}

module.exports = {
  WsConnection,
  acceptWebSocketUpgrade,
  encodeWsFrame,
};
