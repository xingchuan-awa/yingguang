/* 端到端自测：开房 → 两个人进 → 一个订阅 SSE → 另一个发消息 → 看收没收到 */
const base = 'http://127.0.0.1:8088';

const api = (p, body) =>
  fetch(base + p, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  }).then((r) => r.json());

(async () => {
  const room = await api('/api/room', {});
  console.log('1 开房:', JSON.stringify(room));
  if (!room.ok) return;

  const me = await api('/api/join', { code: room.code, name: '小夜' });
  console.log('2 小夜进房:', me.ok ? `${me.memberId}, 收到历史 ${me.messages.length} 条` : me.error);

  const other = await api('/api/join', { code: room.code, name: '阿澈' });
  console.log('3 阿澈进房:', other.ok ? other.memberId : other.error);

  // 订阅
  const got = [];
  const ctrl = new AbortController();
  const stream = await fetch(`${base}/api/stream?code=${encodeURIComponent(room.code)}`, {
    signal: ctrl.signal,
  });
  console.log('4 SSE 连上:', stream.status, stream.headers.get('content-type'));

  (async () => {
    const reader = stream.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const line = chunk.split('\n').find((l) => l.startsWith('data: '));
          if (line) got.push(JSON.parse(line.slice(6)));
        }
      }
    } catch {}
  })();

  await new Promise((r) => setTimeout(r, 300));

  const sent = await api('/api/send', { code: room.code, name: '阿澈', text: '谁来打游戏' });
  console.log('5 发消息:', JSON.stringify(sent));

  await new Promise((r) => setTimeout(r, 400));

  const state = await fetch(`${base}/api/state?code=${encodeURIComponent(room.code)}`).then((r) => r.json());
  console.log('6 房间状态:', JSON.stringify(state));

  ctrl.abort();
  console.log('7 SSE 收到', got.length, '条:');
  for (const m of got) console.log('   ', JSON.stringify(m));
})();
