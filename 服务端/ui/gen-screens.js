const sharp = require('/opt/dsh/node_modules/sharp');
const PW = 380, PH = 780, GAP = 44, M = 48;
const W = M * 2 + PW * 3 + GAP * 2, H = M * 2 + PH;

const defs = `<defs>
<radialGradient id="gg" cx="50%" cy="50%" r="50%">
<stop offset="0%" stop-color="#FFE066" stop-opacity="0.45"/>
<stop offset="100%" stop-color="#FFD54A" stop-opacity="0"/>
</radialGradient></defs>`;

const P = {
  1: `<rect width="${PW}" height="${PH}" rx="34" fill="#0E1418"/>
  <text x="26" y="58" fill="#E8EEF2" font-size="27" font-weight="700">萤光</text>
  <text x="352" y="60" fill="#FFD54A" font-size="30" text-anchor="middle">+</text>
  <line x1="0" y1="86" x2="${PW}" y2="86" stroke="#1B262E"/>
  <circle cx="56" cy="138" r="24" fill="#26333B"/>
  <text x="56" y="146" fill="#8FA3AD" font-size="17" text-anchor="middle">满</text>
  <text x="92" y="134" fill="#E8EEF2" font-size="20">小满</text>
  <circle cx="142" cy="128" r="5" fill="#5AD88A"/>
  <text x="352" y="132" fill="#5F7079" font-size="14" text-anchor="end">14:02</text>
  <text x="92" y="164" fill="#7E929C" font-size="16">嗯，我在。</text>
  <circle cx="56" cy="222" r="24" fill="#26333B"/>
  <text x="56" y="230" fill="#8FA3AD" font-size="17" text-anchor="middle">夜</text>
  <text x="92" y="218" fill="#E8EEF2" font-size="20">小夜</text>
  <circle cx="142" cy="212" r="5" fill="#5AD88A"/>
  <text x="352" y="216" fill="#5F7079" font-size="14" text-anchor="end">13:40</text>
  <text x="92" y="248" fill="#7E929C" font-size="16">那篇文章看完了</text>
  <rect x="32" y="284" width="48" height="48" rx="15" fill="#26333B"/>
  <text x="56" y="315" fill="#8FA3AD" font-size="17" text-anchor="middle">群</text>
  <text x="92" y="306" fill="#E8EEF2" font-size="20">303 宿舍</text>
  <text x="172" y="306" fill="#5F7079" font-size="14">3 人</text>
  <text x="352" y="304" fill="#5F7079" font-size="14" text-anchor="end">12:10</text>
  <text x="92" y="336" fill="#7E929C" font-size="16">阿澈：谁来打游戏</text>
  <rect x="26" y="700" width="328" height="54" rx="27" fill="#FFD54A"/>
  <text x="190" y="735" fill="#12181C" font-size="18" text-anchor="middle" font-weight="700">去串门</text>`,

  2: `<rect width="${PW}" height="${PH}" rx="34" fill="#0E1418"/>
  <text x="24" y="60" fill="#FFD54A" font-size="30">‹</text>
  <text x="60" y="48" fill="#E8EEF2" font-size="20">303 宿舍</text>
  <text x="60" y="70" fill="#6F828C" font-size="13">3 人 · 小满在线</text>
  <line x1="0" y1="86" x2="${PW}" y2="86" stroke="#1B262E"/>
  <circle cx="48" cy="134" r="18" fill="#26333B"/>
  <text x="48" y="141" fill="#8FA3AD" font-size="15" text-anchor="middle">澈</text>
  <text x="76" y="122" fill="#7E929C" font-size="13">阿澈</text>
  <rect x="76" y="132" width="198" height="52" rx="17" fill="#1B262E"/>
  <text x="94" y="165" fill="#E8EEF2" font-size="17">谁来打游戏</text>
  <text x="308" y="226" fill="#7E929C" font-size="13" text-anchor="end">小满（我）</text>
  <rect x="172" y="236" width="190" height="52" rx="17" fill="#3A3320"/>
  <text x="190" y="269" fill="#FFE9A3" font-size="17">在上课，等会儿</text>
  <text x="344" y="306" fill="#5F7079" font-size="12" text-anchor="end">已读 2</text>
  <circle cx="48" cy="358" r="18" fill="#26333B"/>
  <text x="48" y="365" fill="#8FA3AD" font-size="15" text-anchor="middle">夜</text>
  <text x="76" y="346" fill="#7E929C" font-size="13">小夜</text>
  <rect x="76" y="356" width="232" height="52" rx="17" fill="#1B262E"/>
  <text x="94" y="389" fill="#E8EEF2" font-size="17">我一会儿也来</text>
  <rect x="18" y="692" width="286" height="48" rx="24" fill="#1B262E"/>
  <text x="42" y="723" fill="#5F7079" font-size="16">说点什么</text>
  <circle cx="342" cy="716" r="23" fill="#FFD54A"/>
  <text x="342" y="724" fill="#12181C" font-size="19" text-anchor="middle">↑</text>`,

  3: `<rect width="${PW}" height="${PH}" rx="34" fill="#0E1418"/>
  <text x="190" y="156" fill="#E8EEF2" font-size="25" text-anchor="middle" font-weight="700">去串门</text>
  <text x="190" y="190" fill="#6F828C" font-size="14" text-anchor="middle">同一个 WiFi 下才连得上</text>
  <rect x="40" y="228" width="300" height="100" rx="22" fill="#1B262E"/>
  <text x="190" y="296" fill="#FFD54A" font-size="46" text-anchor="middle">043 023</text>
  <rect x="40" y="356" width="300" height="56" rx="28" fill="#FFD54A"/>
  <text x="190" y="392" fill="#12181C" font-size="18" text-anchor="middle" font-weight="700">开一个房</text>
  <text x="190" y="470" fill="#6F828C" font-size="14" text-anchor="middle">或者输入别人的码</text>
  <rect x="40" y="492" width="300" height="56" rx="28" fill="#111A20" stroke="#26333B"/>
  <text x="190" y="527" fill="#5F7079" font-size="17" text-anchor="middle">000 000</text>
  <text x="190" y="600" fill="#3E4E57" font-size="13" text-anchor="middle">房主手机得开着，关了就进不来</text>`
};

let body = '';
[1, 2, 3].forEach((n, i) => {
  body += `<g transform="translate(${M + i * (PW + GAP)},${M})">${P[n]}</g>`;
});
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Noto Sans CJK SC, sans-serif">${defs}<rect width="${W}" height="${H}" fill="#05080A"/>${body}</svg>`;
require('fs').writeFileSync(__dirname + '/screens.svg', svg);
sharp(__dirname + '/screens.svg').png().toFile(__dirname + '/screens.png')
  .then(i => console.log('ok', i.width, i.height))
  .catch(e => { console.error(e.message); process.exit(1); });
