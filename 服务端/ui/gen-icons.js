const sharp = require('/opt/dsh/node_modules/sharp');
const W = 1120, H = 1120, S = 320, GAP = 40, STEP = 360, R = 72;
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

const arts = [
  // 1 光迹
  `<path d="M95 225 C130 200 155 170 175 148" stroke="url(#t)" stroke-width="8" stroke-linecap="round" fill="none"/>
   <circle cx="185" cy="135" r="60" fill="url(#g)"/><circle cx="185" cy="135" r="16" fill="#FFE066"/>`,
  // 2 三点
  `<circle cx="110" cy="105" r="13" fill="#FFD54A" opacity="0.3"/>
   <circle cx="155" cy="150" r="17" fill="#FFD54A" opacity="0.55"/>
   <circle cx="205" cy="205" r="23" fill="#FFE066"/>`,
  // 3 环
  `<circle cx="160" cy="160" r="95" fill="none" stroke="#26363F" stroke-width="6"/>
   <circle cx="160" cy="160" r="72" fill="url(#g)"/><circle cx="160" cy="160" r="22" fill="#FFE066"/>`,
  // 4 窗
  `<rect x="95" y="85" width="130" height="150" rx="10" fill="none" stroke="#3A4A54" stroke-width="7"/>
   <line x1="160" y1="85" x2="160" y2="235" stroke="#3A4A54" stroke-width="6"/>
   <line x1="95" y1="145" x2="225" y2="145" stroke="#3A4A54" stroke-width="6"/>
   <circle cx="198" cy="115" r="34" fill="url(#g)"/><circle cx="198" cy="115" r="9" fill="#FFE066"/>`,
  // 5 波纹
  `<circle cx="160" cy="160" r="18" fill="#FFE066"/>
   <path d="M121 199 A55 55 0 0 1 199 121" stroke="#FFD54A" stroke-width="8" fill="none" stroke-linecap="round" opacity="0.55"/>
   <path d="M96 224 A90 90 0 0 1 224 96" stroke="#FFD54A" stroke-width="7" fill="none" stroke-linecap="round" opacity="0.28"/>`,
  // 6 灯笼
  `<ellipse cx="160" cy="160" rx="62" ry="74" fill="#1B262E" stroke="#3A4A54" stroke-width="6"/>
   <line x1="128" y1="78" x2="192" y2="78" stroke="#3A4A54" stroke-width="7" stroke-linecap="round"/>
   <line x1="128" y1="242" x2="192" y2="242" stroke="#3A4A54" stroke-width="7" stroke-linecap="round"/>
   <circle cx="160" cy="160" r="52" fill="url(#g)"/><circle cx="160" cy="160" r="17" fill="#FFE066"/>`,
  // 7 连线
  `<path d="M95 105 L205 120 L215 205 L115 215 Z" stroke="#3A4A54" stroke-width="3" fill="none"/>
   <circle cx="95" cy="105" r="9" fill="#FFD54A" opacity="0.5"/>
   <circle cx="205" cy="120" r="9" fill="#FFD54A" opacity="0.5"/>
   <circle cx="215" cy="205" r="9" fill="#FFD54A" opacity="0.5"/>
   <circle cx="115" cy="215" r="12" fill="#FFE066"/><circle cx="115" cy="215" r="34" fill="url(#g)"/>`,
  // 8 火柴
  `<line x1="140" y1="245" x2="172" y2="160" stroke="#7A5A2E" stroke-width="10" stroke-linecap="round"/>
   <circle cx="178" cy="122" r="46" fill="url(#g)"/>
   <circle cx="178" cy="124" r="15" fill="#FFE066"/><circle cx="171" cy="104" r="7" fill="#FFD54A" opacity="0.8"/>`,
  // 9 相邻两点
  `<circle cx="105" cy="160" r="16" fill="#FFD54A" opacity="0.4"/>
   <circle cx="190" cy="160" r="60" fill="url(#g)"/><circle cx="190" cy="160" r="26" fill="#FFE066"/>`
];

let body = '';
arts.forEach((a, i) => {
  const x = GAP + (i % 3) * STEP, y = GAP + Math.floor(i / 3) * STEP;
  body += `<g transform="translate(${x},${y})">
    <rect width="${S}" height="${S}" rx="${R}" fill="#101A20"/>${a}
    <text x="${S - 26}" y="${S - 22}" fill="#3E4E57" font-size="24" font-family="sans-serif" text-anchor="end">${i + 1}</text>
  </g>`;
});

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defs}<rect width="${W}" height="${H}" fill="#05080A"/>${body}</svg>`;
require('fs').writeFileSync('icons9.svg', svg);
sharp('icons9.svg').png().toFile('icons9.png').then(i => console.log('ok', i.width, i.height)).catch(e => { console.error(e.message); process.exit(1); });
