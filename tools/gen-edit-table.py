# -*- coding: utf-8 -*-
"""生成书单校对表 HTML：170 本全量、可编辑、带校验状态，可导出 JSON 回传。"""
import json, sys, os

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import importlib.util
spec = importlib.util.spec_from_file_location(
    'audit', '/Users/leavehalf/Downloads/work/book/tools/gen-audit-report.py')
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)  # 执行后拿到 audit.V（校验结论）与 audit.books

books = audit.books
V = audit.V

STATUS_NAME = {'OK': '已核实无误', 'DIFF': '有出入', 'PARTIAL': '部分核实', 'UNVERIFIED': '未核实'}

rows = []
for b in books:
    st, note, src = V[b['id']]
    rows.append({
        'id': b['id'],
        'title': b['title'],
        'author': b['author'],
        'publisher': b['publisher'],
        'series': b['series'],
        'ageText': b['ageText'],
        'category': b['category'],
        'tags': '、'.join(b['tags']),
        'note': b['note'],
        'extra': '',          # 用户新补充：实物核对说明
        'status': st,
        'auditNote': note,
        'source': src,
    })

data_json = json.dumps(rows, ensure_ascii=False).replace('</', '<\\/')

HTML = '''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>绘本书单校对表 · 170 本</title>
<style>
:root {
  --bg: #f5f4f2; --card: #ffffff; --line: #e7e4df;
  --text: #3d3833; --muted: #9a938a;
  --accent: #6b7fa3; --accent-soft: #eef1f7;
  --ok-bg: #eef5ee; --ok-tx: #3e7d4e;
  --diff-bg: #fdeeee; --diff-tx: #b4554d;
  --partial-bg: #fdf3e7; --partial-tx: #b07a3a;
  --unv-bg: #f0eff3; --unv-tx: #7c7590;
  --edit-bg: #e8f2ee;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text);
  font: 14px/1.5 -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; }
.wrap { max-width: 1240px; margin: 0 auto; padding: 20px 16px 60px; }
header { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-bottom: 14px; }
h1 { font-size: 18px; margin: 0; }
.sub { color: var(--muted); font-size: 12px; width: 100%; }
.btn { border: 1px solid var(--line); background: var(--card); border-radius: 999px;
  padding: 7px 16px; font-size: 13px; cursor: pointer; color: var(--text); }
.btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
.btn:hover { opacity: .85; }
.spacer { flex: 1; }
.chips { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
.chip { border: 1px solid var(--line); background: var(--card); border-radius: 999px;
  padding: 5px 14px; font-size: 13px; cursor: pointer; color: var(--muted); }
.chip.on { color: var(--text); font-weight: 600; border-color: var(--accent); background: var(--accent-soft); }
.tablecard { background: var(--card); border: 1px solid var(--line); border-radius: 14px; overflow: auto; }
table { border-collapse: collapse; width: 100%; min-width: 1180px; }
thead th { position: sticky; top: 0; background: var(--card); z-index: 2;
  font-size: 12px; color: var(--muted); font-weight: 600; text-align: left;
  padding: 10px 8px; border-bottom: 1px solid var(--line); white-space: nowrap; }
td { border-bottom: 1px solid var(--line); padding: 8px; vertical-align: top; font-size: 13px; }
tr:hover td { background: #fafaf8; }
td.no { color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
td[contenteditable] { min-width: 90px; outline: none; cursor: text; }
td[contenteditable]:focus { background: var(--edit-bg); box-shadow: inset 0 0 0 1.5px var(--accent); border-radius: 4px; }
td.edited { background: var(--edit-bg); }
.tagcol { min-width: 130px; max-width: 200px; }
.badge { display: inline-block; font-size: 11px; padding: 2px 8px; border-radius: 999px; white-space: nowrap; }
.s-OK { background: var(--ok-bg); color: var(--ok-tx); }
.s-DIFF { background: var(--diff-bg); color: var(--diff-tx); }
.s-PARTIAL { background: var(--partial-bg); color: var(--partial-tx); }
.s-UNVERIFIED { background: var(--unv-bg); color: var(--unv-tx); }
.auditline { color: var(--muted); font-size: 11px; line-height: 1.45; margin-top: 4px; max-width: 260px; }
.footer-note { color: var(--muted); font-size: 12px; margin-top: 14px; }
.toast { position: fixed; left: 50%; bottom: 28px; transform: translateX(-50%);
  background: #3d3833; color: #fff; padding: 10px 20px; border-radius: 999px;
  font-size: 13px; opacity: 0; transition: opacity .25s; pointer-events: none; }
.toast.show { opacity: .92; }
@media (max-width: 720px) { .wrap { padding: 12px 10px 40px; } }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>绘本书单校对表</h1>
    <span class="sub" id="progress"></span>
    <span class="spacer"></span>
    <button class="btn" id="exportJson">导出 JSON</button>
    <button class="btn" id="exportCsv">导出 CSV</button>
    <button class="btn" id="copyBtn">复制到剪贴板</button>
  </header>
  <div class="sub">直接点击表格里的文字就能改；补完点「导出 JSON」把文件发回来即可。左边状态色只是标记，改哪本、改什么完全由你决定，不改也行。建议优先补「未核实」和「有出入」里标灰的作者 / 出版社。</div>
  <div class="chips" id="chips"></div>
  <div class="tablecard">
    <table>
      <thead><tr>
        <th>#</th><th>状态</th><th>书名</th><th>作者 / 译者</th><th>出版社</th>
        <th>系列</th><th>适读年龄</th><th>分类</th><th>标签</th><th>备注</th><th>我的补充</th>
      </tr></thead>
      <tbody id="tbody"></tbody>
    </table>
  </div>
  <div class="footer-note">「我的补充」这列是给你随手写的：比如翻实物封面看到的作者、出版社、印刷年龄，或者「这套书单分册名不对，实物是 XX」。写什么都行，导出后会一起带回来。</div>
</div>
<div class="toast" id="toast"></div>

<script type="application/json" id="seed">__DATA__</script>
<script>
const DATA = JSON.parse(document.getElementById('seed').textContent);
const STATUS_NAME = { OK: '已核实无误', DIFF: '有出入', PARTIAL: '部分核实', UNVERIFIED: '未核实' };
const FIELDS = ['title','author','publisher','series','ageText','category','tags','note','extra'];
let filter = 'ALL';
const edited = new Set();

const tbody = document.getElementById('tbody');
const chipsBox = document.getElementById('chips');
const progress = document.getElementById('progress');
const toast = document.getElementById('toast');

function showToast(msg) {
  toast.textContent = msg; toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 1800);
}

function render() {
  tbody.innerHTML = '';
  DATA.forEach((r, idx) => {
    if (filter !== 'ALL' && r.status !== filter) return;
    const tr = document.createElement('tr');
    tr.dataset.id = r.id;
    let html = '<td class="no">' + (idx + 1) + '</td>';
    html += '<td><span class="badge s-' + r.status + '">' + STATUS_NAME[r.status] + '</span>';
    if (r.auditNote && r.status !== 'UNVERIFIED') {
      html += '<div class="auditline">' + esc(r.auditNote) + '</div>';
    }
    html += '</td>';
    for (const f of FIELDS) {
      html += '<td contenteditable="plaintext-only" data-f="' + f + '"' +
        (f === 'tags' ? ' class="tagcol"' : '') + '>' + esc(r[f] || '') + '</td>';
    }
    tr.innerHTML = html;
    tr.querySelectorAll('td[contenteditable]').forEach(td => {
      if (edited.has(r.id + ':' + td.dataset.f)) td.classList.add('edited');
      td.addEventListener('input', () => {
        r[td.dataset.f] = td.textContent.trim();
        edited.add(r.id + ':' + td.dataset.f);
        td.classList.add('edited');
        updateProgress();
      });
    });
    tbody.appendChild(tr);
  });
  updateProgress();
}

function esc(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

function updateProgress() {
  progress.textContent = '共 ' + DATA.length + ' 本 · 已改 ' + edited.size + ' 处';
}

function buildExport() {
  return JSON.stringify(DATA.map(r => ({
    id: r.id, title: r.title, author: r.author, publisher: r.publisher,
    series: r.series, ageText: r.ageText, category: r.category,
    tags: r.tags, note: r.note, extra: r.extra, status: r.status
  })), null, 1);
}

function download(name, text, type) {
  const blob = new Blob([text], { type: type + ';charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

document.getElementById('exportJson').onclick = () => {
  download('书单校对-回传.json', buildExport(), 'application/json');
  showToast('JSON 已导出，把文件发回来即可');
};
document.getElementById('exportCsv').onclick = () => {
  const head = ['id','书名','作者','出版社','系列','适读年龄','分类','标签','备注','我的补充','校验状态'];
  const lines = [head.join(',')];
  DATA.forEach(r => {
    lines.push([r.id, r.title, r.author, r.publisher, r.series, r.ageText,
      r.category, r.tags, r.note, r.extra, STATUS_NAME[r.status]]
      .map(v => '"' + String(v || '').replace(/"/g, '""') + '"').join(','));
  });
  download('书单校对-回传.csv', '\\ufeff' + lines.join('\\n'), 'text/csv');
  showToast('CSV 已导出（Excel 可直接打开）');
};
document.getElementById('copyBtn').onclick = async () => {
  try {
    await navigator.clipboard.writeText(buildExport());
    showToast('已复制全部内容，直接粘贴发给 AI 即可');
  } catch (e) {
    showToast('复制失败，请用「导出 JSON」');
  }
};

/* 状态筛选 */
const counts = { ALL: DATA.length };
DATA.forEach(r => counts[r.status] = (counts[r.status] || 0) + 1);
[['ALL','全部'],['DIFF','有出入 ' + (counts.DIFF||0)],['UNVERIFIED','未核实 ' + (counts.UNVERIFIED||0)],
 ['PARTIAL','部分核实 ' + (counts.PARTIAL||0)],['OK','已核实 ' + (counts.OK||0)]].forEach(([k, label]) => {
  const b = document.createElement('button');
  b.className = 'chip' + (k === 'ALL' ? ' on' : '');
  b.textContent = label;
  b.onclick = () => {
    filter = k;
    chipsBox.querySelectorAll('.chip').forEach(c => c.classList.remove('on'));
    b.classList.add('on');
    render();
  };
  chipsBox.appendChild(b);
});

render();
</script>
</body>
</html>'''

HTML = HTML.replace('__DATA__', data_json)
out = '/Users/leavehalf/Downloads/work/book/书单校对表.html'
open(out, 'w', encoding='utf-8').write(HTML)
print('已生成:', out)
print('状态分布:', {STATUS_NAME[k]: sum(1 for r in rows if r['status'] == k) for k in STATUS_NAME})
