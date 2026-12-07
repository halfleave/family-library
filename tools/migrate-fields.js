'use strict';

/**
 * 字段梳理迁移：把混在一起的人名字符串拆成四个角色字段
 *   著 → authors[]，绘/图/插图 → illustrators[]，译 → translators[]，编/主编 → editors[]
 * 新增：subtitle / year / originalTitle / summary
 * 原 author 字段在迁移后删除，展示统一由前端 creatorText() 拼接
 *
 * 用法：
 *   node tools/migrate-fields.js --dry    只看拆分结果，不写文件
 *   node tools/migrate-fields.js          写入 data/adults.json 与 data/children.json
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DRY = process.argv.includes('--dry');

const { splitCreators } = require('./lib/creators');

function pickOriginalTitle(note) {
  const m = String(note || '').match(/[A-Za-z][A-Za-z0-9'’\-:,.!?&\s]{3,}/);
  if (!m) return '';
  const t = m[0].trim().replace(/[，,。.\s]+$/, '');
  return /[A-Za-z]{3,}/.test(t) ? t : '';
}

function migrate(list) {
  return list.map(function (b) {
    const parts = splitCreators(b.author);
    const next = {};
    Object.keys(b).forEach(function (k) {
      if (k === 'author') return;
      next[k] = b[k];
    });
    if (next.subtitle === undefined) next.subtitle = '';
    if (next.year === undefined) next.year = '';
    if (next.originalTitle === undefined) next.originalTitle = pickOriginalTitle(b.note);
    if (next.summary === undefined) next.summary = '';
    return Object.assign({
      id: next.id,
      title: next.title,
      subtitle: next.subtitle,
      authors: parts.authors,
      illustrators: parts.illustrators,
      translators: parts.translators,
      editors: parts.editors
    }, next);
  });
}

const files = ['adults.json', 'children.json'];
const report = { 拆出著者: 0, 拆出绘者: 0, 拆出译者: 0, 拆出编者: 0, 无任何角色: 0, 提取原书名: 0 };

files.forEach(function (f) {
  const p = path.join(DATA_DIR, f);
  const list = JSON.parse(fs.readFileSync(p, 'utf8'));
  const next = migrate(list);
  next.forEach(function (b) {
    if (b.authors.length) report.拆出著者++;
    if (b.illustrators.length) report.拆出绘者++;
    if (b.translators.length) report.拆出译者++;
    if (b.editors.length) report.拆出编者++;
    if (!b.authors.length && !b.illustrators.length && !b.translators.length && !b.editors.length) report.无任何角色++;
    if (b.originalTitle) report.提取原书名++;
  });
  if (!DRY) {
    const bak = path.join(DATA_DIR, '..', 'backup', f.replace('.json', '-before-fields-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '.json'));
    fs.mkdirSync(path.dirname(bak), { recursive: true });
    if (fs.existsSync(p)) fs.copyFileSync(p, bak);
    fs.writeFileSync(p, JSON.stringify(next, null, 2) + '\n');
  }
  if (DRY) {
    console.log('--- ' + f + ' ---');
    next.slice(0, 8).forEach(function (b) {
      console.log(' ', b.id, b.title.slice(0, 16));
      console.log('    著:', JSON.stringify(b.authors), '绘:', JSON.stringify(b.illustrators),
        '译:', JSON.stringify(b.translators), '编:', JSON.stringify(b.editors));
    });
  }
});

console.log((DRY ? '[DRY] ' : '[已写入] ') + JSON.stringify(report, null, 1));
