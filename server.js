'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const PORT = Number(process.env.PORT || 8090);
const HALLS = new Set(['adults', 'children']);
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const KEYS_FILE = path.join(DATA_DIR, 'apikeys.json');
const LOOKUP_CACHE = new Map();
const LOOKUP_TTL = 10 * 60 * 1000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

function dataPath(hall) {
  return path.join(DATA_DIR, hall + '.json');
}

function send(res, code, body, type) {
  res.writeHead(code, {
    'Content-Type': type || 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', function (chunk) {
      raw += chunk;
      if (raw.length > 2000000) req.destroy();
    });
    req.on('end', function () {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function readBooks(hall) {
  const file = dataPath(hall);
  if (!fs.existsSync(file)) return [];
  const text = fs.readFileSync(file, 'utf8').trim();
  if (!text) return [];
  const parsed = JSON.parse(text);
  return Array.isArray(parsed) ? parsed : [];
}

function writeBooks(hall, books) {
  const file = dataPath(hall);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(books, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}

function readSettings() {
  if (!fs.existsSync(SETTINGS_FILE)) return { childAge: null };
  const text = fs.readFileSync(SETTINGS_FILE, 'utf8').trim();
  if (!text) return { childAge: null };
  return JSON.parse(text);
}

function writeSettings(settings) {
  const tmp = SETTINGS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, SETTINGS_FILE);
}

function readApiKeys() {
  if (!fs.existsSync(KEYS_FILE)) return {};
  try {
    return JSON.parse(fs.readFileSync(KEYS_FILE, 'utf8')) || {};
  } catch (e) {
    return {};
  }
}

function writeApiKeys(keys) {
  const tmp = KEYS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(keys, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, KEYS_FILE);
}

function httpGetJson(target, timeoutMs) {
  return new Promise(function (resolve, reject) {
    const req = https.get(target, { headers: { 'User-Agent': 'family-library/1.0' } }, function (res) {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', function (chunk) { raw += chunk; });
      res.on('end', function () {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(raw) });
        } catch (e) {
          reject(new Error('返回非 JSON（HTTP ' + res.statusCode + '）'));
        }
      });
    });
    req.setTimeout(timeoutMs || 12000, function () {
      req.destroy(new Error('请求超时'));
    });
    req.on('error', reject);
  });
}

function asIsbn(query) {
  const raw = String(query || '').replace(/[-\s]/g, '').toUpperCase();
  if (/^(97[89])\d{10}$/.test(raw) || /^\d{9}[\dX]$/.test(raw)) return raw;
  return '';
}

function pickIsbn(ids) {
  if (!Array.isArray(ids)) return '';
  const hit = ids.find(function (i) { return i.type === 'ISBN_13'; }) ||
    ids.find(function (i) { return i.type === 'ISBN_10'; });
  return hit ? hit.identifier : '';
}

function normalizeGoogle(items) {
  return (items || []).map(function (item) {
    const v = item.volumeInfo || {};
    const links = v.imageLinks || {};
    const img = links.thumbnail || links.smallThumbnail || '';
    return {
      title: String(v.title || '').trim(),
      subtitle: String(v.subtitle || '').trim(),
      author: (v.authors || []).join('、'),
      publisher: v.publisher || '',
      year: String(v.publishedDate || '').slice(0, 4),
      isbn: pickIsbn(v.industryIdentifiers),
      cover: img ? String(img).replace(/^http:/, 'https:') : '',
      summary: String(v.description || '').trim()
    };
  }).filter(function (b) { return b.title; });
}

function normalizeOpenLibraryDoc(doc) {
  const cover = doc.cover_i ? 'https://covers.openlibrary.org/b/id/' + doc.cover_i + '-M.jpg' : '';
  const isbnList = Array.isArray(doc.isbn) ? doc.isbn : [];
  const isbn13 = isbnList.find(function (s) { return String(s).length === 13; }) || isbnList[0] || '';
  return {
    title: doc.title || '',
    subtitle: String(doc.subtitle || '').trim(),
    author: (doc.author_name || []).join('、'),
    publisher: (doc.publisher || [])[0] || '',
    year: doc.first_publish_year ? String(doc.first_publish_year) : '',
    isbn: isbn13 ? String(isbn13) : '',
    cover: cover,
    summary: ''
  };
}

function normalizeOpenLibraryIsbn(entry) {
  if (!entry) return [];
  const cover = entry.cover ? (entry.cover.medium || entry.cover.large || entry.cover.small || '') : '';
  return [{
    title: entry.title || '',
    author: (entry.authors || []).map(function (a) { return a.name; }).join('、'),
    publisher: (entry.publishers || []).map(function (p) { return p.name; }).join('、'),
    year: String(entry.publish_date || '').slice(-4),
    isbn: (entry.identifiers && entry.identifiers.isbn_13 && entry.identifiers.isbn_13[0]) || '',
    cover: cover
  }].filter(function (b) { return b.title; });
}

function normalizeShowapi(body) {
  const b = body && body.showapi_res_body;
  if (!b || Number(b.ret_code) !== 0 || !b.data) return null;
  const one = Array.isArray(b.data) ? b.data[0] : b.data;
  if (!one || !String(one.title || '').trim()) return null;
  return {
    title: String(one.title).trim(),
    subtitle: '',
    author: String(one.author || '').trim(),
    publisher: String(one.publisher || '').trim(),
    year: String(one.pubdate || '').slice(0, 4),
    isbn: String(one.isbn || '').trim(),
    cover: String(one.img || '').replace(/^http:/, 'https:'),
    summary: String(one.gist || '').trim(),
    source: 'showapi'
  };
}

/* ---------- 豆瓣读书：中文绘本信息最全，免登录 ---------- */

const DOUBAN_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function httpGetText(target, timeoutMs) {
  return new Promise(function (resolve, reject) {
    let followed = false;
    const go = function (url) {
      const req = https.get(url, {
        headers: {
          'User-Agent': DOUBAN_UA,
          'Accept-Language': 'zh-CN,zh;q=0.9',
          Referer: 'https://book.douban.com/'
        }
      }, function (res) {
        if (!followed && res.statusCode >= 301 && res.statusCode <= 308 && res.headers.location) {
          followed = true;
          res.resume();
          go(res.headers.location);
          return;
        }
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', function (c) { raw += c; });
        res.on('end', function () { resolve({ status: res.statusCode, body: raw }); });
      });
      req.setTimeout(timeoutMs || 12000, function () { req.destroy(new Error('请求超时')); });
      req.on('error', reject);
    };
    go(target);
  });
}

// 从 search.douban.com 页面里抠 window.__DATA__（花括号配平）
function extractDoubanData(html) {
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

function doubanPickField(html, label) {
  const re = new RegExp('<span class="pl">\\s*' + label + ':?\\s*</span>\\s*(?:<a[^>]*>)?([^<]*)', 'i');
  const m = html.match(re);
  return m ? m[1].replace(/&nbsp;/g, ' ').trim() : '';
}

function parseDoubanAbstract(abstract) {
  const parts = String(abstract || '').split('/').map(function (s) { return s.trim(); }).filter(Boolean);
  const out = { authors: [], publisher: '', year: '' };
  parts.forEach(function (p) {
    if (/^\d{4}([-.]\d{1,2})?$/.test(p)) out.year = p.slice(0, 4);
    else if (/^\d{1,4}$/.test(p)) return;
    else if (/出版|书局|书店|公司|社$|Press|Books|Publish/i.test(p)) out.publisher = p;
    else out.authors.push(p);
  });
  return out;
}

async function enrichDoubanSubject(book, id) {
  try {
    const r = await httpGetText('https://book.douban.com/subject/' + id + '/', 12000);
    if (r.status !== 200) return;
    const h = r.body;
    if (!book.isbn) book.isbn = doubanPickField(h, 'ISBN').replace(/[^0-9Xx]/g, '');
    if (!book.publisher) book.publisher = doubanPickField(h, '出版社');
    if (!book.year) book.year = doubanPickField(h, '出版时间').slice(0, 4);
    if (!book.subtitle) book.subtitle = doubanPickField(h, '副标题');
    if (!book.cover) {
      const m = h.match(/https:\/\/img\d*\.doubanio\.com\/view\/subject\/[a-z]\/public\/[^"'\s]+\.jpg/);
      if (m) book.cover = m[0];
    }
    if (!book.summary) {
      const intro = (h.match(/<div class="intro">([\s\S]*?)<\/div>/) || [])[1];
      if (intro) {
        book.summary = intro.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ')
          .replace(/\s+/g, ' ').trim().slice(0, 300);
      }
    }
  } catch (e) { /* 单条失败不影响整体 */ }
}

async function searchDouban(query, limit) {
  const url = 'https://search.douban.com/book/subject_search?search_text=' +
    encodeURIComponent(String(query).trim()) + '&cat=1001';
  let r;
  try { r = await httpGetText(url, 12000); } catch (e) { return []; }
  if (r.status !== 200) return [];
  const data = extractDoubanData(r.body);
  if (!data || !Array.isArray(data.items)) return [];

  const items = data.items.slice(0, limit).map(function (it) {
    const meta = parseDoubanAbstract(it.abstract || it.abstract_2);
    return {
      title: String(it.title || '').trim(),
      subtitle: '',
      author: meta.authors.join('、'),
      publisher: meta.publisher,
      year: meta.year,
      isbn: '',
      cover: String(it.cover_url || '').replace(/^http:/, 'https:'),
      summary: '',
      source: '豆瓣',
      doubanId: String(it.id || '')
    };
  }).filter(function (b) { return b.title; });

  // 前 3 条补 ISBN / 简介 / 出版社（并发，个人使用量很小）
  await Promise.all(items.slice(0, 3).map(function (b) {
    return b.doubanId ? enrichDoubanSubject(b, b.doubanId) : null;
  }));
  items.forEach(function (b) { delete b.doubanId; });
  return items;
}

async function fetchShowapi(isbn, key) {
  if (!isbn || !key) return null;
  const target = 'https://route.showapi.com/1626-1?appKey=' + encodeURIComponent(key) +
    '&isbn=' + encodeURIComponent(isbn);
  try {
    const r = await httpGetJson(target, 8000);
    if (r.status !== 200) return null;
    return normalizeShowapi(r.body);
  } catch (e) {
    return null;
  }
}

function isLatinOnly(s) {
  const t = String(s || '').trim();
  return t.length > 0 && !/[\u4e00-\u9fa5]/.test(t);
}

async function lookupBooks(query, limit) {
  const cacheKey = String(query).toLowerCase() + '|' + limit;
  const cached = LOOKUP_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.at < LOOKUP_TTL) return cached.data;

  const keys = readApiKeys();
  const key = process.env.GOOGLE_BOOKS_KEY || keys.googleBooksKey || '';
  const showapiKey = process.env.SHOWAPI_KEY || keys.showapiKey || '';
  const isbn = asIsbn(query);
  const googleQuery = isbn ? 'isbn:' + isbn : String(query).trim();
  const googleUrl = 'https://www.googleapis.com/books/v1/volumes?printType=books&maxResults=' + limit +
    '&q=' + encodeURIComponent(googleQuery) + (key ? '&key=' + encodeURIComponent(key) : '');

  let items = [];
  let source = 'google';
  let note = '';

  // 0) 豆瓣优先：中文绘本只有它信息全（出版社/简介/封面都有）
  if (isbn || /[\u4e00-\u9fa5]/.test(String(query))) {
    const db = await searchDouban(isbn || String(query).trim(), limit);
    if (db.length) {
      items = db;
      source = 'douban';
      note = '结果来自豆瓣读书';
    }
  }

  // 1) 有 ISBN 且配了中文库：先按条码精确查，中文书的出版社/封面/简介在这里最准
  if (!items.length && isbn && showapiKey) {
    const cn = await fetchShowapi(isbn, showapiKey);
    if (cn) {
      items = [cn];
      source = 'showapi';
    }
  }

  // 2) 中文库没命中（或没配）→ Google Books
  if (!items.length) {
    try {
      const result = await httpGetJson(googleUrl);
      if (result.status === 200) {
        items = normalizeGoogle(result.body.items);
        if (!items.length) note = 'Google Books 没有找到匹配的书';
      } else if (result.status === 429) {
        note = key ? 'Google Books 今日 1000 次配额已用完' : '还没配 Google Books 的 key，共享配额已用完';
      } else {
        const detail = result.body && result.body.error && result.body.error.message
          ? '：' + result.body.error.message : '';
        note = 'Google Books 返回 HTTP ' + result.status + detail;
      }
    } catch (e) {
      note = 'Google Books 请求失败：' + e.message;
    }
  }

  // 3) 书名搜索时，拿 Google 给出的 ISBN 去中文库补出版社/封面/简介（限前 3 条，省额度）
  if (!isbn && items.length && showapiKey) {
    const targets = items.filter(function (b) { return b.isbn; }).slice(0, 3);
    if (targets.length) {
      const rich = await Promise.all(targets.map(function (b) {
        return fetchShowapi(b.isbn, showapiKey);
      }));
      let filled = 0;
      targets.forEach(function (b, i) {
        const cn = rich[i];
        if (!cn) return;
        let touched = false;
        if (!b.publisher && cn.publisher) { b.publisher = cn.publisher; touched = true; }
        if (!b.cover && cn.cover) { b.cover = cn.cover; touched = true; }
        if (!b.summary && cn.summary) { b.summary = cn.summary; touched = true; }
        if (!b.year && cn.year) { b.year = cn.year; touched = true; }
        if (isLatinOnly(b.author) && cn.author) { b.author = cn.author; touched = true; }
        if (touched) filled++;
      });
      if (filled) note = (note ? note + '；' : '') + '出版社、封面、简介由中文书库补齐';
    }
  }

  if (!items.length) {
    source = 'openlibrary';
    try {
      const fallbackUrl = isbn
        ? 'https://openlibrary.org/api/books?format=json&jscmd=data&bibkeys=ISBN:' + encodeURIComponent(isbn)
        : 'https://openlibrary.org/search.json?limit=' + limit +
          '&fields=title,author_name,publisher,first_publish_year,isbn,cover_i&q=' + encodeURIComponent(query);
      const result = await httpGetJson(fallbackUrl);
      if (result.status === 200) {
        items = isbn
          ? normalizeOpenLibraryIsbn(result.body['ISBN:' + isbn])
          : (result.body.docs || []).map(normalizeOpenLibraryDoc).filter(function (b) { return b.title; });
        if (items.length && !note) note = '结果来自 Open Library';
      }
    } catch (e) {
      if (!note) note = 'Open Library 请求失败：' + e.message;
    }
  }

  const seen = new Set();
  items = items.filter(function (b) {
    const sig = b.title + '|' + b.author + '|' + b.publisher;
    if (seen.has(sig)) return false;
    seen.add(sig);
    return true;
  }).slice(0, limit);

  const data = {
    source: source,
    note: note,
    hasKey: Boolean(key),
    hasShowapi: Boolean(showapiKey),
    items: items
  };
  LOOKUP_CACHE.set(cacheKey, { at: Date.now(), data: data });
  return data;
}

function serveStatic(res, urlPath) {
  let rel = decodeURIComponent(urlPath);
  if (rel === '/' || rel === '') rel = '/index.html';
  const full = path.normalize(path.join(ROOT, rel));
  if (full !== ROOT && !full.startsWith(ROOT + path.sep)) {
    return send(res, 403, { error: 'forbidden' });
  }
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    return send(res, 404, { error: 'not found' });
  }
  const type = MIME[path.extname(full).toLowerCase()] || 'application/octet-stream';
  return send(res, 200, fs.readFileSync(full), type);
}

const server = http.createServer(async function (req, res) {
  const url = new URL(req.url, 'http://localhost:' + PORT);

  if (url.pathname.indexOf('/api/') === 0) {
    try {
      if (url.pathname === '/api/settings') {
        if (req.method === 'GET') return send(res, 200, readSettings());
        if (req.method === 'PUT') {
          const patch = await readBody(req);
          const settings = Object.assign({}, readSettings(), patch);
          writeSettings(settings);
          return send(res, 200, settings);
        }
        return send(res, 405, { error: 'method not allowed' });
      }

      if (url.pathname === '/api/keys') {
        if (req.method === 'GET') {
          const keys = readApiKeys();
          const raw = String(keys.googleBooksKey || '');
          const cn = String(keys.showapiKey || '');
          return send(res, 200, {
            hasGoogleKey: Boolean(raw),
            googleKeyPreview: raw ? raw.slice(0, 6) + '…' + raw.slice(-4) : '',
            hasShowapiKey: Boolean(cn),
            showapiKeyPreview: cn ? cn.slice(0, 4) + '…' + cn.slice(-4) : ''
          });
        }
        if (req.method === 'PUT') {
          const body = await readBody(req);
          const keys = readApiKeys();
          if (body.clearGoogleKey) {
            keys.googleBooksKey = '';
          } else if (typeof body.googleBooksKey === 'string' && body.googleBooksKey.trim()) {
            keys.googleBooksKey = body.googleBooksKey.trim();
          }
          if (body.clearShowapiKey) {
            keys.showapiKey = '';
          } else if (typeof body.showapiKey === 'string' && body.showapiKey.trim()) {
            keys.showapiKey = body.showapiKey.trim();
          }
          writeApiKeys(keys);
          const raw = String(keys.googleBooksKey || '');
          const cn = String(keys.showapiKey || '');
          return send(res, 200, {
            hasGoogleKey: Boolean(raw),
            googleKeyPreview: raw ? raw.slice(0, 6) + '…' + raw.slice(-4) : '',
            hasShowapiKey: Boolean(cn),
            showapiKeyPreview: cn ? cn.slice(0, 4) + '…' + cn.slice(-4) : ''
          });
        }
        return send(res, 405, { error: 'method not allowed' });
      }

      if (url.pathname === '/api/lookup') {
        if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' });
        const query = String(url.searchParams.get('q') || '').trim();
        if (query.length < 2) return send(res, 400, { error: '请输入至少 2 个字，或完整 ISBN' });
        const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 8, 1), 20);
        return send(res, 200, await lookupBooks(query, limit));
      }

      if (url.pathname !== '/api/books') return send(res, 404, { error: 'unknown api' });

      const hall = url.searchParams.get('hall');
      if (!HALLS.has(hall)) return send(res, 400, { error: 'invalid hall' });

      if (req.method === 'GET') {
        return send(res, 200, readBooks(hall));
      }

      if (req.method === 'POST') {
        const book = await readBody(req);
        if (!book.title || !String(book.title).trim()) {
          return send(res, 400, { error: 'title required' });
        }
        const books = readBooks(hall);
        book.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        books.push(book);
        writeBooks(hall, books);
        return send(res, 201, book);
      }

      if (req.method === 'PUT') {
        const id = url.searchParams.get('id');
        const book = await readBody(req);
        const books = readBooks(hall);
        const index = books.findIndex(function (item) { return String(item.id) === String(id); });
        if (index < 0) return send(res, 404, { error: 'not found' });
        book.id = books[index].id;
        books[index] = book;
        writeBooks(hall, books);
        return send(res, 200, book);
      }

      if (req.method === 'DELETE') {
        const id = url.searchParams.get('id');
        const books = readBooks(hall);
        const next = books.filter(function (item) { return String(item.id) !== String(id); });
        if (next.length === books.length) return send(res, 404, { error: 'not found' });
        writeBooks(hall, next);
        return send(res, 200, { ok: true });
      }

      return send(res, 405, { error: 'method not allowed' });
    } catch (e) {
      return send(res, 500, { error: e.message });
    }
  }

  return serveStatic(res, url.pathname);
});

server.listen(PORT, function () {
  const address = 'http://localhost:' + PORT;
  console.log('家庭书房已启动：' + address);
  console.log('按 Ctrl+C 停止服务');
  if (!process.env.NO_OPEN) {
    const command = process.platform === 'darwin'
      ? 'open'
      : process.platform === 'win32' ? 'start ""' : 'xdg-open';
    require('child_process').exec(command + ' "' + address + '"', function () {});
  }
});
