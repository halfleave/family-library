// 合并用户校对结果 + 修正适读年龄，写回 data/children.json
const fs = require('fs');
const path = require('path');

const ROOT = '/Users/leavehalf/Downloads/work/book';
const CUR = path.join(ROOT, 'data', 'children.json');
const RET = '/Users/leavehalf/Downloads/书单校对-回传.json';
const BAK_DIR = path.join(ROOT, 'backup');

const books = JSON.parse(fs.readFileSync(CUR, 'utf8'));
const back = JSON.parse(fs.readFileSync(RET, 'utf8'));

// 备份
fs.mkdirSync(BAK_DIR, { recursive: true });
const bakFile = path.join(BAK_DIR, 'children-before-merge-20261207.json');
fs.writeFileSync(bakFile, JSON.stringify(books, null, 2) + '\n', 'utf8');

// ---- 适读年龄修正（依据书单校验报告第六节，仅取有明确官方依据的系列）----
const AGE_FIX = [];
function ageFix(ids, ageText, reason) {
  ids.forEach(function (id) { AGE_FIX.push({ id: id, ageText: ageText, reason: reason }); });
}
ageFix(['c067','c068','c069','c070','c071','c072','c073','c074','c075','c076','c077','c078','c079','c080'],
  '3–10 岁', '神奇校车图画书版官方标 3–10 岁，原 5–12 岁偏高');
ageFix(['c082','c083','c084','c085','c086','c087','c088','c089','c090','c091'],
  '3–6 岁', '巴巴爸爸接力出版社官方标 3–6 岁，原上限 8 岁偏高');
ageFix(['c150','c151','c152','c153','c154','c155','c156','c157'],
  '3–6 岁', '宫西达也恐龙系列官方套装标 3–6 岁，原上限 8 岁偏高');
ageFix(['c095','c096'],
  '3–6 岁', '德国精选科学图画书官方标 3–6 岁，原上限 8 岁偏高');
ageFix(['c134','c135','c137','c138','c139'],
  '3–6 岁', '乌鸦开店系列官方标 3–6 岁，原 4–8 岁偏高');
ageFix(['c110','c125','c126','c127','c128'],
  '2–6 岁', '自我保护意识培养绘本官方标 2–6 岁，原下限 3 岁偏高');
ageFix(['c065'],
  '3–6 岁', '《故乡的元宵》图书馆标学龄前，原 4–8 岁无依据');

function parseAge(text) {
  const m = String(text || '').match(/(\d+)\s*[–\-~～]\s*(\d+)/);
  return { min: m ? Number(m[1]) : null, max: m ? Number(m[2]) : null };
}

const retMap = new Map();
back.forEach(function (r) { retMap.set(r.id, r); });
const ageMap = new Map();
AGE_FIX.forEach(function (a) { ageMap.set(a.id, a); });

const changed = [];
const ageChanged = [];
const merged = books.map(function (book) {
  const r = retMap.get(book.id);
  if (!r) return book;
  const next = Object.assign({}, book);
  const diffs = [];

  ['title', 'author', 'publisher', 'series', 'category', 'note'].forEach(function (f) {
    const value = (r[f] == null ? '' : String(r[f])).trim();
    if (value !== (book[f] || '')) {
      diffs.push(f);
      next[f] = value;
    }
  });

  const tags = String(r.tags || '').split(/[、,，]/).map(function (t) { return t.trim(); }).filter(Boolean);
  if (tags.join('|') !== (book.tags || []).join('|')) {
    diffs.push('tags');
    next.tags = tags;
  }

  const fix = ageMap.get(book.id);
  if (fix && fix.ageText !== next.ageText) {
    const parsed = parseAge(fix.ageText);
    ageChanged.push({ id: book.id, title: next.title, from: book.ageText, to: fix.ageText, reason: fix.reason });
    next.ageText = fix.ageText;
    next.ageMin = parsed.min;
    next.ageMax = parsed.max;
  }

  if (diffs.length) changed.push({ id: book.id, title: next.title, fields: diffs });
  // 保留 cover / isbn / id 不变
  return next;
});

fs.writeFileSync(CUR, JSON.stringify(merged, null, 2) + '\n', 'utf8');

// ---- 校验 ----
const emptyPublisher = merged.filter(function (b) { return !b.publisher; }).length;
const sig = new Map();
merged.forEach(function (b) {
  const key = b.title + '|' + b.author + '|' + b.publisher;
  sig.set(key, (sig.get(key) || 0) + 1);
});
const dup = [...sig.entries()].filter(function (e) { return e[1] > 1; });
const noAge = merged.filter(function (b) { return b.ageMin == null; }).length;

console.log('备份:', bakFile);
console.log('合并改动的书:', changed.length, '本');
console.log('年龄修正:', ageChanged.length, '本');
console.log('出版社仍为空:', emptyPublisher, '本');
console.log('年龄无法解析:', noAge, '本');
console.log('完全相同（书名+作者+出版社）重复:', dup.length, dup.slice(0, 5));
console.log('\n年龄修正明细:');
ageChanged.forEach(function (a) { console.log('  ' + a.id, a.title, a.from, '→', a.to); });
fs.writeFileSync(path.join(ROOT, 'backup', 'merge-report.json'),
  JSON.stringify({ changed: changed, ageChanged: ageChanged }, null, 2), 'utf8');
