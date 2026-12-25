// 線上版的自動測試。先執行 npm run dev，再開另一個視窗執行 npm test
import { createRequire } from 'node:module';
const qr = createRequire(import.meta.url)('../qr.js');
const base = process.argv[2] || 'http://localhost:8787', wsBase = base.replace(/^http/, 'ws');
const pick = (n, set) => Array.from({ length: n }, () => set[Math.floor(Math.random() * set.length)]).join('');
const code = () => pick(6, 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'), id = (n = 32) => pick(n, 'abcdefghijklmnopqrstuvwxyz0123456789');
const sleep = ms => new Promise(r => setTimeout(r, ms));

class Peer {
  constructor(room, hello, query = '?role=host') { this.got = []; this.waits = []; this.closed = null;
    this.ws = new WebSocket(`${wsBase}/ws/${room}${query}`);
    this.ws.onopen = () => hello && this.send(hello);
    this.ws.onmessage = e => { const d = e.data === 'pong' ? { t: 'pong' } : JSON.parse(e.data); this.got.push(d); this.waits = this.waits.filter(w => !w(d)); };
    this.ws.onclose = e => { this.closed = e.code; };
    this.ws.onerror = () => {}; }
  send(d) { this.ws.send(typeof d === 'string' ? d : JSON.stringify(d)); }
  next(test, ms = 5000) { return new Promise((yes, no) => { const t = setTimeout(() => no(new Error('等不到訊息：' + test)), ms); this.waits.push(d => test(d) && (clearTimeout(t), yes(d), true)); }); }
  async until(test, ms = 5000) { return this.got.find(test) || this.next(test, ms); }
  async fire(text, more = {}) { const n = Math.floor(Math.random() * 1e9), p = this.next(d => d.t === 'fired' && d.id === n); this.send({ t: 'fire', id: n, text, color: 2, power: .7, ...more }); return p; }
  async end() { this.ws.close(); await sleep(150); }
}
const host = (room, key) => new Peer(room, { t: 'host', key }), phone = (room, device = id(16)) => Object.assign(new Peer(room, null, '?d=' + device), { device });
async function ready(room = code(), key = id()) { const h = host(room, key); await h.until(d => d.t === 'info'); return { room, key, h }; }

const tests = {
  async '網頁與路由'() {
    const get = async (p, o) => { const r = await fetch(base + p, o); return { s: r.status, b: await r.text(), h: r.headers }; };
    const home = await get('/'); is(home.s, 200); ok(home.b.includes('<body data-live="cloud">')); ok(home.h.get('content-security-policy').includes("frame-ancestors 'none'"));
    ok((await get('/r/ABC234')).b.includes('發射我的 Bug')); is((await get('/r/abc234')).s, 200);
    is((await get('/r/ABC234/qr.svg')).b, qr.svg(`${base}/r/ABC234`));
    for (const p of ['/r/ABC10I', '/r/ABC', '/server.js', '/wrangler.jsonc', '/cloud/worker.mjs', '/.git/config', '/screen']) is((await get(p)).s, 404, p);
    is((await get('/', { method: 'POST' })).s, 405); is((await get('/ws/ABC234')).s, 426);
  },
  async '發射、升空、冷卻'() {
    const { room, h } = await ready(), p = phone(room); is((await p.until(d => d.t === 'status')).screen, true);
    is((await h.until(d => d.t === 'info' && d.online === 1)).online, 1);
    const r = await p.fire('  週五\n下午  部署 '); ok(r.shot && !r.error); is(r.ahead, 0);
    const s = await h.until(d => d.t === 'shot'); is(s.text, '週五 下午 部署'); is(s.color, 2); is(s.device, undefined);
    is((await p.fire('再一發')).error, 'waiting');
    const up = p.next(d => d.t === 'status' && !d.waiting); h.send({ t: 'launched', shots: [s.n] }); is((await up).launched, s.n);
    is((await p.fire('太快')).error, 'cooldown'); await sleep(1600); ok((await p.fire('可以了')).shot);
    await p.end(); await h.until(d => d.t === 'info' && h.got.at(-1) === d && d.online === 0, 3000); await h.end();
  },
  async '大螢幕切到背景'() {
    const { room, h } = await ready(), p = phone(room); is((await p.until(d => d.t === 'status')).screen, true);
    let next = p.next(d => d.t === 'status'); h.send({ t: 'state', open: true, mode: 'idle', hidden: true }); is((await next).screen, false); is((await p.fire('看不到')).error, 'noscreen');
    next = p.next(d => d.t === 'status'); h.send({ t: 'state', open: true, mode: 'idle', hidden: false }); is((await next).screen, true); ok((await p.fire('回來了')).shot); await p.end(); await h.end();
  },
  async '手機不能控制大螢幕'() {
    const { room, h } = await ready(), a = phone(room), b = phone(room); await a.until(d => d.t === 'status'); await b.until(d => d.t === 'status');
    const { shot } = await a.fire('我的'); await h.until(d => d.t === 'shot');
    b.send({ t: 'launched', shots: [shot] }); b.send({ t: 'state', open: false, mode: 'finale' }); b.send({ t: 'end' }); b.send({ t: 'host', key: id() });
    await sleep(400); is((await a.fire('x')).error, 'waiting'); ok(!b.got.some(d => d.t === 'shot' || d.t === 'info')); ok(!a.got.some(d => d.mode === 'finale' || d.open === false));
    const thief = host(room, id()); await thief.until(d => d.t === 'denied'); for (let i = 0; i < 50 && thief.closed === null; i++) await sleep(100); is(thief.closed, 4003); ok(!thief.got.some(d => d.t === 'shot'));
    await Promise.all([a, b, h].map(x => x.end()));
  },
  async '亂送的資料'() {
    const { room, h } = await ready();
    for (const bad of ['不是 JSON', '[', 'null', '5', JSON.stringify({ t: 'phone', device: '<x>' }), JSON.stringify({ t: 'host', key: 5 }), 'x'.repeat(5000)]) { const p = new Peer(room, bad); for (let i = 0; i < 40 && p.closed === null; i++) await sleep(50); is(p.closed, 1008, bad.slice(0, 20)); }
    const p = phone(room); await p.until(d => d.t === 'status');
    for (const t of ['', '   ', null, 5, {}, '\u202e\u200b']) is((await p.fire(t)).error, 'empty');
    ok((await p.fire('長'.repeat(300), { color: 99, power: -4 })).shot); const s = await h.until(d => d.t === 'shot'); is(s.text.length, 40); is(s.color, 6); is(s.power, 0);
    const spam = phone(room); await spam.until(d => d.t === 'status'); for (let i = 0; i < 40; i++) spam.send({ t: 'fire', id: i, text: '' }); await sleep(500); is(spam.closed, 1008); await p.end(); await h.end();
  },
  async '重新整理與斷線'() {
    const { room, key, h } = await ready(), p = phone(room); await p.until(d => d.t === 'status'); const { shot } = await p.fire('補發我'); await h.end();
    const h2 = host(room, key); is((await h2.until(d => d.t === 'shot')).n, shot);
    await p.end(); const p2 = phone(room, p.device); is((await p2.until(d => d.t === 'status')).waiting, shot);
    h2.send({ t: 'launched', shots: [shot] }); is((await p2.until(d => d.launched)).launched, shot);
    const off = p2.next(d => d.t === 'status' && !d.screen, 9000); await h2.end(); await off; is((await p2.fire('沒螢幕')).error, 'noscreen');
    const back = p2.next(d => d.screen); const h3 = host(room, key); await back; await p2.end(); await h3.end();
  },
  async '暫停、倒數、換新房間'() {
    const { room, h } = await ready(), p = phone(room); await p.until(d => d.t === 'status');
    let w = p.next(d => d.open === false); h.send({ t: 'state', open: false, mode: 'idle' }); await w; is((await p.fire('x')).error, 'closed');
    w = p.next(d => d.open && d.mode === 'count'); h.send({ t: 'state', open: true, mode: 'count' }); await w; ok((await p.fire('倒數')).shot);
    w = p.next(d => d.missing); h.send({ t: 'end' }); await w; await sleep(200); is(h.closed, 4000); is((await p.fire('x')).error, 'noscreen');
    const none = phone(code()); is((await none.until(d => d.t === 'status')).missing, true); await none.end(); await p.end();
  },
  async '房間互不干擾'() {
    const a = await ready(), b = await ready(), p = phone(a.room); await p.until(d => d.t === 'status'); await p.fire('只給 A'); await a.h.until(d => d.t === 'shot'); await sleep(200);
    ok(!b.h.got.some(d => d.t === 'shot')); p.send('ping'); await p.until(d => d.t === 'pong'); await Promise.all([p, a.h, b.h].map(x => x.end()));
  },
  async '閒置 15 秒休眠後照常運作'() {
    const { room, key, h } = await ready(), p = phone(room); await p.until(d => d.t === 'status'); const { shot } = await p.fire('睡著前'); await sleep(15000);
    is((await p.fire('x')).error, 'waiting'); const up = p.next(d => d.launched === shot); h.send({ t: 'launched', shots: [shot] }); await up;
    await sleep(1600); ok((await p.fire('醒來後')).shot); await h.until(d => d.text === '醒來後'); await p.end(); await h.end();
  },
  async '繞過限制的手法'() {
    const { room, h } = await ready(), a = new Peer(room, null, '?d=<x>'), b = new Peer(room, null, ''); for (let i = 0; i < 60 && !(a.closed && b.closed); i++) await sleep(50); ok(a.closed && b.closed);   // 手機編號不合格就不能連線
    const p = phone(room); await p.until(d => d.t === 'status'); const z = '\u200c', put = async t => { const n = h.next(d => d.t === 'shot'), r = await p.fire(t); ok(r.shot); const s = await n, up = p.next(d => d.launched === s.n); h.send({ t: 'launched', shots: [s.n] }); await up; await sleep(1600); return s.text; };
    ok((await put('a' + ('\u0301\u0301' + z).repeat(300))).length <= 200); is(await put('👨‍👩‍👧‍👦 上線'), '👨‍👩‍👧‍👦 上線'); is((await p.fire('\u3164\u2800')).error, 'empty'); await p.end(); await h.end();
  },
  async '手機再多，主持人也回得來'() {
    const { room, key, h } = await ready(), junk = Array.from({ length: 30 }, () => new Peer(room)); await sleep(900); await h.end();   // 有人用假的大螢幕連線佔位置
    const h2 = host(room, key); await h2.until(d => d.t === 'info', 4000); const p = phone(room); is((await p.until(d => d.t === 'status')).screen, true); ok((await p.fire('還活著')).shot); await h2.until(d => d.t === 'shot'); await Promise.all([p, h2, ...junk].map(x => x.end()));
  },
  async '120 支手機同時加入並發射'() {
    const { room, h } = await ready(), t0 = Date.now(), ps = Array.from({ length: 120 }, () => phone(room)); await Promise.all(ps.map(p => p.until(d => d.t === 'status', 20000)));
    await h.until(d => d.online === 120, 9000); const t1 = Date.now();
    const rs = await Promise.all(ps.map((p, i) => p.fire('Bug ' + i))), good = rs.filter(r => r.shot).length;
    for (let i = 0; i < 80 && h.got.filter(d => d.t === 'shot').length < good; i++) await sleep(100); const shots = h.got.filter(d => d.t === 'shot'); is(shots.length, good); is(new Set(shots.map(s => s.n)).size, good); is(good, 120); const t2 = Date.now();
    for (const s of shots) h.send({ t: 'launched', shots: [s.n] });
    await Promise.all(ps.filter((_, i) => rs[i].shot).map(p => p.until(d => d.t === 'status' && d.launched, 15000)));
    console.log(`    加入 ${t1 - t0} ms，接受 ${good} 發，全部通知升空 ${Date.now() - t2} ms`); await Promise.all([...ps, h].map(x => x.end()));
  }
};
function is(a, b, note = '') { if (a !== b) throw new Error(`${note} 預期 ${String(b).slice(0, 80)}，得到 ${String(a).slice(0, 80)}`); }
function ok(v) { if (!v) throw new Error('條件不成立'); }

const results = await Promise.all(Object.entries(tests).map(async ([name, run]) => { try { await run(); console.log('通過  ' + name); return true; } catch (e) { console.log(`失敗  ${name}\n      ${e.stack.split('\n').slice(0, 4).join('\n      ')}`); return false; } }));
console.log(`\n${results.filter(Boolean).length} / ${results.length} 通過`); process.exit(results.every(Boolean) ? 0 : 1);
