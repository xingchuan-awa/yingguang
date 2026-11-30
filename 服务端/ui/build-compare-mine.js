const sharp = require('/opt/dsh/node_modules/sharp');
const fs = require('fs');
const path = require('path');

const DIR = __dirname + '/app-icons-mine';
const S = 145, GAP = 10, PAD = 10;

(async () => {
  const files = fs.readdirSync(DIR).filter(f => /^mine-\d\d\.png$/.test(f)).sort();
  const comps = [];
  for (let i = 0; i < files.length; i++) {
    const big = await sharp(path.join(DIR, files[i])).resize(S, S, { kernel: 'lanczos3' }).png().toBuffer();
    const small = await sharp(path.join(DIR, files[i].replace('.png', '-56.png')))
      .resize(S, S, { kernel: 'nearest' }).png().toBuffer();
    comps.push({ input: big, left: PAD + i * (S + GAP), top: PAD });
    comps.push({ input: small, left: PAD + i * (S + GAP), top: PAD + S + GAP });
  }
  const W = PAD * 2 + files.length * S + (files.length - 1) * GAP;
  const H = PAD * 2 + S * 2 + GAP;
  await sharp({ create: { width: W, height: H, channels: 3, background: '#05080A' } })
    .composite(comps).png().toFile(__dirname + '/mine-v2.png');
  console.log('ok', W, H);
})();
