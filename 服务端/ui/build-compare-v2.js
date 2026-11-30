const sharp = require('/opt/dsh/node_modules/sharp');

const S = 200, GAP = 12, PAD = 12;
const NAMES = ['2', '3', '9'];

(async () => {
  const comps = [];
  for (let i = 0; i < NAMES.length; i++) {
    const n = NAMES[i];
    // 上排：320 大图缩到 200
    const big = await sharp(`${__dirname}/v2-${n}.png`).resize(S, S, { kernel: 'lanczos3' }).png().toBuffer();
    // 下排：56 缩略再放大到 200（nearest），看小尺寸还剩什么
    const small = await sharp(`${__dirname}/v2-${n}-56.png`).resize(S, S, { kernel: 'nearest' }).png().toBuffer();
    comps.push({ input: big, left: PAD + i * (S + GAP), top: PAD });
    comps.push({ input: small, left: PAD + i * (S + GAP), top: PAD + S + GAP });
  }
  const W = PAD * 2 + NAMES.length * S + (NAMES.length - 1) * GAP;
  const H = PAD * 2 + S * 2 + GAP;
  await sharp({ create: { width: W, height: H, channels: 3, background: '#05080A' } })
    .composite(comps).png().toFile(`${__dirname}/v2-compare.png`);
  console.log('ok', W, H);
})();
