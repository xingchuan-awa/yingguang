/* 演示用：用「阿澈」身份连进星川开的房，说两句话 */
const base = 'http://127.0.0.1:8088';
const code = '001 025';

const post = (p, body) =>
  fetch(base + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  }).then((r) => r.json());

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const j = await post('/api/join', { code, name: '阿澈' });
  if (!j.ok) return console.log('进不去:', j.error);
  console.log('进去了:', j.memberId);

  await sleep(1000);
  await post('/api/send', { code, name: '阿澈', text: '我来串个门' });

  await sleep(2000);
  await post('/api/send', { code, name: '阿澈', text: '能看见吗，这屋通着' });

  console.log('说完了');
})();
