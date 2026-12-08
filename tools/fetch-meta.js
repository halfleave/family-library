#!/usr/bin/env node
/**
 * 抓取书籍元数据（豆瓣为主，按书名搜）
 *
 * 流程：
 *   书名 → 豆瓣搜索接口（移动端，返回里带出版社）→ 挑对的那本
 *        → 抓该条详情页（ISBN / 出版社 / 页数 / 定价 / 简介 / 封面）
 *        → 出版社交叉校验，对不上就不写
 *        → 封面下载到 covers/<id>.jpg
 *
 * 用法：
 *   node tools/fetch-meta.js --limit 10        只跑前 10 本，只看预览
 *   node tools/fetch-meta.js                   跑全部，产出预览
 *   node tools/fetch-meta.js --write           把「当前为空」的字段写进 children.json
 *   node tools/fetch-meta.js --force           忽略缓存重抓
 *   node tools/fetch-meta.js --only c001,c002  只跑指定 id
 *
 * 产出：
 *   tools/fetch-result.json    逐本结果，含判定理由，供人工核对
 *   covers/<id>.jpg            封面
 *   tools/.cache/              原始响应缓存
 *
 * 安全约定：
 *   - 不覆盖任何已有内容，只填空字段
 *   - 出版社对不上的，整本不写，只进报告
 *   - --write 前自动备份到 backup/
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'data', 'children.json');
const RESULT = path.join(ROOT, 'tools', 'fetch-result.json');
const CACHE = path.join(ROOT, 'tools', '.cache');
const COVERS = path.join(ROOT, 'covers');

const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const DESKTOP_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const DELAY = parseInt(process.env.DELAY || '2500', 10);
const BLOCK_WAIT = parseInt(process.env.BLOCK_WAIT || '90000', 10);   // 被限流后等待时长（BLOCK_WAIT=0 即不等待直接跳过）
const MAX_BLOCK_WAIT = parseInt(process.env.MAX_BLOCK_WAIT || '3', 10);   // 连续被挡超过这个次数就收工，保留已抓到的
const BLOCK_SKIP = process.env.BLOCK_SKIP === '1';   // 快速模式：被限流不等待、不重试，直接跳过这本

const argv = process.argv.slice(2);
const flag = (n) => argv.includes('--' + n);
const opt = (n, d) => {
  const i = argv.indexOf('--' + n);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d;
};
const WRITE = flag('write');
const FORCE = flag('force');
const OFFLINE = flag('offline');
const COVERS_ONLY = flag('covers');   // 只补封面，其它字段一律不写
const LIMIT = parseInt(opt('limit', '0'), 10) || 0;
const ONLY = (opt('only', '') || '').split(',').map((s) => s.trim()).filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ensureDir = (p) => { if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true }); };

function norm(s) {
  return String(s || '')
    .replace(/[《》〈〉「」『』（）()\[\]【】·・:：,，.。!！?？"'“”‘’\-\s／/]/g, '')
    .toLowerCase();
}

function dice(a, b) {
  a = norm(a); b = norm(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const grams = (s) => {
    const m = new Map();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2);
      m.set(g, (m.get(g) || 0) + 1);
    }
    return m;
  };
  const ga = grams(a), gb = grams(b);
  let hit = 0, total = 0;
  for (const [g, c] of ga) { total += c; hit += Math.min(c, gb.get(g) || 0); }
  for (const c of gb.values()) total += c;
  return total ? (2 * hit) / total : 0;
}

function cachePath(kind, key) {
  const safe = String(key).replace(/[^\w\u4e00-\u9fa5-]/g, '_').slice(0, 90);
  return path.join(CACHE, kind, safe);
}

// ---------- 豆瓣搜索 ----------
function toItems(data) {
  return ((data && data.subjects && data.subjects.items) || []).map((x) => x.target || {});
}

// 从 search.douban.com 页面里抠 window.__DATA__（花括号配平，避免截断）
function extractData(html) {
  const at = html.indexOf('window.__DATA__');
  if (at < 0) return null;
  const s = html.indexOf('{', at);
  if (s < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let p = s; p < html.length; p++) {
    const ch = html[p];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(html.slice(s, p + 1)); } catch (e) { return null; }
      }
    }
  }
  return null;
}

async function doubanSearch(query) {
  const ck = cachePath('search', query + '.json');
  if (!FORCE && fs.existsSync(ck)) {
    try {
      const cached = JSON.parse(fs.readFileSync(ck, 'utf8'));
      return { items: Array.isArray(cached) ? cached : toItems(cached) };
    } catch (e) {}
  }
  // 纯缓存模式：没有缓存就不发请求
  if (OFFLINE) return { items: [], offline: true };

  let items = [];
  // 主：桌面搜索页（免登录，abstract 里带 作者/绘者/出版社/年月/页数）
  try {
    const res = await fetch('https://search.douban.com/book/subject_search?search_text=' +
      encodeURIComponent(query) + '&cat=1001', {
      headers: { 'User-Agent': DESKTOP_UA, 'Accept-Language': 'zh-CN,zh;q=0.9', Referer: 'https://book.douban.com/' },
    });
    if (res.status === 200) {
      const data = extractData(await res.text());
      if (data && Array.isArray(data.items)) {
        items = data.items.map((it) => ({
          id: String(it.id || ''),
          title: it.title || '',
          card_subtitle: it.abstract || it.abstract_2 || '',
          cover_url: it.cover_url || '',
        })).filter((x) => x.id && x.title);
      }
    }
  } catch (e) {}

  // 备：联想接口（字段更少，但更宽松）
  if (!items.length) {
    try {
      const res = await fetch('https://book.douban.com/j/subject_suggest?q=' + encodeURIComponent(query), {
        headers: { 'User-Agent': DESKTOP_UA, Referer: 'https://book.douban.com/' },
      });
      if (res.status === 200) {
        const arr = await res.json();
        if (Array.isArray(arr)) {
          items = arr.map((it) => ({
            id: String(it.id || ''),
            title: it.title || '',
            card_subtitle: [it.author_name, it.year].filter(Boolean).join(' / '),
            cover_url: it.pic || '',
          })).filter((x) => x.id && x.title);
        }
      }
    } catch (e) {}
  }

  ensureDir(path.dirname(ck));
  // 空结果不缓存：那多半是被限流了，缓存下来会让重跑也查不到
  if (items.length) fs.writeFileSync(ck, JSON.stringify(items));
  await sleep(DELAY);
  return { items, blocked: !items.length };
}

// "白冰 / 江显英 / 中国少年儿童出版社 / 2015-4 / 32"
// 或 "杨红樱 / 2004 / 作家出版社"
function parseSubtitle(sub) {
  const parts = String(sub || '').split('/').map((s) => s.trim()).filter(Boolean);
  const out = { authors: [], year: '', publisher: '', pages: '' };
  for (const p of parts) {
    if (/^\d{4}([-.]\d{1,2})?$/.test(p)) out.year = p;
    else if (/^\d{1,4}$/.test(p)) out.pages = p;
    else if (/出版|书局|书店|公司|社$|Press|Books|Publish/i.test(p)) out.publisher = p;
    else out.authors.push(p);
  }
  out.authors = out.authors.join(' / ');
  return out;
}

function scoreTitle(bookTitle, candTitle) {
  const bt = norm(bookTitle), ct = norm(candTitle);
  if (!bt || !ct) return 0;
  if (bt === ct) return 1;
  const core = norm(String(bookTitle).split(/[·・:：]/).pop());
  if (core.length >= 3 && ct.includes(core)) return 0.92;
  if (ct.includes(bt)) return 0.88;
  if (bt.includes(ct)) return 0.8;
  return dice(bt, ct);
}

// 出版社归一化：去掉「有限公司/集团」等后缀，统一「XX出版社/XX出版集团/XX出版公司」为「XX社」
// 这样 中信出版集团 = 中信出版社，但 湖北少年儿童出版社 ≠ 浙江少年儿童出版社
function pubKey(s) {
  let A = norm(s);
  A = A.replace(/(有限责任公司|股份有限公司|有限公司)$/, '');
  A = A.replace(/(出版集团|出版社|出版公司)$/, '社');
  return A;
}

function pubScore(a, b) {
  // 「待确认」这类占位不算有效出版社，按未知处理
  const isPlaceholder = (v) => /^(待确认|未知|不详|暂无|无)$/.test(String(v || '').trim());
  if (!a || !b || isPlaceholder(a) || isPlaceholder(b)) return null;
  const A = pubKey(a), B = pubKey(b);
  if (!A || !B) return null;
  return A === B ? 1 : 0;
}

// ---------- 豆瓣详情 ----------
async function fetchSubject(id) {
  const ck = cachePath('subject', id + '.html');
  let html;
  if (!FORCE && fs.existsSync(ck)) {
    html = fs.readFileSync(ck, 'utf8');
  } else {
    if (OFFLINE) return { error: 'offline' };
    const res = await fetch('https://book.douban.com/subject/' + id + '/', {
      headers: { 'User-Agent': DESKTOP_UA, 'Accept-Language': 'zh-CN,zh;q=0.9', Referer: 'https://book.douban.com/' },
      redirect: 'follow',
    });
    if (res.status !== 200) { await sleep(DELAY); return { error: 'HTTP ' + res.status }; }
    html = await res.text();
    ensureDir(path.dirname(ck));
    fs.writeFileSync(ck, html);
    await sleep(DELAY);
  }
  return parseSubject(html);
}

function pickField(html, label) {
  const re = new RegExp('<span class="pl">\\s*' + label + ':?\\s*</span>\\s*(?:<a[^>]*>)?([^<]*)', 'i');
  const m = html.match(re);
  return m ? m[1].replace(/&nbsp;/g, ' ').trim() : '';
}

// 按 ISBN 直达：一次请求拿到确切的版本（封面最可靠）
async function fetchSubjectByIsbn(isbn) {
  const clean = String(isbn || '').replace(/[^0-9Xx]/g, '');
  if (!clean) return null;
  const ck = cachePath('isbn', clean + '.html');
  let html;
  if (!FORCE && fs.existsSync(ck)) {
    html = fs.readFileSync(ck, 'utf8');
  } else {
    if (OFFLINE) return null;
    try {
      const res = await fetch('https://book.douban.com/isbn/' + clean + '/', {
        headers: { 'User-Agent': DESKTOP_UA, 'Accept-Language': 'zh-CN,zh;q=0.9', Referer: 'https://book.douban.com/' },
        redirect: 'follow',
      });
      if (res.status !== 200) { await sleep(DELAY); return null; }
      html = await res.text();
      ensureDir(path.dirname(ck));
      fs.writeFileSync(ck, html);
      await sleep(DELAY);
    } catch (e) { return null; }
  }
  const d = parseSubject(html);
  return d && !d.error ? d : null;
}

function parseSubject(html) {
  if (/sec\.douban\.com|异常请求|禁止访问/.test(html)) return { error: '被豆瓣拦截' };
  let publisher = pickField(html, '出版社');
  if (!publisher) {
    const m = html.match(/<span class="pl">\s*出版社:?\s*<\/span>[\s\S]{0,160}?<a[^>]*>([^<]+)<\/a>/);
    if (m) publisher = m[1].trim();
  }
  const intros = [...html.matchAll(/<div class="intro">([\s\S]*?)<\/div>/g)]
    .map((m) => m[1].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const coverM = html.match(/https:\/\/img\d*\.doubanio\.com\/view\/subject\/[a-z]\/public\/[^"'\s]+\.jpg/);
  return {
    isbn: pickField(html, 'ISBN').replace(/[^0-9Xx]/g, ''),
    publisher,
    pubDate: pickField(html, '出版时间'),
    pages: pickField(html, '页数'),
    price: pickField(html, '定价'),
    binding: pickField(html, '装帧'),
    series: pickField(html, '丛书'),
    originalTitle: pickField(html, '原作名'),
    summary: intros[0] || '',
    coverUrl: coverM ? coverM[0] : '',
  };
}

// ---------- 封面 ----------
async function downloadCover(url, id) {
  const dest = path.join(COVERS, id + '.jpg');
  if (!FORCE && fs.existsSync(dest) && fs.statSync(dest).size > 2000) {
    return { file: 'covers/' + id + '.jpg', bytes: fs.statSync(dest).size, skipped: true };
  }
  if (OFFLINE) return { error: 'offline' };
  ensureDir(COVERS);
  const res = await fetch(url, { headers: { 'User-Agent': DESKTOP_UA, Referer: 'https://book.douban.com/' } });
  if (res.status !== 200) return { error: 'HTTP ' + res.status };
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 2000) return { error: '图片过小 ' + buf.length + 'B' };
  fs.writeFileSync(dest, buf);
  return { file: 'covers/' + id + '.jpg', bytes: buf.length };
}

// 封面换大图：/m/ 或 /s/ → /l/
function bigCover(url) {
  return String(url || '').replace(/\/view\/subject\/[ms]\//, '/view/subject/l/');
}

// ---------- 单本处理 ----------
async function processBook(book) {
  const out = {
    id: book.id,
    title: book.title,
    old: {
      isbn: book.isbn || '',
      publisher: book.publisher || '',
      year: book.year || '',
      summary: book.summary || '',
      cover: book.cover || '',
    },
    status: 'no-match',
    reason: '',
    candidates: [],
  };

  const stripP = (s) => String(s).replace(/[！？!?、·・:：,，.。“”"'‘’（）()]/g, '').trim();

  // 只补封面时优先走 ISBN：一次请求、版本确定，最省配额
  if (COVERS_ONLY && book.isbn) {
    const byIsbn = await fetchSubjectByIsbn(book.isbn);
    if (byIsbn && byIsbn.coverUrl) {
      const cv = await downloadCover(byIsbn.coverUrl, book.id);
      if (cv.file) {
        out.status = 'ok';
        out.reason = '按 ISBN 直取';
        out.fields = { cover: cv.file };
        out.coverBytes = cv.bytes || 0;
        return out;
      }
    }
  }


  const raw = [book.title];
  if (String(book.title).includes('·')) {
    const tail = String(book.title).split('·').pop().trim();
    if (tail && tail !== book.title && tail.length >= 2) raw.push(tail);
  }
  for (const q of raw.slice()) {
    const s = stripP(q);
    if (s && s !== q && s.length >= 2) raw.push(s);
  }
  const queries = [...new Set(raw)].slice(0, 3);

  const pool = [];
  const seen = new Set();
  let searched = 0;
  let blockedCount = 0;
  let offlineCount = 0;
  for (const q of queries) {
    const r = await doubanSearch(q);
    searched++;
    if (r.error) { out.reason = '搜索失败 ' + r.error; continue; }
    if (r.blocked) blockedCount++;
    if (r.offline) offlineCount++;
    for (const it of r.items || []) {
      if (!it.id || seen.has(it.id)) continue;
      seen.add(it.id);
      const sub = parseSubtitle(it.card_subtitle);
      const t = scoreTitle(book.title, it.title);
      const p = pubScore(book.publisher, sub.publisher);
      let score = t;
      if (p !== null) score += p >= 0.6 ? 0.3 : -0.45;
      pool.push({ id: it.id, title: it.title, sub, t: Number(t.toFixed(2)), p, score, cover: it.cover_url || '' });
    }
    // 已经有强命中就不用再换关键词搜了，省一次请求
    if (pool.some((c) => c.t >= 0.9)) break;
    if (pool.length >= 6) break;
  }

  pool.sort((a, b) => b.score - a.score);
  out.candidates = pool.slice(0, 4).map((c) => ({
    title: c.title, pub: c.sub.publisher, year: c.sub.year, t: c.t, p: c.p,
  }));

  if (!pool.length) {
    if (!searched || offlineCount === searched) {
      out.status = 'offline-skip';
      out.reason = '无缓存，等联网再抓';
      return out;
    }
    if (blockedCount === searched) {
      out.status = 'blocked';
      out.reason = '豆瓣限流';
      return out;
    }
    out.status = 'no-match';
    out.reason = '豆瓣无结果';
    return out;
  }

  // 只尝试标题基本成立的候选
  const viable = pool.filter((c) => c.t >= 0.8).slice(0, 3);
  if (!viable.length) {
    out.status = 'no-match';
    out.reason = '有 ' + pool.length + ' 个结果但书名都对不上（最高相似度 ' + pool[0].t + '）';
    return out;
  }

  let chosen = null;
  let chosenDetail = null;
  let loosePub = '';
  for (const c of viable) {
    const d = await fetchSubject(c.id);
    if (d.error) continue;
    const p = pubScore(book.publisher, d.publisher);
    // 只补封面时放宽：书名高度吻合就收（封面是给人看的，认得出是哪本就够）
    const loose = COVERS_ONLY && c.t >= 0.88;
    if (p !== null && p < 0.6 && !loose) {
      // 记下「书名对得上但出版社不符」的最优条目，供人工判断
      if (!out.near) {
        out.near = {
          title: c.title,
          doubanPublisher: d.publisher,
          yourPublisher: book.publisher,
          year: (d.pubDate || '').slice(0, 4),
          isbn: d.isbn || '',
          summary: (d.summary || '').slice(0, 120),
          cover: d.coverUrl || bigCover(c.cover),
          url: 'https://book.douban.com/subject/' + c.id + '/',
        };
      }
      out.candidates.push({ reject: c.title, pub: d.publisher, why: '出版社不符' });
      continue;
    }
    chosen = c;
    chosenDetail = d;
    if (p !== null && p < 0.6) loosePub = d.publisher || '';
    break;
  }

  if (!chosen) {
    out.status = 'pub-mismatch';
    out.reason = '书名对得上，但出版社与你的记录不一致，已跳过不写';
    return out;
  }

  const d = chosenDetail;
  out.matched = { id: chosen.id, title: chosen.title, pub: d.publisher, url: 'https://book.douban.com/subject/' + chosen.id + '/' };
  out.fields = {
    isbn: d.isbn || '',
    publisher: d.publisher || '',
    year: (d.pubDate || '').slice(0, 4),
    summary: (d.summary || '').slice(0, 400),
    originalTitle: d.originalTitle || '',
  };
  out.extra = { pages: d.pages, price: d.price, binding: d.binding, series: d.series };

  const coverSrc = d.coverUrl || bigCover(chosen.cover);
  if (coverSrc) {
    const cv = await downloadCover(coverSrc, book.id);
    if (cv.file) { out.fields.cover = cv.file; out.coverBytes = cv.bytes || 0; }
    else out.reason = '封面下载失败：' + cv.error;
  } else {
    out.reason = '无封面图';
  }

  const solid = ['publisher', 'summary', 'cover'].filter((f) => out.fields[f]);
  if (loosePub) out.reason = '出版社是「' + loosePub + '」，只按书名取了封面';
  if (!solid.length) {
    out.status = 'sparse';
    out.reason = '豆瓣条目没填出版社/简介/封面，只拿到 ISBN' + (out.fields.year ? '/年份' : '');
  } else {
    out.status = 'ok';
  }
  return out;
}

// ---------- 主流程 ----------
async function main() {
  let books = JSON.parse(fs.readFileSync(DATA, 'utf8'));
  if (!Array.isArray(books)) books = books.books;
  let todo = books;
  if (ONLY.length) todo = todo.filter((b) => ONLY.includes(b.id));
  if (COVERS_ONLY) {
    // 只补封面：挑出「字段为空」或「文件已丢失」的
    const before = todo.length;
    todo = todo.filter((b) => !(b.cover && fs.existsSync(path.join(ROOT, b.cover))));
    if (before !== todo.length) console.log('已有封面，跳过 ' + (before - todo.length) + ' 本');
  } else if (!flag('all')) {
    // 默认跳过已经补齐的书（ISBN+封面+简介都有），避免重复消耗豆瓣请求
    const before = todo.length;
    todo = todo.filter((b) => !(b.isbn && b.cover && b.summary));
    if (before !== todo.length) console.log('跳过已补齐 ' + (before - todo.length) + ' 本（加 --all 可重抓）');
  }
  if (LIMIT) todo = todo.slice(0, LIMIT);

  ensureDir(CACHE);
  console.log('准备处理 ' + todo.length + ' 本' + (WRITE ? '（将写入）' : '（仅预览）'));
  console.log('');

  // 逐本落盘：中途被打断也不丢已抓到的封面
  const FILLABLE = COVERS_ONLY
    ? ['cover']
    : ['isbn', 'publisher', 'year', 'summary', 'originalTitle', 'cover'];
  let touched = 0, filled = 0;
  let backupPath = '';
  if (WRITE) {
    const backupDir = path.join(ROOT, 'backup');
    ensureDir(backupDir);
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    backupPath = path.join(backupDir, 'children-before-fetch-' + stamp + '.json');
    fs.copyFileSync(DATA, backupPath);
  }
  const applyResult = (r) => {
    if (r.status !== 'ok' || !r.fields) return;
    const book = books.find((x) => x.id === r.id);
    if (!book) return;
    let hit = false;
    for (const f of FILLABLE) {
      const v = r.fields[f];
      if (!v) continue;
      const cur = book[f];
      const empty = Array.isArray(cur) ? !cur.length : !String(cur || '').trim();
      if (empty) { book[f] = v; filled++; hit = true; }
    }
    if (hit) touched++;
    fs.writeFileSync(DATA, JSON.stringify(books, null, 2));
  };

  const results = [];
  let blockStreak = 0;
  for (let i = 0; i < todo.length; i++) {
    const b = todo[i];
    let r;
    try {
      r = await processBook(b);
    } catch (e) {
      r = { id: b.id, title: b.title, status: 'error', reason: e.message };
    }

    // 被限流：等待后重试；连续多次不行就收工，已抓到的照样落盘
    if (r.status === 'blocked') {
      blockStreak++;
      if (BLOCK_SKIP) {
        // 快速模式：不等待，记一笔接着下一本
      } else if (blockStreak <= MAX_BLOCK_WAIT) {
        console.log('  ⏸ 豆瓣限流，等 ' + Math.round(BLOCK_WAIT / 1000) + ' 秒后重试（第 ' + blockStreak + ' 次）');
        await sleep(BLOCK_WAIT);
        try {
          r = await processBook(b);
        } catch (e) {
          r = { id: b.id, title: b.title, status: 'error', reason: e.message };
        }
        if (r.status !== 'blocked') blockStreak = 0;
      } else {
        console.log('');
        console.log('✗ 豆瓣持续限流，先收工。已抓到的会写入，剩余下次重跑（缓存保留，重跑很快）。');
        break;
      }
    } else {
      blockStreak = 0;
    }

    results.push(r);
    const mark = { ok: '✓', sparse: '~', 'pub-mismatch': '≠', 'no-match': '✗', blocked: '⏸', error: 'E' }[r.status] || '-';
    const tail = r.status === 'ok' || r.status === 'sparse'
      ? [(r.fields && r.fields.publisher) || '无社', r.fields && r.fields.summary ? '有简介' : '无简介', r.coverBytes ? Math.round(r.coverBytes / 1024) + 'KB' : '无封面']
      : [r.reason || ''];
    console.log('[' + String(i + 1).padStart(3) + '/' + todo.length + '] ' + mark + ' ' +
      b.id + ' ' + String(b.title).slice(0, 20).padEnd(22) + ' ' + tail.join('  '));

    // 每本都落盘，中途被打断也不丢进度
    fs.writeFileSync(RESULT, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 1));
    if (WRITE) applyResult(r);
  }

  fs.writeFileSync(RESULT, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 1));
  const stat = results.reduce((m, r) => ((m[r.status] = (m[r.status] || 0) + 1), m), {});
  console.log('');
  console.log('结果：', Object.entries(stat).map(([k, v]) => k + ' ' + v).join('  /  '));
  console.log('明细：tools/fetch-result.json');

  if (!WRITE) {
    console.log('');
    console.log('预览完成，children.json 未改动。确认后加 --write 写入。');
    return;
  }

  console.log('写入：' + touched + ' 本、' + filled + ' 个字段（只填空，逐本已落盘）');
  if (backupPath) console.log('备份：' + path.relative(ROOT, backupPath));
}

main().catch((e) => { console.error('✗ ' + e.message); process.exit(1); });
