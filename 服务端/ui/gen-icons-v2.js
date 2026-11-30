const sharp = require('/opt/dsh/node_modules/sharp');
const fs = require('fs');

const BG = '#0C141A';

// 光点：外圈光晕 + 实心圆 + 中心高光
function dot(cx, cy, r, glow = true, opacity = 1) {
  const g = glow
    ? `<circle cx="${cx}" cy="${cy}" r="${r * 2.3}" fill="url(#glow)" opacity="${0.55 * opacity}"/>`
    : '';
  return `${g}
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="#F0CE55" opacity="${opacity}"/>
    <circle cx="${cx}" cy="${cy}" r="${r * 0.45}" fill="#FFF0AC" opacity="${opacity}"/>`;
}

const defs = `
  <radialGradient id="glow">
    <stop offset="0%" stop-color="#FFE066" stop-opacity="0.9"/>
    <stop offset="45%" stop-color="#F2C63E" stop-opacity="0.28"/>
    <stop offset="100%" stop-color="#F2C63E" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="drop" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#FFE066" stop-opacity="0.75"/>
    <stop offset="100%" stop-color="#FFE066" stop-opacity="0"/>
  </linearGradient>
  <filter id="blur" x="-50%" y="-50%" width="200%" height="200%">
    <feGaussianBlur stdDeviation="6"/>
  </filter>`;

function svg(inner) {
  return `<svg width="320" height="320" viewBox="0 0 320 320" xmlns="http://www.w3.org/2000/svg">
    <defs>${defs}</defs>
    <rect width="320" height="320" fill="${BG}"/>
    ${inner}
  </svg>`;
}

// 2 水面倒影：横线缩到 62%、下移；倒影用模糊光斑，不画清晰的椭圆边
const icon2 = svg(`
  ${dot(160, 108, 30)}
  <line x1="62" y1="172" x2="258" y2="172" stroke="#3A4C57" stroke-width="3"/>
  <ellipse cx="160" cy="204" rx="36" ry="11" fill="#F0CE55" opacity="0.42" filter="url(#blur)"/>
  <ellipse cx="160" cy="206" rx="60" ry="20" fill="url(#glow)" opacity="0.20"/>
`);

// 3 从远处走来的光：4 点减到 3 点，大小差拉大
const icon3 = svg(`
  ${dot(238, 100, 38)}
  ${dot(142, 184, 17)}
  ${dot(74, 250, 8)}
`);

// 9 光垂下来：光点加大，竖线加粗渐隐，底下一滴落下来的光
const icon9 = svg(`
  ${dot(160, 92, 34)}
  <rect x="154" y="126" width="12" height="124" rx="6" fill="url(#drop)"/>
  <circle cx="160" cy="262" r="12" fill="#F0CE55" opacity="0.92"/>
  <circle cx="160" cy="262" r="32" fill="url(#glow)" opacity="0.42"/>
`);

(async () => {
  const jobs = [['2', icon2], ['3', icon3], ['9', icon9]];
  for (const [n, s] of jobs) {
    const buf = Buffer.from(s);
    fs.writeFileSync(`${__dirname}/v2-${n}.svg`, s);
    await sharp(buf).png().toFile(`${__dirname}/v2-${n}.png`);
    // 顺手缩一张 56 的看效果
    await sharp(buf).resize(56, 56, { kernel: 'lanczos3' }).png().toFile(`${__dirname}/v2-${n}-56.png`);
    console.log('v2-' + n);
  }
})();
