const sharp = require('/opt/dsh/node_modules/sharp');
const fs = require('fs');

const S = 320;
const BG = '#0C141A';

const defs = `<defs>
<radialGradient id="g" cx="50%" cy="50%" r="50%">
<stop offset="0%" stop-color="#FFE066" stop-opacity="0.5"/>
<stop offset="55%" stop-color="#FFD54A" stop-opacity="0.13"/>
<stop offset="100%" stop-color="#FFD54A" stop-opacity="0"/>
</radialGradient>
<linearGradient id="t" x1="1" y1="0" x2="0" y2="1">
<stop offset="0%" stop-color="#FFD54A" stop-opacity="0.95"/>
<stop offset="100%" stop-color="#FFD54A" stop-opacity="0"/>
</linearGradient></defs>`;

// 6 星芒：中心一点，八道短射线。原来是灯笼，缩下去像眼睛，换掉
const rays = Array.from({ length: 8 }, (_, i) => {
  const a = (i * Math.PI) / 4;
  const x1 = (160 + Math.cos(a) * 48).toFixed(1), y1 = (160 + Math.sin(a) * 48).toFixed(1);
  const x2 = (160 + Math.cos(a) * 96).toFixed(1), y2 = (160 + Math.sin(a) * 96).toFixed(1);
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#FFD54A" stroke-width="7" stroke-linecap="round" opacity="0.72"/>`;
}).join('');

const arts = [
  // 1 光迹（原样：56px 下清楚）
  `<path d="M95 225 C130 200 155 170 175 148" stroke="url(#t)" stroke-width="8" stroke-linecap="round" fill="none"/>
   <circle cx="185" cy="135" r="60" fill="url(#g)"/><circle cx="185" cy="135" r="16" fill="#FFE066"/>`,
  // 2 环（环加粗、提亮；原来 6px #26363F 缩下去几乎看不见）
  `<circle cx="160" cy="160" r="95" fill="none" stroke="#3A4A54" stroke-width="8"/>
   <circle cx="160" cy="160" r="72" fill="url(#g)"/><circle cx="160" cy="160" r="22" fill="#FFE066"/>`,
  // 2 窗 —— 星川 2026-11-24 21:1x 说不好看，砍
  // 3 波纹（原样）
  `<circle cx="160" cy="160" r="18" fill="#FFE066"/>
   <path d="M121 199 A55 55 0 0 1 199 121" stroke="#FFD54A" stroke-width="8" fill="none" stroke-linecap="round" opacity="0.55"/>
   <path d="M96 224 A90 90 0 0 1 224 96" stroke="#FFD54A" stroke-width="7" fill="none" stroke-linecap="round" opacity="0.28"/>`,
  // 5 星芒（换掉原来的灯笼）
  `${rays}<circle cx="160" cy="160" r="58" fill="url(#g)"/><circle cx="160" cy="160" r="22" fill="#FFE066"/>`,
  // 5 火柴 —— 星川 2026-11-24 21:1x 说不好看，砍
  // 6 相邻两点（原样）
  `<circle cx="105" cy="160" r="16" fill="#FFD54A" opacity="0.4"/>
   <circle cx="190" cy="160" r="60" fill="url(#g)"/><circle cx="190" cy="160" r="26" fill="#FFE066"/>`,
];

const NAMES = ['光迹', '环', '波纹', '星芒', '相邻两点'];
const OUT = __dirname + '/app-icons-mine';
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT);

(async () => {
  for (let i = 0; i < arts.length; i++) {
    const n = String(i + 1).padStart(2, '0');
    const svg = `<svg width="${S}" height="${S}" viewBox="0 0 320 320" xmlns="http://www.w3.org/2000/svg">
      ${defs}<rect width="${S}" height="${S}" fill="${BG}"/>${arts[i]}</svg>`;
    fs.writeFileSync(`${OUT}/mine-${n}.svg`, svg);
    const buf = Buffer.from(svg);
    await sharp(buf).png().toFile(`${OUT}/mine-${n}.png`);
    await sharp(buf).resize(56, 56, { kernel: 'lanczos3' }).png().toFile(`${OUT}/mine-${n}-56.png`);
    console.log('mine-' + n, NAMES[i]);
  }
  fs.writeFileSync(`${OUT}/manifest.json`, JSON.stringify({
    appName: '萤光',
    set: '我的（几何）',
    background: BG,
    size: S,
    note: '直角 PNG，圆角交给系统遮罩。砍掉的：三点（跟她那套的 3 撞）、连线（小尺寸糊成一团）、灯笼（缩下去像眼睛，换成星芒）、窗和火柴（星川说不好看）。',
    icons: NAMES.map((name, i) => ({ file: `mine-${String(i + 1).padStart(2, '0')}`, name })),
  }, null, 2) + '\n');
})();
