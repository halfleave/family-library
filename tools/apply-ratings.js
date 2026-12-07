#!/usr/bin/env node
/**
 * 把口碑分（rating）写入 children.json
 *   数据来源两种：
 *     1) 豆瓣实分（从上次抓取的详情页缓存里解析，无需联网）
 *     2) 人工估计（下方 EST 表，来源标注 estimate，界面上会显示“估”）
 *
 * 只新增三个字段，不动任何已有字段：rating / ratingCount / ratingSource
 * 运行： node tools/apply-ratings.js [--write]
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'data', 'children.json');
const CACHE = path.join(ROOT, 'tools', '.cache', 'subject');
const RESULT = path.join(ROOT, 'tools', 'fetch-result.json');
const WRITE = process.argv.includes('--write');

/* ---------- 1. 从缓存读豆瓣实分 ---------- */
const dmap = {};
try {
  const fr = require(RESULT).results || [];
  fr.forEach((x) => {
    if (x.matched && x.matched.id) dmap[x.id] = x.matched.id;
  });
} catch (e) {
  console.warn('读不到 fetch-result.json，跳过豆瓣实分');
}

function doubanRating(bookId) {
  const sid = dmap[bookId];
  if (!sid) return null;
  const f = path.join(CACHE, sid + '_html');
  if (!fs.existsSync(f)) return null;
  const h = fs.readFileSync(f, 'utf8');
  const m = h.match(/rating_num[^>]*>\s*([0-9.]+)/);
  if (!m) return null;
  const p = h.match(/rating_people[^>]*>\s*<span[^>]*>\s*([0-9,]+)/);
  return {
    rating: parseFloat(m[1]),
    count: p ? parseInt(p[1].replace(/,/g, ''), 10) : 0,
    source: 'douban',
  };
}

/* ---------- 2. 估计值表 ----------
 * 原则：有豆瓣实分的绝不覆盖；估计只用于补空白。
 * 估计依据：题材定位 + 出版方口碑 + 是否有可靠第三方评价，避开电商/带货文案。
 * 分档参考：9.0+ 公认经典；8.5-8.9 口碑扎实；8.0-8.4 良好；
 *          7.0-7.9 中规中矩；6.5-6.9 题材实用但艺术性一般；≤6.4 教辅拼盘类
 */
const EST = {
  // ——— 系列 ———
  '亲爱的笨笨猪系列图画书': 8.2,   // 文字版豆瓣 8.2/335 人，图画书版无独立条目
  '神奇校车': 9.3,                 // 桥梁版豆瓣 9.4/889 人
  '宫西达也恐龙系列': 9.0,         // 你看起来好像很好吃 9.1、永远永远爱你 9.1
  '儿童情绪管理与性格培养绘本': 7.8, // 系列内 6 本有豆瓣实分，接近 7.8
  '聪明孩子的十万个为什么': 7.3,   // 版本杂、内容拼凑是常见反馈
  '语言表达·启蒙课': 6.8,
  '勇气和信心培养图画书': 7.3,
  '小牛顿问号探寻': 7.8,
  '我的第一套自我保护意识培养绘本': 7.5,
  '乌鸦开店系列': 8.8,             // 乌鸦面包店 8.8/444 人
  '365 夜童话屋·图话故事': 7.0,
  '大英儿童百科·地球冒险计划': 8.0,
  '小卡车系列绘本': 8.2,           // 豆瓣 8.2
  '沃野图书': 7.0,
  '培养孩子情商的小绘本': 6.8,
  '你好，安东医生': 8.6,
  '全脑培育': 6.5,
  '在教室': 8.0,
  '熊猫日记·启蒙图画书': 7.5,
  '猜猜我有多爱你': 9.4,           // 豆瓣 9.4/17719 人
  '方素珍作品·珍藏版': 7.8,
  '互动式赋能绘本': 6.8,
  '我们的节日': 7.3,
  '开心时机': 6.8,
  '米拉小人': 7.2,
  '画说中国画': 7.0,
  '大卫系列': 8.7,                 // 大卫不可以 8.7/6385 人
  '小怪兽阿蒙': 7.8,
  '绘本中国·心理自助读物': 6.8,
  '勇敢做自己·儿童心理绘本': 6.8,
  '神探迈克狐': 7.8,               // 畅销但文学性评价一般
  '不一样的卡梅拉': 9.4,           // 豆瓣 9.4/2631 人
  '献给孩子的经典丛书·儿童枕边经典书系': 6.5,
  '大语文·小学语文课外阅读经典丛书': 6.5,
  '中华国学经典精粹': 6.5,
  '漫画女孩成长': 6.5,
  '孩子爱看的科学小百科': 6.8,
  '儿童语言表达绘本': 6.5,
  '名师精析导读': 6.2,
  '金波童话散文精选': 8.0,
  '课外阅读经典名著': 6.8,

  // ——— 单本（按 id 兜底）———
  'c036': 7.5,  // 青蛙镜子
  'c037': 7.3,  // 小甲虫的旅行
  'c063': 8.8,  // 小威向前冲
  'c093': 8.6,  // 蚂蚁和西瓜 豆瓣 8.6/627 人
  'c103': 6.8,  // 把时间装进袋子的魔法师
  'c108': 6.5,  // 儿童谜语猜猜猜
  'c115': 8.7,  // 勇气 豆瓣 8.7/1184 人
  'c118': 6.8,  // 自由颂歌
  'c119': 7.6,  // 朋友之书
  'c120': 9.0,  // 活了100万次的猫 豆瓣 9.0/21766 人
  'c123': 7.5,  // 勇敢做自己
  'c124': 8.0,  // 我喜欢自己
  'c129': 7.8,  // 太阳晚上到哪儿去了
  'c131': 8.5,  // 大脚丫跳芭蕾 豆瓣 8.5/1238 人
  'c140': 6.2,  // 自律·改变命运
  'c145': 7.2,  // 小鼹鼠和蝉宝宝
};

// 明确查到评价人数的，单独给人数（用于贝叶斯收缩的置信度）
const EST_COUNT = {
  '猜猜我有多爱你': 17719,
  '不一样的卡梅拉': 2631,
  '神奇校车': 889,
  '乌鸦开店系列': 444,
  '大卫系列': 6385,
  'c093': 627,
  'c115': 1184,
  'c120': 21766,
  'c131': 1238,
  '亲爱的笨笨猪系列图画书': 335,
};

/* ---------- 3. 应用 ---------- */
let raw = JSON.parse(fs.readFileSync(DATA, 'utf8'));
const books = Array.isArray(raw) ? raw : raw.books;

const stat = { douban: 0, estimate: 0, missing: [], existingKept: 0 };
books.forEach((b) => {
  // 已有值一律不动（用户可能手工改过）
  if (b.rating != null && String(b.rating) !== '') {
    stat.existingKept++;
    return;
  }
  const d = doubanRating(b.id);
  if (d) {
    b.rating = d.rating;
    b.ratingCount = d.count;
    b.ratingSource = 'douban';
    stat.douban++;
    return;
  }
  const v = EST[b.id] != null ? EST[b.id] : EST[b.series];
  if (v == null) {
    stat.missing.push(b.id + ' ' + b.title);
    return;
  }
  b.rating = v;
  b.ratingCount = EST_COUNT[b.id] != null ? EST_COUNT[b.id]
    : (EST_COUNT[b.series] != null ? EST_COUNT[b.series] : 0);
  b.ratingSource = 'estimate';
  stat.estimate++;
});

console.log('豆瓣实分:', stat.douban, '| 估计:', stat.estimate, '| 已有保留:', stat.existingKept);
if (stat.missing.length) {
  console.log('仍缺口碑（需要手工补）:');
  stat.missing.forEach((s) => console.log('  ' + s));
}

if (WRITE) {
  const bak = path.join(ROOT, 'backup', 'children-before-rating-' +
    new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14) + '.json');
  fs.mkdirSync(path.dirname(bak), { recursive: true });
  fs.writeFileSync(bak, fs.readFileSync(DATA));
  fs.writeFileSync(DATA, JSON.stringify(Array.isArray(raw) ? books : raw, null, 2));
  console.log('已写入，备份：' + path.relative(ROOT, bak));
} else {
  console.log('（预览模式，未写入；加 --write 生效）');
}
