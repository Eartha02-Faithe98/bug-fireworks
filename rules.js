'use strict';
// 現場版（server.js）和線上版（cloud/worker.mjs）共用的發射規則
const MAX_CHARS = 40;      // 每則字數
const COOLDOWN = 1500;     // 同一支手機升空後，隔多久才能再發（毫秒）
const MAX_PENDING = 600;   // 全場最多排隊幾發
const DEVICE = /^[a-z0-9]{12,40}$/;
const MODES = ['idle', 'count', 'finale'];

const seg = new Intl.Segmenter('zh-Hant', { granularity: 'grapheme' });
function clean(raw) {
  if (typeof raw !== 'string') return '';
  const t = raw.normalize('NFC').replace(/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2060-\u206f\u200b\u200c\u200e\u200f\ufeff\u00ad\u034f\u115f\u1160\u3164\uffa0\u2800]/gu, ' ')
    .replace(/(\p{M}{2})\p{M}+/gu, '$1').replace(/\s+/g, ' ').trim();
  // 一個「字」可以疊上幾千個符號，所以單字和總長度也要限制
  return [...seg.segment(t.slice(0, 1000))].map(s => s.segment).filter(s => s.length <= 20).slice(0, MAX_CHARS).join('').slice(0, 200).replace(/\p{Cs}/gu, '').trim();
}
const isDevice = v => typeof v === 'string' && DEVICE.test(v);   // 陣列也會通過正規表示式，要先確認是文字
const color = v => (Number.isInteger(v) ? Math.min(6, Math.max(0, v)) : 0);
const power = v => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : .5);

module.exports = { MAX_CHARS, COOLDOWN, MAX_PENDING, isDevice, MODES, clean, color, power };
