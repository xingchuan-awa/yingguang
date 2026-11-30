const sharp = require('/opt/dsh/node_modules/sharp');

(async () => {
  const src = __dirname + '/icons-xiaoye.png';
  // 3x3 网格，原图 1120x1120，每格 373.33
  const meta = await sharp(src).metadata();
  const cell = meta.width / 3;

  // 逐格裁出来，缩到 56px（真实桌面图标再小一圈的量级），再 nearest 放大 6 倍看细节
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
  const canvas = sharp({
    create: { width: W * 3 + GAP * 4, height: W * 3 + GAP * 4, channels: 3, background: '#000000' }
  });
  const comps = tiles.map(t => ({
    input: t.buf,
    left: GAP + t.c * (W + GAP),
    top: GAP + t.r * (W + GAP),
  }));
  await canvas.composite(comps).png().toFile(__dirname + '/shrink-56.png');
  console.log('ok');
})();
