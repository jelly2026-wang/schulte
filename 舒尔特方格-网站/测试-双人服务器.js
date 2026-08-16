/* 局域网服务器自测脚本：模拟两台手机连接、配对、转发消息
 * 运行: node _test-server.js   （需先启动 双人服务器.js）
 */
'use strict';
const net = require('net');
const crypto = require('crypto');

function wsClient(port, host, tag) {
  const sock = net.connect(port, host);
  const key = crypto.randomBytes(16).toString('base64');
  let buf = Buffer.alloc(0);
  let opened = false;
  const cbs = {};
  const L = (msg) => console.log('[' + tag + '] ' + msg);
  sock.on('connect', () => {
    L('TCP 已连接');
    sock.write(
      'GET / HTTP/1.1\r\n' +
      'Host: ' + host + ':' + port + '\r\n' +
      'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
      'Sec-WebSocket-Key: ' + key + '\r\nSec-WebSocket-Version: 13\r\n\r\n'
    );
  });
  sock.on('data', chunk => {
    buf = Buffer.concat([buf, chunk]);
    if (!opened) {
      const idx = buf.indexOf('\r\n\r\n');
      if (idx < 0) return;
      const head = buf.slice(0, idx).toString();
      if (!/101/.test(head)) { L('❌ 握手失败:\n' + head); sock.destroy(); return; }
      L('✅ 握手成功');
      buf = buf.slice(idx + 4);
      opened = true;
      cbs.onopen && cbs.onopen();
    }
    while (buf.length >= 2) {
      const b0 = buf[0], b1 = buf[1];
      const opcode = b0 & 0x0f;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (buf.length < off + len) return;
      const payload = buf.slice(off, off + len).toString('utf8');
      buf = buf.slice(off + len);
      if (opcode === 0x1) { L('📨 收到消息: ' + payload); cbs.onmessage && cbs.onmessage(payload); }
    }
  });
  sock.on('close', () => cbs.onclose && cbs.onclose());
  sock.on('error', () => {});
  return {
    send(obj) {
      const payload = Buffer.from(JSON.stringify(obj));
      let header;
      if (payload.length < 126) header = Buffer.from([0x81, 0x80 | payload.length]);
      else { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 0x80 | 126; header.writeUInt16BE(payload.length, 2); }
      const mask = crypto.randomBytes(4);
      const masked = Buffer.from(payload.map((b, i) => b ^ mask[i & 3]));
      sock.write(Buffer.concat([header, mask, masked]));
    },
    onopen(cb) { cbs.onopen = cb; },
    onmessage(cb) { cbs.onmessage = cb; },
    onclose(cb) { cbs.onclose = cb; },
    close() { sock.end(); }
  };
}

const PORT = process.argv[2] || 8787;
const HOST = '127.0.0.1';
let pass = 0, fail = 0;
function ok(name, cond) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name); }
}

function testStatic() {
  return new Promise((resolve) => {
    const http = require('http');
    http.get('http://' + HOST + ':' + PORT + '/', res => {
      let body = '';
      res.on('data', d => body += d);
      res.on('end', () => {
        ok('HTTP 根路径返回游戏页面(200)', res.statusCode === 200 && body.indexOf('舒尔特方格') >= 0);
        resolve();
      });
    }).on('error', () => { ok('HTTP 根路径返回游戏页面(200)', false); resolve(); });
  });
}

function main() {
  return new Promise((resolve) => {
    const c1 = wsClient(PORT, HOST, 'A端');
    const c2 = wsClient(PORT, HOST, 'B端');
    let c1Joined = null, c2Joined = null, c1PeerJoined = false, relayOk = false, c2PeerLeft = false;
    const room = '123456';

    c1.onmessage(msg => {
      const m = JSON.parse(msg);
      if (m.type === 'joined') c1Joined = m.player;
      if (m.type === 'peer-joined') c1PeerJoined = true;
      if (m.type === 'relay') relayOk = (m.payload && m.payload.hello === 'from-B');
    });
    c2.onmessage(msg => {
      const m = JSON.parse(msg);
      if (m.type === 'joined') c2Joined = m.player;
      if (m.type === 'peer-left') c2PeerLeft = true;
      if (m.type === 'relay') relayOk = relayOk || (m.payload && m.payload.hello === 'from-A');
    });

    setTimeout(() => { c1.send({ type: 'join', room }); }, 300);
    setTimeout(() => { c2.send({ type: 'join', room }); }, 600);
    setTimeout(() => {
      c2.send({ type: 'relay', payload: { hello: 'from-B' } });
      setTimeout(() => { c1.send({ type: 'relay', payload: { hello: 'from-A' } }); }, 200);
    }, 900);
    setTimeout(() => { c1.close(); }, 1400);
    setTimeout(() => {
      ok('A 加入房间得到角色 A', c1Joined === 'A');
      ok('B 加入房间得到角色 B', c2Joined === 'B');
      ok('A 收到 peer-joined 通知', c1PeerJoined);
      ok('B→A 消息转发成功', relayOk);
      ok('A 断开后 B 收到 peer-left', c2PeerLeft);
      c2.close();
      resolve();
    }, 2000);
  });
}

(async () => {
  console.log('== 静态文件测试 ==');
  await testStatic();
  console.log('== 房间/转发测试 ==');
  await main();
  console.log('========================================');
  console.log('结果: ' + pass + ' 通过, ' + fail + ' 失败');
  process.exit(fail > 0 ? 1 : 0);
})();
