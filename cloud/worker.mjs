// Bug 煙火大會：線上掃碼版
//   /               大螢幕。第一次打開會自動得到自己的房間和主持人金鑰（存在瀏覽器裡）
//   /r/房間代碼      手機發射頁
//   /ws/房間代碼     即時連線，一個房間對應一個 Durable Object
import { DurableObject } from 'cloudflare:workers';
import screenPage from '../index.html';
import phonePage from '../phone.html';
import qr from '../qr.js';
import rules from '../rules.js';

const { COOLDOWN, MAX_PENDING, isDevice, MODES, clean, color, power } = rules;
const CODE = '([A-HJKMNP-Z2-9]{6})';           // 不含容易看錯的 I、L、O、0、1
const MAX_PHONES = 1500;                       // 每個房間最多幾支手機
const MAX_HOSTS = 12;                          // 大螢幕另外留位置，手機再多也擠不掉主持人
const BEAT = 50000;                            // 伺服器多久送一次心跳。手機不用回，才不會耗掉每天的免費用量
const IP_LIMIT = [1000, 10000];                // 同一個 IP 在 10 秒內最多幾發；同一個 Wi-Fi 的人會共用 IP，不能太小
const GRACE = 6000;                            // 大螢幕重新整理時，手機先不顯示斷線
const STALE = 10 * 60000;                      // 大螢幕離開這麼久，就丟掉還沒升空的
const KEEP = 30 * 86400000;                    // 房間閒置這麼久，就全部刪除

const HEAD = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' };
const json = (code, body) => new Response(JSON.stringify(body), { status: code, headers: { ...HEAD, 'Content-Type': 'application/json; charset=utf-8' } });
function page(body, url) {
  const ws = (url.protocol === 'https:' ? 'wss://' : 'ws://') + url.host;
  return new Response(body, { headers: { ...HEAD, 'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ${ws}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` } });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const at = p => url.pathname.match(new RegExp(`^${p}$`, 'i'));
    if (req.method !== 'GET') return json(405, { error: 'method' });
    if (url.pathname === '/') return page(screenPage.replace('<body>', '<body data-live="cloud">'), url);
    if (url.pathname === '/favicon.ico') return new Response(null, { status: 204, headers: HEAD });
    let m;
    if (at(`/r/${CODE}`)) return page(phonePage, url);
    if ((m = at(`/r/${CODE}/qr\\.svg`)))
      return new Response(qr.svg(`${url.origin}/r/${m[1].toUpperCase()}`), { headers: { ...HEAD, 'Content-Type': 'image/svg+xml' } });
    if ((m = at(`/ws/${CODE}`))) {
      if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json(426, { error: 'websocket' });
      const from = req.headers.get('Origin');
      if (from && from !== url.origin) return json(403, { error: 'origin' });
      return env.ROOMS.getByName(m[1].toUpperCase()).fetch(req);
    }
    return json(404, { error: 'not found' });
  }
};

const digest = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
const say = (ws, data) => { try { ws.send(JSON.stringify(data)); } catch { /* 已斷線 */ } };

// 沒有訊息時房間會休眠、記憶體會清空，所以重要的狀態都存在資料庫或連線附件裡，記憶體只當快取
export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.ips = new Map(); this.talk = new WeakMap(); this.last = 0; this.aheadAt = 0; this.infoTimer = 0;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.load();
  }
  load() {
    this.meta = { key: '', open: true, mode: 'idle', gone: 0 }; this.queue = new Map(); this.byDevice = new Map(); this.devices = new Map();
    if (!this.rows("SELECT 1 FROM sqlite_master WHERE type='table' AND name='meta'").length) return;
    for (const { k, v } of this.rows('SELECT k, v FROM meta')) this.meta[k] = JSON.parse(v);
    for (const p of this.rows('SELECT n, device, text, color, power FROM shots ORDER BY n')) this.keep(p);
  }
  rows(q, ...a) { return this.sql.exec(q, ...a).toArray(); }
  set(k, v) { if (this.meta[k] === v) return; this.meta[k] = v; this.sql.exec('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', k, JSON.stringify(v)); }
  create(key) {
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS shots (n INTEGER PRIMARY KEY, device TEXT, text TEXT, color INTEGER, power REAL)');
    this.set('key', key);
  }
  keep(p) { this.queue.set(p.n, p); this.byDevice.set(p.device, p.n); this.last = Math.max(this.last, p.n); }
  dropShots(old) {   // 丟掉太舊、不會再升空的
    for (const p of [...this.queue.values()]) if (p.n < old) { this.queue.delete(p.n); this.byDevice.delete(p.device); }
    this.sql.exec('DELETE FROM shots WHERE n < ?', old);   // 編號就是發射時間
  }
  device(id) {   // 只放記憶體：冷卻才 1.5 秒，休眠後忘掉也沒關係
    return this.devices.get(id) || { launched: 0, ready: 0 };
  }
  ahead(n) { let k = 0; for (const m of this.queue.keys()) if (m < n) k++; else break; return k; }

  /* ---------- 連線 ---------- */
  async fetch(req) {
    const q = new URL(req.url).searchParams, host = q.get('role') === 'host', id = q.get('d') || '', now = Date.now();
    if (!host && !isDevice(id)) return json(400, { error: 'device' });
    if (host) {   // 還沒出示金鑰就佔著位置的，滿了就請它離開
      const list = this.ctx.getWebSockets('host');
      if (list.length >= MAX_HOSTS) { const idle = list.find(ws => ws.deserializeAttachment()?.role === 'new') || list[0]; idle.close(1013, 'busy'); }
    } else if (this.ctx.getWebSockets('phone').length >= MAX_PHONES) return json(503, { error: 'full' });
    const { 0: client, 1: server } = new WebSocketPair(), ip = req.headers.get('CF-Connecting-IP') || '';
    this.ctx.acceptWebSocket(server, host ? ['host'] : ['phone', 'd:' + id]);
    server.serializeAttachment({ role: host ? 'new' : 'phone', device: id, ip, at: now });
    if (!host) { this.tell(server, id); this.infoSoon(); const at = await this.ctx.storage.getAlarm(); if (this.meta.key && (!at || at > now + BEAT)) await this.ctx.storage.setAlarm(now + BEAT); }
    return new Response(null, { status: 101, webSocket: client });
  }
  hosts(except) { return this.ctx.getWebSockets('host').map(ws => [ws, ws.deserializeAttachment()]).filter(([ws, a]) => ws !== except && ws.readyState === 1 && a?.role === 'host'); }
  screenReady() { const hosts = this.hosts(); return hosts.some(([, a]) => !a.hidden) || (!hosts.length && this.meta.gone > 0 && Date.now() - this.meta.gone < GRACE); }

  async webSocketMessage(ws, raw) {
    const a = ws.deserializeAttachment() || {};
    if (typeof raw !== 'string' || raw.length > (a.role === 'host' ? 8192 : 1024)) return ws.close(1008, 'bad');
    if (a.role !== 'host') {   // 手機正常使用不會送這麼快
      const now = Date.now(), t = this.talk.get(ws);
      if (!t || now - t.at > 10000) this.talk.set(ws, { at: now, n: 1 }); else if (++t.n > 15) return ws.close(1008, 'slow down');
    }
    let m; try { m = JSON.parse(raw); } catch { return ws.close(1008, 'bad'); }
    if (!m || typeof m !== 'object') return ws.close(1008, 'bad');
    if (a.role === 'phone' && m.t === 'fire') return this.fire(ws, a, m);
    if (a.role === 'new') return m.t === 'host' ? this.joinHost(ws, a, m) : ws.close(1008, 'bad');
    if (a.role === 'host') {
      if (m.t === 'launched') return this.launched(m.shots);
      if (m.t === 'state') return this.state(ws, a, m);
      if (m.t === 'end') return this.end();
    }
  }
  async joinHost(ws, a, m) {
    if (typeof m.key !== 'string' || !/^[a-z0-9]{24,64}$/.test(m.key)) return ws.close(1008, 'bad');
    const key = await digest(m.key);
    if (!this.meta.key) this.create(key);
    else if (this.meta.key !== key) { say(ws, { t: 'denied' }); return ws.close(4003, 'denied'); }
    ws.serializeAttachment({ ...a, role: 'host' });
    this.set('gone', 0); await this.ctx.storage.setAlarm(Date.now() + (this.ctx.getWebSockets('phone').length ? BEAT : KEEP));
    this.dropShots(Date.now() - STALE);
    say(ws, this.info());
    for (const p of this.queue.values()) say(ws, this.shot(p));   // 重新整理後補發還沒升空的
    this.tellAll();
  }
  async webSocketClose(ws, code) {
    try { ws.close(code >= 3000 || code === 1000 ? code : 1000); } catch { /* 已關閉 */ }
    await this.left(ws);
  }
  async webSocketError(ws) { await this.left(ws); }
  async left(ws) {
    const role = ws.deserializeAttachment()?.role;
    if (!this.meta.key) return;
    if (role === 'phone') this.infoSoon();
    else if (role === 'host') {
      if (!this.hosts(ws).length) { this.set('gone', Date.now()); await this.ctx.storage.setAlarm(Date.now() + GRACE + 100); }
      else this.tellAll();
    }
  }
  async alarm() {
    if (!this.meta.key) return;
    const now = Date.now(), phones = this.ctx.getWebSockets('phone');
    if (this.hosts().length) {
      for (const ws of phones) try { ws.send('hb'); } catch { /* 已斷線 */ }
      return this.ctx.storage.setAlarm(now + (phones.length ? BEAT : KEEP));
    }
    if (!this.meta.gone) this.set('gone', now);
    const away = now - this.meta.gone;
    if (away >= KEEP) return this.end();
    if (away >= STALE) this.dropShots(now + 1e6);
    this.tellAll();
    await this.ctx.storage.setAlarm(away < STALE ? (phones.length ? now + BEAT : this.meta.gone + STALE) : this.meta.gone + KEEP);
  }
  async end() {   // 刪除整個房間
    await this.ctx.storage.deleteAlarm(); await this.ctx.storage.deleteAll();
    this.load(); this.tellAll();
    for (const [ws] of this.hosts()) ws.close(4000, 'ended');
  }

  /* ---------- 通知 ---------- */
  info() {
    const ids = new Set(); for (const ws of this.ctx.getWebSockets('phone')) if (ws.readyState === 1) ids.add(ws.deserializeAttachment()?.device);
    return { t: 'info', online: ids.size, open: this.meta.open };
  }
  infoSoon() { this.infoTimer ||= setTimeout(() => { this.infoTimer = 0; this.tellHosts(this.info()); }, 400); }   // 幾百人同時加入時，合併成幾則通知
  tellHosts(data) { for (const [ws] of this.hosts()) say(ws, data); }
  shot(p) { return { t: 'shot', n: p.n, text: p.text, color: p.color, power: p.power }; }
  status(id, ahead) {
    const n = this.byDevice.get(id) || 0;
    return { t: 'status', missing: !this.meta.key, open: this.meta.open, mode: this.meta.mode, screen: !!this.meta.key && this.screenReady(), waiting: n, ahead: n ? ahead ?? this.ahead(n) : 0, launched: this.device(id).launched };
  }
  tell(ws, id) { say(ws, this.status(id)); }
  tellAll() {
    const base = { t: 'status', missing: !this.meta.key, open: this.meta.open, mode: this.meta.mode, screen: !!this.meta.key && this.screenReady() }, order = new Map([...this.queue.keys()].map((n, i) => [n, i]));
    for (const ws of this.ctx.getWebSockets('phone')) { const id = ws.deserializeAttachment()?.device, n = this.byDevice.get(id) || 0; say(ws, { ...base, waiting: n, ahead: order.get(n) || 0, launched: this.device(id).launched }); }
  }
  state(ws, a, m) {
    if (typeof m.hidden === 'boolean') ws.serializeAttachment({ ...a, hidden: m.hidden });   // 大螢幕切到背景時不能發射
    if (typeof m.open === 'boolean') this.set('open', m.open);
    if (MODES.includes(m.mode)) this.set('mode', m.mode);
    this.tellAll();
  }

  /* ---------- 發射 ---------- */
  fire(ws, a, m) {
    const id = Number.isInteger(m.id) ? m.id : 0, no = (error, more) => say(ws, { t: 'fired', id, error, ...more });
    const text = clean(m.text), now = Date.now();
    if (!text) return no('empty');
    if (!this.meta.key || !this.screenReady()) return no('noscreen');
    if (!this.meta.open) return no('closed');
    const mine = this.byDevice.get(a.device);
    if (mine) return no('waiting', { shot: mine, ahead: this.ahead(mine) });
    const { ready } = this.device(a.device);
    if (now < ready) return no('cooldown', { wait: ready - now });
    if (this.queue.size >= MAX_PENDING) return no('full');
    if (a.ip) {
      const list = (this.ips.get(a.ip) || []).filter(t => now - t < IP_LIMIT[1]);
      if (list.length >= IP_LIMIT[0]) return no('cooldown', { wait: IP_LIMIT[1] - (now - list[0]) });
      if (this.ips.size > 2000) this.ips.clear();
      list.push(now); this.ips.set(a.ip, list);
    }
    const shot = { n: Math.max(now, this.last + 1), device: a.device, text, color: color(m.color), power: power(m.power) }, ahead = this.queue.size;
    this.keep(shot);
    this.sql.exec('INSERT INTO shots (n, device, text, color, power) VALUES (?, ?, ?, ?, ?)', shot.n, a.device, shot.text, shot.color, shot.power);
    say(ws, { t: 'fired', id, shot: shot.n, ahead });
    this.tellHosts(this.shot(shot));
  }
  launched(shots) {
    if (!Array.isArray(shots)) return;
    const now = Date.now(), ready = now + COOLDOWN, done = new Set();
    for (const n of shots.slice(0, 300)) {
      const p = this.queue.get(n); if (!p) continue;
      this.queue.delete(n); this.byDevice.delete(p.device); if (this.devices.size > 5000) this.devices.clear(); this.devices.set(p.device, { launched: n, ready }); done.add(p.device);
      this.sql.exec('DELETE FROM shots WHERE n = ?', n);
    }
    for (const id of done) for (const ws of this.ctx.getWebSockets('d:' + id)) this.tell(ws, id);
    if (done.size && now - this.aheadAt > 1000) {   // 還在排隊的人，最多每秒更新一次順位
      this.aheadAt = now; let i = 0;
      for (const p of this.queue.values()) { for (const ws of this.ctx.getWebSockets('d:' + p.device)) say(ws, this.status(p.device, i)); i++; }
    }
  }
}
