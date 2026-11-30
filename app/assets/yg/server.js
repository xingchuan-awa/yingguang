/* 萤光 · 后端 v1（2026-11-24）
   这一版只有「浏览器 ↔ 本机 server」：POST 发、SSE 收、房间在内存里。
   机对机（ws + 房间码走局域网）是下一步，先别混进来。 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const dgram = require('dgram');

const PORT = 8088;
const DISCO_PORT = 8089; // 局域网发现用，跟网页那个端口分开
const root = path.join(__dirname, 'public');

/* ---------- AI 接线：接口地址 / 模型 / key 只存在本机这个文件里 ---------- */
const AI_CFG_PATH = path.join(__dirname, 'ai-config.json');
const AI_DEF = {
  on: false,
  endpoint: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  key: '',
  prob: 30, // 不点名时插嘴的概率（%）
  mention: true, // 被点名就一定回
};
let aiCfg = { ...AI_DEF };
try {
  aiCfg = { ...AI_DEF, ...JSON.parse(fs.readFileSync(AI_CFG_PATH, 'utf8')) };
} catch {}
function saveAiCfg() {
  try {
    fs.writeFileSync(AI_CFG_PATH, JSON.stringify(aiCfg, null, 2));
  } catch (e) {
    console.log('[ai] 存配置失败: ' + e.message);
  }
}
function aiReady() {
  return !!(aiCfg.on && aiCfg.endpoint && aiCfg.model && aiCfg.key);
}


const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

/* ---------- 房间（全在内存里，进程一停就没了，这版故意的） ---------- */

const rooms = new Map(); // code -> { seq, members: Map, sse: Set, messages: [], timer }

const ROOM_TTL = 60 * 1000; // 房间空了一会儿再散，别一断网就散
const HOST_KEEP = 2 * 60 * 60 * 1000; // 房主退出去看看，两个小时内回来还在

/* WebRTC 信令：只转交 SDP 和 ICE，不碰数据面。30 秒没人取就走 */
const SIG_TTL = 30 * 1000;
const sigBox = new Map(); // code -> [{ from, to, kind, data, ts }]
function sigBoxOf(code) {
  if (!sigBox.has(code)) sigBox.set(code, []);
  return sigBox.get(code);
}

const ROOM_DEF = {
  guestAi: true, // 同意客人把自己的 AI 带进来
  maxPeople: 6, // 真人上限，AI 不算在里面
  maxAi: 2, // 0 = 这房间不许 AI 开口
  review: true, // 新成员要房主同意
  keepAfter: true, // 解散后留记录（个人可覆盖）
  backfill: true, // 给新成员补最近 10 条
  hostAiName: '', // 房主自己带的 AI 名字，空 = 不带
};

function getRoom(code) {
  return rooms.get(code) || null;
}

/* AI 也算人数：最多半个房间是 AI（6 人 → 最多 3 个） */
function clampSettings(st) {
  const s = { ...st };
  /* maxPeople 是真人上限，AI 不占名额 */
  s.maxPeople = Math.min(10, Math.max(3, Number(s.maxPeople) || 6));
  s.maxAi = Math.min(99, Math.max(0, Number(s.maxAi) || 0));
  s.review = !!s.review;
  s.hostAiName = String(s.hostAiName || '').slice(0, 12);
  return s;
}

/* 房主带的 AI 是个常驻成员，不靠心跳续命，也不算真人名额 */
function syncHostAi(r) {
  const name = (r.settings.hostAiName || '').trim();
  const cur = r.members.get('ai-host');
  if (!name) {
    if (cur) r.members.delete('ai-host');
    return;
  }
  if (cur) {
    cur.name = name;
    return;
  }
  r.members.set('ai-host', { id: 'ai-host', name, ts: Date.now(), ai: true });
  addSystem(r, `${name}（BOT）进来了`);
}

/* 房间名：别太长，别带换行 */
function cleanName(v) {
  return String(v || '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 24);
}

function createRoom(code, settingsIn) {
  let r = rooms.get(code);
  if (r) {
    clearTimeout(r.timer);
    r.timer = null;
    return r;
  }
  r = {
    code,
    name: '',
    seq: 0,
    members: new Map(),
    sse: new Set(),
    messages: [],
    pending: new Map(), // token -> { token, name, ts, result } 等房主点头的申请
    muted: new Set(), // 被房主禁言的人/AI 的 id
    timer: null,
    settings: clampSettings({ ...ROOM_DEF, ...(settingsIn || {}) }),
  };
  rooms.set(code, r);
  syncHostAi(r);
  return r;
}

function scheduleDisband(r) {
  if (r.sse.size > 0 || r.members.size > 0) return;
  clearTimeout(r.timer);
  r.timer = setTimeout(() => {
    if (r.sse.size > 0 || r.members.size > 0) return;
    /* 房主只是退出去看一眼，房间先给他留着 */
    if (r.hostKeep && Date.now() - (r.hostLeftAt || 0) < HOST_KEEP) {
      scheduleDisband(r);
      return;
    }
    rooms.delete(r.code);
  }, ROOM_TTL);
}

function pushToRoom(r, msg) {
  const payload = `data: ${JSON.stringify(msg)}\n\n`;
  for (const res of r.sse) {
    /* write 是异步的，断了不会在 write 里抛；先看状态再写 */
    if (res.destroyed || res.writableEnded) {
      r.sse.delete(res);
      continue;
    }
    try {
      res.write(payload);
    } catch {
      r.sse.delete(res);
    }
  }
}

function addMessage(r, name, text) {
  r.seq += 1;
  const msg = { seq: r.seq, name, text, ts: Date.now() };
  r.messages.push(msg);
  if (r.messages.length > 300) r.messages.shift();
  pushToRoom(r, msg);
  return msg;
}

/* 系统提示也进历史，这样进房间的人能看见自己那条「XX 进来了」 */
function addSystem(r, text) {
  r.seq += 1;
  const msg = { seq: r.seq, type: 'system', text, ts: Date.now() };
  r.messages.push(msg);
  if (r.messages.length > 300) r.messages.shift();
  pushToRoom(r, msg);
  return msg;
}

function membersOf(r) {
  return [...r.members.values()].map((m) => ({
    id: m.id,
    name: m.name,
    away: !!m.away,
    ai: !!m.ai,
    muted: r.muted.has(m.id),
  }));
}

/* ---------- 房间里那个 AI 怎么接话 ---------- */

/* 这个房间里的 AI 成员（本机 invite-ai 拉进来的那只） */
function roomAi(r) {
  for (const m of r.members.values()) if (m.ai) return m;
  return null;
}

function aiPrompt(aiName) {
  return (
    `你叫「${aiName}」，住在一个叫「萤光」的局域网小房间里，跟几个熟人一起聊天。\n` +
    '说话像人：短，口语，一两句，最多六十个字。不要列表，不要 markdown，不要客服腔，不要总结，别自称「AI 助手」。\n' +
    '听得懂就接话，听不懂就问一句；有人点你名字就直接回他那句。'
  );
}

function aiEndpoint() {
  const u = String(aiCfg.endpoint || '').trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/.test(u)) return u;
  return u + '/chat/completions';
}

/* 最近 24 条聊天记录拼成对话 */
function aiMessages(r, aiName) {
  const list = r.messages.filter((m) => m.type !== 'system' && m.text).slice(-24);
  const out = [{ role: 'system', content: aiPrompt(aiName) }];
  for (const m of list) {
    out.push({
      role: m.name === aiName ? 'assistant' : 'user',
      content: `${m.name}：${m.text}`,
    });
  }
  return out;
}

async function callAi(messages, maxTokens) {
  const body = {
    model: aiCfg.model,
    messages,
    temperature: 0.85,
    max_tokens: maxTokens || 200,
    stream: false,
  };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);
  try {
    const res = await fetch(aiEndpoint(), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${aiCfg.key}` },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const txt = await res.text();
    let data = null;
    try {
      data = JSON.parse(txt);
    } catch {}
    if (!res.ok) {
      const e = data && data.error;
      const msg = (e && (e.message || e)) || txt.slice(0, 160);
      throw new Error(`${res.status} ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
    }
    const c = data && data.choices && data.choices[0] && data.choices[0].message;
    const t = c && c.content;
    if (!t) throw new Error('模型回了空的');
    return String(t).trim();
  } finally {
    clearTimeout(timer);
  }
}

/* 有人说了句话，看看这个 AI 要不要接。慢活，不堵住发消息那个请求 */
function maybeAiReply(r, fromName, text) {
  if (!aiReady()) return;
  const ai = roomAi(r);
  if (!ai || fromName === ai.name) return;
  const said = String(text || '');
  const called = said.includes(ai.name) || said.includes('@' + ai.name) || /(^|\s)@\S/.test(said);
  if (!called) {
    if (!aiCfg.mention) return; // 只许被叫才开口
    if (Math.random() * 100 >= Number(aiCfg.prob || 0)) return;
  }
  if (r.aiBusy) return;
  if (r.aiLastAt && Date.now() - r.aiLastAt < 3000) return; // 别抢话
  r.aiBusy = true;
  r.aiLastAt = Date.now();
  const msgs = aiMessages(r, ai.name);
  callAi(msgs)
    .then((t) => {
      const room = getRoom(r.code);
      if (!room) return;
      const clean = String(t).replace(/^[「"'\s*]+|[」"'\s*]+$/g, '').trim().slice(0, 600);
      if (!clean) return;
      addMessage(room, ai.name, clean);
      console.log(`[ai] ${ai.name} @ ${room.code}: ${clean.slice(0, 40)}`);
    })
    .catch((e) => console.log(`[ai] 没回上: ${e.message}`))
    .finally(() => {
      r.aiBusy = false;
    });
}

/* 真进房间：join 和「房主点头之后」都走这里。
   同一台设备重复进房间（点两下、刷新）先把旧的顶掉，别一个人占两个位。 */
function doJoin(r, name, ip, isHost) {
  if (ip) {
    for (const [mid, m] of [...r.members]) {
      if (m.ai) continue;
      /* 同一台机器上的旧记录顶掉，别一个人占两个位。
         但客人不能顶房主——房主自己刷新跟客人没关系。 */
      if (m.host && !isHost) continue;
      if (m.ip === ip) r.members.delete(mid);
    }
  }
  const memberId = id();
  r.members.set(memberId, { id: memberId, name, ip: ip || '', host: !!isHost, ts: Date.now() });
  addSystem(r, `${name} 进来了`);
  console.log(`[join] ${name} → ${r.code}（现在 ${r.members.size} 人）`);
  return {
    ok: true,
    memberId,
    code: r.code,
    name: r.name,
    seq: r.seq,
    settings: r.settings,
    messages: r.messages.slice(-10),
    members: membersOf(r),
    host: !!isHost,
  };
}

/* 两段式：45 秒没心跳先标「正在重连」，60 秒才真当他走了 */
function pruneMembers(r) {
  const now = Date.now();
  for (const [id, m] of [...r.members]) {
    if (m.ai) continue; // 房主带的 AI 不靠心跳活
    const idle = now - (m.ts || 0);
    if (idle > 60000) {
      r.members.delete(id);
      addSystem(r, `${m.name} 走了`);
    } else if (idle > 45000) {
      if (!m.away) {
        m.away = true;
        addSystem(r, `${m.name} 断线了，正在重连`);
      }
    } else if (m.away) {
      m.away = false;
      addSystem(r, `${m.name} 回来了`);
    }
  }
}

/* ---------- 网络 ---------- */

function lanIP() {
  const nets = os.networkInterfaces();
  const all = [];
  for (const key of Object.keys(nets)) {
    for (const n of nets[key] || []) {
      if (n.family !== 'IPv4' || n.internal) continue;
      if (/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address)) all.push(n.address);
    }
  }
  /* 热点/WiFi 基本是 192.168.x；蜂窝数据常是 10.x，别人连不上，往后排 */
  return all.find((a) => a.startsWith('192.168.')) || all[0] || null;
}

function roomCodeFromIP(ip) {
  if (!ip) return null;
  const p = ip.split('.');
  if (p.length !== 4) return null;
  return String(p[2]).padStart(3, '0') + ' ' + String(p[3]).padStart(3, '0');
}

/* 这个请求是不是本机发的。房主身份只认这个，不信前端传的 host：
   平板和手机各自都带着服务，前端那份 localStorage 会串味。 */
function isSelfReq(req) {
  const ip = ipOf(req);
  if (!ip) return true;
  if (ip === '127.0.0.1' || ip === '::1') return true;
  const self = lanIP();
  return !!self && ip === self;
}

/* ---------- 小工具 ---------- */

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let buf = '';
    req.on('data', (c) => {
      buf += c;
      if (buf.length > 64 * 1024) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(buf || '{}'));
      } catch {
        resolve({});
      }
    });
  });
}

function id() {
  return Math.random().toString(36).slice(2, 8);
}

/* 哪台设备来的。局域网里每台机器一个 IP，够用来认人 */
function ipOf(req) {
  const a = (req.socket && req.socket.remoteAddress) || '';
  /* 本机来的一会儿是 127.0.0.1 一会儿是 ::1，统一成一种，不然同一个人会叠两条 */
  const v = a.replace(/^::ffff:/, '');
  return v === '::1' ? '127.0.0.1' : v;
}

/* ---------- 路由 ---------- */

/* 这台手机上 /proc 看不见后台进程，靠 pid 文件比猜名字可靠 */
try {
  fs.writeFileSync('/tmp/yg.pid', String(process.pid));
} catch (e) {}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  /* 只看我这边的房间码，不建房间 */
  if (p === '/api/code' && req.method === 'GET') {
    const ip = lanIP();
    return json(res, 200, { ok: true, code: roomCodeFromIP(ip), ip: ip || '127.0.0.1' });
  }

  /* 开房间：告诉前端我这边的房间码，顺便把房主的设置存下 */
  if (p === '/api/room' && req.method === 'POST') {
    const ip = lanIP();
    const code = roomCodeFromIP(ip);
    const body = await readBody(req);
    const useCode = body.code || code;
    if (!useCode) return json(res, 400, { ok: false, error: '拿不到局域网地址，连不上别人' });
    const r = createRoom(useCode, body.settings);
    /* 房主重开一次房间就能改规矩；客人 join 不会动这里 */
    if (body.settings) r.settings = clampSettings({ ...r.settings, ...body.settings });
    if (body.name) r.name = cleanName(body.name);
    syncHostAi(r);
    return json(res, 200, {
      ok: true,
      code: useCode,
      name: r.name,
      ip: ip || '127.0.0.1',
      members: membersOf(r),
      settings: r.settings,
    });
  }

  /* 我的 AI 接哪个模型（key 只存本机，不回传） */
  if (p === '/api/ai-config' && req.method === 'GET') {
    return json(res, 200, {
      ok: true,
      on: !!aiCfg.on,
      endpoint: aiCfg.endpoint,
      model: aiCfg.model,
      prob: aiCfg.prob,
      mention: !!aiCfg.mention,
      hasKey: !!aiCfg.key,
      ready: aiReady(),
    });
  }
  if (p === '/api/ai-config' && req.method === 'POST') {
    if (!isSelfReq(req)) return json(res, 403, { ok: false, error: '只能在这台手机上改' });
    const b = await readBody(req);
    if (typeof b.on === 'boolean') aiCfg.on = b.on;
    if (typeof b.endpoint === 'string' && b.endpoint.trim()) aiCfg.endpoint = b.endpoint.trim().slice(0, 300);
    if (typeof b.model === 'string' && b.model.trim()) aiCfg.model = b.model.trim().slice(0, 80);
    if (typeof b.key === 'string' && b.key.trim()) aiCfg.key = b.key.trim();
    if (b.prob !== undefined) aiCfg.prob = Math.max(0, Math.min(100, Number(b.prob) || 0));
    if (typeof b.mention === 'boolean') aiCfg.mention = b.mention;
    saveAiCfg();
    console.log(`[ai] 配置更新 on=${aiCfg.on} model=${aiCfg.model} prob=${aiCfg.prob}`);
    return json(res, 200, { ok: true, on: !!aiCfg.on, ready: aiReady(), hasKey: !!aiCfg.key });
  }
  /* 试一句：确认地址、模型、key 这三样真的能用 */
  if (p === '/api/ai-test' && req.method === 'POST') {
    if (!isSelfReq(req)) return json(res, 403, { ok: false, error: '只能在这台手机上试' });
    if (!aiCfg.endpoint || !aiCfg.model || !aiCfg.key) {
      return json(res, 400, { ok: false, error: '地址、模型、key 还没填全' });
    }
    try {
      const t = await callAi(
        [
          { role: 'system', content: '你在测试连通性。' },
          { role: 'user', content: '回两个字：在的' },
        ],
        40
      );
      return json(res, 200, { ok: true, reply: t.slice(0, 100) });
    } catch (e) {
      console.log(`[ai] 测试失败: ${e.message}`);
      return json(res, 200, { ok: false, error: e.message.slice(0, 200) });
    }
  }

  /* 改房间名：只有房主能改，改完房间里所有人一起看到 */
  if (p === '/api/rename' && req.method === 'POST') {
    const { code, name } = await readBody(req);
    const r = getRoom(code);
    if (!r) return json(res, 404, { ok: false, error: '房间没了' });
    if (!isSelfReq(req)) return json(res, 403, { ok: false, error: '只有房主能改名' });
    r.name = cleanName(name);
    pushToRoom(r, { type: 'rename', name: r.name });
    console.log(`[rename] ${r.code} -> ${r.name || '(空)'}`);
    return json(res, 200, { ok: true, name: r.name });
  }

  /* 改自己在房间里的显示名（备注），谁都能改自己那条 */
  if (p === '/api/rename-self' && req.method === 'POST') {
    const { code, memberId, name } = await readBody(req);
    const r = getRoom(code);
    if (!r) return json(res, 404, { ok: false, error: '房间没了' });
    const m = r.members.get(memberId);
    if (!m) return json(res, 404, { ok: false, error: '你已经不在这个房间了' });
    const nm = String(name || '').trim().slice(0, 12);
    if (!nm) return json(res, 400, { ok: false, error: '名字不能空着' });
    const oldName = m.name;
    m.name = nm;
    if (oldName !== nm) addSystem(r, `${oldName} 改名叫 ${nm}`);
    pushToRoom(r, { type: 'members', members: membersOf(r) });
    return json(res, 200, { ok: true, name: nm, members: membersOf(r) });
  }

  /* 把自己的 AI 拉进房间。房主可以拉，客人要房间允许（guestAi） */
  if (p === '/api/invite-ai' && req.method === 'POST') {
    const { code, name, aiId } = await readBody(req);
    const host = isSelfReq(req);
    const r = getRoom(code);
    if (!r) return json(res, 404, { ok: false, error: '房间没了' });
    const nm = String(name || '').trim().slice(0, 12);
    if (!nm) return json(res, 400, { ok: false, error: '这个 AI 还没名字' });
    if (!host && !r.settings.guestAi) {
      return json(res, 403, { ok: false, error: '房主不让带 AI 进来' });
    }
    const id = 'ai-' + String(aiId || Math.random().toString(36).slice(2, 8));
    if (r.members.has(id)) {
      return json(res, 200, { ok: true, already: true, members: membersOf(r) });
    }
    if (r.settings.maxAi === 0) {
      return json(res, 403, { ok: false, error: '这间房不许 AI 进来' });
    }
    const ais = [...r.members.values()].filter((m) => m.ai).length;
    if (ais >= r.settings.maxAi) {
      return json(res, 403, { ok: false, error: `AI 满了，这间最多 ${r.settings.maxAi} 个` });
    }
    r.members.set(id, { id, name: nm, ts: Date.now(), ai: true });
    addSystem(r, `${nm}（BOT）进来了`);
    pushToRoom(r, { type: 'member' });
    console.log(`[invite-ai] ${nm} → ${r.code}`);
    return json(res, 200, { ok: true, id, members: membersOf(r) });
  }

  /* 禁言：房主禁全房间。客人只能自己不听，那是前端本地的事，不往这儿送 */
  if (p === '/api/mute' && req.method === 'POST') {
    const { code, memberId, muted } = await readBody(req);
    const r = getRoom(code);
    if (!r) return json(res, 404, { ok: false, error: '房间没了' });
    if (!isSelfReq(req)) return json(res, 403, { ok: false, error: '只有房主能禁言别人' });
    const m = r.members.get(memberId);
    if (!m) return json(res, 404, { ok: false, error: '这个人已经不在了' });
    if (muted) r.muted.add(memberId);
    else r.muted.delete(memberId);
    addSystem(r, muted ? `${m.name} 被禁言了` : `${m.name} 又能说话了`);
    pushToRoom(r, { type: 'mute', memberId, muted: !!muted, name: m.name });
    console.log(`[mute] ${m.name} ${muted ? '禁言' : '解禁'} @ ${r.code}`);
    return json(res, 200, { ok: true, muted: !!muted, members: membersOf(r) });
  }

  /* 请人出去：只有房主能踢 */
  if (p === '/api/kick' && req.method === 'POST') {
    const { code, memberId } = await readBody(req);
    const r = getRoom(code);
    if (!r) return json(res, 404, { ok: false, error: '房间没了' });
    if (!isSelfReq(req)) return json(res, 403, { ok: false, error: '只有房主能踢人' });
    const m = r.members.get(memberId);
    if (!m) return json(res, 404, { ok: false, error: '这个人已经不在了' });
    if (m.host) return json(res, 400, { ok: false, error: '房主踢不了自己' });
    r.members.delete(memberId);
    addSystem(r, `${m.name} 被请出去了`);
    pushToRoom(r, { type: 'kick', memberId, name: m.name });
    console.log(`[kick] ${m.name} 被请出 ${r.code}`);
    return json(res, 200, { ok: true, members: membersOf(r) });
  }

  /* 客人进房间前先问房主开了什么规矩（比如让不让带 AI） */
  if (p === '/api/roominfo' && req.method === 'GET') {
    const code = url.searchParams.get('code') || '';
    const r = getRoom(code);
    return json(res, 200, { ok: true, exists: !!r, settings: (r && r.settings) || ROOM_DEF });
  }

  /* 进房间 */
  if (p === '/api/join' && req.method === 'POST') {
    const { code, name } = await readBody(req);
    const host = isSelfReq(req);
    if (!code || !name) return json(res, 400, { ok: false, error: '缺房间码或名字' });
    const r = getRoom(code);
    if (!r) return json(res, 404, { ok: false, error: '房间里没人了，看看码对不对' });
    pruneMembers(r);
    /* 满员只数真人，AI 不占名额 */
    const humans = [...r.members.values()].filter((m) => !m.ai).length;
    if (humans >= r.settings.maxPeople) {
      return json(res, 403, { ok: false, error: `房间里满了，最多 ${r.settings.maxPeople} 个人` });
    }
    const ip = ipOf(req);
    /* 房主自己进不点头；设了「先问问我」的房间，新人先挂在门口等 */
    if (!host && r.settings.review) {
      /* 同一台设备反复敲门：旧的那条撤掉，门口只留一条 */
      for (const [tk, p] of [...r.pending]) {
        if (!p.result && p.ip === ip) r.pending.delete(tk);
      }
      const tk = id() + id();
      r.pending.set(tk, { token: tk, name, ip, ts: Date.now(), result: '' });
      pushToRoom(r, { type: 'pending', token: tk, name });
      console.log(`[pending] ${name} 在 ${code} 门口等房主点头`);
      return json(res, 202, { ok: false, pending: true, token: tk });
    }
    return json(res, 200, doJoin(r, name, ip, host));
  }

  /* 客人问：房主让我进了吗（等待页每 2 秒调一次） */
  if (p === '/api/admit-state' && req.method === 'GET') {
    const code = url.searchParams.get('code') || '';
    const tk = url.searchParams.get('token') || '';
    const r = getRoom(code);
    if (!r) return json(res, 404, { ok: false, error: '房间没了' });
    const pr = r.pending.get(tk);
    if (!pr) return json(res, 200, { ok: false, error: '这条申请过期了，再敲一次门吧' });
    if (pr.result === 'ok') {
      r.pending.delete(tk);
      pruneMembers(r);
      return json(res, 200, doJoin(r, pr.name, pr.ip, false));
    }
    if (pr.result === 'no') {
      r.pending.delete(tk);
      return json(res, 200, { ok: false, error: '房主没让你进' });
    }
    if (Date.now() - pr.ts > 5 * 60 * 1000) {
      r.pending.delete(tk);
      return json(res, 200, { ok: false, error: '等了太久没回音' });
    }
    return json(res, 200, { ok: true, waiting: true, name: pr.name });
  }

  /* 房主点头 / 摇头 */
  if (p === '/api/admit' && req.method === 'POST') {
    const { code, token, yes } = await readBody(req);
    const r = getRoom(code);
    if (!r) return json(res, 404, { ok: false, error: '房间没了' });
    const pr = r.pending.get(token);
    if (!pr) return json(res, 404, { ok: false, error: '这条申请已经过期了' });
    pr.result = yes ? 'ok' : 'no';
    console.log(`[admit] ${pr.name} → ${yes ? '放进来' : '没让进'}`);
    return json(res, 200, { ok: true });
  }

  /* 房主关房间：整间没了，房间里的人一起出来 */
  if (p === '/api/disband' && req.method === 'POST') {
    const { code } = await readBody(req);
    const r = getRoom(code);
    if (r) {
      pushToRoom(r, { type: 'sys', text: '房主走了，房间关了' });
      clearTimeout(r.timer);
      rooms.delete(code);
      console.log(`[disband] ${code} 房主关了房间`);
    }
    return json(res, 200, { ok: true });
  }

  /* 走人 */
  if (p === '/api/leave' && req.method === 'POST') {
    const { code, memberId } = await readBody(req);
    const r = getRoom(code);
    if (r && memberId) {
      const m = r.members.get(memberId);
      r.members.delete(memberId);
      if (m) addSystem(r, `${m.name} 走了`);
      /* 房主退出不散房间：他在主页点回来还能接着聊 */
      if (m && m.host) {
        r.hostKeep = true;
        r.hostLeftAt = Date.now();
      }
      scheduleDisband(r);
    }
    return json(res, 200, { ok: true });
  }

  /* 发消息 */
  if (p === '/api/send' && req.method === 'POST') {
    const { code, name, text } = await readBody(req);
    const r = getRoom(code);
    if (!r) return json(res, 404, { ok: false, error: '房间没了' });
    const t = String(text || '').trim();
    if (!t) return json(res, 400, { ok: false, error: '空的' });
    const msg = addMessage(r, name || '?', t.slice(0, 2000));
    console.log(`[msg] ${name} @ ${code}: ${t.slice(0, 40)}`);
    maybeAiReply(r, name || '?', t);
    return json(res, 200, { ok: true, seq: msg.seq });
  }

  /* 订阅（SSE） */
  if (p === '/api/stream' && req.method === 'GET') {
    const code = url.searchParams.get('code');
    const r = getRoom(code);
    if (!r) return json(res, 404, { ok: false, error: '房间没了' });

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(': hello\n\n');
    r.sse.add(res);

    /* 靠心跳给 member 续命，断了 45 秒就当他走了 */
    const memberId = url.searchParams.get('memberId');
    const touch = () => {
      if (!memberId) return;
      const m = r.members.get(memberId);
      if (m) m.ts = Date.now();
    };
    touch();

    const stop = () => {
      clearInterval(ping);
      r.sse.delete(res);
      scheduleDisband(r);
    };

    const ping = setInterval(() => {
      if (res.destroyed || res.writableEnded) return stop();
      res.write('data: {"type":"ping"}\n\n');
      touch();
    }, 10000);

    /* 断开的流是异步报 error，catch 不到，得挂监听 */
    res.on('error', stop);
    req.on('close', stop);
    return;
  }

  /* 断线重连之后补消息：只要 seq 比 after 大的 */
  if (p === '/api/since' && req.method === 'GET') {
    const code = url.searchParams.get('code');
    const after = Number(url.searchParams.get('after')) || 0;
    const r = getRoom(code);
    if (!r) return json(res, 404, { ok: false, error: '房间没了' });
    const list = r.messages.filter((m) => (m.seq || 0) > after);
    return json(res, 200, { ok: true, seq: r.seq, messages: list });
  }

  /* 拉状态（人数、最近消息、门口排队的） */
  if (p === '/api/state' && req.method === 'GET') {
    const code = url.searchParams.get('code');
    const r = getRoom(code);
    if (!r) return json(res, 404, { ok: false, error: '房间没了' });
    pruneMembers(r);
    return json(res, 200, {
      ok: true,
      name: r.name,
      seq: r.seq,
      members: membersOf(r),
      count: [...r.members.values()].filter((m) => !m.ai).length,
      aiCount: [...r.members.values()].filter((m) => m.ai).length,
      pending: [...r.pending.values()]
        .filter((x) => !x.result)
        .map(({ token, name, ts }) => ({ token, name, ts })),
      settings: r.settings,
    });
  }

  /* 这台机器自己的 IP。前端拿来判断「我是不是跑服务的这台」——
     APP 里用 192.168.x.y 打开时也算本机，不然会被当成客人开不了房间 */
  if (p === '/api/whoami' && req.method === 'GET') {
    const ips = [];
    for (const list of Object.values(os.networkInterfaces())) {
      for (const a of list || []) {
        if (a && a.family === 'IPv4' && !a.internal) ips.push(a.address);
      }
    }
    return json(res, 200, { ok: true, ips, hostname: os.hostname() });
  }

  /* ---------- WebRTC 信令：投一箱，谁要谁取 ---------- */
  if (p === '/api/sig' && req.method === 'POST') {
    const b = await readBody(req);
    const code = String(b.code || '').trim();
    if (!code) return json(res, 400, { ok: false, error: '缺少房间码' });
    const box = sigBoxOf(code);
    const now = Date.now();
    for (let i = box.length - 1; i >= 0; i--) if (now - box[i].ts > SIG_TTL) box.splice(i, 1);
    box.push({
      from: String(b.from || ''),
      to: b.to ? String(b.to) : '',
      kind: String(b.kind || ''),
      data: b.data,
      ts: now,
    });
    return json(res, 200, { ok: true, queued: box.length });
  }

  /* 取走投给我的；自己投的自己不取（留给别人），to 留空算广播 */
  if (p === '/api/sig' && req.method === 'GET') {
    const code = String(url.searchParams.get('code') || '').trim();
    const me = String(url.searchParams.get('me') || '');
    const box = sigBoxOf(code);
    const now = Date.now();
    const mine = [];
    const rest = [];
    for (const m of box) {
      if (now - m.ts > SIG_TTL) continue;
      if (m.from === me) {
        rest.push(m);
        continue;
      }
      if (!m.to || m.to === me) mine.push({ from: m.from, kind: m.kind, data: m.data });
      else rest.push(m);
    }
    sigBox.set(code, rest);
    return json(res, 200, { ok: true, items: mine });
  }

  /* 自己退出。重启脚本走这条，比在外面猜 pid 靠谱。只有本机能调。 */
  if (p === '/api/__quit' && req.method === 'POST') {
    if (!isSelfReq(req)) return json(res, 403, { ok: false, error: '只有本机能重启' });
    json(res, 200, { ok: true, pid: process.pid });
    setTimeout(() => process.exit(0), 150);
    return;
  }

  /* 附近有哪些房：往局域网喊一声 YINGGUANG?，把回话的收成一张表。
     只给「真开着房」的，没开房的机器不回。 */
  if (p === '/api/nearby' && req.method === 'GET') {
    const found = new Map();
    const me = lanIP();
    let sock;
    try {
      sock = dgram.createSocket('udp4');
    } catch (e) {
      return json(res, 200, { ok: true, list: [] });
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      try {
        sock.close();
      } catch (e) {}
      json(res, 200, { ok: true, list: [...found.values()] });
    };
    sock.on('error', finish);
    sock.on('message', (msg, rinfo) => {
      let j;
      try {
        j = JSON.parse(String(msg));
      } catch (e) {
        return;
      }
      if (!j || !Array.isArray(j.rooms)) return;
      if (rinfo.address === me) return; /* 自己喊自己，跳过 */
      for (const r of j.rooms) {
        if (!r || !r.code) continue;
        found.set(rinfo.address + '|' + r.code, {
          ip: rinfo.address,
          port: j.port || PORT,
          code: r.code,
          name: r.name || '',
          n: r.n || 0,
        });
      }
    });
    sock.bind(() => {
      try {
        sock.setBroadcast(true);
        sock.send('YINGGUANG?', DISCO_PORT, '255.255.255.255');
        /* 有些路由不放广播，再单独朝本网段喊一遍 */
        const ip = lanIP();
        if (ip && ip.includes('.')) {
          const seg = ip.slice(0, ip.lastIndexOf('.'));
          sock.send('YINGGUANG?', DISCO_PORT, seg + '.255');
        }
      } catch (e) {}
      setTimeout(finish, 900);
    });
    return;
  }

  /* 别人从这儿下 APP：不用 QQ 传，浏览器打开 /apk 就下来 */
  if (p === '/apk' && (req.method === 'GET' || req.method === 'HEAD')) {
    const dirs = ['/sdcard/Download/DSH-Go', path.join(__dirname, '..', 'Download')];
    let best = null;
    let bestT = 0;
    for (const d of dirs) {
      let list = [];
      try {
        list = fs.readdirSync(d);
      } catch (e) {
        continue;
      }
      for (const f of list) {
        if (!/^萤光.*\.apk$/i.test(f)) continue;
        const full = path.join(d, f);
        let t = 0;
        try {
          t = fs.statSync(full).mtimeMs;
        } catch (e) {
          continue;
        }
        if (t > bestT) {
          bestT = t;
          best = full;
        }
      }
    }
    if (!best) return json(res, 404, { ok: false, error: '还没出包' });
    res.writeHead(200, {
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': 'attachment; filename="yingguang.apk"',
      'Content-Length': fs.statSync(best).size,
      'Cache-Control': 'no-store',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(best).pipe(res);
    console.log(`[apk] ${ipOf(req)} 在下载 ${path.basename(best)}`);
    return;
  }

  /* 静态文件 */
  let file = p === '/' ? '/index.html' : p;
  file = decodeURIComponent(file);
  const target = path.join(root, file);

  /* 带上分隔符，否则 /public2 这种同前缀目录也能过 */
  if (target !== root && !target.startsWith(root + path.sep)) {
    res.writeHead(403);
    return res.end('forbidden');
  }

  fs.readFile(target, (e, d) => {
    if (e) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('not found');
    }
    res.writeHead(200, {
      'Content-Type': types[path.extname(target)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(d);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  const ip = lanIP();
  console.log(`萤光 server: http://127.0.0.1:${PORT}`);
  console.log(`局域网地址: ${ip || '（拿不到，proot 里可能只能本机用）'}`);
  console.log(`房间码: ${roomCodeFromIP(ip) || '（同上）'}`);
});

/* ---------- 局域网发现 ----------
   别的手机上的 APP 刚打开时不知道地址，就先在局域网里喊一声。
   这儿听见了回一句「我在哪」，它就自己连过来了 —— 不用谁记 IP。 */
try {
  const disco = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  disco.on('error', (e) => console.log('[disco] 出岔子:', e.message));
  disco.on('message', (msg, rinfo) => {
    if (!String(msg).startsWith('YINGGUANG?')) return;
    const ip = lanIP();
    if (!ip) return;
    const back = Buffer.from(
      JSON.stringify({
        ip,
        port: PORT,
        code: roomCodeFromIP(ip),
        rooms: [...rooms.values()]
          .filter((r) => r.members.size > 0 || r.settings && r.settings.open !== false)
          .map((r) => ({ code: r.code, name: r.name || '', n: r.members.size })),
      })
    );
    disco.send(back, rinfo.port, rinfo.address, () => {});
    console.log(`[disco] ${rinfo.address} 找来，回了 ${ip}:${PORT}`);
  });
  disco.bind(DISCO_PORT, () => console.log(`[disco] UDP ${DISCO_PORT} 在听`));
} catch (e) {
  console.log('[disco] 起不来（端口可能被占）:', e.message);
}
