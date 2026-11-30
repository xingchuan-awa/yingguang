const sharp = require('/opt/dsh/node_modules/sharp');

const CELL = 373.33;
const S = 190;          // 每格显示尺寸
const LABEL = 26;       // 标签条高
const GAP = 14;
const PAD = 14;

const MINE = 'icons9.png';
const NIGHT = 'icons-xiaoye.png';
const PICKS = [0, 1, 2, 3, 8];   // 1 2 3 4 9

function labelSvg(w, text) {
  return Buffer.from(`<svg width="${w}" height="${LABEL}" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="${w}" height="${LABEL}" fill="#000000" opacity="0.72"/>
    <text x="${w / 2}" y="${LABEL - 8}" font-family="Noto Sans CJK SC" font-size="16"
          fill="#FFD54A" text-anchor="middle">${text}</text>
  </svg>`);
}

(async () => {
  const blocks = [];   // {buf, row, col}
  for (const [row, [file, tag]] of [[0, [MINE, '我的']], [1, [NIGHT, '小夜']]].map((x, i) => [i, x[1]])) {
    for (let col = 0; col < PICKS.length; col++) {
      const idx = PICKS[col];
      const r = Math.floor(idx / 3), c = idx % 3;
      let buf = await sharp(file)
        .extract({
          left: Math.round(c * CELL), top: Math.round(r * CELL),
          width: Math.round(CELL), height: Math.round(CELL),
        })
        .resize(S, S, { kernel: 'lanczos3' })
        .png().toBuffer();
      buf = await sharp(buf)
        .composite([{ input: labelSvg(S, `${tag} ${idx + 1}`), top: S - LABEL, left: 0 }])
        .png().toBuffer();
      blocks.push({ buf, row, col });
    }
  }

  const W = PAD * 2 + PICKS.length * S + (PICKS.length - 1) * GAP;
  const H = PAD * 2 + 2 * S + GAP;
  const canvas = sharp({
    create: { width: W, height: H, channels: 3, background: '#05080A' },
  });
  await canvas.composite(blocks.map(b => ({
    input: b.buf,
    left: PAD + b.col * (S + GAP),
    top: PAD + b.row * (S + GAP),
  }))).png().toFile(`${__dirname}/picks-compare.png`);
  console.log('ok', W, H);
})();
