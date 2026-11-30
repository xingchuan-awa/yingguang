const fs = require('fs');
const path = require('path');

const UI = __dirname;
const OUT = path.join(UI, 'app-icons');
const SRC = path.join(UI, 'selected-xiaoye');

if (!fs.existsSync(OUT)) fs.mkdirSync(OUT);

const items = [
  { n: '01', name: '两只萤火虫', from: 'orig', author: '小夜' },
  { n: '02', name: '水面倒影', from: 'v2', author: '小夜 原画 / 小满 改小尺寸' },
  { n: '03', name: '从远处走过来的光', from: 'v2', author: '小夜 原画 / 小满 改小尺寸' },
  { n: '04', name: '一群萤火虫', from: 'orig', author: '小夜' },
  { n: '09', name: '光垂下来', from: 'v2', author: '小夜 原画 / 小满 改小尺寸' },
];

for (const it of items) {
  const base = it.from === 'orig'
    ? path.join(SRC, `icon-${it.n}`)
    : path.join(UI, `v2-${Number(it.n)}`);
  for (const ext of ['png', 'svg']) {
    const from = `${base}.${ext}`;
    if (!fs.existsSync(from)) { console.log('缺文件', from); continue; }
    fs.copyFileSync(from, path.join(OUT, `icon-${it.n}.${ext}`));
  }
}

const manifest = {
  appName: '萤光',
  size: 320,
  format: '直角 PNG，圆角交给系统遮罩，导出时不要自己切',
  background: '#0C141A',
  defaultIcon: 'icon-01',
  icons: items.map(it => ({
    file: `icon-${it.n}`,
    name: it.name,
    author: it.author,
    default: it.n === '01',
  })),
};
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

console.log(fs.readdirSync(OUT).sort().join('\n'));
