#!/usr/bin/env node
/* ============================================================
 * 舒尔特方格 · 双人模式局域网服务器（纯 Node.js，零依赖）
 *
 * 用途：
 *   游戏双人模式里选「🏠 局域网服务器」时，用它来中转两台手机的
 *   消息（不需要联网，家里同一 Wi-Fi 即可玩）。
 *
 * 使用：
 *   1. 电脑安装 Node.js（https://nodejs.org 下载 LTS 版）
 *   2. 双击/命令行运行：  node 双人服务器.js
 *   3. 看窗口里显示的「双人连接地址」，例如 192.168.1.5:8787
 *   4. 手机浏览器打开  http://192.168.1.5:8787 也能直接访问游戏
 *   5. 游戏双人设置里：连接方式选「局域网服务器」，地址填 192.168.1.5:8787
 *
 * 注意：保持本窗口开着；Ctrl+C 关闭。
 * ============================================================ */
'use strict';

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = parseInt(process.argv[2] || process.env.PORT || '8787', 10);
const DIR = __dirname;
const rooms = new Map(); // 房间码 -> [客户端A, 客户端B]

/* ---------------- 极简 WebSocket 服务端实现 ---------------- */
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function sendFrame(socket, payload, opcode) {
  opcode = (opcode === undefined) ? 0x1 : opcode; // 默认文本帧
  const buf = Buffer.from(payload);
  const len = buf.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode; header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode; header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  socket.write(Buffer.concat([header, buf]));
}

function attachWS(socket, onMessage, onClose) {
  let buf = Buffer.alloc(0);
  socket.on('data', chunk => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      const b0 = buf[0], b1 = buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      const maskLen = masked ? 4 : 0;
      if (buf.length < off + maskLen + len) return;
      let payload = buf.slice(off + maskLen, off + maskLen + len);
      if (masked) {
        const mask = buf.slice(off, off + 4);
        payload = Buffer.from(payload.map((b, i) => b ^ mask[i & 3]));
      }
      buf = buf.slice(off + maskLen + len);
      if (opcode === 0x8) { try { socket.end(); } catch (e) {} onClose(); return; }
      else if (opcode === 0x9) { sendFrame(socket, payload, 0xA); } // ping -> pong
      else if (opcode === 0x1 || (opcode === 0x0 && fin)) {
        try { onMessage(payload.toString('utf8')); } catch (e) {}
      }
    }
  });
  // 注意：upgrade 来的 socket 收到 FIN 只触发 'end'，不会自动触发 'close'，
  // 所以三个事件都要监听，onClose 内部用标志位保证只处理一次
  socket.on('end', onClose);
  socket.on('close', onClose);
  socket.on('error', () => {});
}

/* ---------------- HTTP：顺便把游戏文件也发出去（手机直接访问即可） ---------------- */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.md': 'text/plain; charset=utf-8'
};

const server = http.createServer((req, res) => {
  let urlPath;
  try { urlPath = decodeURIComponent((req.url || '/').split('?')[0]); } catch (e) { urlPath = '/'; }
  const file = urlPath === '/' ? '舒尔特方格.html' : urlPath.replace(/^\/+/, '');
  const full = path.normalize(path.join(DIR, file));
  if (full !== DIR && !full.startsWith(DIR + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Forbidden');
  }
  fs.readFile(full, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 Not Found');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  });
});

/* ---------------- WebSocket 升级与房间逻辑 ---------------- */
server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
    'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n'
  );
  const client = { socket, room: null };
  let cleaned = false;
  const doClose = () => {
    if (cleaned) return;
    cleaned = true;
    if (client.room) {
      const list = rooms.get(client.room);
      if (list) {
        const i = list.indexOf(client);
        if (i >= 0) list.splice(i, 1);
        if (list.length === 0) rooms.delete(client.room);
        else list.forEach(c => sendFrame(c.socket, JSON.stringify({ type: 'peer-left' })));
      }
    }
    try { socket.destroy(); } catch (e) {}
  };
  attachWS(socket, msg => {
    let data;
    try { data = JSON.parse(msg); } catch (e) { return; }
    if (data.type === 'join') {
      const room = String(data.room || '').trim();
      if (!/^\d{4,8}$/.test(room)) { sendFrame(socket, JSON.stringify({ type: 'bad-room' })); return; }
      let list = rooms.get(room);
      if (!list) { list = []; rooms.set(room, list); }
      if (list.length >= 2) { sendFrame(socket, JSON.stringify({ type: 'room-full' })); return; }
      if (list.indexOf(client) >= 0) return;
      client.room = room;
      list.push(client);
      const player = list.length === 1 ? 'A' : 'B';
      sendFrame(socket, JSON.stringify({ type: 'joined', player }));
      if (list.length === 2) sendFrame(list[0].socket, JSON.stringify({ type: 'peer-joined' }));
    } else if (data.type === 'relay' && client.room) {
      const list = rooms.get(client.room);
      if (!list) return;
      const other = list.find(c => c !== client);
      if (other) sendFrame(other.socket, JSON.stringify({ type: 'relay', payload: data.payload }));
    } else if (data.type === 'ping') {
      // 心跳保活：防止云平台/路由把空闲连接掐掉（如 Render 免费版）
      sendFrame(socket, JSON.stringify({ type: 'pong' }));
    }
  }, doClose);
});

server.listen(PORT, () => {
  console.log('================================================');
  console.log('  舒尔特方格 · 双人模式局域网服务器');
  console.log('================================================');
  const ifaces = os.networkInterfaces();
  let printed = false;
  Object.keys(ifaces).forEach(name => {
    ifaces[name].forEach(iface => {
      if (iface.family === 'IPv4' && !iface.internal) {
        console.log('  电脑本机:   http://127.0.0.1:' + PORT);
        console.log('  手机访问:   http://' + iface.address + ':' + PORT);
        console.log('  双人连接地址: ' + iface.address + ':' + PORT);
        printed = true;
      }
    });
  });
  if (!printed) console.log('  未检测到局域网 IP，请检查网络连接');
  console.log('------------------------------------------------');
  console.log('  保持本窗口开启。手机连同一 Wi-Fi 即可对战。');
  console.log('  Ctrl+C 关闭服务器。');
});
