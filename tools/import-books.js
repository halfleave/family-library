'use strict';

// ⚠️ 注意：本脚本会用 绘本书单.md 全量重生成 data/children.json，
// 会覆盖在小程序/网页里做的所有修改，以及 2026-12-07 的人工校对结果（作者、出版社、书名、年龄、备注）。
// 只有确认书单 md 已同步这些修正后才可以运行；运行前请先备份 data/children.json。

const fs = require('fs');
const path = require('path');
const { splitCreators } = require('./lib/creators');

const ROOT = path.join(__dirname, '..');
const SOURCE = path.join(ROOT, '绘本书单.md');
const OUTPUT = path.join(ROOT, 'data', 'children.json');

function splitRow(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (s) { return s.trim(); });
}

function parseAge(text) {
  const m = text.match(/(\d+)\s*[–\-~～]\s*(\d+)/);
  if (!m) return { ageText: text, ageMin: null, ageMax: null };
  return { ageText: text, ageMin: Number(m[1]), ageMax: Number(m[2]) };
}

function splitTags(text) {
  if (!text || text === '—') return [];
  return text.split(/[、,，]/).map(function (s) { return s.trim(); }).filter(Boolean);
}

function clean(value) {
  if (!value || value === '—') return '';
  return value.trim();
}

const lines = fs.readFileSync(SOURCE, 'utf8').split(/\r?\n/);
const books = [];

lines.forEach(function (line) {
  if (!/^\|/.test(line)) return;
  const cells = splitRow(line);
  if (cells.length < 9 || !/^\d+$/.test(cells[0])) return;

  const age = parseAge(cells[5]);
  const creators = splitCreators(clean(cells[2]));
  books.push({
    id: 'c' + String(cells[0]).padStart(3, '0'),
    title: clean(cells[1]),
    subtitle: '',
    authors: creators.authors,
    illustrators: creators.illustrators,
    translators: creators.translators,
    editors: creators.editors,
    publisher: clean(cells[3]),
    year: '',
    isbn: '',
    series: clean(cells[4]),
    originalTitle: '',
    ageText: age.ageText,
    ageMin: age.ageMin,
    ageMax: age.ageMax,
    category: clean(cells[6]),
    tags: splitTags(cells[7]),
    summary: '',
    note: clean(cells[8]),
    cover: ''
  });
});

fs.writeFileSync(OUTPUT, JSON.stringify(books, null, 2) + '\n', 'utf8');
console.log('已导入 ' + books.length + ' 本到 ' + OUTPUT);
