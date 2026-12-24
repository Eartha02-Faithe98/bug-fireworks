'use strict';
// Bug 煙火大會：現場伺服器（只用 Node.js 內建功能，不需要 npm install）
//   node server.js --open                 啟動並打開大螢幕
//   node server.js --port 8080            指定連接埠
//   node server.js --url https://...      手機改走這個公開網址（例如通道服務）
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const qr = require('./qr.js');

const arg = name => { const i = process.argv.indexOf('--' + name); return i < 0 ? undefined : process.argv[i + 1]; };
let port = Number(arg('port')) || 3000;
const publicUrl = (arg('url') || '').replace(/\/+$/, '');

const MAX_CHARS = 40;          // 每則字數
const COOLDOWN = 1500;         // 同一支手機升空後，隔多久才能再發（毫秒）
const MAX_PENDING = 150;       // 全場最多排隊幾發
const IP_LIMIT = [12, 10000];  // 同一個 IP 在 10 秒內最多幾發

const pending = new Map();     // 編號 -> {n, device, text, color, power}
const devices = new Map();     // 手機 -> {seen, waiting, launched, readyAt}
const ips = new Map();         // IP -> 最近發射的時間
const screens = new Set();
let shotNo = Date.now(), screenGone = 0, open = true, mode = 'idle';

/* ---------- 網址 ---------- */
const VIRTUAL = /vethernet|wsl|virtualbox|vmware|hyper-v|docker|tailscale|zerotier|vpn|tun|tap|bluetooth/i;
function urls() {
  if (publicUrl) return [publicUrl];
  const found = [];
  for (const [name, list] of Object.entries(os.networkInterfaces()))
    for (const a of list) if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
      found.push({ url: `http://${a.address}:${port}`, rank: (VIRTUAL.test(name) ? 2 : 0) + (/wi-?fi|wlan|無線/i.test(name) ? 0 : 1) });
  return found.sort((a, b) => a.rank - b.rank).map(f => f.url);
}

/* ---------- 小工具 ---------- */
const HEAD = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' };
function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { ...HEAD, 'Content-Type': type });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}
function readJson(req, done) {
  let size = 0; const chunks = [];
  req.on('data', c => { size += c.length; if (size <= 2048) chunks.push(c); });
  req.on('end', () => {
    if (size > 2048 || !/^application\/json/.test(req.headers['content-type'] || '')) return done(null);
    try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8')); done(v && typeof v === 'object' ? v : null); } catch { done(null); }
  });
}
// 大螢幕的功能只給這台電腦用；經由區網或通道進來的都不算
function isLocal(req) {
  const ip = req.socket.remoteAddress || '';
  return /^(::1|127\.|::ffff:127\.)/.test(ip) && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host || '')
    && !req.headers['x-forwarded-for'] && !req.headers['cf-connecting-ip'];
}
const seg = new Intl.Segmenter('zh-Hant', { granularity: 'grapheme' });
function clean(raw) {
  if (typeof raw !== 'string') return '';
  const t = raw.normalize('NFC').replace(/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069\u200b\ufeff]/gu, ' ')
    .replace(/(\p{M}{2})\p{M}+/gu, '$1').replace(/\s+/g, ' ').trim();
  return [...seg.segment(t)].slice(0, MAX_CHARS).map(s => s.segment).join('').trim();
}
const DEVICE = /^[a-z0-9]{12,40}$/;
function device(id) {
  let d = devices.get(id);
  if (!d) devices.set(id, d = { seen: 0, waiting: 0, launched: 0, readyAt: 0 });
  d.seen = Date.now(); return d;
}
const online = () => { const t = Date.now() - 12000; let n = 0; for (const d of devices.values()) if (d.seen > t) n++; return n; };
const screenReady = () => screens.size > 0 || Date.now() - screenGone < 6000;
const ahead = n => { let k = 0; for (const p of pending.keys()) if (p < n) k++; return k; };

/* ---------- 大螢幕 ---------- */
const push = (event, data) => { const s = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`; for (const r of screens) r.write(s); };
const info = () => ({ urls: urls(), online: online(), open });
const publicShot = p => ({ n: p.n, text: p.text, color: p.color, power: p.power });
setInterval(() => push('info', info()), 2000).unref();
setInterval(() => {
  const now = Date.now();
  for (const [k, d] of devices) if (now - d.seen > 600000 && !d.waiting) devices.delete(k);
  for (const [k, l] of ips) if (now - l[l.length - 1] > IP_LIMIT[1]) ips.delete(k);
}, 30000).unref();

/* ---------- 手機發射 ---------- */
function fire(req, res, body) {
  if (!body || !DEVICE.test(body.device || '')) return send(res, 400, { error: 'bad' });
  const text = clean(body.text), d = device(body.device), now = Date.now();
  if (!text) return send(res, 400, { error: 'empty' });
  if (!open) return send(res, 409, { error: 'closed' });
  if (!screenReady()) return send(res, 503, { error: 'noscreen' });
  if (d.waiting) return send(res, 409, { error: 'waiting', shot: d.waiting, ahead: ahead(d.waiting) });
  if (now < d.readyAt) return send(res, 429, { error: 'cooldown', wait: d.readyAt - now });
  if (pending.size >= MAX_PENDING) return send(res, 503, { error: 'full' });
  const ip = req.socket.remoteAddress || '';
  if (!/^(::1|127\.|::ffff:127\.)/.test(ip)) {   // 走通道時大家同一個來源，不能用 IP 限制
    const list = (ips.get(ip) || []).filter(t => now - t < IP_LIMIT[1]);
    if (list.length >= IP_LIMIT[0]) return send(res, 429, { error: 'cooldown', wait: IP_LIMIT[1] - (now - list[0]) });
    list.push(now); ips.set(ip, list);
  }
  const shot = { n: ++shotNo, device: body.device, text,
    color: Number.isInteger(body.color) ? Math.min(6, Math.max(0, body.color)) : 0,
    power: Number.isFinite(body.power) ? Math.min(1, Math.max(0, body.power)) : .5 };
  pending.set(shot.n, shot); d.waiting = shot.n; push('shot', publicShot(shot));
  send(res, 200, { shot: shot.n, ahead: pending.size - 1 });
}
function status(res, id) {
  if (!DEVICE.test(id || '')) return send(res, 400, { error: 'bad' });
  const d = device(id);
  send(res, 200, { open, mode, screen: screenReady(), waiting: d.waiting, ahead: d.waiting ? ahead(d.waiting) : 0, launched: d.launched });
}
function launched(n) {
  const p = pending.get(n); if (!p) return; pending.delete(n);
  const d = devices.get(p.device); if (d) { d.waiting = 0; d.launched = n; d.readyAt = Date.now() + COOLDOWN; }
}

/* ---------- 路由 ---------- */
const file = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
const server = http.createServer((req, res) => {
  let u; try { u = new URL(req.url, 'http://x'); } catch { return send(res, 400, { error: 'bad' }); }
  const at = req.method + ' ' + u.pathname;
  try {
    if (at === 'GET /') return send(res, 200, file('phone.html'), 'text/html; charset=utf-8');
    if (at === 'POST /fire') return readJson(req, b => fire(req, res, b));
    if (at === 'GET /status') return status(res, u.searchParams.get('device'));
    if (at === 'GET /favicon.ico') { res.writeHead(204, HEAD); return res.end(); }
    if (!isLocal(req)) return send(res, 404, { error: 'not found' });

    if (at === 'GET /screen') return send(res, 200, file('index.html').replace('<body>', '<body data-live>'), 'text/html; charset=utf-8');
    if (at === 'GET /qr.svg') return send(res, 200, qr.svg((u.searchParams.get('u') || '').slice(0, 200)), 'image/svg+xml');
    if (at === 'POST /screen/launched') return readJson(req, b => { if (Array.isArray(b?.shots)) b.shots.forEach(launched); send(res, 200, {}); });
    if (at === 'POST /screen/state') return readJson(req, b => {
      if (typeof b?.open === 'boolean') open = b.open;
      if (['idle', 'count', 'finale'].includes(b?.mode)) mode = b.mode;
      push('info', info()); send(res, 200, {});
    });
    if (at === 'GET /screen/events') {
      res.writeHead(200, { ...HEAD, 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive' });
      res.write('retry: 1000\n\n'); screens.add(res);
      res.write(`event: info\ndata: ${JSON.stringify(info())}\n\n`);
      for (const p of pending.values()) res.write(`event: shot\ndata: ${JSON.stringify(publicShot(p))}\n\n`);   // 重新整理後補發還沒升空的
      req.on('close', () => { screens.delete(res); screenGone = Date.now(); });
      return;
    }
    send(res, 404, { error: 'not found' });
  } catch (e) { console.error(e.message); if (!res.headersSent) send(res, 500, { error: 'server' }); }
});

let tries = 0;
server.on('error', e => {
  if (e.code === 'EADDRINUSE' && !arg('port') && tries++ < 10) { port++; server.listen(port); return; }
  console.error(e.code === 'EADDRINUSE' ? `連接埠 ${port} 已被使用，請換一個 --port` : e.message); process.exit(1);
});
server.on('listening', () => {
  const screen = `http://localhost:${port}/screen`, list = urls();
  console.log(`\n  Bug 煙火大會已啟動\n\n  大螢幕（這台電腦）：${screen}\n  手機：${list[0] || '找不到區域網路，請先連上 Wi-Fi'}`);
  if (list.length > 1) console.log(`  其他可用網址：${list.slice(1).join('、')}`);
  console.log('\n  活動期間請不要關閉這個視窗。按 Ctrl + C 結束。\n');
  if (process.argv.includes('--open')) {
    const [cmd, a] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', screen]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [screen]];
    spawn(cmd, a, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  }
});
server.listen(port);
