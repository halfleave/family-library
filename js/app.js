'use strict';

const HALL = 'children';
const state = {
  books: [], childAge: null, childBirthday: '', pendingDelete: null, lookup: [], readOnly: false,
  viewIds: [], detailIndex: -1, seriesView: null, savedScroll: 0,
  drawerOpen: false, editingId: '', fixTarget: null, fixItems: [], detailBook: null, vip: false
};
const $ = function (id) { return document.getElementById(id); };

const PALETTES = [
  ['#8e9b90', '#6f806f'],
  ['#b39b7a', '#967d5b'],
  ['#9a94a6', '#7d768b'],
  ['#a88b84', '#8c706a'],
  ['#8fa2a8', '#72868d'],
  ['#b0a08a', '#91816b']
];

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function coverStyle(book) {
  let sum = 0;
  const title = String(book.title || '');
  for (let i = 0; i < title.length; i++) sum += title.charCodeAt(i);
  const pair = PALETTES[sum % PALETTES.length];
  return 'background:linear-gradient(145deg,' + pair[0] + ',' + pair[1] + ')';
}

/* 无封面时用书名兜底：显示完整标题，字号按标题长度分级 */
const FB_SIZES = [[4, 24], [8, 19], [14, 16], [22, 13.5], [999, 12]];
function fbFont(title) {
  const n = String(title || '书').length;
  for (let i = 0; i < FB_SIZES.length; i++) {
    if (n <= FB_SIZES[i][0]) return FB_SIZES[i][1];
  }
  return 12;
}

function fallbackHTML(book, hidden) {
  const title = String(book.title || '书');
  return '<div class="cover-fallback" style="' + coverStyle(book) +
    ';font-size:' + fbFont(title) + 'px"' + (hidden ? ' hidden' : '') + '>' +
    esc(title) + '</div>';
}

function coverHTML(book) {
  const fallback = fallbackHTML(book, !!book.cover);
  if (!book.cover) return fallback;
  return '<img src="' + esc(book.cover) + '" alt="" onerror="this.hidden=true;this.nextElementSibling.hidden=false">' + fallback;
}

/* 同系列小图（70px）放不下完整标题，仍用首字 */
function miniCoverHTML(book) {
  const fb = '<div class="cover-fallback mini" style="' + coverStyle(book) + '"' +
    (book.cover ? ' hidden' : '') + '>' +
    esc(String(book.title || '书').slice(0, 1)) + '</div>';
  if (!book.cover) return fb;
  return '<img src="' + esc(book.cover) + '" alt="" onerror="this.hidden=true;this.nextElementSibling.hidden=false">' + fb;
}

const ROLE_LABELS = [
  ['authors', '著'],
  ['illustrators', '绘'],
  ['translators', '译'],
  ['editors', '编']
];

function creatorText(book) {
  if (!book) return '';
  const parts = [];
  ROLE_LABELS.forEach(function (r) {
    const list = book[r[0]];
    if (Array.isArray(list) && list.length) parts.push(list.join('、') + ' ' + r[1]);
  });
  return parts.join(' · ');
}

function creatorShort(book) {
  if (!book) return '';
  const a = book.authors || [];
  if (a.length) return a.slice(0, 2).join('、') + (a.length > 2 ? ' 等' : '');
  const i = book.illustrators || [];
  if (i.length) return i.slice(0, 2).join('、') + (i.length > 2 ? ' 等' : '') + ' 绘';
  const e = book.editors || [];
  if (e.length) return e.slice(0, 2).join('、') + (e.length > 2 ? ' 等' : '') + ' 编';
  return '';
}

const CREATOR_ROLES = [
  { re: /(主编|编)$/, key: 'editors' },
  { re: /编绘$/, key: 'illustrators' },
  { re: /(改编)$/, key: 'editors' },
  { re: /(摄影)$/, key: 'illustrators' },
  { re: /(著|文)$/, key: 'authors' },
  { re: /(绘|图|插图)$/, key: 'illustrators' },
  { re: /译$/, key: 'translators' }
];

const CREATOR_SUFFIX = /\s*(主编|编绘|改编|摄影|插图|文\s*[\/／]\s*图|著\s*[\/／]\s*绘|图\s*[\/／]\s*文|绘\s*[\/／]\s*著|著|文|图|绘|译|编)\s*$/;

function parseCreators(raw) {
  const out = { authors: [], illustrators: [], translators: [], editors: [] };
  const s = String(raw || '').trim();
  if (!s || s === '—' || s === '-' || s === '待确认') return out;
  s.split(/[，,、;；]/).map(function (p) { return p.trim(); }).filter(Boolean).forEach(function (part) {
    const name = part.replace(CREATOR_SUFFIX, '').trim() || part.trim();
    const dual = /(著|文)\s*[\/／]\s*(绘|图)/.test(part) || /(绘|图)\s*[\/／]\s*(著|文)/.test(part);
    if (dual) {
      out.authors.push(name);
      out.illustrators.push(name);
      return;
    }
    let key = null;
    for (let i = 0; i < CREATOR_ROLES.length; i++) {
      if (CREATOR_ROLES[i].re.test(part)) { key = CREATOR_ROLES[i].key; break; }
    }
    out[key || 'authors'].push(name);
  });
  return out;
}

let toastTimer;
function toast(message) {
  const el = $('toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.hidden = true; }, 2400);
}

async function request(url, options) {
  const res = await fetch(url, options);
  const data = await res.json().catch(function () { return {}; });
  if (!res.ok) throw new Error(data.error || '请求失败');
  return data;
}

/* 静态托管（GitHub Pages）没有后端，设置存在浏览器本地 */
const LOCAL_SETTINGS_KEY = 'family-library-settings';

function readLocalSettings() {
  try {
    const raw = localStorage.getItem(LOCAL_SETTINGS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (e) { return {}; }
}

function writeLocalSettings(patch) {
  try {
    localStorage.setItem(LOCAL_SETTINGS_KEY, JSON.stringify(Object.assign(readLocalSettings(), patch)));
  } catch (e) {}
}

/* ---------- VIP：指令换取增删改权限 ----------
 * 书架数据放在 GitHub 仓库里，写操作经由 Cloudflare Worker 提交到仓库。
 * 指令只存在本机浏览器（localStorage），不上传；输对一次即长期生效。
 */
const VIP_API = 'https://api.book.halfleave.asia';
const VIP_KEY = 'family-library-vip';

function vipCmd() {
  try { return localStorage.getItem(VIP_KEY) || ''; } catch (e) { return ''; }
}

function setVipCmd(cmd) {
  try {
    if (cmd) localStorage.setItem(VIP_KEY, cmd);
    else localStorage.removeItem(VIP_KEY);
  } catch (e) {}
}

async function vipRequest(path, options) {
  const opts = Object.assign({}, options);
  const headers = Object.assign({}, opts.headers || {});
  headers['X-VIP'] = vipCmd();
  opts.headers = headers;
  return request(VIP_API + path, opts);
}

/* 有 VIP 指令时写操作走 Worker，本地开发环境走自带的 server.js */
function canEdit() { return state.vip || !state.readOnly; }

function writeApi(path, options) {
  return state.vip ? vipRequest(path, options) : request('/api' + path, options);
}

async function loadSettings() {
  try {
    const settings = await request('/api/settings');
    state.childBirthday = String(settings.childBirthday || '');
    state.childAge = settings.childAge == null || settings.childAge === '' ? null : Number(settings.childAge);
  } catch (e) {
    const local = readLocalSettings();
    state.childBirthday = String(local.childBirthday || '');
    state.childAge = local.childAge == null || local.childAge === '' ? null : Number(local.childAge);
    if (state.childAge == null && !state.childBirthday) {
      const cfg = await fetch('data/static-config.json')
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; });
      if (cfg && cfg.childAge != null) state.childAge = Number(cfg.childAge);
    }
  }
  $('skBirthday').value = state.childBirthday;
  updateKidBadge();
}

/* 孩子年龄（岁，含小数）：优先用生日算，没填生日则退回旧的 childAge */
function kidAge() {
  if (state.childBirthday) {
    const d = new Date(state.childBirthday + 'T00:00:00');
    if (!isNaN(d.getTime())) {
      const now = new Date();
      let m = (now.getFullYear() - d.getFullYear()) * 12 + (now.getMonth() - d.getMonth());
      if (now.getDate() < d.getDate()) m -= 1;
      if (m < 0) m = 0;
      return m / 12;
    }
  }
  return state.childAge;
}

function ageLabel(a) {
  if (a == null) return '未设生日';
  const y = Math.floor(a + 0.0001);
  let mo = Math.round((a - y) * 12);
  if (mo === 12) return (y + 1) + '岁';
  return mo ? (y + '岁' + mo + '个月') : (y + '岁');
}

function updateKidBadge() {
  const badge = $('kidBadge');
  if (!badge) return;
  $('kidAgeText').textContent = ageLabel(kidAge());
}

async function saveKidInfo() {
  const v = $('skBirthday').value.trim();
  state.childBirthday = v;
  const patch = { childBirthday: v, childAge: state.childAge };
  if (state.readOnly) {
    writeLocalSettings(patch);
  } else {
    try {
      await request('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
    } catch (e) {
      toast('保存失败：' + e.message);
      return;
    }
  }
  updateKidBadge();
  render();
}

/* ---------- 适龄度（唯一分数，10 分制一位小数）----------
 * 只回答一个问题：孩子此刻读这本书合不合适。
 * 每本先按理解难度折算「实际起始月龄」：
 *   D1 图为主/互动 −6 月 · D2 短句配图 0 · D3 完整故事 +6 月
 *   D4 长故事或需背景 +12 月 · D5 知识密度高 +18 月
 * 再看孩子现在离这个起点有多远。
 * 豆瓣评分不进这个分数：它衡量「书好不好」，和「现在适不适合」是两回事，
 * 只用来在同一档里排先后、以及在卡片上给个参照。
 */
const DIFF_OFFSET = { 1: -6, 2: 0, 3: 6, 4: 12, 5: 18 };
const DIFF_LABEL = { 1: '图为主', 2: '短句配图', 3: '完整故事', 4: '需背景', 5: '知识密集' };
const REP_PRIOR = 8.2;

function diffOf(book) {
  const d = Number(book.difficulty);
  return d >= 1 && d <= 5 ? d : 3;
}

/* 这本书真正能开始听懂的月龄：标签下限 + 难度折算 */
function startMonths(book) {
  if (book.ageMin == null) return null;
  return book.ageMin * 12 + DIFF_OFFSET[diffOf(book)];
}

/* 分组用的起读月龄分段（单位：月） */
const START_BANDS = [
  { until: 36, title: '3 岁以下' },
  { until: 48, title: '3 岁' },
  { until: 60, title: '4 岁' },
  { until: 72, title: '5 岁' },
  { until: 84, title: '6 岁' },
  { until: 999, title: '6 岁以上' }
];

function ageScore(book) {
  const age = kidAge();
  if (age == null || book.ageMin == null) return null;
  const loM = book.ageMin * 12 + DIFF_OFFSET[diffOf(book)];
  const hiM = book.ageMax != null ? book.ageMax * 12 : loM + 48;
  const ageM = age * 12;
  let s;
  if (ageM < loM) {
    const gap = (loM - ageM) / 12;              // 还差几年
    s = gap <= 2
      ? 9.5 - 2.8 * gap
      : 9.5 - 5.6 - 1.2 * (gap - 2);            // 差得越远，边际惩罚放缓，避免一片 0
  } else if (ageM > hiM) {
    s = 8.5 - 0.5 * ((ageM - hiM) / 12);        // 超龄只是相关性下降，轻罚
  } else {
    const p = hiM > loM ? (ageM - loM) / (hiM - loM) : 0;
    s = 9.5 - 1.0 * p;                          // 区间内 9.5 起，越靠上限越低
  }
  return Math.max(0, Math.min(10, s));
}

/* 豆瓣：只认真实抓到的评分，早期估的一律当作没有 */
function doubanOf(book) {
  if (book.ratingSource !== 'douban') return null;
  const r = Number(book.rating);
  if (!r || isNaN(r)) return null;
  return { score: r, count: Math.max(0, Number(book.ratingCount) || 0) };
}

/* 卡片上只显示样本够的：几十个人打出来的分不写出来，免得误导 */
const DOUBAN_SHOW_MIN = 100;

function doubanShow(book) {
  const d = doubanOf(book);
  return d && d.count >= DOUBAN_SHOW_MIN ? d : null;
}

/* 信度分：评价人数越少越往 8.2 拉，避免「12 人打 9.5」冲到最前 */
function doubanWeighted(book) {
  const d = doubanOf(book);
  if (!d) return null;
  const M = 40;
  return (d.score * d.count + REP_PRIOR * M) / (d.count + M);
}

/* 「公认经典」只认样本够大的：8.5 分以上且 100 人以上评过。
 * 它不参与打分，只决定同一档里先读哪本。 */
const CLASSIC_MIN_COUNT = 100;
const CLASSIC_MIN_SCORE = 8.5;

function classicOf(book) {
  const d = doubanOf(book);
  if (!d) return null;
  if (d.count < CLASSIC_MIN_COUNT || d.score < CLASSIC_MIN_SCORE) return null;
  return d.score;
}

/* 单本适龄度 */
function bookScore(book) {
  const a = ageScore(book);
  return a == null ? null : Math.round(a * 10) / 10;
}

/* 系列适龄度 = 系列内平均 */
function seriesScore(books) {
  const vals = books.map(bookScore).filter(function (v) { return v != null; });
  if (!vals.length) return null;
  const sum = vals.reduce(function (s, v) { return s + v; }, 0);
  return Math.round(sum / vals.length * 10) / 10;
}

function scoreTone(v) {
  if (v == null) return 'low';
  if (v >= 9) return 'high';
  if (v >= 8) return 'mid';
  return 'low';
}

/* 权限界面：有 VIP 或跑在本地 server.js 上才显示增删改入口 */
function applyModeUI() {
  const editable = canEdit();
  ['addBtn', 'dEdit', 'dDelete', 'dFix'].forEach(function (id) {
    const el = $(id);
    if (el) el.hidden = !editable;
  });
  ['skGoogle', 'skShowapi'].forEach(function (id) {
    const input = $(id);
    const field = input && input.closest('.field');
    if (field) field.hidden = state.readOnly;
  });
  renderVipState();
}

function renderVipState() {
  const stateEl = $('vipState');
  const input = $('skVip');
  const btn = $('vipActivate');
  if (!stateEl || !input || !btn) return;
  const on = !!vipCmd();
  stateEl.textContent = on ? '已激活' : '未激活';
  stateEl.classList.toggle('on', on);
  input.disabled = on;
  input.placeholder = on ? '本机已激活' : '输入指令';
  input.value = '';
  btn.hidden = on;
}

async function activateVip() {
  const input = $('skVip');
  const btn = $('vipActivate');
  const cmd = input.value.trim();
  if (!cmd) { toast('请输入指令'); input.focus(); return; }
  btn.disabled = true;
  btn.textContent = '验证中';
  try {
    await request(VIP_API + '/vip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd: cmd })
    });
    setVipCmd(cmd);
    state.vip = true;
    applyModeUI();
    toast('VIP 已激活');
    loadBooks();
  } catch (e) {
    input.value = '';
    toast(/Failed to fetch|NetworkError/i.test(e.message) ? '连不上服务，请稍后再试' : '指令不对');
    input.focus();
  } finally {
    btn.disabled = false;
    btn.textContent = '激活';
  }
}

async function initVip() {
  if (!vipCmd()) return;
  state.vip = true;
  try {
    await request(VIP_API + '/vip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd: vipCmd() })
    });
  } catch (e) {
    /* 指令被改过才清掉；单纯连不上网络时保留，等下次有网再用 */
    if (/指令/.test(e.message)) {
      setVipCmd('');
      state.vip = false;
    }
  }
  applyModeUI();
}

async function loadBooks() {
  if (state.vip) {
    try {
      const data = await vipRequest('/books?hall=' + HALL);
      state.books = Array.isArray(data) ? data : (data.books || []);
      render();
      return;
    } catch (e) {
      /* Worker 不通时退回静态文件，仍可只读浏览 */
    }
  }
  try {
    state.books = await request('/api/books?hall=' + HALL);
  } catch (e) {
    const res = await fetch('data/children.json', { cache: 'no-cache' }).catch(function () { return null; });
    if (!res || !res.ok) { toast('读取失败：数据文件无法加载'); return; }
    try {
      state.books = await res.json();
    } catch (e2) {
      toast('读取失败：数据文件格式异常');
      return;
    }
    state.readOnly = true;
    applyModeUI();
  }
  render();
}

function inAgeBand(book, band) {
  if (!band) return true;
  const m = startMonths(book);
  if (m == null) return false;
  const p = band.split('-');
  return m >= Number(p[0]) && m < Number(p[1]);
}

function visibleBooks() {
  const query = $('search').value.trim().toLowerCase();
  const category = $('categoryFilter').value;
  const band = $('ageFilter').value;
  return state.books.filter(function (book) {
    if (category && book.category !== category) return false;
    if (!inAgeBand(book, band)) return false;
    if (!query) return true;
    return [book.title, book.subtitle, creatorText(book), book.series, book.note,
      book.summary, book.publisher, book.isbn, book.year, book.originalTitle,
      (book.tags || []).join(' ')].join(' ').toLowerCase().indexOf(query) >= 0;
  });
}

function fillOptions(selectId, values, allLabel) {
  const select = $(selectId);
  const current = select.value;
  select.innerHTML = '<option value="">' + allLabel + '</option>' + values.map(function (v) {
    return '<option value="' + esc(v) + '"' + (v === current ? ' selected' : '') + '>' + esc(v) + '</option>';
  }).join('');
}

function renderFilterChips() {
  const chips = [];
  const query = $('search').value.trim();
  if (query) chips.push({ k: 'search', label: query });
  if ($('categoryFilter').value) chips.push({ k: 'category', label: $('categoryFilter').value });
  const ageSel = $('ageFilter');
  if (ageSel.value) chips.push({ k: 'age', label: ageSel.options[ageSel.selectedIndex].text });
  const box = $('filterChips');
  box.hidden = !chips.length;
  box.innerHTML = chips.map(function (c) {
    return '<button class="chip-btn" data-k="' + c.k + '">' + esc(c.label) +
      '<span aria-hidden="true">×</span></button>';
  }).join('');
}

function clearFilter(k) {
  if (k === 'search') $('search').value = '';
  if (k === 'category') $('categoryFilter').value = '';
  if (k === 'age') $('ageFilter').value = '';
  render();
}

/* ---------- 导出（JSON / Markdown）---------- */

function pad2(n) { return (n < 10 ? '0' : '') + n; }

function stamp() {
  const d = new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
    ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

function fileStamp() {
  const d = new Date();
  return '' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate());
}

function download(name, text, mime) {
  const url = URL.createObjectURL(new Blob([text], { type: mime + ';charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
}

function exportJSON() {
  const age = kidAge();
  const data = {
    app: '家庭书房',
    hall: '儿童馆',
    exportedAt: new Date().toISOString(),
    childAge: age,
    childAgeLabel: ageLabel(age),
    count: state.books.length,
    books: state.books
  };
  download('家庭书房-儿童馆-' + fileStamp() + '.json', JSON.stringify(data, null, 2), 'application/json');
  toast('已导出 ' + state.books.length + ' 本 · JSON');
}

function mdCell(v) {
  const s = v == null || v === '' ? '—' : String(v);
  return s.replace(/\|/g, '\\|').replace(/\s*\n+\s*/g, ' ');
}

function exportMD() {
  const head = ['共 ' + state.books.length + ' 本', '导出时间 ' + stamp()];
  const age = kidAge();
  if (age != null) head.push('孩子 ' + ageLabel(age));

  const lines = ['# 家庭书房 · 儿童馆书单', '', head.join(' · '), ''];

  groupByAge(state.books).forEach(function (g) {
    const books = g.books.slice().sort(function (a, b) {
      return (bookScore(b) == null ? -1 : bookScore(b)) - (bookScore(a) == null ? -1 : bookScore(a));
    });
    lines.push('## ' + (g.title || '未标年龄') + '（' + books.length + ' 本）');
    lines.push('');
    lines.push('| 书名 | 著者 | 出版社 | 出版年 | 适龄度 | 豆瓣 | 系列 |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    books.forEach(function (b) {
      const s = bookScore(b);
      const db = doubanOf(b);
      lines.push('| ' + [
        mdCell(b.title),
        mdCell((b.authors || []).join('、')),
        mdCell(b.publisher),
        mdCell(b.year),
        s == null ? '—' : s.toFixed(1),
        db ? db.score.toFixed(1) : '—',
        mdCell(b.series)
      ].join(' | ') + ' |');
    });
    lines.push('');
  });

  download('家庭书房-儿童馆-' + fileStamp() + '.md', lines.join('\n'), 'text/markdown');
  toast('已导出 ' + state.books.length + ' 本 · Markdown');
}

function render() {
  refreshSeriesCounts();
  const categories = [];
  state.books.forEach(function (book) {
    if (book.category && categories.indexOf(book.category) < 0) categories.push(book.category);
  });
  const activeCategory = $('categoryFilter').value;
  const seriesList = [];
  state.books.forEach(function (book) {
    if (!book.series) return;
    if (activeCategory && book.category !== activeCategory) return;
    if (seriesList.indexOf(book.series) < 0) seriesList.push(book.series);
  });
  fillOptions('categoryFilter', categories, '全部分类');
  $('categoryOptions').innerHTML = categories.map(function (c) {
    return '<option value="' + esc(c) + '"></option>';
  }).join('');
  $('seriesOptions').innerHTML = seriesList.map(function (s) {
    return '<option value="' + esc(s) + '"></option>';
  }).join('');

  updateKidBadge();

  const filtered = visibleBooks();
  $('count').textContent = '共 ' + filtered.length + ' 本';
  renderFilterChips();

  const box = $('list');

  if (state.seriesView) {
    const inSeries = filtered.filter(function (b) { return b.series === state.seriesView; });
    if (inSeries.length) {
      state.viewIds = inSeries.map(function (b) { return String(b.id); });
      $('count').textContent = '共 ' + inSeries.length + ' 本';
      const first = inSeries[0];
      box.innerHTML = '<div class="series-head">' +
        '<button class="back-btn" data-back>‹ 全部</button>' +
        '<div class="series-head-text">' +
          '<h2 class="series-title">' + esc(state.seriesView) + '</h2>' +
          '<div class="series-meta">' + inSeries.length + ' 本' +
            (first.ageMin != null ? ' · 起读 ' + esc(startAgeLabel(first)) : '') + '</div>' +
        '</div></div>' +
        '<div class="grid">' + inSeries.map(function (b) {
          return bookCardHTML(b, bookScore(b));
        }).join('') + '</div>';
      return;
    }
    state.seriesView = null;
  }

  if (!filtered.length) {
    const hasFilter = $('search').value.trim() || $('categoryFilter').value ||
      $('ageFilter').value;
    state.viewIds = [];
    box.innerHTML = hasFilter
      ? '<div class="empty">没有符合条件的书<button class="empty-btn" id="clearAll">清除筛选</button></div>'
      : '<div class="empty">这里还没有书，点右上角「添加图书」开始</div>';
    return;
  }

  // 按起读月龄切四段；组内先经典后易上手（系列卡与单本混排在同一组里）
  const groups = groupByAge(filtered);
  const ordered = [];

  box.innerHTML = groups.map(function (g) {
    const head = g.title
      ? '<div class="age-head"><span class="age-title">' + esc(g.title) + '</span>' +
        '<span class="age-count">' + g.books.length + ' 本</span></div>'
      : '';
    const inner = buildEntries(g.books).map(function (e) {
      e.books.forEach(function (b) { ordered.push(String(b.id)); });
      return e.type === 'series'
        ? seriesCardHTML(e.name, e.books, e.score)
        : bookCardHTML(e.books[0], e.score);
    }).join('');
    return '<section class="age-group">' + head +
      '<div class="grid">' + inner + '</div></section>';
  }).join('');
  state.viewIds = ordered;
}

/* 按「这本书几岁能开始听懂」切四段。
 * 出版社标的「3–6 岁」跨了三年，81 本共用，按字面分组会切出 12 个碎组；
 * 折算成起读月龄之后，分段与分数单调对应，第一屏也不空。
 */
function groupByAge(list) {
  const buckets = START_BANDS.map(function (b) { return { title: b.title, books: [] }; });
  const unknown = [];
  list.forEach(function (book) {
    const m = startMonths(book);
    if (m == null) { unknown.push(book); return; }
    const i = START_BANDS.findIndex(function (b) { return m < b.until; });
    buckets[i < 0 ? buckets.length - 1 : i].books.push(book);
  });
  const out = buckets.filter(function (g) { return g.books.length; });
  if (unknown.length) out.push({ title: '未标年龄', books: unknown });
  return out;
}

/* 把书单折叠成"条目"：多本系列 = 一个系列条目，其余单本各成一个条目
 * 系列条目与单本条目放在同一张榜上按推荐值混合排序
 */
function buildEntries(list) {
  const seriesMap = new Map();
  list.forEach(function (b) {
    if (!b.series) return;
    if (!seriesMap.has(b.series)) seriesMap.set(b.series, []);
    seriesMap.get(b.series).push(b);
  });
  const entries = [];
  seriesMap.forEach(function (arr, name) {
    if (arr.length > 1) entries.push({ type: 'series', name: name, books: arr, score: seriesScore(arr) });
  });
  list.forEach(function (b) {
    const arr = b.series ? seriesMap.get(b.series) : null;
    if (arr && arr.length > 1) return;
    entries.push({ type: 'book', name: b.title, books: [b], score: bookScore(b) });
  });

  entries.forEach(function (e) {
    // 系列取「有豆瓣分的那些本」的信度均值，单本取自身（仅用于展示）
    const w = e.books.map(doubanWeighted).filter(function (v) { return v != null; });
    e.douban = w.length ? Math.round(w.reduce(function (s, v) { return s + v; }, 0) / w.length * 10) / 10 : null;
    // 同档内排序用的「经典」标记：样本够大的高分之书
    const c = e.books.map(classicOf).filter(function (v) { return v != null; });
    e.classic = c.length ? Math.round(c.reduce(function (s, v) { return s + v; }, 0) / c.length * 10) / 10 : null;
    // 难度：系列取最高（整套里最难的那本决定能不能一起读）
    e.diff = Math.max.apply(null, e.books.map(diffOf));
  });

  /* 顺序 = 适龄度分档 → 同档内大众验证过的经典在前 → 再按难度由易到难 → 书名 */
  entries.sort(function (a, b) {
    const sa = a.score == null ? -1 : a.score;
    const sb = b.score == null ? -1 : b.score;
    if (sa !== sb) return sb - sa;

    if ((a.classic != null) !== (b.classic != null)) return a.classic != null ? -1 : 1;
    if (a.classic != null && b.classic != null && a.classic !== b.classic) return b.classic - a.classic;

    if (a.diff !== b.diff) return a.diff - b.diff;
    return String(a.name).localeCompare(String(b.name), 'zh-Hans-CN');
  });
  return entries;
}

function scoreBadge(v) {
  if (v == null) return '';
  return '<span class="score-badge ' + scoreTone(v) + '">' + v.toFixed(1) + '</span>';
}

function seriesCardHTML(name, books, score) {
  const first = books[0];
  const face = books.filter(function (b) { return String(b.cover || '').trim(); })[0] || first;
  const coverInner = String(face.cover || '').trim()
    ? coverHTML(face)
    : fallbackHTML({ title: name }, false);
  const cats = [];
  books.forEach(function (b) {
    if (b.category && cats.indexOf(b.category) < 0) cats.push(b.category);
  });
  const chips = [];
  if (cats.length === 1) chips.push('<span class="chip">' + esc(cats[0]) + '</span>');
  if (first.ageMin != null) chips.push('<span class="chip">起读 ' + esc(startAgeLabel(first)) + '</span>');
  // 数字统一表示「这套书在书架里共几本」，与单本卡的标签口径一致
  const total = seriesCount(name) || books.length;
  return '<article class="card series-card" data-series="' + esc(name) + '">' +
    '<div class="cover">' + coverInner + scoreBadge(score) +
      '<span class="series-tag" title="' + esc(name) + ' · ' + total + ' 本">系列(' + total + ')</span>' +
    '</div>' +
    '<div class="card-body">' +
      '<div class="card-title" title="' + esc(name) + '">' + esc(name) + '</div>' +
      '<div class="card-author">' +
        esc(books.map(creatorShort).filter(Boolean)[0] || '佚名') +
      '</div>' +
      '<div class="meta">' + chips.join('') + '</div>' +
    '</div></article>';
}

/* 每个系列在书架里有几本，用于「系列(N)」标签 */
let seriesCountMap = {};
function refreshSeriesCounts() {
  seriesCountMap = {};
  state.books.forEach(function (b) {
    if (!b.series) return;
    seriesCountMap[b.series] = (seriesCountMap[b.series] || 0) + 1;
  });
}
function seriesCount(name) { return seriesCountMap[name] || 0; }

function bookCardHTML(book, score) {
  const chips = [];
  if (book.addedAt && Date.now() - Date.parse(book.addedAt) < 7 * 86400000) {
    chips.push('<span class="chip chip-new">新</span>');
  }
  if (book.category) chips.push('<span class="chip">' + esc(book.category) + '</span>');
  if (book.ageMin != null) chips.push('<span class="chip">起读 ' + esc(startAgeLabel(book)) + '</span>');

  // 系列名与书名重复（如"猜猜我有多爱你"整本即系列名）时不再贴标签，避免复读
  const showSeries = book.series && !state.seriesView &&
    book.series !== book.title &&
    String(book.title).indexOf(book.series + '·') !== 0;

  const sCount = seriesCount(book.series);
  const seriesTag = showSeries
    ? '<span class="series-tag" title="' + esc(book.series) + '">系列' + (sCount > 1 ? '(' + sCount + ')' : '') + '</span>'
    : '';

  const shown = state.seriesView && String(book.title).indexOf(state.seriesView + '·') === 0
    ? String(book.title).slice(state.seriesView.length + 1)
    : book.title;

  return '<article class="card" data-id="' + esc(book.id) + '">' +
    '<div class="cover">' + coverHTML(book) + scoreBadge(score) + seriesTag + '</div>' +
    '<div class="card-body">' +
      '<div class="card-title" title="' + esc(book.title) + '">' + esc(shown) + '</div>' +
      '<div class="card-author">' + esc(creatorShort(book) || '佚名') + '</div>' +
      '<div class="meta">' + chips.join('') + '</div>' +
    '</div></article>';
}

function openOverlay(id) { $(id).hidden = false; }
function closeOverlay(id) { $(id).hidden = true; }

function parseAge(text) {
  const m = String(text || '').match(/(\d+)\s*[–\-~～]\s*(\d+)/);
  return {
    ageText: String(text || '').trim(),
    ageMin: m ? Number(m[1]) : null,
    ageMax: m ? Number(m[2]) : null
  };
}

/* ---------- 右侧详情抽屉 ---------- */

function openDrawer() {
  state.drawerOpen = true;
  $('drawerScrim').classList.add('open');
  $('drawer').classList.add('open');
  $('drawer').setAttribute('aria-hidden', 'false');
  document.body.classList.add('drawer-on');
}

function closeDrawer() {
  state.drawerOpen = false;
  state.editingId = '';
  state.fixTarget = null;
  state.fixItems = [];
  $('drawerScrim').classList.remove('open');
  $('drawer').classList.remove('open');
  $('drawer').setAttribute('aria-hidden', 'true');
  document.body.classList.remove('drawer-on');
  showPane('view');
}

/* ---------- 手机端：底部面板下拉关闭 + 搜索栏吸顶投影 ---------- */

(function initMobileBehavior() {
  var drawer = $('drawer');
  var bar = drawer ? drawer.querySelector('#paneView .drawer-bar') : null;
  var isSheet = function () { return window.matchMedia('(max-width: 768px)').matches; };

  if (bar) {
    var startY = 0, delta = 0, dragging = false;

    bar.addEventListener('touchstart', function (e) {
      if (!isSheet() || !state.drawerOpen) return;
      dragging = true; startY = e.touches[0].clientY; delta = 0;
      drawer.style.transition = 'none';
    }, { passive: true });

    bar.addEventListener('touchmove', function (e) {
      if (!dragging) return;
      delta = Math.max(0, e.touches[0].clientY - startY);
      drawer.style.transform = 'translateY(' + delta + 'px)';
    }, { passive: true });

    var endDrag = function () {
      if (!dragging) return;
      dragging = false;
      drawer.style.transition = '';
      drawer.style.transform = '';
      if (delta > 90) closeDrawer();
      delta = 0;
    };
    bar.addEventListener('touchend', endDrag);
    bar.addEventListener('touchcancel', endDrag);
  }

  var toolbar = document.querySelector('.toolbar');
  if (toolbar) {
    var onScroll = function () {
      toolbar.classList.toggle('stuck', toolbar.getBoundingClientRect().top <= 0);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }
})();

function showPane(name) {
  $('paneView').hidden = name !== 'view';
  $('paneForm').hidden = name !== 'form';
  $('paneFix').hidden = name !== 'fix';
}

function formatDate(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
    '-' + String(d.getDate()).padStart(2, '0');
}

function stripSeriesPrefix(book) {
  const t = String(book.title || '');
  const s = book.series || '';
  return s && t.indexOf(s + '·') === 0 ? t.slice(s.length + 1) : t;
}

function renderSiblings(book) {
  const block = $('dSeriesBlock');
  if (!book.series) { block.hidden = true; return; }
  const list = state.books.filter(function (b) {
    return b.series === book.series && String(b.id) !== String(book.id);
  });
  if (!list.length) { block.hidden = true; return; }
  $('dSeriesTitle').textContent = '同系列 · ' + list.length + ' 本';
  $('dSeriesList').innerHTML = list.map(function (b) {
    return '<button type="button" class="d-series-item" data-goto="' + esc(b.id) + '">' +
      '<div class="mini-cover">' + miniCoverHTML(b) + '</div>' +
      '<span>' + esc(stripSeriesPrefix(b)) + '</span></button>';
  }).join('');
  block.hidden = false;
}

function renderAgeBar(book) {
  const box = $('dAge');
  if (book.ageMin == null) { box.hidden = true; return; }
  const MAX = 12;
  const lo = Math.max(0, Math.min(book.ageMin, MAX));
  const rawHi = book.ageMax == null ? book.ageMin : book.ageMax;
  const hi = Math.max(lo, Math.min(rawHi, MAX));
  box.hidden = false;
  $('dAgeText').textContent = book.ageText || (lo + '–' + hi + ' 岁');
  $('dAgeSpan').style.left = (lo / MAX * 100) + '%';
  $('dAgeSpan').style.width = (Math.max(hi - lo, 0.6) / MAX * 100) + '%';

  const lvEl = $('dAgeLv');
  const kidEl = $('dAgeKid');
  const kid = kidAge();
  if (kid == null) {
    kidEl.hidden = true;
    lvEl.textContent = '';
    lvEl.className = 'd-age-lv';
    return;
  }
  kidEl.hidden = false;
  kidEl.style.left = (Math.min(Math.max(kid, 0), MAX) / MAX * 100) + '%';
  lvEl.textContent = ageLabel(kid);
  lvEl.className = 'd-age-lv';
}

/* 难度折算后的起始月龄，用于详情页解释「为什么是这个分」 */
function startAgeLabel(book) {
  if (book.ageMin == null) return '—';
  const m = book.ageMin * 12 + DIFF_OFFSET[diffOf(book)];
  const y = Math.floor(m / 12);
  const mo = m % 12;
  return y + '岁' + (mo ? mo + '个月' : '');
}

/* 孩子现在离这本书的起点还差多久——比分数更直白 */
function gapLabel(book) {
  const age = kidAge();
  if (age == null || book.ageMin == null) return '';
  const loM = book.ageMin * 12 + DIFF_OFFSET[diffOf(book)];
  const hiM = book.ageMax != null ? book.ageMax * 12 : loM + 48;
  const ageM = Math.round(age * 12);
  const fmt = function (m) {
    if (m >= 12) {
      const y = Math.floor(m / 12);
      const mo = m % 12;
      return y + ' 年' + (mo ? mo + ' 个月' : '');
    }
    return m + ' 个月';
  };
  if (ageM < loM) return '还差 ' + fmt(loM - ageM);
  if (ageM > hiM) return '已超 ' + fmt(ageM - hiM);
  return '正合适';
}

function renderScore(book) {
  const box = $('dScore');
  if (!box) return;
  box.hidden = false;
  const total = bookScore(book);
  const num = $('dScoreNum');
  num.textContent = total == null ? '—' : total.toFixed(1);
  num.className = 'd-score-num ' + scoreTone(total);

  const d = diffOf(book);
  const db = doubanOf(book);
  const parts = [
    ['难度', 'D' + d + ' ' + DIFF_LABEL[d]],
    ['起读', startAgeLabel(book) + ' · ' + gapLabel(book)],
    ['豆瓣', db
      ? db.score.toFixed(1) + ' · ' + db.count + '人' + (db.count < DOUBAN_SHOW_MIN ? '（样本少）' : '')
      : '暂无']
  ];
  $('dScoreParts').innerHTML = parts.map(function (p) {
    return '<div class="d-score-part"><span>' + esc(p[0]) + '</span><b>' + esc(p[1]) + '</b></div>';
  }).join('');
}

function openDetail(book) {
  state.detailIndex = state.viewIds.indexOf(String(book.id));
  $('dTitle').textContent = book.title || '';
  const subtitle = String(book.subtitle || '').trim();
  $('dSubtitle').textContent = subtitle;
  $('dSubtitle').hidden = !subtitle;
  $('dCreators').innerHTML = ROLE_LABELS.map(function (r) {
    const list = book[r[0]] || [];
    if (!list.length) return '';
    return '<div class="d-role-row"><span class="d-role">' + r[1] + '</span>' +
      '<span class="d-name">' + esc(list.join('、')) + '</span></div>';
  }).join('');
  $('dCover').innerHTML = coverHTML(book);

  const link = $('dSeriesLink');
  link.hidden = !book.series;
  link.textContent = book.series || '';
  link.dataset.series = book.series || '';

  renderAgeBar(book);
  renderScore(book);

  const facts = [];
  if (book.publisher) facts.push(['出版社', book.publisher]);
  if (book.year) facts.push(['出版年', book.year]);
  if (book.category) facts.push(['分类', book.category]);
  if (book.isbn) facts.push(['ISBN', book.isbn]);
  if (book.originalTitle) facts.push(['原书名', book.originalTitle]);
  if (book.addedAt) facts.push(['收录', formatDate(book.addedAt)]);
  $('dFacts').innerHTML = facts.map(function (f) {
    return '<dt>' + esc(f[0]) + '</dt><dd>' + esc(f[1]) + '</dd>';
  }).join('');
  $('dFacts').hidden = !facts.length;

  $('dTags').innerHTML = (book.tags || []).map(function (t) {
    return '<span class="tag">' + esc(t) + '</span>';
  }).join('');

  const summary = String(book.summary || '').trim();
  $('dSummaryBlock').hidden = !summary;
  $('dSummary').textContent = summary;

  const note = String(book.note || '').trim();
  $('dNoteBlock').hidden = !note;
  $('dNote').textContent = note;

  renderSiblings(book);

  $('dEdit').dataset.id = book.id;
  $('dDelete').dataset.id = book.id;
  $('dFix').dataset.id = book.id;
  state.detailBook = book;
  updateNav();
  $('viewScroll').scrollTop = 0;
  showPane('view');
  openDrawer();
}

function openForm(book) {
  state.editingId = book ? book.id : '';
  $('formTitle').textContent = book ? '编辑图书' : '添加图书';
  $('fId').value = book ? book.id : '';
  $('fTitle').value = book ? book.title || '' : '';
  $('fSubtitle').value = book ? book.subtitle || '' : '';
  $('fAuthors').value = book && book.authors ? book.authors.join('、') : '';
  $('fIllustrators').value = book && book.illustrators ? book.illustrators.join('、') : '';
  $('fTranslators').value = book && book.translators ? book.translators.join('、') : '';
  $('fEditors').value = book && book.editors ? book.editors.join('、') : '';
  $('fPublisher').value = book ? book.publisher || '' : '';
  $('fYear').value = book ? book.year || '' : '';
  $('fIsbn').value = book ? book.isbn || '' : '';
  $('fSeries').value = book ? book.series || '' : '';
  $('fCategory').value = book ? book.category || '' : '';
  $('fAge').value = book ? book.ageText || '' : '';
  $('fDiff').value = String(book && book.difficulty ? book.difficulty : 3);
  $('fTags').value = book && book.tags ? book.tags.join('、') : '';
  $('fOriginalTitle').value = book ? book.originalTitle || '' : '';
  $('fCover').value = book ? book.cover || '' : '';
  $('fSummary').value = book ? book.summary || '' : '';
  $('fNote').value = book ? book.note || '' : '';
  showPane('form');
  openDrawer();
  $('formScroll').scrollTop = 0;
  $('fTitle').focus();
}

function exitForm() {
  if (state.editingId) {
    state.editingId = '';
    showPane('view');
  } else {
    closeDrawer();
  }
}

function updateNav() {
  const total = state.viewIds.length;
  $('dPrev').disabled = state.detailIndex <= 0;
  $('dNext').disabled = state.detailIndex < 0 || state.detailIndex >= total - 1;
  $('dPos').textContent = state.detailIndex >= 0 ? (state.detailIndex + 1) + ' / ' + total : '';
}

function stepDetail(delta) {
  const next = state.detailIndex + delta;
  if (next < 0 || next >= state.viewIds.length) return;
  const book = findBook(state.viewIds[next]);
  if (book) openDetail(book);
}

function findBook(id) {
  return state.books.find(function (b) { return String(b.id) === String(id); });
}

function askDelete(id) {
  const book = findBook(id);
  if (!book) return;
  state.pendingDelete = book.id;
  $('confirmText').textContent = '「' + (book.title || '未命名') + '」将从儿童馆移除。';
  openOverlay('confirmOverlay');
}

$('addBtn').addEventListener('click', function () { openForm(null); });

function closeExportMenu() {
  const menu = $('exportMenu');
  if (menu.hidden) return;
  menu.hidden = true;
  $('exportBtn').setAttribute('aria-expanded', 'false');
}
$('exportBtn').addEventListener('click', function (e) {
  e.stopPropagation();
  const menu = $('exportMenu');
  menu.hidden = !menu.hidden;
  this.setAttribute('aria-expanded', String(!menu.hidden));
});
$('exportMenu').addEventListener('click', function (e) {
  const btn = e.target.closest('[data-fmt]');
  if (!btn) return;
  closeExportMenu();
  if (btn.dataset.fmt === 'json') exportJSON(); else exportMD();
});
document.addEventListener('click', function (e) {
  if (e.target.closest('.menu-wrap')) return;
  closeExportMenu();
});
document.addEventListener('keydown', function (e) {
  if (e.key === 'Escape') closeExportMenu();
});

$('search').addEventListener('input', function () { state.seriesView = null; render(); });
$('categoryFilter').addEventListener('change', function () { state.seriesView = null; render(); });
$('ageFilter').addEventListener('change', function () { state.seriesView = null; render(); });
$('kidBadge').addEventListener('click', openSettings);
$('filterChips').addEventListener('click', function (e) {
  const btn = e.target.closest('.chip-btn');
  if (btn) clearFilter(btn.dataset.k);
});

$('list').addEventListener('click', function (e) {
  if (e.target.closest('[data-back]')) {
    state.seriesView = null;
    render();
    window.scrollTo({ top: state.savedScroll || 0 });
    return;
  }
  if (e.target.id === 'clearAll') {
    $('search').value = '';
    $('categoryFilter').value = '';
    $('ageFilter').value = '';
    render();
    return;
  }
  const card = e.target.closest('.card');
  if (!card) return;
  if (card.dataset.series) {
    state.savedScroll = window.scrollY;
    state.seriesView = card.dataset.series;
    render();
    window.scrollTo({ top: 0 });
    return;
  }
  const book = findBook(card.dataset.id);
  if (book) openDetail(book);
});

$('bookForm').addEventListener('submit', async function (e) {
  e.preventDefault();
  const id = $('fId').value;
  const names = function (v) {
    return v.split(/[、,，]/).map(function (t) { return t.trim(); }).filter(Boolean);
  };
  const book = {
    title: $('fTitle').value.trim(),
    subtitle: $('fSubtitle').value.trim(),
    authors: names($('fAuthors').value),
    illustrators: names($('fIllustrators').value),
    translators: names($('fTranslators').value),
    editors: names($('fEditors').value),
    publisher: $('fPublisher').value.trim(),
    year: $('fYear').value.trim(),
    isbn: $('fIsbn').value.trim().replace(/[-\s]/g, ''),
    series: $('fSeries').value.trim(),
    category: $('fCategory').value.trim(),
    originalTitle: $('fOriginalTitle').value.trim(),
    cover: $('fCover').value.trim(),
    summary: $('fSummary').value.trim(),
    note: $('fNote').value.trim(),
    ageText: '',
    ageMin: null,
    ageMax: null,
    tags: []
  };
  const age = parseAge($('fAge').value);
  book.ageText = age.ageText;
  book.ageMin = age.ageMin;
  book.ageMax = age.ageMax;
  book.tags = $('fTags').value.split(/[、,，]/).map(function (t) { return t.trim(); }).filter(Boolean);
  book.difficulty = Number($('fDiff').value) || 3;
  if (!book.title) { toast('请填写书名'); return; }
  const prev = id ? findBook(id) : null;
  if (prev && prev.addedAt) book.addedAt = prev.addedAt;
  try {
    const url = '/books?hall=' + HALL + (id ? '&id=' + encodeURIComponent(id) : '');
    await writeApi(url, {
      method: id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(book)
    });
    await loadBooks();
    state.editingId = '';
    if (id) {
      const updated = findBook(id);
      if (updated) {
        openDetail(updated);
      } else {
        closeDrawer();
      }
    } else {
      closeDrawer();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    toast(id ? '已保存修改' : '已添加图书');
  } catch (err) {
    toast('保存失败：' + err.message);
  }
});

$('dEdit').addEventListener('click', function () { openForm(findBook(this.dataset.id)); });
$('dDelete').addEventListener('click', function () { askDelete(this.dataset.id); });
$('dPrev').addEventListener('click', function () { stepDetail(-1); });
$('dNext').addEventListener('click', function () { stepDetail(1); });
$('dClose').addEventListener('click', closeDrawer);
$('drawerScrim').addEventListener('click', closeDrawer);
$('formBack').addEventListener('click', exitForm);
$('formCancel').addEventListener('click', exitForm);

$('dSeriesLink').addEventListener('click', function () {
  const name = this.dataset.series;
  if (!name) return;
  closeDrawer();
  state.savedScroll = window.scrollY;
  state.seriesView = name;
  render();
  window.scrollTo({ top: 0 });
});

$('dSeriesList').addEventListener('click', function (e) {
  const btn = e.target.closest('[data-goto]');
  if (!btn) return;
  const book = findBook(btn.dataset.goto);
  if (book) openDetail(book);
});

$('confirmDelete').addEventListener('click', async function () {
  try {
    await writeApi('/books?hall=' + HALL + '&id=' + encodeURIComponent(state.pendingDelete), { method: 'DELETE' });
    closeOverlay('confirmOverlay');
    state.pendingDelete = null;
    closeDrawer();
    await loadBooks();
    toast('已删除');
  } catch (err) {
    toast('删除失败：' + err.message);
  }
});

document.querySelectorAll('[data-close]').forEach(function (btn) {
  btn.addEventListener('click', function () { closeOverlay(btn.closest('.overlay').id); });
});

document.querySelectorAll('.overlay').forEach(function (overlay) {
  overlay.addEventListener('click', function (e) {
    if (e.target === overlay) closeOverlay(overlay.id);
  });
});

document.addEventListener('keydown', function (e) {
  if (e.key === 'Escape') {
    if (!$('confirmOverlay').hidden) { closeOverlay('confirmOverlay'); return; }
    document.querySelectorAll('.overlay').forEach(function (o) { o.hidden = true; });
    if (!state.drawerOpen) return;
    if (!$('paneForm').hidden) { exitForm(); return; }
    if (!$('paneFix').hidden) { showPane('view'); return; }
    closeDrawer();
    return;
  }
  if (!state.drawerOpen || !$('paneForm').hidden || !$('paneFix').hidden) return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); stepDetail(-1); }
  if (e.key === 'ArrowRight') { e.preventDefault(); stepDetail(1); }
});

/* ---------- 设置 ---------- */

async function openSettings() {
  $('skBirthday').value = state.childBirthday || '';
  $('skGoogle').value = '';
  $('skGoogle').placeholder = '粘贴 API key';
  $('skShowapi').value = '';
  $('skShowapi').placeholder = '粘贴 appKey';
  renderVipState();
  openOverlay('settingsOverlay');
  if (state.readOnly) { $('skBirthday').focus(); return; }
  $('skGoogle').focus();
  try {
    const data = await request('/api/keys');
    $('skGoogle').placeholder = data.hasGoogleKey
      ? '已配置 ' + data.googleKeyPreview
      : '粘贴 API key';
    $('skShowapi').placeholder = data.hasShowapiKey
      ? '已配置 ' + data.showapiKeyPreview
      : '粘贴 appKey';
  } catch (e) {
    /* 读取失败时保留默认占位 */
  }
}

async function saveKeys() {
  const google = state.readOnly ? '' : $('skGoogle').value.trim();
  const showapi = state.readOnly ? '' : $('skShowapi').value.trim();
  const birthday = $('skBirthday').value.trim();
  const body = {};
  if (google) body.googleBooksKey = google;
  if (showapi) body.showapiKey = showapi;
  const birthdayChanged = birthday !== (state.childBirthday || '');
  if (!google && !showapi && !birthdayChanged) { toast('没有改动'); return; }

  if (state.readOnly) {
    writeLocalSettings({ childBirthday: birthday, childAge: state.childAge });
    state.childBirthday = birthday;
    updateKidBadge();
    render();
    closeOverlay('settingsOverlay');
    toast('已保存');
    return;
  }

  try {
    if (birthdayChanged) {
      await request('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ childBirthday: birthday, childAge: state.childAge })
      });
      state.childBirthday = birthday;
      updateKidBadge();
      render();
    }
    if (google || showapi) {
      await request('/api/keys', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
    }
    closeOverlay('settingsOverlay');
    toast('已保存');
  } catch (e) {
    toast('保存失败：' + e.message);
  }
}

$('settingsBtn').addEventListener('click', openSettings);
$('saveKeys').addEventListener('click', saveKeys);
$('vipActivate').addEventListener('click', activateVip);
$('skVip').addEventListener('keydown', function (e) {
  if (e.key === 'Enter') { e.preventDefault(); activateVip(); }
});

/* ---------- 搜索添加 ---------- */

function openLookup() {
  $('lookupInput').value = '';
  $('lookupResults').innerHTML = '';
  $('lookupNote').hidden = true;
  openOverlay('lookupOverlay');
  $('lookupInput').focus();
}

function lookupCover(item) {
  const initial = esc(String(item.title || '书').slice(0, 1));
  const fallback = '<div class="cover-fallback" style="' + coverStyle(item) + '"' +
    (item.cover ? ' hidden' : '') + '>' + initial + '</div>';
  if (!item.cover) return fallback;
  return '<img src="' + esc(item.cover) + '" alt="" loading="lazy" ' +
    'onerror="this.hidden=true;this.nextElementSibling.hidden=false">' + fallback;
}

function renderLookup(data) {
  const noteEl = $('lookupNote');
  if (data.note) {
    noteEl.textContent = data.note;
    noteEl.hidden = false;
  } else {
    noteEl.hidden = true;
  }
  if (!data.items || !data.items.length) {
    $('lookupResults').innerHTML = '<div class="lookup-empty">没有结果，换个关键词或直接输 ISBN</div>';
    return;
  }
  state.lookup = data.items;
  $('lookupResults').innerHTML = data.items.map(function (item, i) {
    const meta = [item.publisher, item.year].filter(Boolean).join(' · ');
    return '<div class="lookup-item">' +
      '<div class="lookup-cover">' + lookupCover(item) + '</div>' +
      '<div class="lookup-body">' +
        '<div class="lookup-title">' + esc(item.title) + '</div>' +
        '<div class="lookup-sub">' + esc(item.author || '作者未收录') + '</div>' +
        '<div class="lookup-sub">' + esc(meta || '出版社未收录') +
          (item.isbn ? ' · ' + esc(item.isbn) : '') + '</div>' +
      '</div>' +
      '<button class="btn primary lookup-add" data-index="' + i + '">加入</button>' +
    '</div>';
  }).join('');
}

async function runLookup() {
  const query = $('lookupInput').value.trim();
  if (query.length < 2) { toast('请输入至少 2 个字或完整 ISBN'); return; }
  const btn = $('lookupGo');
  btn.disabled = true;
  btn.textContent = '搜索中';
  $('lookupResults').innerHTML = '';
  try {
    const data = await request('/api/lookup?q=' + encodeURIComponent(query));
    renderLookup(data);
  } catch (e) {
    $('lookupNote').textContent = '搜索失败：' + e.message;
    $('lookupNote').hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = '搜索';
  }
}

async function addFromLookup(index, btn) {
  const item = state.lookup[index];
  if (!item) return;
  const creators = parseCreators(item.author);
  const book = {
    title: item.title,
    subtitle: item.subtitle || '',
    authors: creators.authors,
    illustrators: creators.illustrators,
    translators: creators.translators,
    editors: creators.editors,
    publisher: item.publisher || '',
    year: item.year || '',
    isbn: item.isbn || '',
    series: '',
    category: '',
    originalTitle: item.originalTitle || '',
    cover: item.cover || '',
    summary: item.summary || '',
    note: '',
    ageText: '',
    ageMin: null,
    ageMax: null,
    tags: []
  };
  try {
    await writeApi('/books?hall=' + HALL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(book)
    });
    btn.textContent = '已加入';
    btn.disabled = true;
    toast('已加入儿童馆：' + item.title);
    await loadBooks();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (e) {
    toast('加入失败：' + e.message);
  }
}

$('lookupBtn').addEventListener('click', openLookup);
$('lookupGo').addEventListener('click', runLookup);
$('lookupInput').addEventListener('keydown', function (e) {
  if (e.key === 'Enter') { e.preventDefault(); runLookup(); }
});
$('lookupResults').addEventListener('click', function (e) {
  const btn = e.target.closest('.lookup-add');
  if (btn) addFromLookup(Number(btn.dataset.index), btn);
});

/* ---------- 修正信息：搜索同名书，只补空缺字段 ---------- */

const FIX_LABELS = {
  authors: '著者',
  illustrators: '绘者',
  translators: '译者',
  editors: '编者',
  publisher: '出版社',
  isbn: 'ISBN',
  cover: '封面',
  subtitle: '副标题',
  year: '出版年',
  summary: '简介'
};

function openFix(book) {
  if (!book) return;
  state.fixTarget = book;
  state.fixItems = [];
  $('fixInput').value = book.isbn || book.title || '';
  $('fixResults').innerHTML = '';
  $('fixNote').hidden = true;
  showPane('fix');
  runFixSearch();
}

const FIX_OVERRIDABLE = ['publisher', 'isbn', 'subtitle', 'year', 'summary', 'cover'];

// mode: 'fill' 只补空缺（默认） / 'override' 用搜索结果替换已有值
// 著者/绘者/译者/编者始终只补空缺，避免把拆好的四栏冲掉
function fixPatch(item, book, mode) {
  const patch = {};
  const override = mode === 'override';
  const hasCreator = ['authors', 'illustrators', 'translators', 'editors'].some(function (k) {
    return (book[k] || []).length > 0;
  });
  const author = String(item.author || '').trim();
  if (!hasCreator && author) {
    const c = parseCreators(author);
    if (c.authors.length) patch.authors = c.authors;
    if (c.illustrators.length) patch.illustrators = c.illustrators;
    if (c.translators.length) patch.translators = c.translators;
    if (c.editors.length) patch.editors = c.editors;
  }
  FIX_OVERRIDABLE.forEach(function (k) {
    const cur = String(book[k] || '').trim();
    const val = String(item[k] || '').trim();
    if (!val) return;
    if (!cur || (override && cur !== val)) patch[k] = val;
  });
  return patch;
}

// 搜索结果与当前书不一致的字段，用于在列表里直接对比
function fixDiffs(item, book) {
  const out = [];
  [['publisher', '出版社'], ['year', '出版年'], ['isbn', 'ISBN'], ['subtitle', '副标题']].forEach(function (pair) {
    const cur = String(book[pair[0]] || '').trim();
    const val = String(item[pair[0]] || '').trim();
    if (cur && val && cur !== val) out.push({ label: pair[1], cur: cur, val: val });
  });
  return out;
}

function fixConflicts(item, book) {
  const out = [];
  const author = String(item.author || '').trim();
  if ((book.authors || []).length && author && book.authors.join('、') !== author) out.push('著者');
  ['publisher', 'isbn', 'subtitle', 'year'].forEach(function (k) {
    const cur = String(book[k] || '').trim();
    const val = String(item[k] || '').trim();
    if (cur && val && cur !== val) out.push(FIX_LABELS[k]);
  });
  return out;
}

function looksInLibrary(item) {
  const selfId = state.fixTarget ? String(state.fixTarget.id) : '';
  const isbn = String(item.isbn || '').replace(/[^0-9Xx]/g, '');
  if (isbn && state.books.some(function (b) {
    return String(b.id) !== selfId && String(b.isbn || '').replace(/[^0-9Xx]/g, '') === isbn;
  })) return true;
  const title = String(item.title || '').trim();
  return !!title && state.books.some(function (b) {
    return String(b.id) !== selfId && String(b.title || '').trim() === title;
  });
}

function relevantTo(item, query) {
  const q = String(query || '').replace(/\s+/g, '').toLowerCase();
  if (!q) return true;
  if (/^[0-9x]{10,13}$/.test(q)) return true;
  const t = String(item.title || '').replace(/\s+/g, '').toLowerCase();
  if (!t) return false;
  if (t.indexOf(q) >= 0 || q.indexOf(t) >= 0) return true;
  const chars = Array.from(new Set(q.split('')));
  const hit = chars.filter(function (c) { return t.indexOf(c) >= 0; }).length;
  return chars.length > 0 && hit / chars.length >= 0.6;
}

function renderFix(data) {
  const noteEl = $('fixNote');
  if (data.note) {
    noteEl.textContent = data.note;
    noteEl.hidden = false;
  } else {
    noteEl.hidden = true;
  }
  let items = data.items || [];
  if (!items.length) {
    $('fixResults').innerHTML = '<div class="lookup-empty">没有搜到，换个关键词或直接输 ISBN</div>';
    return;
  }
  const query = $('fixInput').value.trim();
  const hit = items.filter(function (it) { return relevantTo(it, query); });
  if (hit.length) items = hit;

  state.fixItems = items;
  const book = state.fixTarget || {};

  // 能补的排前面
  const decorated = items.map(function (item, i) {
    const fillKeys = Object.keys(fixPatch(item, book, 'fill'));
    const diffs = fixDiffs(item, book);
    return { item: item, index: i, fillKeys: fillKeys, diffs: diffs };
  });
  decorated.sort(function (a, b) {
    const sa = a.fillKeys.length * 2 + a.diffs.length;
    const sb = b.fillKeys.length * 2 + b.diffs.length;
    return sb - sa;
  });

  $('fixResults').innerHTML = decorated.map(function (d) {
    const item = d.item;
    const meta = [item.publisher, item.year].filter(Boolean).join(' · ');
    const flag = looksInLibrary(item) ? '<span class="lookup-flag">已在本馆</span>' : '';
    const src = item.source ? '<span class="fix-src">' + esc(item.source) + '</span>' : '';

    const diffHTML = d.diffs.length
      ? '<div class="fix-diffs">' + d.diffs.map(function (x) {
          return '<div class="fix-diff"><span class="fix-k">' + x.label + '</span>' +
            '<span class="fix-old">' + esc(x.cur) + '</span>' +
            '<span class="fix-arrow">→</span>' +
            '<span class="fix-new">' + esc(x.val) + '</span></div>';
        }).join('') + '</div>'
      : '';

    const chipHTML = d.fillKeys.length
      ? '<div class="fix-chips">' + d.fillKeys.map(function (k) {
          return '<span class="fix-chip">' + FIX_LABELS[k] + '</span>';
        }).join('') + '</div>'
      : '';

    const fillBtn = d.fillKeys.length
      ? '<button class="btn primary lookup-add fix-apply" data-index="' + d.index + '">补充</button>'
      : '<button class="btn lookup-add" disabled>已完整</button>';
    const overBtn = d.diffs.length
      ? '<button class="btn lookup-add fix-override" data-index="' + d.index + '">覆盖</button>'
      : '';

    return '<div class="lookup-item fix-item">' +
      '<div class="lookup-cover">' + lookupCover(item) + '</div>' +
      '<div class="lookup-body">' +
        '<div class="lookup-title">' + esc(item.title) + flag + src + '</div>' +
        '<div class="lookup-sub">' + esc(item.author || '作者未收录') + '</div>' +
        '<div class="lookup-sub">' + esc(meta || '出版社未收录') +
          (item.isbn ? ' · ' + esc(item.isbn) : '') + '</div>' +
        diffHTML + chipHTML +
      '</div>' +
      '<div class="fix-actions">' + fillBtn + overBtn + '</div>' +
    '</div>';
  }).join('');
}

async function runFixSearch() {
  const query = $('fixInput').value.trim();
  if (query.length < 2) { toast('请输入至少 2 个字或完整 ISBN'); return; }
  const btn = $('fixGo');
  btn.disabled = true;
  btn.textContent = '搜索中';
  $('fixResults').innerHTML = '';
  try {
    const data = await request('/api/lookup?q=' + encodeURIComponent(query));
    renderFix(data);
  } catch (e) {
    $('fixNote').textContent = '搜索失败：' + e.message;
    $('fixNote').hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = '搜索';
  }
}

async function applyFix(index, btn, mode) {
  const item = state.fixItems[index];
  const book = state.fixTarget;
  if (!item || !book) return;
  const patch = fixPatch(item, book, mode);
  const keys = Object.keys(patch);
  if (!keys.length) { toast('这本书的信息已经齐了，需要改动请点编辑'); return; }

  // 覆盖会改动已有内容，点两次才生效
  if (mode === 'override' && btn.dataset.confirm !== '1') {
    btn.dataset.confirm = '1';
    btn.textContent = '确认覆盖';
    setTimeout(function () {
      if (btn.dataset.confirm === '1') {
        btn.dataset.confirm = '';
        btn.textContent = '覆盖';
      }
    }, 4000);
    return;
  }

  btn.disabled = true;
  btn.textContent = mode === 'override' ? '覆盖中' : '补充中';
  const merged = Object.assign({}, book, patch);
  try {
    await writeApi('/books?hall=' + HALL + '&id=' + encodeURIComponent(book.id), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(merged)
    });
    const names = keys.map(function (k) { return FIX_LABELS[k]; }).join('、');
    const kept = mode === 'override' ? [] : fixConflicts(item, book);
    const id = book.id;
    await loadBooks();
    toast((mode === 'override' ? '已覆盖：' : '已补充：') + names +
      (kept.length ? '；' + kept.join('、') + '保留原值' : ''));
    const fresh = findBook(id);
    if (fresh) openDetail(fresh); else closeDrawer();
  } catch (e) {
    btn.disabled = false;
    btn.textContent = mode === 'override' ? '覆盖' : '补充';
    toast((mode === 'override' ? '覆盖' : '补充') + '失败：' + e.message);
  }
}

$('dFix').addEventListener('click', function () {
  openFix(state.detailBook || findBook(this.dataset.id));
});
$('fixBack').addEventListener('click', function () { showPane('view'); });
$('fixGo').addEventListener('click', runFixSearch);
$('fixInput').addEventListener('keydown', function (e) {
  if (e.key === 'Enter') { e.preventDefault(); runFixSearch(); }
});
$('fixResults').addEventListener('click', function (e) {
  const fill = e.target.closest('.fix-apply');
  if (fill) { applyFix(Number(fill.dataset.index), fill, 'fill'); return; }
  const over = e.target.closest('.fix-override');
  if (over) applyFix(Number(over.dataset.index), over, 'override');
});

const initialSeries = new URLSearchParams(location.search).get('series');
if (initialSeries) state.seriesView = initialSeries;

initVip().then(loadSettings).then(loadBooks).then(function () {
  const bookId = new URLSearchParams(location.search).get('book');
  if (!bookId) return;
  const book = findBook(bookId);
  if (book) openDetail(book);
});
