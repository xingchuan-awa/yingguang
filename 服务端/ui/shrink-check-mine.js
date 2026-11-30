const sharp = require('/opt/dsh/node_modules/sharp');

(async () => {
  const src = __dirname + '/icons9.png';
  const meta = await sharp(src).metadata();
  const cell = meta.width / 3;

  const tiles = [];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const buf = await sharp(src)
        .extract({ left: Math.round(c * cell), top: Math.round(r * cell), width: Math.round(cell), height: Math.round(cell) })
        .resize(56, 56, { kernel: 'lanczos3' })
        .resize(336, 336, { kernel: 'nearest' })
        .png().toBuffer();
      tiles.push({ buf, r, c });
    }
  }

  const W = 336, GAP = 12;
  const comps = tiles.map(t => ({
    input: t.buf,
    left: GAP + t.c * (W + GAP),
    top: GAP + t.r * (W + GAP),
  }));
  await sharp({ create: { width: W * 3 + GAP * 4, height: W * 3 + GAP * 4, channels: 3, background: '#000000' } })
    .composite(comps).png().toFile(__dirname + '/shrink-56-mine.png');
  console.log('ok');
})();
