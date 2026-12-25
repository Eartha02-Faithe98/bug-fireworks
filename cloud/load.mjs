// 壓力測試：node cloud/load.mjs [網址] [手機數]。會用掉免費額度，活動當天不要對公開網址執行
const base = process.argv[2] || 'http://localhost:8787', N = Number(process.argv[3]) || 500, ROUNDS = Number(process.argv[4]) || 3;
const pick = (n, set) => Array.from({ length: n }, () => set[Math.floor(Math.random() * set.length)]).join(''), LOW = 'abcdefghijklmnopqrstuvwxyz0123456789';
const sleep = ms => new Promise(r => setTimeout(r, ms)), room = pick(6, 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'), url = q => base.replace(/^http/, 'ws') + '/ws/' + room + q;
const p95 = a => { a.sort((x, y) => x - y); return a.length ? Math.round(a[Math.floor(a.length * .95)]) : 0; };
const host = new WebSocket(url('?role=host')); let acks = [], shots = 0, online = 0; const key = pick(32, LOW);
host.onmessage = e => { if (e.data === 'hb') return; const d = JSON.parse(e.data); if (d.t === 'shot') { shots++; acks.push(d.n); } else if (d.t === 'info') online = d.online; };
await new Promise(r => { host.onopen = () => { host.send(JSON.stringify({ t: 'host', key })); r(); }; });
setInterval(() => { if (acks.length) host.send(JSON.stringify({ t: 'launched', shots: acks.splice(0, 300) })); }, 300);
const join = [], reply = [], errors = {}; let dropped = 0, up = 0, sent = 1;
const phones = Array.from({ length: N }, () => { const t = performance.now(), p = { ws: new WebSocket(url('?d=' + pick(20, LOW))), ok: false };
  p.ready = new Promise(r => { setTimeout(r, 30000); p.ws.onmessage = e => { if (e.data === 'hb') return; const d = JSON.parse(e.data); if (d.t === 'status') { if (!p.ok) { p.ok = true; join.push(performance.now() - t); r(); } if (p.shot && d.launched === p.shot) { up++; p.shot = 0; } } else if (d.t === 'fired') { reply.push(performance.now() - p.at); if (d.error) errors[d.error] = (errors[d.error] || 0) + 1; else p.shot = d.shot; } }; });
  p.ws.onerror = () => {}; p.ws.onclose = () => { dropped++; }; return p; });
await Promise.all(phones.map(p => p.ready)); await sleep(700);
console.log(`${N} 支手機加入：成功 ${join.length}，95% 在 ${p95(join)} ms 內，大螢幕看到 ${online} 支`);
for (let i = 1; i <= ROUNDS; i++) { reply.length = 0; const b = up, s = shots; for (const p of phones) if (p.ok && p.ws.readyState === 1) { p.at = performance.now(); p.ws.send(JSON.stringify({ t: 'fire', id: i, text: 'Bug ' + i, color: 1, power: .5 })); sent++; } await sleep(4500);
  console.log(`第 ${i} 輪同時發射：回應 ${reply.length}，95% 在 ${p95([...reply])} ms 內，大螢幕收到 ${shots - s}，升空通知 ${up - b}，被擋下 ${JSON.stringify(errors)}`); for (const k in errors) delete errors[k]; }
console.log('中途斷線：' + dropped); const ok = join.length === N && !dropped && shots > 0; host.send(JSON.stringify({ t: 'end' })); await sleep(300); process.exit(ok ? 0 : 1);
