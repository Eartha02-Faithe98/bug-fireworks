'use strict';
// 小型 QR code 產生器：byte 模式、容錯等級 M、版本 1 到 6（最多 106 bytes，放網址綽綽有餘）

// 每個版本：[每塊的容錯碼數, 區塊數, 每塊的資料碼數]
const SPEC = [null, [10, 1, 16], [16, 1, 28], [26, 1, 44], [18, 2, 32], [24, 2, 43], [16, 4, 27]];

const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function errorCodes(data, n) {
  let gen = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array(gen.length + 1).fill(0);
    gen.forEach((g, j) => { next[j] ^= g; next[j + 1] ^= mul(g, EXP[i]); });
    gen = next;
  }
  const rem = [...data, ...new Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const k = rem[i];
    if (k) gen.forEach((g, j) => { rem[i + j] ^= mul(g, k); });
  }
  return rem.slice(data.length);
}

function codewords(text) {
  const bytes = [...new TextEncoder().encode(text)];
  const version = SPEC.findIndex(s => s && s[1] * s[2] - 2 >= bytes.length);
  if (version < 0) throw new Error('網址太長，無法產生 QR code');
  const [ecLen, blocks, size] = SPEC[version], total = blocks * size;
  let bits = '0100' + bytes.length.toString(2).padStart(8, '0') + bytes.map(b => b.toString(2).padStart(8, '0')).join('');
  bits += '0'.repeat(Math.min(4, total * 8 - bits.length));
  bits += '0'.repeat((8 - bits.length % 8) % 8);
  const data = bits.match(/.{8}/g).map(b => parseInt(b, 2));
  for (let pad = 0xec; data.length < total; pad ^= 0xec ^ 0x11) data.push(pad);
  const parts = Array.from({ length: blocks }, (_, i) => data.slice(i * size, (i + 1) * size));
  const ecs = parts.map(p => errorCodes(p, ecLen)), out = [];
  for (let i = 0; i < size; i++) for (const p of parts) out.push(p[i]);
  for (let i = 0; i < ecLen; i++) for (const e of ecs) out.push(e[i]);
  return { version, out };
}

const MASKS = [
  (r, c) => (r + c) % 2 === 0, r => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => ((r >> 1) + Math.floor(c / 3)) % 2 === 0, (r, c) => (r * c) % 2 + (r * c) % 3 === 0,
  (r, c) => ((r * c) % 2 + (r * c) % 3) % 2 === 0, (r, c) => ((r + c) % 2 + (r * c) % 3) % 2 === 0
];

function build(version, words, mask) {
  const n = 17 + version * 4;
  const m = Array.from({ length: n }, () => new Array(n).fill(null));
  const set = (r, c, v) => { if (r >= 0 && c >= 0 && r < n && c < n) m[r][c] = v; };
  for (const [R, C] of [[0, 0], [0, n - 7], [n - 7, 0]])
    for (let r = -1; r < 8; r++) for (let c = -1; c < 8; c++) {
      const d = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      set(R + r, C + c, d <= 1 || d === 3);
    }
  if (version > 1) {
    const p = n - 7;
    for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) set(p + r, p + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
  }
  for (let i = 8; i < n - 8; i++) { m[6][i] = i % 2 === 0; m[i][6] = i % 2 === 0; }
  // 格式資訊：等級 M 的代碼是 00
  let rem = mask << 10;
  for (let i = 14; i >= 10; i--) if (rem >> i & 1) rem ^= 0x537 << (i - 10);
  const fmt = (mask << 10 | rem) ^ 0x5412;
  for (let i = 0; i < 15; i++) {
    const v = (fmt >> i & 1) === 1;
    if (i < 6) m[i][8] = v; else if (i < 8) m[i + 1][8] = v; else m[n - 15 + i][8] = v;
    if (i < 8) m[8][n - 1 - i] = v; else if (i === 8) m[8][7] = v; else m[8][14 - i] = v;
  }
  m[n - 8][8] = true;
  let bit = 0, up = true;
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let i = 0; i < n; i++) {
      const r = up ? n - 1 - i : i;
      for (const c of [col, col - 1]) if (m[r][c] === null) {
        const v = bit < words.length * 8 && (words[bit >> 3] >> (7 - bit % 8) & 1) === 1;
        bit++; m[r][c] = v !== MASKS[mask](r, c);
      }
    }
    up = !up;
  }
  return m;
}

function penalty(m) {
  const n = m.length; let score = 0, dark = 0;
  const lines = [...m, ...m.map((_, c) => m.map(row => row[c]))].map(l => l.map(v => (v ? 1 : 0)).join(''));
  for (const l of lines) {
    for (const run of l.match(/0+|1+/g)) if (run.length >= 5) score += run.length - 2;
    for (const p of ['10111010000', '00001011101']) for (let i = l.indexOf(p); i >= 0; i = l.indexOf(p, i + 1)) score += 40;
  }
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (m[r][c]) dark++;
    if (r && c && m[r][c] === m[r - 1][c] && m[r][c] === m[r][c - 1] && m[r][c] === m[r - 1][c - 1]) score += 3;
  }
  return score + Math.floor(Math.abs(dark * 100 / (n * n) - 50) / 5) * 10;
}

function matrix(text, mask) {
  const { version, out } = codewords(text);
  if (mask !== undefined) return build(version, out, mask);
  return MASKS.map((_, i) => build(version, out, i)).reduce((a, b) => (penalty(b) < penalty(a) ? b : a));
}

function svg(text) {
  const m = matrix(text), n = m.length, q = 4;
  let d = '';
  m.forEach((row, r) => row.forEach((v, c) => { if (v) d += `M${c + q} ${r + q}h1v1h-1z`; }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + q * 2} ${n + q * 2}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${n + q * 2}v${n + q * 2}H0z"/><path fill="#04161c" d="${d}"/></svg>`;
}

module.exports = { matrix, svg };
