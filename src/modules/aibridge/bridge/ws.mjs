// Minimal WebSocket server side (RFC 6455) for the bridge: text frames, fragmentation, ping/pong, close.
// No dependency on purpose — the bridge is one small local process.
import { createHash } from "node:crypto";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_MESSAGE = 24 * 1024 * 1024; // a picture travels as one base64 text message

export const acceptKey = (key) => createHash("sha1").update(key + GUID).digest("base64");

/** Server → client frame (never masked). */
export function encodeFrame(opcode, payload = Buffer.alloc(0)) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), "utf8");
  const n = data.length;
  const head = n < 126 ? Buffer.from([0x80 | opcode, n]) : n < 65536 ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x80 | opcode, 127]), u64(n)]);
  return Buffer.concat([head, data]);
}
function u64(n) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n));
  return b;
}

/** First complete frame in `buf` → { fin, opcode, payload, size }, or null when more bytes are needed. */
export function decodeFrame(buf) {
  if (buf.length < 2) return null;
  const fin = (buf[0] & 0x80) !== 0;
  const opcode = buf[0] & 0x0f;
  const masked = (buf[1] & 0x80) !== 0;
  let len = buf[1] & 0x7f;
  let at = 2;
  if (len === 126) {
    if (buf.length < 4) return null;
    len = buf.readUInt16BE(2);
    at = 4;
  } else if (len === 127) {
    if (buf.length < 10) return null;
    const big = buf.readBigUInt64BE(2);
    if (big > BigInt(MAX_MESSAGE)) throw new Error("frame too large");
    len = Number(big);
    at = 10;
  }
  const maskAt = at;
  if (masked) at += 4;
  if (buf.length < at + len) return null;
  const payload = Buffer.from(buf.subarray(at, at + len));
  if (masked) for (let i = 0; i < len; i++) payload[i] ^= buf[maskAt + (i & 3)];
  return { fin, opcode, payload, size: at + len };
}

/**
 * Finish the upgrade on `socket` and return { send(text), close() }.
 * `onMessage(text)` gets every complete text message; `onClose()` runs once.
 */
export function acceptWebSocket(req, socket, { onMessage, onClose }) {
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptKey(req.headers["sec-websocket-key"])}\r\n\r\n`);
  socket.setNoDelay(true);
  let buf = Buffer.alloc(0);
  let parts = [];
  let size = 0;
  let closed = false;
  const end = () => {
    if (closed) return;
    closed = true;
    socket.destroy();
    onClose?.();
  };
  socket.on("data", (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    try {
      for (let f; (f = decodeFrame(buf)); ) {
        buf = buf.subarray(f.size);
        if (f.opcode === 0x8) return end();
        if (f.opcode === 0x9) socket.write(encodeFrame(0xa, f.payload));
        if (f.opcode > 0x2) continue; // pong / unknown control
        parts.push(f.payload);
        size += f.payload.length;
        if (size > MAX_MESSAGE) throw new Error("message too large");
        if (f.fin) {
          const text = Buffer.concat(parts).toString("utf8");
          parts = [];
          size = 0;
          onMessage?.(text);
        }
      }
    } catch {
      end();
    }
  });
  socket.on("close", end);
  socket.on("error", end);
  return {
    send: (text) => !closed && socket.write(encodeFrame(0x1, text)),
    close: () => {
      if (!closed) socket.write(encodeFrame(0x8));
      end();
    },
  };
}
