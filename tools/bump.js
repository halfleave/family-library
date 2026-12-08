#!/usr/bin/env node
/* 改完 css/js 之后跑一次：node tools/bump.js
 * 给 index.html 里的 style.css / app.js 换上新的版本号，
 * 浏览器和 GitHub Pages 的 4 小时缓存就不会再把旧文件喂给你。
 */
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'index.html');
const now = new Date();
const pad = function (n) { return String(n).padStart(2, '0'); };
const ver = '' + now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) +
  pad(now.getHours()) + pad(now.getMinutes());

let html = fs.readFileSync(file, 'utf8');
const before = html;
html = html.replace(/(css\/style\.css)(\?v=\d+)?/g, '$1?v=' + ver);
html = html.replace(/(js\/app\.js)(\?v=\d+)?/g, '$1?v=' + ver);

if (html === before) {
  console.log('版本号已经是 ' + ver + '，无需改动');
} else {
  fs.writeFileSync(file, html);
  console.log('已把 style.css / app.js 的版本号改成 ' + ver);
}
console.log('接下来：提交并推送，线上约半分钟后生效');
