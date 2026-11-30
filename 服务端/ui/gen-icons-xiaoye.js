const sharp = require('/opt/dsh/node_modules/sharp');
const fs = require('fs');
const W = 1120, H = 1120, S = 320, GAP = 40, STEP = 360, R = 72;
const BG = '#0C141A';

const defs = `<defs>
<radialGradient id="g" cx="50%" cy="50%" r="50%">
<stop offset="0%" stop-color="#FFE066" stop-opacity="0.55"/>
<stop offset="55%" stop-color="#FFD54A" stop-opacity="0.14"/>
<stop offset="100%" stop-color="#FFD54A" stop-opacity="0"/>
</radialGradient>
<linearGradient id="t" x1="1" y1="0" x2="0" y2="1">
<stop offset="0%" stop-color="#FFE066" stop-opacity="0.9"/>
<stop offset="100%" stop-color="#FFD54A" stop-opacity="0"/>
</linearGradient>
</defs>`;

const arts = [
  // 1 两只萤火虫，各带一段尾巴
  `<path d="M72 196 C88 178 98 158 104 136" stroke="url(#t)" stroke-width="8" stroke-linecap="round" fill="none"/>
   <circle cx="106" cy="126" r="32" fill="url(#g)"/><circle cx="108" cy="118" r="10" fill="#FFE066"/>
   <path d="M168 262 C186 246 198 226 206 204" stroke="url(#t)" stroke-width="9" stroke-linecap="round" fill="none" opacity="0.75"/>
   <circle cx="210" cy="192" r="46" fill="url(#g)"/><circle cx="212" cy="184" r="15" fill="#FFE066"/>`,

  // 2 水面倒影
  `<line x1="36" y1="172" x2="284" y2="172" stroke="#22303A" stroke-width="3"/>
   <circle cx="160" cy="118" r="54" fill="url(#g)"/><circle cx="160" cy="118" r="17" fill="#FFE066"/>
   <ellipse cx="160" cy="218" rx="40" ry="12" fill="#FFE066" opacity="0.06"/>
   <ellipse cx="160" cy="209" rx="20" ry="6" fill="#FFE066" opacity="0.13"/>
   <ellipse cx="160" cy="201" rx="8" ry="3" fill="#FFD54A" opacity="0.3"/>`,

  // 3 从远处走过来的光
  `<path d="M62 258 C104 218 148 176 192 128" stroke="#FFD54A" stroke-width="3" fill="none" opacity="0.22" stroke-dasharray="2 11"/>
   <circle cx="72" cy="250" r="5" fill="#FFD54A" opacity="0.22"/>
   <circle cx="120" cy="208" r="8" fill="#FFD54A" opacity="0.38"/>
   <circle cx="166" cy="162" r="11" fill="#FFD54A" opacity="0.58"/>
   <circle cx="212" cy="112" r="48" fill="url(#g)"/><circle cx="214" cy="108" r="16" fill="#FFE066"/>`,

  // 4 一群萤火虫
  `<circle cx="96" cy="92" r="6" fill="#FFD54A" opacity="0.35"/>
   <circle cx="152" cy="70" r="5" fill="#FFD54A" opacity="0.25"/>
   <circle cx="218" cy="94" r="7" fill="#FFD54A" opacity="0.4"/>
   <circle cx="112" cy="162" r="5" fill="#FFD54A" opacity="0.3"/>
   <circle cx="178" cy="148" r="9" fill="#FFD54A" opacity="0.5"/>
   <circle cx="244" cy="168" r="6" fill="#FFD54A" opacity="0.35"/>
   <circle cx="84" cy="236" r="6" fill="#FFD54A" opacity="0.3"/>
   <circle cx="148" cy="224" r="42" fill="url(#g)"/><circle cx="148" cy="226" r="13" fill="#FFE066"/>
   <circle cx="226" cy="240" r="28" fill="url(#g)" opacity="0.75"/><circle cx="228" cy="242" r="9" fill="#FFE066" opacity="0.92"/>`,

  // 5 手机里住着一个光点
  `<rect x="108" y="42" width="104" height="236" rx="20" fill="#0E171D" stroke="#22303A" stroke-width="7"/>
   <circle cx="160" cy="160" r="52" fill="url(#g)"/><circle cx="160" cy="160" r="16" fill="#FFE066"/>
   <rect x="142" y="52" width="36" height="6" rx="3" fill="#22303A"/>`,

  // 6 两部手机，中间一条线
  `<rect x="44" y="74" width="82" height="172" rx="16" fill="#0E171D" stroke="#22303A" stroke-width="6"/>
   <rect x="194" y="74" width="82" height="172" rx="16" fill="#0E171D" stroke="#22303A" stroke-width="6"/>
   <circle cx="85" cy="160" r="30" fill="url(#g)"/><circle cx="85" cy="160" r="10" fill="#FFE066"/>
   <circle cx="235" cy="160" r="30" fill="url(#g)"/><circle cx="235" cy="160" r="10" fill="#FFE066"/>
   <line x1="132" y1="160" x2="188" y2="160" stroke="#FFD54A" stroke-width="3" opacity="0.5" stroke-dasharray="4 8"/>`,

  // 7 城市里只有一格窗亮着
  `<rect x="52" y="126" width="46" height="148" fill="#1C2C36"/>
   <rect x="108" y="84" width="56" height="190" fill="#22343F"/>
   <rect x="174" y="136" width="44" height="138" fill="#1C2C36"/>
   <rect x="228" y="108" width="40" height="166" fill="#22343F"/>
   <rect x="124" y="110" width="13" height="15" fill="#FFE066" opacity="0.85"/>
   <circle cx="130" cy="117" r="34" fill="url(#g)" opacity="0.85"/>
   <line x1="34" y1="274" x2="286" y2="274" stroke="#22303A" stroke-width="4"/>`,

  // 8 从草里飞起来
  `<path d="M46 288 C56 262 74 240 96 222" stroke="#23353F" stroke-width="5" fill="none" stroke-linecap="round"/>
   <path d="M76 290 C84 258 96 230 112 208" stroke="#23353F" stroke-width="5" fill="none" stroke-linecap="round"/>
   <path d="M108 292 C114 268 122 250 132 236" stroke="#1D2D37" stroke-width="5" fill="none" stroke-linecap="round"/>
   <path d="M272 288 C264 260 250 234 232 214" stroke="#23353F" stroke-width="5" fill="none" stroke-linecap="round"/>
   <path d="M244 290 C236 262 226 240 212 222" stroke="#23353F" stroke-width="5" fill="none" stroke-linecap="round"/>
   <path d="M214 292 C208 272 202 256 196 244" stroke="#1D2D37" stroke-width="5" fill="none" stroke-linecap="round"/>
   <path d="M146 176 C140 188 132 196 122 204" stroke="url(#t)" stroke-width="6" fill="none" stroke-linecap="round"/>
   <circle cx="160" cy="128" r="52" fill="url(#g)"/><circle cx="160" cy="126" r="15" fill="#FFE066"/>`,

  // 9 垂下来的光
  `<circle cx="150" cy="104" r="48" fill="url(#g)"/><circle cx="150" cy="104" r="15" fill="#FFE066"/>
   <line x1="150" y1="124" x2="150" y2="232" stroke="url(#t)" stroke-width="4" opacity="0.55"/>
   <circle cx="150" cy="168" r="3.5" fill="#FFD54A" opacity="0.5"/>
   <circle cx="150" cy="196" r="3" fill="#FFD54A" opacity="0.35"/>
   <circle cx="150" cy="222" r="2.5" fill="#FFD54A" opacity="0.25"/>
   <circle cx="116" cy="148" r="2.5" fill="#FFD54A" opacity="0.3"/>
   <circle cx="188" cy="172" r="3" fill="#FFD54A" opacity="0.3"/>`
];

let body = '';
arts.forEach((a, i) => {
  const x = GAP + (i % 3) * STEP, y = GAP + Math.floor(i / 3) * STEP;
  body += `<g transform="translate(${x},${y})">
    <rect width="${S}" height="${S}" rx="${R}" fill="${BG}"/>${a}
    <text x="${S - 26}" y="${S - 22}" fill="#3E4E57" font-size="24" font-family="sans-serif" text-anchor="end">${i + 1}</text>
  </g>`;
});

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defs}<rect width="${W}" height="${H}" fill="#05080A"/>${body}</svg>`;
const dir = '/sdcard/Download/DSH-Go/dsh-all/live/workspace/yingguang/ui/';
fs.writeFileSync(dir + 'icons-xiaoye.svg', svg);
sharp(dir + 'icons-xiaoye.svg').png().toFile(dir + 'icons-xiaoye.png')
  .then(i => console.log('ok', i.width, i.height))
  .catch(e => { console.error(e.message); process.exit(1); });

// === 星川 2026-11-24 21:1x 选定：1、2、3、4、9（索引 0,1,2,3,8）===
// 单独导出 320x320 直角 PNG，圆角交给系统遮罩
const picked = [0, 1, 2, 3, 8];
const outDir = dir + 'selected-xiaoye/';
fs.mkdirSync(outDir, { recursive: true });
(async () => {
  for (const i of picked) {
    const one = `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">${defs}<rect width="${S}" height="${S}" fill="${BG}"/>${arts[i]}</svg>`;
    const f = outDir + `icon-${String(i + 1).padStart(2, '0')}.png`;
    fs.writeFileSync(f.replace('.png', '.svg'), one);
    await sharp(Buffer.from(one)).png().toFile(f);
    console.log('out', f);
  }
})();
