/**
 * 家庭书房 · VIP 服务（Cloudflare Worker）
 *
 * 作用：让书本数据以 GitHub 仓库为唯一存放地。
 *   读：GET /books            → 直接返回 data/children.json 的内容
 *   写：POST/PUT/DELETE /books → 改完提交一次到仓库（Pages 随后自动重建）
 *   验：POST /vip {cmd}        → 校验指令是否正确
 *
 * 需要在 Worker 的「设置 → 变量和机密」里配置 4 个值：
 *   VIP_CMD    你自己定的指令（选「机密」类型）
 *   GH_TOKEN    GitHub 细粒度令牌，只给 family-library 仓库 Contents 读写（选「机密」）
 *   GH_REPO     halfleave/family-library
 *   GH_BRANCH   main
 */

const DATA_PATH = 'data/children.json';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-VIP',
  'Access-Control-Max-Age': '86400'
};

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }, CORS)
  });
}

function sameSecret(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function b64ToBytes(b64) {
  const bin = atob(String(b64).replace(/\s/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes) {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

function ghHeaders(env) {
  return {
    Authorization: 'Bearer ' + env.GH_TOKEN,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'family-library-vip'
  };
}

function dataUrl(env) {
  return 'https://api.github.com/repos/' + env.GH_REPO + '/contents/' + DATA_PATH +
    '?ref=' + (env.GH_BRANCH || 'main');
}

async function readFile(env) {
  const res = await fetch(dataUrl(env), { headers: ghHeaders(env) });
  if (!res.ok) throw new Error('读取仓库失败（' + res.status + '），请检查令牌');
  const data = await res.json();
  const text = new TextDecoder().decode(b64ToBytes(data.content || ''));
  return { books: JSON.parse(text), sha: data.sha };
}

async function writeFile(env, books, sha, message) {
  const body = JSON.stringify({
    message: message,
    content: bytesToB64(new TextEncoder().encode(JSON.stringify(books, null, 2))),
    sha: sha,
    branch: env.GH_BRANCH || 'main'
  });
  const res = await fetch('https://api.github.com/repos/' + env.GH_REPO + '/contents/' + DATA_PATH, {
    method: 'PUT',
    headers: Object.assign({ 'Content-Type': 'application/json' }, ghHeaders(env)),
    body: body
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error('写入仓库失败（' + res.status + '）' + detail.slice(0, 100));
  }
  return res.json();
}

/* 两个设备同时改时 GitHub 会拒绝旧 sha，这里重读一次再试 */
async function commit(env, mutate, message) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await readFile(env);
    const result = mutate(current.books);
    if (!result) return null;
    try {
      await writeFile(env, result.books, current.sha, message);
      return result.payload;
    } catch (e) {
      lastError = e;
      if (!/409|422/.test(e.message)) throw e;
    }
  }
  throw lastError;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    try {
      if (path === '/vip') {
        if (request.method !== 'POST') return json({ error: '方法不支持' }, 405);
        const body = await request.json().catch(function () { return {}; });
        if (!env.VIP_CMD) return json({ error: '服务还没设置指令' }, 500);
        if (!sameSecret(String(body.cmd || ''), env.VIP_CMD)) return json({ error: '指令不对' }, 401);
        return json({ ok: true });
      }

      if (path !== '/books') return json({ error: 'not found' }, 404);

      if (request.method === 'GET') {
        const data = await readFile(env);
        return json(data.books);
      }

      const ok = sameSecret(request.headers.get('X-VIP') || '', env.VIP_CMD || '');
      if (!ok) return json({ error: '指令不对' }, 401);

      const id = url.searchParams.get('id') || '';

      if (request.method === 'POST') {
        const book = await request.json().catch(function () { return null; });
        if (!book || !String(book.title || '').trim()) return json({ error: '缺少书名' }, 400);
        const added = await commit(env, function (books) {
          const item = Object.assign({}, book);
          item.id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
          books.push(item);
          return { books: books, payload: item };
        }, '新增《' + book.title + '》');
        return json(added, 201);
      }

      if (request.method === 'PUT') {
        const book = await request.json().catch(function () { return null; });
        if (!book) return json({ error: '没有内容' }, 400);
        const saved = await commit(env, function (books) {
          const index = books.findIndex(function (item) { return String(item.id) === id; });
          if (index < 0) return null;
          const item = Object.assign({}, book);
          item.id = books[index].id;
          if (!item.addedAt && books[index].addedAt) item.addedAt = books[index].addedAt;
          books[index] = item;
          return { books: books, payload: item };
        }, '修改《' + (book.title || id) + '》');
        if (!saved) return json({ error: '没找到这本书' }, 404);
        return json(saved);
      }

      if (request.method === 'DELETE') {
        const removed = await commit(env, function (books) {
          const index = books.findIndex(function (item) { return String(item.id) === id; });
          if (index < 0) return null;
          const gone = books.splice(index, 1)[0];
          return { books: books, payload: gone };
        }, '删除《' + id + '》');
        if (!removed) return json({ error: '没找到这本书' }, 404);
        return json({ ok: true });
      }

      return json({ error: '方法不支持' }, 405);
    } catch (e) {
      return json({ error: e.message || '服务异常' }, 500);
    }
  }
};
