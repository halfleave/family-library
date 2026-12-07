// 给两馆书目补 isbn 字段（幂等，可重复运行）
const fs = require('fs');
const path = require('path');
const dir = '/Users/leavehalf/Downloads/work/book/data';

['adults.json', 'children.json'].forEach(function (name) {
  const file = path.join(dir, name);
  const books = JSON.parse(fs.readFileSync(file, 'utf8'));
  let added = 0;
  books.forEach(function (b) {
    if (!('isbn' in b)) { added++; }
    b.isbn = b.isbn || '';
  });
  fs.writeFileSync(file, JSON.stringify(books, null, 2) + '\n', 'utf8');
  console.log(name, '共', books.length, '本，新增 isbn 字段', added, '条');
});
