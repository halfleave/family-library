const fs = require('fs');
const html = fs.readFileSync('/Users/leavehalf/Downloads/work/book/书单校对表.html', 'utf8');
const m = html.match(/<script type="application\/json" id="seed">([\s\S]*?)<\/script>/);
if (!m) { console.log('未找到 seed'); process.exit(1); }
const rows = JSON.parse(m[1].replace(/<\//g, '</'));
console.log('内嵌数据:', rows.length, '本');
console.log('首行:', rows[0].id, rows[0].title, '| 状态:', rows[0].status, '| 补充列:', 'extra' in rows[0]);
const c = {};
rows.forEach(r => c[r.status] = (c[r.status] || 0) + 1);
console.log('状态分布:', c);
const unv = rows.find(r => r.id === 'c002');
console.log('未核实示例:', unv.title, '|', unv.author, '|', unv.publisher, '|', unv.ageText);
const diff = rows.find(r => r.id === 'c065');
console.log('有出入示例:', diff.title, '|', diff.author, '|', diff.publisher, '|', diff.ageText, '| 说明:', diff.auditNote.slice(0, 40));
