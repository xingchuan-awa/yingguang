const sharp = require('/opt/dsh/node_modules/sharp');

const CELL = 373.33;
const S = 200, GAP = 12, PAD = 12;

// 五个：1 两只萤火虫、2 水面、3 远处走来、4 一群、9 光垂下
// 1 和 4 用原图（本来就站得住），2/3/9 用修订版
const ITEMS = [
  { id: '1', src: 'orig', idx: 0 },
  { id: '2', src: 'v2' },
  { id: '3', src: 'v2' },
  { id: '4', src: 'orig', idx: 3 },
  { id: '9', src: 'v2' },
];

async function bigOf(it) {
  if (it.src === 'v2') return sharp(`${__dirname}/v2-${it.id}.png`).resize(S, S, { kernel: 'lanczos3' }).png().toBuffer();
  const r = Math.floor(it.idx / 3), c = it.idx % 3;
  return sharp(`${__dirname}/icons-xiaoye.png`)
    .extract({ left: Math.round(c * CELL), top: Math.round(r * CELL), width: Math.round(CELL), height: Math.round(CELL) })
    .resize(S, S, { kernel: 'lanczos3' }).png().toBuffer();
}

async function smallOf(it) {
  const big = await bigOf(it);
  return sharp(big).resize(56, 56, { kernel: 'lanczos3' })
    .resize(S, S, { kernel: 'nearest' }).png().toBuffer();
}

(async () => {
  const comps = [];
  for (let i = 0; i < ITEMS.length; i++) {
    comps.push({ input: await bigOf(ITEMS[i]), left: PAD + i * (S + GAP), top: PAD });
    comps.push({ input: await smallOf(ITEMS[i]), left: PAD + i * (S + GAP), top: PAD + S + GAP });
  }
  const W = PAD * 2 + ITEMS.length * S + (ITEMS.length - 1) * GAP;
  const H = PAD * 2 + S * 2 + GAP;
  await sharp({ create: { width: W, height: H, channels: 3, background: '#05080A' } })
    .composite(comps).png().toFile(`${__dirname}/final-five.png`);
  console.log('ok', W, H);
})();
