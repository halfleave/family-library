'use strict';

/**
 * 人名字符串 → 结构化角色
 *   「[德] 安娜·玛尔 著，[德] 安缇耶·达姆 绘，刘海颖 译」
 *   → { authors: ['[德] 安娜·玛尔'], illustrators: ['[德] 安缇耶·达姆'], translators: ['刘海颖'], editors: [] }
 * 前端 js/app.js 的 parseCreators 是等价实现，改规则时两边要同步。
 */

const ROLES = [
  { re: /(主编|编)$/, key: 'editors' },
  { re: /编绘$/, key: 'illustrators' },
  { re: /(改编)$/, key: 'editors' },
  { re: /(摄影)$/, key: 'illustrators' },
  { re: /(著|文)$/, key: 'authors' },
  { re: /(绘|图|插图)$/, key: 'illustrators' },
  { re: /译$/, key: 'translators' }
];

const SUFFIX = /\s*(主编|编绘|改编|摄影|插图|文\s*[\/／]\s*图|著\s*[\/／]\s*绘|图\s*[\/／]\s*文|绘\s*[\/／]\s*著|著|文|图|绘|译|编)\s*$/;

function cleanName(part) {
  const t = part.replace(SUFFIX, '').trim();
  return t || part.trim();
}

function isDualRole(part) {
  return /(著|文)\s*[\/／]\s*(绘|图)/.test(part) || /(绘|图)\s*[\/／]\s*(著|文)/.test(part);
}

function splitCreators(raw) {
  const out = { authors: [], illustrators: [], translators: [], editors: [] };
  const s = String(raw || '').trim();
  if (!s || s === '—' || s === '-' || s === '待确认') return out;
  s.split(/[，,、;；]/).map(function (p) { return p.trim(); }).filter(Boolean).forEach(function (part) {
    const name = cleanName(part);
    if (isDualRole(part)) {
      out.authors.push(name);
      out.illustrators.push(name);
      return;
    }
    let key = null;
    for (const r of ROLES) {
      if (r.re.test(part)) { key = r.key; break; }
    }
    out[key || 'authors'].push(name);
  });
  return out;
}

module.exports = { splitCreators };
