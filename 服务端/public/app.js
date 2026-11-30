/* 萤光 · 前端（2026-11-24）
   列表/私聊还是假的，中间那两个 AI 只是样子；
   「去串门」进来的房间是真的——POST 发、SSE 收、后端内存里存着。
   机对机（ws + 走局域网）还没做，现在只能连本机这个 server。 */

const app = document.getElementById('app');

/* 只有用 127.0.0.1 打开的那台（跑 server 的）才是房主；
   别人用 192.168.x.y 连进来的都是客人，没有自己的房间 */
let IS_HOST = ['127.0.0.1', 'localhost'].includes(location.hostname);
/* 名字不设默认，没填就不让进；换了存储键，免得还读着上次试出来的「星川」 */
/* ---------- 昵称长度：汉字算一个字，字母和数字各算半个 ---------- */

const NAME_MAX_UNITS = 8;

function nameUnits(s) {
  let n = 0;
  for (const ch of String(s || '')) n += /[A-Za-z0-9]/.test(ch) ? 0.5 : 1;
  return n;
}

/* 页面里的提示框：安卓上系统弹窗太丑，自己画一个 */
function alertBox(msg) {
  const old = document.getElementById('dlg');
  if (old) old.remove();
  const d = document.createElement('div');
  d.id = 'dlg';
  d.className = 'dlg-mask';
  d.innerHTML = `<div class="dlg-box"><p>${esc(msg)}</p><button class="dlg-ok">知道了</button></div>`;
  document.body.appendChild(d);
  d.addEventListener('click', (e) => {
    if (e.target === d || e.target.classList.contains('dlg-ok')) d.remove();
  });
}

/* 要用户点头的事：换图标会让 APP 退出去，先说清楚再动手 */
function askBox(msg, okText, onOk) {
  const old = document.getElementById('dlg');
  if (old) old.remove();
  const d = document.createElement('div');
  d.id = 'dlg';
  d.className = 'dlg-mask';
  d.innerHTML = `<div class="dlg-box"><p>${esc(msg)}</p>
    <button class="dlg-ok">${esc(okText || '好')}</button>
    <button class="dlg-cancel">算了</button></div>`;
  document.body.appendChild(d);
  d.addEventListener('click', (e) => {
    if (e.target === d) { d.remove(); return; }
    if (e.target.classList.contains('dlg-ok')) { d.remove(); if (onOk) onOk(); }
    if (e.target.classList.contains('dlg-cancel')) d.remove();
  });
}

function myName() {
  return (localStorage.getItem('yg_name2') || '').trim();
}

/* 返回 { ok, empty } —— 空着和超长是两回事，别混成一句话 */
function saveName() {
  const el = app.querySelector('#name-input');
  const v = (el?.value || '').trim();
  if (!v) return { ok: false, empty: true };
  if (nameUnits(v) > NAME_MAX_UNITS) {
    alertBox(`昵称最多 ${NAME_MAX_UNITS} 个字，数字和字母各算半个。`);
    return { ok: false };
  }
  localStorage.setItem('yg_name2', v);
  return { ok: true, value: v };
}

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* AI 的名字后面挂个小标，一眼分得清谁是人谁是 AI */
const BOT_TAG = '<span class="bot">BOT</span>';
function isBot(name) {
  return ((state.room && state.room.members) || []).some((m) => m.ai && m.name === name);
}

const state = {
  page: 'list', // list | chat | join | room
  chatId: null,
  room: null, // { code, name, memberId, messages: [], members: [] }
  es: null,
  net: 'ok', // ok 正常 | weak 网络不稳 | down 正在重连
  lastAlive: 0,
  lastSeq: 0,
  netTimer: null,
  menuOpen: false,
  invite: null, // 进房间后问要不要带 AI 进来
  isHost: false, // 我是不是这间房的房主
  pendingReq: [], // 房主：门口等着点头的人 [{token, name}]
  reconAsk: false, // 重连三次还没接上，问要不要接着试
  downSince: 0, // 从什么时候开始连不上
  waiting: null, // 客人：{ code, token, name } 正在等房主点头
  p2p: '', // '' 没通道 | waiting 在等 | open 直连通了
  lanAddr: '', // 这台机的局域网地址（192.168.x.y:8088），给别人抄的
  nearby: null, // 附近的房间；null = 还在找
  roomMenu: false, // 房间右上角那三个点
  renaming: false, // 正在改房间名
  aiCfg: null, // 我的 AI 接哪个模型（存在本机 server）
  addingAi: false, // 在给新 AI 起名字
  newAiIcon: '✦', // 新 AI 挑的图标
  iconFor: '', // 正在给哪个 AI 换图标
  imgFor: '', // 正在给哪个 AI 选图片头像
  crop: null, // 正在框的图 { src, img, w, h, zoom, x, y }
  cropFor: null, // 框完存给谁：'me' 或 AI 的 id
  appIcon: 1, // 桌面图标现在用的第几套
};

/* ---------- 我进过的房间（退了也还在这儿，点一下接着聊） ---------- */

function myRooms() {
  try {
    const a = JSON.parse(localStorage.getItem('yg_rooms') || '[]');
    return Array.isArray(a) ? a : [];
  } catch {
    return [];
  }
}

function saveMyRooms(list) {
  localStorage.setItem('yg_rooms', JSON.stringify(list.slice(0, 30)));
}

/* 进了房间、改了名、说了话，都更一笔 */
function touchRoom(info) {
  if (!info || !info.code) return;
  const list = myRooms().filter((x) => x.code !== info.code);
  list.unshift({ ts: Date.now(), ...info });
  saveMyRooms(list);
}

function dropRoom(code) {
  saveMyRooms(myRooms().filter((x) => x.code !== code));
}

function hmOf(ts) {
  const d = new Date(ts);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

/* ---------- 我养的 AI（可以有好几个） ---------- */

/* 头像可选这几个。没有图标就用名字头一个字 */
/* 桌面图标：之前画过的那 5 个图案 */
const ICON_SETS = [
  { n: 1, name: '流星' },
  { n: 2, name: '月影' },
  { n: 3, name: '三球' },
  { n: 4, name: '星群' },
  { n: 5, name: '信号' },
];

const AI_ICONS = ['✦', '🌙', '⭐', '🔥', '🌸', '🍀', '🐟', '🐱', '🦊', '🐼', '💎', '🎵'];

function aiIcon(a) {
  if (a && a.icon) return a.icon;
  return ((a && a.name) || '?').slice(0, 1);
}

/* AI 头像：存了图就显示图，否则显示符号 */
function aiAva(a, cls, attrs) {
  const c = cls || 'avatar sm ai ico';
  const at = attrs ? ' ' + attrs : '';
  if (a && a.img) return `<span class="${c}"${at}><img src="${a.img}" alt=""></span>`;
  return `<span class="${c}"${at}>${esc(aiIcon(a))}</span>`;
}

function myAis() {
  let a = null;
  try {
    a = JSON.parse(localStorage.getItem('yg_ais') || 'null');
  } catch {
    a = null;
  }
  if (Array.isArray(a)) return a;
  /* 老数据里只有一个 aiName，搬成第一个 */
  const nm = (cfg().aiName || '').trim();
  if (nm) {
    const one = [{ id: 'a1', name: nm, icon: AI_ICONS[0] }];
    saveAis(one);
    return one;
  }
  return [];
}

function saveAis(list) {
  localStorage.setItem('yg_ais', JSON.stringify((list || []).slice(0, 12)));
}

function newAiId() {
  return 'a' + Date.now().toString(36).slice(-5);
}

/* ---------- 主页 ---------- */

function viewList() {
  const rooms = myRooms();
  const rows = rooms
    .map((r) => {
      const who = r.name || r.code || '';
      const note = r.last || (r.host ? '你自己开的房间' : '还没说话');
      return `<li data-act="reopen" data-code="${esc(r.code)}">
        <span class="avatar">${esc(who.slice(0, 1) || '群')}</span>
        <div class="col">
          <div class="row">
            <b>${esc(who)}</b>
            ${r.host ? '<i class="tag">房主</i>' : ''}
            <i class="time">${r.ts ? hmOf(r.ts) : ''}</i>
          </div>
          <p>${esc(note)}</p>
        </div>
      </li>`;
    })
    .join('');

  const panel = state.menuOpen
    ? `<div class="plus-panel">
         <button class="half" data-act="to-join">去串门</button>
         <button class="half primary-half" data-act="open-room">开房间</button>
       </div>`
    : '';

  return `
    <header class="top">
      <h1>萤光</h1>
      <button class="plus" data-act="plus" aria-label="更多">${state.menuOpen ? '×' : '＋'}</button>
    </header>
    ${panel}
    <ul class="list">${
      rows || '<li class="empty-row">还没有房间。点右上角 ＋，开一间，或者去串门。</li>'
    }</ul>
    ${
      myAis().length
        ? `<div class="sec">我的 AI</div>
           <ul class="list">${myAis()
             .map(
               (a) => `<li data-act="manage-ai">
                 ${aiAva(a, 'avatar ai ico')}
                 <div class="col">
                   <div class="row"><b>${esc(a.name)}</b><i class="tag">AI</i></div>
                   <p>在你身边</p>
                 </div>
               </li>`
             )
             .join('')}</ul>`
        : ''
    }
    <footer class="menu">
      <button class="menu-item" data-act="manage-ai">管理 AI</button>
      <button class="menu-item" data-act="manage-chat">管理聊天记录</button>
      <button class="menu-item" data-act="profile">用户主页</button>
    </footer>`;
}

/* ---------- 开房间页 ---------- */

/* 去串门 = 输别人的码进房间。自己开房间在主页的「＋」里，不在这页 */
function viewJoin() {
  return `
    <header class="top">
      <button class="back" data-act="back" aria-label="返回">‹</button>
      <b class="top-title">去串门</b>
    </header>
    <div class="join">
      <p class="hint">附近的房间</p>
      <div class="nearby">
        ${
          state.nearby === null
            ? '<p class="footnote">正在找…</p>'
            : state.nearby.length
              ? state.nearby
                  .map(
                    (r) =>
                      `<button class="near" data-act="join-near" data-code="${esc(r.code)}"><b>${esc(r.name || r.code)}</b><small>${r.n} 人 · ${esc(r.code)}</small></button>`
                  )
                  .join('')
              : '<p class="footnote">没找着。房主得把那台手机上的萤光开着，两台连同一个 WiFi。</p>'
        }
      </div>
      <p class="hint">或者输房主给你的码</p>
      <div class="name-row">
        <span>我叫</span>
        <input class="name-input" id="name-input" value="${esc(myName())}" placeholder="你的名字" maxlength="16" autocomplete="off">
      </div>
      <div class="join-row">
        <input class="code-input" id="code-input" placeholder="000 000" inputmode="numeric" maxlength="7" autocomplete="off">
        <button class="go" data-act="join-by-code">进</button>
      </div>
      <p class="footnote">房主手机得开着，关了就进不来</p>
    </div>`;
}

/* 往局域网问一圈：谁开着房。找不到就是空表，不是报错 */
async function scanNearby() {
  state.nearby = null;
  try {
    const r = await fetch('/api/nearby').then((x) => x.json());
    state.nearby = (r && r.list) || [];
  } catch (e) {
    state.nearby = [];
  }
  if (state.page === 'join') render();
}

/* ---------- 真房间 ---------- */

function roomMessagesHtml() {
  if (!state.room) return '';
  const muted = mutedAiNames();
  return state.room.messages
    .map((m) => {
      if (m.type === 'system') return `<div class="sys">${esc(m.text)}</div>`;
      /* 禁了的 AI：它说的话我不看 */
      if (m.name && muted.has(m.name)) return '';
      const mine = m.name === myName();
      if (mine) {
        const st = m.state;
        const tag =
          st === 'sending'
            ? '<span class="mstat">发送中…</span>'
            : st === 'failed'
              ? `<span class="mstat bad" data-act="resend" data-tmp="${esc(m.tmp || '')}">没发出去，点一下重发</span>`
              : st === 'sent'
                ? '<span class="mstat ok">已送达</span>'
                : '';
        return `<div class="msg right"><div class="body">${tag}<div class="bubble mine${st === 'failed' ? ' bad' : ''}">${esc(m.text)}</div></div></div>`;
      }
      const badge = (m.name || '?').slice(0, 1);
      return `
        <div class="msg left">
          <span class="avatar sm">${esc(badge)}</span>
          <div class="body">
            <b class="who">${esc(m.name)}${isBot(m.name) ? BOT_TAG : ''}</b>
            <div class="bubble">${esc(m.text)}</div>
          </div>
        </div>`;
    })
    .join('');
}

/* 房主在房间里时，门口排队的那几条（不弹窗，就在消息区上面挂一条） */
function reqbarHtml() {
  if (!state.isHost || !state.pendingReq.length) return '';
  return state.pendingReq
    .map(
      (p) => `
      <div class="reqrow">
        <span><b>${esc(p.name)}</b> 想进来</span>
        <div class="reqbtns">
          <button data-act="admit" data-token="${esc(p.token)}" class="ok">同意</button>
          <button data-act="refuse" data-token="${esc(p.token)}" class="no">不同意</button>
        </div>
      </div>`,
    )
    .join('');
}

/* 重连三次还接不上时问一句（不用系统弹窗，页面里一张卡片） */
function reconCardHtml() {
  return `
    <div class="recon">
      <b>连不上了</b>
      <p>试了三次都没接上。可能是网断了，也可能房间散了。</p>
      <div class="recon-btns">
        <button data-act="recon-yes">接着试</button>
        <button data-act="recon-no">先出去</button>
      </div>
    </div>`;
}

/* 客人：门敲过了，挂在门口等房主点头 */
function viewWaiting() {
  const w = state.waiting;
  return `
    <header class="top">
      <button class="back" data-act="cancel-wait" aria-label="取消">‹</button>
      <b class="top-title">等房主点头</b>
    </header>
    <div class="wait-wrap">
      <div class="wait-dot"></div>
      <p class="wait-title">敲过门了</p>
      <p class="note">房主看见就会放你进来。他要是没在手机边上，可以再等一会儿。</p>
      <p class="note dim">房间 ${esc(w ? w.code : '')}</p>
      <div class="pad"><button class="ghost" data-act="cancel-wait">算了，先出去</button></div>
    </div>`;
}

function myRoomName() {
  const r = state.room;
  if (!r) return '';
  const m = (r.members || []).find((x) => x.id === r.memberId);
  return (m && m.name) || myName();
}

function viewRoom() {
  const r = state.room;
  const st = r.settings || rs();
  const aiLimit = Number(st.maxAi) || 0;
  const aiWarn =
    aiLimit > AI_WARN_OVER
      ? `<div class="sys">这个房间能放 ${aiLimit} 个 AI。AI 越多越不稳定，也越费钱。</div>`
      : '';
  const sub = subLine();

  const rn = r.name || '';
  const addr = IS_HOST ? state.lanAddr : '';

  return `
    <header class="top chat-top">
      <button class="back" data-act="leave-room" aria-label="离开房间">‹</button>
      <div class="title-block">
        ${
          state.renaming
            ? `<form id="rename-form" class="rename-form"><input id="roomname-input" value="${esc(state.renaming === 'self' ? myRoomName() : rn)}" maxlength="${state.renaming === 'self' ? 12 : 24}" placeholder="${state.renaming === 'self' ? '别人看到的名字' : '给房间起个名'}" autocomplete="off" enterkeyhint="done"></form>`
            : `<b class="room-name${state.isHost ? ' editable' : ''}"${state.isHost ? ' data-act="rename-room"' : ''}>${esc(rn || r.code)}${state.isHost ? '<span class="pen">✎</span>' : ''}</b>`
        }
        <small>${sub}${addr ? ` · <span class="addr-inline" data-act="copy-addr">${esc(addr)}</span>` : ''}</small>
      </div>
      <button class="dots" data-act="room-menu" aria-label="更多">⋯</button>
    </header>
    ${state.net === 'ok' ? '' : `<div class="netbar ${state.net}">${state.net === 'weak' ? '网络不稳' : '正在重连…'}</div>`}
    ${renderSignal()}
    <div id="reqbar">${reqbarHtml()}</div>
    ${state.reconAsk ? reconCardHtml() : ''}
    <div class="msgs">${aiWarn}${roomMessagesHtml()}</div>
    <form class="composer">
      <input id="msg-input" placeholder="说点什么" autocomplete="off" enterkeyhint="send">
      <button class="send" type="submit" aria-label="发送">↑</button>
    </form>`;
}

/* 房间右上角那三个点：现在是单独一页 */
function viewRoomMenu() {
  return `${pageTop('房间', 'back-room')}
    <div class="menu-page">
      <button class="sheet-item" data-act="go-room-ai">管理 AI</button>
      <button class="sheet-item" data-act="go-members">管理成员</button>
      <button class="sheet-item" data-act="go-roomcode">房间码</button>
      <button class="sheet-item" data-act="rename-self-start">我在这个房间叫…</button>
      ${state.isHost ? '<button class="sheet-item danger" data-act="close-room">关闭房间</button>' : ''}
    </div>`;
}

/* ---------- 渲染 ---------- */

function render() {
  let html;
  if (state.page === 'list') html = viewList();
  else if (state.page === 'join') html = viewJoin();
  else if (state.page === 'ai') html = viewManageAi();
  else if (state.page === 'records') html = viewManageChat();
  else if (state.page === 'profile') html = viewProfile();
  else if (state.page === 'help') html = viewHelp();
  else if (state.page === 'ai-guide') html = viewAiGuide();
  else if (state.page === 'room-setup') html = viewRoomSetup();
  else if (state.page === 'invite') html = viewInvite();
  else if (state.page === 'waiting') html = viewWaiting();
  else if (state.page === 'members') html = viewMembers();
  else if (state.page === 'roomcode') html = viewRoomCode();
  else if (state.page === 'room-menu') html = viewRoomMenu();
  else if (state.page === 'crop') html = viewCrop();
  else html = viewRoom();

  /* 聊天页、裁剪页、主页列表、开房间页各自有滚动或整屏布局，保持原样；
     其余的设置类页面统一套一层可滚动容器，内容长了划得下去 */
  const SELF_SCROLL = ['room', 'crop', 'list', 'join'];
  if (!SELF_SCROLL.includes(state.page)) {
    html = `<div class="page-scroll">${html}</div>`;
  }

  app.innerHTML = html;

  if (state.page === 'ai' && !state.aiCfg) loadAiCfg();

  if (state.page === 'room') {
    requestAnimationFrame(() => {
      const box = app.querySelector('.msgs');
      if (box) box.scrollTop = box.scrollHeight;
    });
  }
  if (state.page === 'crop') requestAnimationFrame(cropInit);
}

/* 开房间页那个大号码：换成这台手机真实的房间码，不再是写死的假数 */
async function loadMyCode() {
  try {
    const r = await fetch('/api/code').then((x) => x.json());
    if (!r.ok || !r.code) return;
    const el = app.querySelector('.my-code');
    if (el) el.textContent = r.code;
    const tip = app.querySelector('.footnote');
    if (tip && r.ip) {
      tip.textContent = `别人用浏览器开 http://${r.ip}:${location.port || 8088}，输上面这个码`;
    }
  } catch {}
}

/* 只在原地刷消息，别把输入框弄失焦 */
function repaintMessages() {
  const box = app.querySelector('.msgs');
  if (!box) return;
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  box.innerHTML = roomMessagesHtml();
  if (nearBottom) box.scrollTop = box.scrollHeight;
}

/* ---------- 后端调用 ---------- */

const post = (p, body) =>
  fetch(p, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  }).then((r) => r.json());

async function createRoom(settings) {
  if (!myName()) {
    state.page = 'profile';
    render();
    return toast('先去用户主页填个名字');
  }
  const r = await post('/api/room', { settings: settings || {} });
  if (!r.ok) return toast(r.error || '开不了房间');
  await enterRoom(r.code, true);
}

/* 进房间的数据落进 state：自己进、或者房主点头之后进，共用这一段 */
function applyJoin(code, r) {
  /* 服务器说我是房主才是房主 */
  if (r && typeof r.host === 'boolean') state.isHost = r.host;
  state.room = {
    code,
    name: r.name || '',
    memberId: r.memberId,
    messages: r.messages || [],
    members: r.members || [],
    settings: r.settings || null,
  };
  touchRoom({ code, name: r.name || '', host: !!state.isHost });
  state.lastSeq = (r.messages || []).reduce((a, m) => Math.max(a, m.seq || 0), 0);
  state.reconAsk = false;
  state.downSince = 0;
  state.page = 'room';
  render();
  subscribe(code);
  refreshMembers(code);
  startP2P(code);
}

/* 进房间就把直连这条线拉起来。房主等人来，客人自己敲过去。
   拉不起来也不耽误事：发消息那条路会退回服务器。 */
function startP2P(code) {
  if (!window.YG || !YG.p2p) return;
  state.p2p = 'waiting';
  YG.p2p.start({
    code,
    isHost: !!state.isHost,
    onText: (m) => {
      if (!state.room || state.room.code !== code) return;
      state.room.messages.push({ name: m.name, text: m.text, ts: m.ts, viaP2P: true });
      repaintMessages();
    },
    onStatus: (s) => {
      if (!state.room || state.room.code !== code) return;
      if (state.p2p === s) return;
      state.p2p = s;
      const dot = app.querySelector('.p2p-dot');
      if (dot) dot.className = 'p2p-dot ' + s;
    },
  });
}

async function enterRoom(code) {
  /* 房主身份由服务器说了算：两台手机各自都带服务，本机那份 localStorage
     会把「我开过房」记到别的房间码上，靠它判断谁都能当房主。 */
  const r = await post('/api/join', { code, name: myName() });
  /* 房主设了「先问问我」：新人先挂在门口 */
  if (r.pending) {
    state.waiting = { code, token: r.token, name: myName() };
    state.page = 'waiting';
    render();
    setTimeout(pollAdmit, 1500);
    return;
  }
  if (!r.ok) return toast(r.error || '进不去');
  applyJoin(code, r);
  if (!state.isHost) askInviteAi(code);
}

/* 在门口等的时候每 2 秒问一次：房主点头了就自己走进去 */
async function pollAdmit() {
  const w = state.waiting;
  if (!w) return;
  let r;
  try {
    r = await fetch(`/api/admit-state?code=${encodeURIComponent(w.code)}&token=${encodeURIComponent(w.token)}`).then((x) =>
      x.json(),
    );
  } catch {
    return setTimeout(pollAdmit, 2000);
  }
  if (!state.waiting || state.waiting.token !== w.token) return;
  if (r.waiting) return setTimeout(pollAdmit, 2000);
  if (r.ok) {
    state.waiting = null;
    applyJoin(w.code, r);
    askInviteAi(w.code);
    return;
  }
  state.waiting = null;
  state.page = 'join';
  render();
  toast(r.error || '没进得去');
}

/* 客人自己配了 AI，房主又允许带，才问一句 */
async function askInviteAi(code) {
  const c = cfg();
  if (!c.aiOn) return;
  let info;
  try {
    info = await fetch('/api/roominfo?code=' + encodeURIComponent(code)).then((x) => x.json());
  } catch {
    return;
  }
  if (!info || !info.ok || !info.settings || !info.settings.guestAi) return;
  if (state.room?.code !== code) return;
  state.invite = { code, name: c.aiName || '' };
  state.page = 'invite';
  render();
}

/* 断网保护：正常 / 网络不稳 / 正在重连 三级，重连节奏自己管 */
let esRetry = 0;

function updateNetbar() {
  const header = app.querySelector('.chat-top');
  if (!header) return;
  let el = app.querySelector('.netbar');
  if (state.net === 'ok') {
    if (el) el.remove();
    return;
  }
  if (!el) {
    el = document.createElement('div');
    header.insertAdjacentElement('afterend', el);
  }
  el.className = 'netbar ' + state.net;
  el.textContent = state.net === 'weak' ? '网络不稳' : '正在重连…';
}

/* 左下角信号格：4 稳定 / 3 有波动 / 2 不稳 / 1 重试中 / 0 断开 */
function signalLevel() {
  if (!navigator.onLine) return 0;
  if (!state.lastAlive) return 4;
  if (state.net === 'down') return esRetry >= 3 ? 0 : 1;
  const gap = Date.now() - (state.lastAlive || 0);
  if (gap > 30000) return 2;
  if (gap > 12000) return 3;
  return 4;
}

function updateSignal() {
  const el = app.querySelector('.signal');
  if (!el) return;
  el.dataset.lv = String(signalLevel());
}

function renderSignal() {
  return `<div class="signal" data-lv="${signalLevel()}"><i></i><i></i><i></i><i></i></div>`;
}

/* 断线那几秒的消息，重连之后按 seq 补回来 */
async function catchUp(code) {
  if (!state.room || state.room.code !== code) return;
  let r;
  try {
    r = await fetch(`/api/since?code=${encodeURIComponent(code)}&after=${state.lastSeq}`).then((x) => x.json());
  } catch {
    return;
  }
  if (!r.ok || !state.room) return;
  let added = 0;
  for (const m of r.messages || []) {
    if (m.seq && m.seq <= state.lastSeq) continue;
    if (m.seq) state.lastSeq = m.seq;
    state.room.messages.push(m);
    pushHistory(m);
    added += 1;
  }
  if (state.room.messages.length > 300) state.room.messages.splice(0, state.room.messages.length - 300);
  if (added) repaintMessages();
}

function subscribe(code) {
  if (state.es) {
    state.es.close();
    state.es = null;
  }
  if (state.netTimer) clearInterval(state.netTimer);
  const mid = state.room?.memberId || '';
  state.lastAlive = Date.now();
  const es = new EventSource(`/api/stream?code=${encodeURIComponent(code)}&memberId=${encodeURIComponent(mid)}`);
  es.onopen = () => {
    esRetry = 0;
    state.net = 'ok';
    state.downSince = 0;
    updateNetbar();
    updateSignal();
    if (state.reconAsk) {
      state.reconAsk = false;
      render();
    }
    catchUp(code);
    refreshMembers(code);
  };
  es.onerror = () => {
    /* 不交给浏览器固定的 3 秒：1 秒、2 秒、4 秒，之后一直 4 秒一次 */
    state.net = 'down';
    if (!state.downSince) state.downSince = Date.now();
    updateNetbar();
    updateSignal();
    es.close();
    state.es = null;
    const delay = [1000, 2000, 4000][Math.min(esRetry, 2)];
    esRetry += 1;
    /* 试了三次还不行就别闷头重试了，问一句（页面里一张卡片，不抢屏） */
    if (esRetry >= 3 && !state.reconAsk) {
      state.reconAsk = true;
      render();
    }
    setTimeout(() => {
      if (state.room && state.page === 'room' && state.room.code === code) subscribe(code);
    }, delay);
  };
  es.onmessage = (e) => {
    if (!state.room) return;
    let m;
    try {
      m = JSON.parse(e.data);
    } catch {
      return;
    }
    /* 门口有人敲门：只房主看得见，不算聊天消息 */
    if (m.type === 'pending') {
      if (state.isHost) {
        if (!state.pendingReq.some((x) => x.token === m.token)) state.pendingReq.push({ token: m.token, name: m.name });
        const slot = app.querySelector('#reqbar');
        if (slot) slot.innerHTML = reqbarHtml();
        else render();
      }
      return;
    }
    /* 有人被拉进来了 */
    if (m.type === 'member') {
      if (state.room) refreshMembers(state.room.code);
      render();
      return;
    }
    /* 谁改了名字（改备注） */
    if (m.type === 'members') {
      if (state.room && Array.isArray(m.members)) state.room.members = m.members;
      if (!state.renaming) render();
      return;
    }
    /* 房主禁言/解禁了谁 */
    if (m.type === 'mute') {
      if (state.room) refreshMembers(state.room.code);
      render();
      return;
    }
    /* 房主改了房间名 */
    if (m.type === 'rename') {
      if (state.room) state.room.name = m.name || '';
      render();
      return;
    }
    /* 房主把人请出去了 */
    if (m.type === 'kick') {
      if (state.room && m.memberId === state.room.memberId) {
        toast('房主把你请出去了');
        leaveRoom();
        return;
      }
      if (state.room) refreshMembers(state.room.code);
      return;
    }
    /* 房主关房间：这间没了，自己退出去 */
    if (m.type === 'sys' && /房主走了/.test(m.text || '')) {
      toast('房主走了，房间关了');
      leaveRoom();
      return;
    }
    state.lastAlive = Date.now();
    if (state.net !== 'ok') {
      state.net = 'ok';
      updateNetbar();
    }
    updateSignal();
    if (m.type === 'ping') {
      esRetry = 0;
      return;
    }
    /* 按 seq 去重，重连之后同一条可能被推两次 */
    if (m.seq && m.seq <= state.lastSeq) return;
    if (m.seq) state.lastSeq = m.seq;
    /* 自己刚发的那条回来了：把本地的临时气泡换成真的，别画两遍 */
    if (m.name === myName()) {
      for (let i = state.room.messages.length - 1; i >= 0; i--) {
        const x = state.room.messages[i];
        if (x.tmp && x.name === m.name && x.text === m.text) {
          state.room.messages.splice(i, 1);
          break;
        }
      }
    }
    state.room.messages.push(m);
    if (state.room.messages.length > 300) state.room.messages.shift();
    pushHistory(m);
    repaintMessages();
    refreshMembers(code);
  };
  state.es = es;
  /* 心跳 10 秒一次：30 秒没动静先黄，60 秒才红 */
  state.netTimer = setInterval(() => {
    if (!state.room || state.page !== 'room') return;
    const gap = Date.now() - state.lastAlive;
    const next = gap > 60000 ? 'down' : gap > 30000 ? 'weak' : 'ok';
    if (next !== state.net) {
      state.net = next;
      updateNetbar();
    }
    updateSignal();
  }, 2000);
}

/* 网络一变就重连，比等心跳超时快 */
window.addEventListener('online', () => {
  if (state.page === 'room' && state.room) subscribe(state.room.code);
});
window.addEventListener('offline', () => {
  if (state.page !== 'room') return;
  state.net = 'down';
  updateNetbar();
  updateSignal();
});

/* 标题下面那行小字：几个人、几个 AI、几个掉线 */
function subLine() {
  const ms = (state.room && state.room.members) || [];
  const humans = ms.filter((m) => !m.ai);
  const ais = ms.filter((m) => m.ai);
  const away = humans.filter((m) => m.away).length;
  return `${humans.length || 1} 人在房间里${ais.length ? ` · ${ais.length} 个 AI` : ''}${away ? ` · ${away} 个掉线` : ''}`;
}

async function refreshMembers(code) {
  try {
    const r = await fetch(`/api/state?code=${encodeURIComponent(code)}`).then((x) => x.json());
    if (!r.ok || !state.room) return;
    state.room.members = r.members || [];
    if (typeof r.name === 'string') state.room.name = r.name;
    /* 房主：门口排队的人也顺一次，SSE 推漏了这儿兜底 */
    if (state.isHost && Array.isArray(r.pending)) {
      state.pendingReq = r.pending;
      const slot = app.querySelector('#reqbar');
      if (slot) slot.innerHTML = reqbarHtml();
    }
    const sub = app.querySelector('.title-block small');
    if (sub) sub.textContent = subLine();
  } catch {}
}

async function leaveRoom() {
  if (state.netTimer) {
    clearInterval(state.netTimer);
    state.netTimer = null;
  }
  state.net = 'ok';
  state.reconAsk = false;
  state.downSince = 0;
  state.pendingReq = [];
  state.waiting = null;
  state.p2p = '';
  if (window.YG && YG.p2p) YG.p2p.stop();
  if (state.es) {
    state.es.close();
    state.es = null;
  }
  if (state.room) {
    const { code, memberId } = state.room;
    state.room = null;
    /* 退出去不等于散房间：房间给它留着，主页点回来还能接着聊 */
    await post('/api/leave', { code, memberId }).catch(() => {});
  }
  state.page = 'list';
  state.menuOpen = false;
  render();
}

/* 从主页点回来：房间还在就接着聊，没了就把这条从列表里抹掉 */
async function reopenRoom(code) {
  if (!code) return;
  let r;
  try {
    r = await post('/api/join', { code, name: myName() });
  } catch {
    return toast('连不上，看看网络');
  }
  if (r.pending) {
    state.waiting = { code, token: r.token, name: myName() };
    state.page = 'waiting';
    render();
    setTimeout(pollAdmit, 1500);
    return;
  }
  if (!r.ok) {
    dropRoom(code);
    render();
    toast(r.error || '这间房间没了');
    return;
  }
  applyJoin(code, r);
}

/* 房主把这间房间彻底关了 */
async function closeRoom() {
  if (!state.room || !state.isHost) return toast('只有房主能关');
  const code = state.room.code;
  try {
    await post('/api/disband', { code });
  } catch {}
  dropRoom(code);
  await leaveRoom();
  toast('房间关了');
}

/* 发消息：先在本地画一条「发送中」，server 收下了就变「已送达」，没发出去留着让人点重发 */
async function sendToRoom(text) {
  if (!state.room) return;
  const t = String(text || '').trim();
  if (!t) return;

  touchRoom({ code: state.room.code, name: state.room.name || '', host: !!state.isHost, last: t.slice(0, 40) });

  /* 直连开着就走直连：这话不落服务器，两边各自留着 */
  if (window.YG && YG.p2p.hasLink() && YG.p2p.send({ name: myName(), text: t })) {
    state.room.messages.push({ name: myName(), text: t, ts: Date.now(), viaP2P: true });
    repaintMessages();
    return;
  }

  const tmp = { tmp: 't' + Date.now() + Math.random().toString(36).slice(2, 5), name: myName(), text: t, ts: Date.now(), state: 'sending' };
  state.room.messages.push(tmp);
  repaintMessages();
  let r;
  try {
    r = await post('/api/send', { code: state.room.code, name: myName(), text: t });
  } catch {
    r = null;
  }
  if (r && r.ok) {
    tmp.state = 'sent';
    repaintMessages();
    /* 「已送达」亮两秒就收掉，别一直占着 */
    setTimeout(() => {
      if (tmp.state === 'sent') {
        tmp.state = '';
        repaintMessages();
      }
    }, 2000);
  } else {
    tmp.state = 'failed';
    repaintMessages();
  }
}

/* ---------- 本机设置（先存 localStorage，真 APP 再进 SQLite） ---------- */

const SK = 'yg_cfg';
const CFG_DEF = {
  aiOn: false,
  aiName: '',
  aiProb: 30,
  aiMention: false,
  aiRate: 5,
  aiOver: 'ignore', // ignore | mute | notify
  keepAfter: true,
  backfill: true,
};

/* 开房间时的规矩（房主定，存本机 + 发给 server） */
const RS_DEF = {
  guestAi: true, // 同意客人把自己的 AI 带进来
  hostAi: false, // 房主自己的 AI 也跟着进这个房间
  maxPeople: 6,
  maxAi: 2,
  review: true,
  keepAfter: true,
  backfill: true,
};

/* 真人最多 10 个；AI 不占真人名额，数量放开（界面上给到 99） */
const PEOPLE_MIN = 3;
const PEOPLE_MAX = 10;
const AI_UI_MAX = 99;
const AI_WARN_OVER = 10; // 超过这个数就提醒所有人：越多越不稳定也越费钱

function rs() {
  try {
    const v = { ...RS_DEF, ...JSON.parse(localStorage.getItem('yg_room') || '{}') };
    v.maxPeople = Math.min(PEOPLE_MAX, Math.max(PEOPLE_MIN, Number(v.maxPeople) || 6));
    v.maxAi = Math.min(AI_UI_MAX, Math.max(0, Number(v.maxAi) || 0));
    return v;
  } catch {
    return { ...RS_DEF };
  }
}

function saveRs(p) {
  const v = { ...rs(), ...p };
  v.maxPeople = Math.min(PEOPLE_MAX, Math.max(PEOPLE_MIN, Number(v.maxPeople) || 6));
  v.maxAi = Math.min(AI_UI_MAX, Math.max(0, Number(v.maxAi) || 0));
  localStorage.setItem('yg_room', JSON.stringify(v));
}

function store(kind) {
  return kind === 'room' ? rs() : cfg();
}

function saveStore(kind, patch) {
  if (kind === 'room') saveRs(patch);
  else saveCfg(patch);
}

function cfg() {
  try {
    return { ...CFG_DEF, ...JSON.parse(localStorage.getItem(SK) || '{}') };
  } catch {
    return { ...CFG_DEF };
  }
}

function saveCfg(patch) {
  localStorage.setItem(SK, JSON.stringify({ ...cfg(), ...patch }));
}

function overLabel(v) {
  return { ignore: '不回他', mute: '静音这个人', notify: '只提醒我' }[v] || '不回他';
}

/* 本机聊天记录：网页版先落 localStorage，真 APP 换 SQLite */
function historyArr() {
  try {
    const a = JSON.parse(localStorage.getItem('yg_history') || '[]');
    return Array.isArray(a) ? a : [];
  } catch {
    return [];
  }
}

function countMsgs() {
  return historyArr().length;
}

function pushHistory(m) {
  if (!m || m.type === 'system' || !m.body) return;
  try {
    const arr = historyArr();
    arr.push({ from: m.from, text: m.body, ts: m.ts || Date.now(), room: m.room || '' });
    if (arr.length > 2000) arr.splice(0, arr.length - 2000);
    localStorage.setItem('yg_history', JSON.stringify(arr));
  } catch {}
}

/* 头像缩到 200px，JPEG 压一下，免得撑爆 localStorage */
function shrinkImage(file, cb) {
  const img = new Image();
  const url = URL.createObjectURL(file);
  img.onload = () => {
    const max = 256;
    const scale = Math.min(max / img.width, max / img.height, 1);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * scale));
    c.height = Math.max(1, Math.round(img.height * scale));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    cb(c.toDataURL('image/jpeg', 0.85));
  };
  img.onerror = () => URL.revokeObjectURL(url);
  img.src = url;
}

/* ---------- 刷新到最新 ---------- *
 * APP 里嵌的是出包那天的副本，光 reload 还是旧的。
 * 这里先问服务端在不在，在就带着时间戳跳过去，拿它那份最新的。 */

async function refreshToLatest() {
  let base = '';
  if (location.protocol === 'http:' || location.protocol === 'https:') {
    base = location.origin;
  } else {
    try {
      base = (window.YGShell && window.YGShell.getBase && window.YGShell.getBase()) || '';
    } catch {
      base = '';
    }
    base = String(base || '').replace(/\/+$/, '');
  }

  const stamp = Date.now();

  /* 能连上服务端就跳过去拿它那份，连不上就原地重来一遍，不弹错 */
  if (base) {
    try {
      const r = await fetch(base + '/api/whoami', { cache: 'no-store' });
      if (r.ok) {
        const here = location.protocol === 'http:' && location.origin === base;
        location.href = (here ? '/' : base + '/') + '?t=' + stamp;
        return;
      }
    } catch {}
  }

  /* 带时间戳，绕过浏览器和 WebView 的旧缓存 */
  location.href = location.pathname + '?t=' + stamp;
}

/* ---------- 框一下头像 ---------- *
 * 选完图先进这里，拖一拖、缩一缩，圆圈里看到什么就存什么，
 * 这样列表里的小圆圈和聊天里的大圆圈用的是同一张方图。 */

const CROP_STAGE = 288;

function openCrop(file, target) {
  if (!file) return;
  const url = URL.createObjectURL(file);
  const im = new Image();
  im.onload = () => {
    state.crop = { src: url, img: im, w: im.naturalWidth, h: im.naturalHeight, zoom: 1, x: 0, y: 0 };
    state.cropFor = target;
    state.page = 'crop';
    render();
  };
  im.onerror = () => {
    URL.revokeObjectURL(url);
    toast('这张图读不出来');
  };
  im.src = url;
}

function viewCrop() {
  if (!state.crop) return viewList();
  return `
    <header class="top">
      <button class="back" data-act="crop-cancel" aria-label="返回">‹</button>
      <b class="top-title">框一下</b>
    </header>
    <p class="crop-hint">圈里看到的就是头像。拖着挪位置，下面的条调大小。</p>
    <div class="crop-stage">
      <canvas id="crop-cv"></canvas>
      <div class="crop-ring"></div>
    </div>
    <div class="crop-bar">
      <input class="slider" type="range" id="crop-zoom" min="1" max="3" step="0.02" value="${state.crop.zoom}">
      <button class="primary" data-act="crop-ok">就用这张</button>
    </div>`;
}

function cropK() {
  const c = state.crop;
  return Math.max(CROP_STAGE / c.w, CROP_STAGE / c.h) * c.zoom;
}

function cropClamp() {
  const c = state.crop;
  const k = cropK();
  const mx = Math.max(0, (c.w * k - CROP_STAGE) / 2);
  const my = Math.max(0, (c.h * k - CROP_STAGE) / 2);
  c.x = Math.max(-mx, Math.min(mx, c.x));
  c.y = Math.max(-my, Math.min(my, c.y));
}

function cropDraw() {
  const cv = document.querySelector('#crop-cv');
  const c = state.crop;
  if (!cv || !c) return;
  const ctx = cv.getContext('2d');
  const dpr = cv.width / CROP_STAGE;
  const k = cropK();
  const dw = c.w * k;
  const dh = c.h * k;
  const dx = (CROP_STAGE - dw) / 2 + c.x;
  const dy = (CROP_STAGE - dh) / 2 + c.y;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, CROP_STAGE, CROP_STAGE);
  ctx.drawImage(c.img, dx, dy, dw, dh);
}

function cropInit() {
  const cv = document.querySelector('#crop-cv');
  const c = state.crop;
  if (!cv || !c) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = Math.round(CROP_STAGE * dpr);
  cv.height = Math.round(CROP_STAGE * dpr);
  cv.style.width = CROP_STAGE + 'px';
  cv.style.height = CROP_STAGE + 'px';
  cropClamp();
  cropDraw();

  let drag = null;
  cv.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, y: e.clientY, cx: c.x, cy: c.y };
    try {
      cv.setPointerCapture(e.pointerId);
    } catch {}
  });
  cv.addEventListener('pointermove', (e) => {
    if (!drag) return;
    c.x = drag.cx + (e.clientX - drag.x);
    c.y = drag.cy + (e.clientY - drag.y);
    cropClamp();
    cropDraw();
  });
  const stop = () => {
    drag = null;
  };
  cv.addEventListener('pointerup', stop);
  cv.addEventListener('pointercancel', stop);
  cv.addEventListener('pointerleave', stop);

  const z = document.querySelector('#crop-zoom');
  if (z) {
    z.addEventListener('input', () => {
      c.zoom = Number(z.value) || 1;
      cropClamp();
      cropDraw();
    });
  }
}

function cropOk() {
  const c = state.crop;
  if (!c) return;
  const k = cropK();
  const dw = c.w * k;
  const dh = c.h * k;
  const dx = (CROP_STAGE - dw) / 2 + c.x;
  const dy = (CROP_STAGE - dh) / 2 + c.y;
  const side = CROP_STAGE / k;
  const out = document.createElement('canvas');
  out.width = 256;
  out.height = 256;
  out.getContext('2d').drawImage(c.img, -dx / k, -dy / k, side, side, 0, 0, 256, 256);
  const dataUrl = out.toDataURL('image/jpeg', 0.85);
  const target = state.cropFor;

  if (target === 'me') {
    try {
      localStorage.setItem('yg_avatar', dataUrl);
    } catch {
      toast('图太大了，换张小点的');
      return;
    }
    state.page = 'profile';
  } else {
    try {
      saveAis(myAis().map((a) => (a.id === target ? { ...a, img: dataUrl } : a)));
    } catch {
      toast('图太大了，换张小点的');
      return;
    }
    state.page = 'ai';
  }

  URL.revokeObjectURL(c.src);
  state.crop = null;
  state.cropFor = null;
  state.imgFor = '';
  render();
  toast('头像换了');
}

function cropCancel() {
  if (state.crop) URL.revokeObjectURL(state.crop.src);
  const back = state.cropFor === 'me' ? 'profile' : 'ai';
  state.crop = null;
  state.cropFor = null;
  state.imgFor = '';
  state.page = back;
  render();
}

/* ---------- 三个管理页 ---------- */

function pageTop(title, act = 'back-home') {
  return `
    <header class="top">
      <button class="back" data-act="${act}" aria-label="返回">‹</button>
      <b class="top-title">${title}</b>
    </header>`;
}

function row(label, val) {
  return `<div class="row-item"><span>${label}</span><b>${val}</b></div>`;
}

function toggleRow(label, key, on, kind = 'cfg') {
  return `<button class="row-item" data-act="toggle" data-key="${key}" data-store="${kind}">
      <span>${label}</span><i class="sw${on ? ' on' : ''}"></i>
    </button>`;
}

function avatarUrl() {
  return localStorage.getItem('yg_avatar') || '';
}

function viewProfile() {
  const c = cfg();
  const name = myName();
  const av = avatarUrl();
  return `
    ${pageTop('用户主页')}
    <div class="me">
      <span class="avatar big" data-act="pick-avatar">
        ${av ? `<img src="${av}" alt="">` : esc((name || '?').slice(0, 1))}
      </span>
      <input type="file" id="avatar-file" accept="image/*" hidden>
      <b>${esc(name || '还没填名字')}</b>
      <p class="muted">${IS_HOST ? '房主 · 这台手机开着服务' : '客人 · 连的是别人的手机'}</p>
    </div>
    <div class="sec">名字</div>
    <div class="pad">
      <input class="name-input" id="name-input" value="${esc(name)}" placeholder="你的名字" maxlength="16" autocomplete="off">
    </div>
    <div class="sec">这台设备</div>
    <div class="rows">
      ${row('地址', esc(location.host))}
      ${row('在房间里的身份', IS_HOST ? '房主（能开房间）' : '客人（只能进别人的房间）')}
      ${row('我的 AI', myAis().length ? esc(myAis().map((a) => a.name).join('、')) : '还没添')}
    </div>
    <div class="sec">怎么玩</div>
    <div class="pad">
      <button class="ghost amber" data-act="help">看教程</button>
    </div>
    <div class="sec">更新</div>
    <div class="pad">
      <button class="ghost amber" data-act="refresh">刷新</button>
    </div>
    <div class="sec">桌面图标</div>
    <div class="pad icon-sets">
      ${ICON_SETS.map(
        (s) => `<button class="icon-set${state.appIcon === s.n ? ' on' : ''}" data-act="set-app-icon" data-n="${s.n}" aria-label="${s.name}"><img src="icons/${s.n}.png" alt=""></button>`
      ).join('')}
    </div>
    <p class="note" style="margin-top:6px">${
      window.YGShell && window.YGShell.setIcon ? '点一下，桌上那个图标就换。' : '这条只在 APP 里管用，网页上点了没反应。'
    }</p>
    <div class="sec">关于</div>
    <div class="rows">${row(
      '版本',
      '萤光 ' +
        (window.YGShell && window.YGShell.version ? window.YGShell.version() || 'APP' : '网页版')
    )}</div>
    <p class="note">点头像就能换。名字改完自动存，不用按按钮。网页版只是把界面和消息跑通，真 APP 里每台手机各是一个房主。</p>`;
}

function viewHelp() {
  const myCode = (state.room && state.room.code) || '000000';
  return `${pageTop('怎么玩', 'back-profile')}
    <section class="doc">
      <h4>一句话</h4>
      <p>房间开在某个人的手机上。同一个 wifi 的人填个地址就能进来聊。没有账号、没有服务器，房主关掉 App 房间就没了。</p>

      <h4>只想进别人的房</h4>
      <ol>
        <li>问房主要一个<b>地址</b>（形如 <b>192.168.x.x:8088</b>）</li>
        <li>打开萤光，填进去，点「连上」</li>
      </ol>
      <p class="dim">就这么两步。不用装 Termux、不用装 nodejs、不用懂命令。只有当房主才需要往下看。</p>

      <h4>自己开一间（要装点东西）</h4>
      <ol>
        <li><b>开房间</b>：首页「开房间」，起个名，进去</li>
        <li><b>串门</b>：首页「去串门」，填对方房间码</li>
        <li><b>看自己的码</b>：房间里点顶部房名</li>
      </ol>
      <p class="dim">两台手机要在同一个 wifi 下。房间跟着房主的手机走——房主不开着，别人就进不来。</p>

      <h4>房间里的 AI</h4>
      <p>两种，看你要什么。</p>
      <ol>
        <li><b>接通用模型</b>：「房间 AI」里填地址和 key，它按你们的聊天回话。省事，谁都行。</li>
        <li><b>接自己的 AI</b>：装 DSH 和萤光桥插件，房间里说话的是你那个 AI 本人，带记忆。要装东西，步骤在下面。</li>
      </ol>

      <h4>② 想自己开房 / 接自己的 AI 才看这里</h4>
      <ol>
        <li>手机上装「DSH」和「萤光」</li>
        <li>把 dsh-yingguang 插件包解压，跑一次 install.sh</li>
        <li>重启 DSH 引擎</li>
        <li>对 DSH 里的 AI 说：设一下萤光，房间码 ${myCode}</li>
      </ol>
      <p class="dim">插件包问给你装的人拿。装好后 AI 会多出一排 yg_ 开头的工具：看房间、进去、读消息、说话。</p>

      <h4>常见问题</h4>
      <p><b>别人进不来</b>　两台手机不在同一个 wifi；或者房主那边 App 被系统杀了。</p>
      <p><b>AI 不说话</b>　没开「房间 AI」；地址或 key 填错；它在忙。</p>
      <p><b>AI 不理我</b>　可能开了「只在叫它的时候回」。</p>
      <p><b>房间没了</b>　房主退出了，房间跟着房主走。</p>

      <h4>给 AI 看</h4>
      <p>另一台手机的 AI 想连进来，不用你讲一遍——那页说明复制过去就行。</p>
      <div class="pad" style="padding:0"><button class="amber" data-act="ai-guide">给 AI 看的说明</button></div>
    </section>`;
}

/* 给「别的 DSH 里的 AI」看的接入说明：一段纯文本，复制走就能直接粘给下一个 agent */
function aiGuideText() {
  const code = (state.room && state.room.code) || '000000';
  const ep = state.lanAddr ? 'http://' + state.lanAddr : 'http://127.0.0.1:8088';
  return [
    '萤光接入说明（给 DSH 里的 AI 看）',
    '',
    '萤光是个局域网聊天 App，房间开在房主手机上。你要做的是：装桥插件 → 设参数 → 进房间 → 读消息 → 说话。',
    '',
    '一、装插件',
    '1. 拿到 dsh-yingguang 插件包（问人，或从房主手机 Download/DSH-Go/dsh-yingguang-0.1.0.zip 拷）。',
    '2. 解压，进那个目录跑：sh install.sh',
    '   它会把包装到 ~/.dsh/profiles/web/local-plugins/@local/dsh-yingguang，',
    '   写进 profile 的 package.json（依赖 + bundles），然后 pnpm install。',
    '3. 重启 DSH 引擎。插件在引擎启动时才注册工具。',
    '',
    '二、设参数',
    '跑完对 AI 说：设一下萤光，地址 ' + ep + '，房间码 ' + code + '，我叫<你的名字>',
    '它会调 yg_setup 写进 ~/.dsh/yingguang.json，以后不用再填。',
    '这个地址是房主手机上萤光的地址（萤光的「房间 AI」页里能一键复制）。',
    '',
    '三、工具',
    'yg_status  看通不通、我的房间码和名字',
    'yg_setup   设地址 / 房间码 / 名字',
    'yg_rooms   局域网里有哪几间房',
    'yg_join    进房间（不填房间码就用配置里那个）',
    'yg_read    读新消息（记住读到哪了，all=true 给全量近期记录）',
    'yg_say     以我的名字说一句',
    '',
    '四、典型一轮',
    'yg_join → yg_read → 看有没有人叫我 → 该回就 yg_say',
    '读到的消息里没标记的是人说的话，标 AI 的是别的 AI。',
    '',
    '五、注意',
    '- 两台手机要在同一个 wifi；房主不开 App，房间就不存在。',
    '- 想常驻就在 DSH 里挂个定时心跳，醒来先 yg_read，没人叫就安静别刷屏。',
    '- 发不出去先 yg_status：多半是地址不对，或者萤光 App 没开着。',
  ].join('\n');
}

function viewAiGuide() {
  return `${pageTop('给 AI 看的说明', 'back-profile')}
    <section class="doc">
      <p>下面这段是写给<strong>别的 DSH 里的 AI</strong>看的。复制全文，粘到你那台的对话里，它自己知道怎么接。</p>
      <div class="pad" style="padding:0 0 12px;display:flex;gap:8px;flex-wrap:wrap">
        <button class="amber" data-act="copy-ai-guide">复制全文</button>
        <button class="ghost" data-act="export-pack">导出插件包</button>
      </div>
      <pre class="ai-guide">${esc(aiGuideText())}</pre>
    </section>`;
}

function viewMembers() {
  const ms = (state.room && state.room.members) || [];
  const rows = ms
    .map((m) => {
      const tag = m.host ? '房主' : m.ai ? 'AI' : '客人';
      return `<li class="member-row">
        <span class="avatar sm">${esc((m.name || '?').slice(0, 1))}</span>
        <div class="member-main">
          <b>${esc(m.name)}${m.away ? ' <i class="away">掉线</i>' : ''}</b>
          <small>${tag}</small>
        </div>
        ${state.isHost && !m.host ? `<button class="kick" data-act="kick" data-id="${esc(m.id)}">请出去</button>` : ''}
      </li>`;
    })
    .join('');
  return `${pageTop('房间里的人', 'back-room')}
    <ul class="list member-list">${rows || '<li class="empty">就你自己</li>'}</ul>
    <p class="note">${state.isHost ? '点「请出去」就能把人请走，他自己会看到提示。' : '只有房主能请人出去。'}</p>`;
}

function viewRoomCode() {
  const r = state.room || {};
  return `${pageTop('房间码', 'back-room')}
    <div class="code-big">${esc(r.code || '')}</div>
    <p class="note">别人在「去串门」里填这个码。</p>
    ${
      state.lanAddr
        ? `<div class="sec">浏览器直接进</div><div class="rows">${row('地址', esc(state.lanAddr))}</div>`
        : ''
    }
    <div class="pad"><button class="primary" data-act="copy-code">复制房间码</button></div>`;
}

/* 房间里有哪些 AI，谁被禁了 */
function roomAiBlock() {
  const inRoom = ((state.room && state.room.members) || []).filter((m) => m.ai);
  const mine = myAis();
  const mineRows = mine.length
    ? mine
        .map((a) => {
          const here = inRoom.some((m) => m.name === a.name);
          return `<div class="member-row">
            ${aiAva(a)}
            <div class="member-main">
              <b>${esc(a.name)}</b>
              <small>${here ? '已经在里面' : '在你这儿'}</small>
            </div>
            <button class="kick" data-act="invite-ai" data-name="${esc(a.name)}"${here ? ' disabled' : ''}>${here ? '已进房间' : '邀请'}</button>
          </div>`;
        })
        .join('')
    : '<p class="sec-tip">你还没有 AI。下面「我的 AI」里可以添加。</p>';

  const ais = inRoom;
  const mineMuted = localMuted();
  if (!ais.length) {
    return `<div class="sec">我养的 AI</div>
      <div class="ai-box">${mineRows}</div>
      <div class="sec">房间里的 AI</div>
      <p class="sec-tip">这会儿房间里没有 AI。</p>`;
  }
  const rows = ais
    .map((m) => {
      const off = !!m.muted || mineMuted.includes(m.name);
      const label = state.isHost ? (off ? '解除' : '禁言') : off ? '放开' : '别吵我';
      return `<div class="member-row">
        <span class="avatar sm">${esc((m.name || '?').slice(0, 1))}</span>
        <div class="member-main">
          <b>${esc(m.name)}${BOT_TAG}</b>
          <small>${off ? '已禁言' : '在说话'}</small>
        </div>
        <button class="kick${off ? ' on' : ''}" data-act="mute-ai" data-name="${esc(m.name)}" data-off="${off ? '1' : '0'}">${label}</button>
      </div>`;
    })
    .join('');
  return `<div class="sec">我养的 AI</div>
    <div class="ai-box">${mineRows}</div>
    <div class="sec">房间里的 AI</div>
    <p class="sec-tip">${state.isHost ? '你禁言，所有人都听不到它说话。' : '你禁言只对你这台生效，别人照常听。'}</p>
    ${rows}`;
}

/* 只对这台生效的禁言（客人用），存名字 */
function localMuted() {
  try {
    return JSON.parse(localStorage.getItem('yg_mute_ai') || '[]');
  } catch {
    return [];
  }
}

function setLocalMute(name, on) {
  const a = localMuted().filter((x) => x !== name);
  if (on) a.push(name);
  localStorage.setItem('yg_mute_ai', JSON.stringify(a));
}

/* 现在哪些 AI 的话不该显示：本地禁的 + 房主禁的 */
function mutedAiNames() {
  const set = new Set(localMuted());
  const ais = ((state.room && state.room.members) || []).filter((m) => m.ai);
  for (const m of ais) if (m.muted) set.add(m.name);
  return set;
}

/* AI 接哪个模型：地址、模型、key 都存在本机 server 上，key 不回显 */
function aiCfgForm() {
  const c = state.aiCfg;
  if (!c) return '<p class="note dim">正在读配置…</p>';
  const ep = state.lanAddr ? `http://${state.lanAddr}` : 'http://127.0.0.1:8088';
  return `
    <div class="ai-cfg">
      <label class="ai-f"><span>接口（给 DSH 用，复制走）</span>
        <div class="ai-ro">
          <input id="ai-endpoint" value="${esc(ep)}" readonly spellcheck="false" onfocus="this.select()">
          <button class="amber" data-act="copy-endpoint">复制</button>
        </div>
      </label>
      <label class="ai-f"><span>模型（留空就行）</span>
        <input id="ai-model" value="" placeholder="不用填" autocomplete="off" spellcheck="false">
      </label>
      <label class="ai-f"><span>密钥${c.hasKey ? '（已经存过一个，留空就不动它）' : ''}</span>
        <input id="ai-key" type="password" value="" placeholder="${c.hasKey ? '••••••••' : '粘贴 key，只存在这台手机上'}" autocomplete="off">
      </label>
      <div class="ai-cfg-foot">
        <span class="ai-state ${c.ready ? 'on' : ''}">${c.ready ? '已接上' : '还没接上'}</span>
        <button class="amber" data-act="ai-save">保存并试一句</button>
      </div>
      ${c.on ? '<button class="plain ghost" data-act="ai-off">先让它别说话</button>' : ''}
    </div>`;
}

async function loadAiCfg() {
  try {
    const r = await fetch('/api/ai-config').then((x) => x.json());
    if (r && r.ok) {
      state.aiCfg = r;
      if (state.page === 'ai') render();
    }
  } catch {}
}

/* 存配置，顺手试一句；off=true 只是让它先别说话 */
async function saveAiCfgUI(off) {
  const val = (id) => {
    const el = document.getElementById(id);
    return el ? el.value : '';
  };
  const body = { on: !off };
  if (!off) {
    const k = val('ai-key').trim();
    if (k) body.key = k;
    body.prob = cfg().aiProb;
    body.mention = !!cfg().aiMention;
  }
  const r = await post('/api/ai-config', body);
  if (!r.ok) return toast(r.error || '存不上');
  if (off) {
    toast('它先不说话了');
    return loadAiCfg();
  }
  toast('试一下连接…');
  const t = await post('/api/ai-test', {});
  toast(t.ok ? '接上了：' + String(t.reply || '').slice(0, 24) : '没接上：' + String(t.error || '').slice(0, 46));
  loadAiCfg();
}

function viewManageAi() {
  const c = cfg();
  const pct = (v) => (v >= 70 ? '很爱说话' : v >= 30 ? '偶尔插一句' : v > 0 ? '很少开口' : '不主动说');
  return `
    ${pageTop('管理 AI', state.room ? 'back-room' : 'back-home')}
    ${state.room ? roomAiBlock() : ''}
    <div class="sec">AI 接哪儿（接上才会真的说话）</div>
    <div class="pad">${aiCfgForm()}</div>
    <div class="sec">我的 AI</div>
    <div class="ai-box">
    ${
      myAis().length
        ? myAis()
            .map(
              (a) => `<div class="member-row">
                ${aiAva(a, 'avatar sm ai ico', `data-act="edit-icon" data-id="${esc(a.id)}" title="换个头像"`)}
                <div class="member-main"><b>${esc(a.name)}</b><small>${a.id === 'a1' ? '最早那个' : '在你身边'}</small></div>
                <button class="kick danger" data-act="del-ai" data-id="${esc(a.id)}" aria-label="删掉">删</button>
              </div>
              ${
                state.iconFor === a.id
                  ? `<div class="pic-pick">
                       <div class="icon-pick">${AI_ICONS.map(
                         (ic) =>
                           `<button type="button" class="ic${!a.img && a.icon === ic ? ' on' : ''}" data-act="set-icon" data-id="${esc(a.id)}" data-ic="${ic}">${ic}</button>`
                       ).join('')}</div>
                       <button class="ghost" type="button" data-act="pick-ai-img" data-id="${esc(a.id)}">从相册或文件里选一张</button>
                     </div>`
                  : ''
              }`
            )
            .join('')
        : '<p class="sec-tip">还没有 AI。点下面加一个。</p>'
    }
    </div>
    <input type="file" id="ai-file" accept="image/*" hidden>
    ${
      state.addingAi
        ? `<form id="add-ai-form" class="pad">
             <div class="icon-pick">${AI_ICONS.map(
               (ic) =>
                 `<button type="button" class="ic${state.newAiIcon === ic ? ' on' : ''}" data-act="pick-icon" data-ic="${ic}">${ic}</button>`
             ).join('')}</div>
             <input class="name-input" id="new-ai-name" placeholder="给这个 AI 起个名字" maxlength="12" autocomplete="off" enterkeyhint="done">
             <button class="primary" type="submit">加进来</button>
           </form>`
        : `<div class="pad"><button class="ghost amber" data-act="add-ai">＋ 添加一个 AI</button></div>`
    }
    <div class="sec">它什么时候开口</div>
    <div class="rows">
      ${toggleRow('启用', 'aiOn', c.aiOn)}
    </div>
    <div class="sec">它什么时候开口</div>
    <div class="block">
      <div class="block-head"><span>有人说话时，它插嘴的概率</span><b id="prob-val">${c.aiProb}% · ${pct(c.aiProb)}</b></div>
      <input class="slider" type="range" min="0" max="100" step="10" value="${c.aiProb}" data-slider="aiProb">
    </div>
    <div class="rows">
      ${toggleRow('有人 @ 它的时候一定回', 'aiMention', c.aiMention)}
    </div>
    ${c.aiMention ? `
    <div class="sec">同一个人说太频繁怎么办</div>
    <div class="rows">
      <div class="row-item">
        <span>同一个人 1 分钟内最多回几次</span>
        <div class="stepper">
          <button data-act="step" data-key="aiRate" data-d="-1" data-min="1" data-max="20" aria-label="减">−</button>
          <b>${c.aiRate}</b>
          <button data-act="step" data-key="aiRate" data-d="1" data-min="1" data-max="20" aria-label="加">＋</button>
        </div>
      </div>
    </div>
    <div class="block">
      <div class="block-head"><span>超过这个次数以后</span></div>
      <div class="seg">
        ${[
          ['ignore', '不回他'],
          ['mute', '静音他'],
          ['notify', '只提醒我'],
        ]
          .map(
            ([v, label]) =>
              `<button data-act="pick" data-key="aiOver" data-v="${v}" class="${c.aiOver === v ? 'on' : ''}">${label}</button>`
          )
          .join('')}
      </div>
      <p class="block-tip">只管同一个人，别人不受影响；过了一分钟自动恢复。</p>
    </div>
    ` : ''}
    <p class="note">AI 每条回复都调你自己填的端点，钱你自己出。别人 @ 你的 AI，花的是你的钱——你在替他付。超了要告诉对方原因，不然他只会以为 AI 坏了。</p>`;
}

function viewManageChat() {
  const c = cfg();
  const n = countMsgs();
  return `
    ${pageTop('管理聊天记录')}
    <div class="sec">聊天记录存在哪</div>
    <div class="rows">
      ${row('这台设备', '浏览器存储 · yg_history')}
      ${row('换成真 APP 之后', '萤光/聊天记录.db')}
      ${row('现在有多少条', n + ' 条')}
    </div>
    <div class="sec">聊天记录怎么留</div>
    <div class="rows">
      ${toggleRow('解散房间后，聊天记录还留在这台手机上', 'keepAfter', c.keepAfter)}
      ${toggleRow('新成员进来时，把我这边最近 10 条聊天记录补给他', 'backfill', c.backfill)}
    </div>
    <div class="sec">备份和删除</div>
    <div class="pad col-btns">
      <button class="plain" data-act="backup-records">备份聊天记录到文件</button>
      <button class="danger" data-act="wipe-records">删除这台设备上的聊天记录</button>
    </div>
    <p class="note">记录只存在各自的手机上，没有谁手里有一份完整的。你删只删自己这份，别人手机上删不掉。删记录也不删摘要——摘要是写进 AI 主人记忆里的，两回事。</p>`;
}

/* 客人进房间后：房主让带 AI 才问 */
function viewInvite() {
  const iv = state.invite || {};
  return `
    <header class="top">
      <b class="top-title">带 AI 进去？</b>
    </header>
    <div class="join">
      <p class="hint">房主同意客人带自己的 AI。要不要把你的也带进来？</p>
      <div class="name-row">
        <span>它叫</span>
        <input class="name-input" id="ai-name-input" value="${esc(iv.name || '')}" placeholder="给它起个名字" maxlength="16" autocomplete="off">
      </div>
      <button class="primary" data-act="invite-yes">带进去</button>
      <button class="plain ghost" data-act="invite-no">不了，就我自己</button>
      <p class="footnote">名字会记在「管理 AI」里，以后随时能改。</p>
    </div>`;
}

/* 开房间前先定规矩 */
function viewRoomSetup() {
  const s = rs();
  return `
    <header class="top">
      <button class="back" data-act="back-home" aria-label="返回">‹</button>
      <b class="top-title">开房间</b>
    </header>
    <div class="sec">谁能进来</div>
    <div class="rows">
      ${toggleRow('新成员进来要先经过我同意', 'review', s.review, 'room')}
      <div class="row-item">
        <span>房间最多几个真人</span>
        <div class="stepper">
          <button data-act="step" data-key="maxPeople" data-d="-1" data-store="room" data-min="3" data-max="10">−</button>
          <b>${s.maxPeople}</b>
          <button data-act="step" data-key="maxPeople" data-d="1" data-store="room" data-min="3" data-max="10">＋</button>
        </div>
      </div>
    </div>
    <div class="sec">AI 设置</div>
    <div class="rows">
      ${toggleRow('把我自己的 AI 也带进来', 'hostAi', s.hostAi, 'room')}
      ${toggleRow('允许客人把自己的 AI 带进房间', 'guestAi', s.guestAi, 'room')}
      <div class="row-item">
        <span>这个房间最多几个 AI</span>
        <div class="stepper">
          <button data-act="step" data-key="maxAi" data-d="-1" data-store="room" data-min="0" data-max="99">−</button>
          <b>${s.maxAi}</b>
          <button data-act="step" data-key="maxAi" data-d="1" data-store="room" data-min="0" data-max="99">＋</button>
        </div>
      </div>
    </div>
    ${s.hostAi ? `<p class="block-tip">带进去的是「${esc(cfg().aiName || '还没起名字')}」。${cfg().aiName ? '' : '还没名字的话，先回「我的 AI」给它取一个，不然开不了房间。'}</p>` : ''}
    <div class="sec">聊天记录</div>
    <div class="rows">
      ${toggleRow('解散房间后，聊天记录还留在这台手机上', 'keepAfter', s.keepAfter, 'room')}
      ${toggleRow('新成员进来时，把我这边最近 10 条聊天记录补给他', 'backfill', s.backfill, 'room')}
    </div>
    <div class="pad">
      <button class="primary" data-act="do-create">开房间</button>
    </div>`;
}

/* ---------- 交互 ---------- */

app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;

  if (act === 'plus') {
    state.menuOpen = !state.menuOpen;
    render();
  } else if (act === 'to-join') {
    state.menuOpen = false;
    state.page = 'join';
    render();
    scanNearby();
  } else if (act === 'open-room') {
    if (!IS_HOST) return toast('你连的是别人的手机，开不了房间');
    state.menuOpen = false;
    state.page = 'room-setup';
    render();
  } else if (act === 'do-create') {
    const s = rs();
    const aiName = (cfg().aiName || '').trim();
    if (s.hostAi && !aiName) {
      state.page = 'ai';
      render();
      return toast('先给它起个名字，再回来开房间');
    }
    createRoom({ ...s, hostAiName: s.hostAi ? aiName : '' });
  } else if (act === 'admit' || act === 'refuse') {
    const token = el.dataset.token;
    const yes = act === 'admit';
    post('/api/admit', { code: state.room.code, token, yes })
      .then((r) => {
        if (!r.ok) return toast(r.error || '没处理成');
        state.pendingReq = state.pendingReq.filter((x) => x.token !== token);
        const slot = app.querySelector('#reqbar');
        if (slot) slot.innerHTML = reqbarHtml();
      })
      .catch(() => toast('没处理成'));
  } else if (act === 'resend') {
    const tmpId = el.dataset.tmp;
    const box = state.room && state.room.messages;
    if (!box) return;
    const at = box.findIndex((x) => x.tmp === tmpId);
    if (at < 0) return;
    const text = box[at].text;
    box.splice(at, 1);
    repaintMessages();
    sendToRoom(text);
  } else if (act === 'recon-yes') {
    state.reconAsk = false;
    render();
    if (state.room) subscribe(state.room.code);
  } else if (act === 'recon-no') {
    state.reconAsk = false;
    leaveRoom();
  } else if (act === 'cancel-wait') {
    state.waiting = null;
    state.page = 'join';
    render();
  } else if (act === 'invite-yes') {
    const n = (app.querySelector('#ai-name-input')?.value || '').trim();
    if (!n) return toast('给它起个名字');
    if (nameUnits(n) > NAME_MAX_UNITS) {
      alertBox(`昵称最多 ${NAME_MAX_UNITS} 个字，数字和字母各算半个。`);
      return;
    }
    saveCfg({ aiName: n, aiOn: true });
    state.invite = null;
    state.page = 'room';
    render();
    toast(n + ' 也进来了');
  } else if (act === 'invite-no') {
    state.invite = null;
    state.page = 'room';
    render();
  } else if (act === 'manage-ai') {
    state.menuOpen = false;
    state.page = 'ai';
    render();
  } else if (act === 'manage-chat') {
    state.menuOpen = false;
    state.page = 'records';
    render();
  } else if (act === 'profile') {
    state.menuOpen = false;
    state.page = 'profile';
    try {
      if (window.YGShell && window.YGShell.getIcon) state.appIcon = window.YGShell.getIcon();
    } catch {}
    render();
  } else if (act === 'back-home') {
    state.page = 'list';
    render();
  } else if (act === 'toggle') {
    const key = el.dataset.key;
    if (!key) return;
    const kind = el.dataset.store || 'cfg';
    saveStore(kind, { [key]: !store(kind)[key] });
    render();
  } else if (act === 'save-name') {
    const r = saveName();
    if (!r.ok) {
      if (r.empty) toast('名字不能空着');
      return;
    }
    render();
    toast('名字改了');
  } else if (act === 'wipe-records') {
    if (!confirm('删除这台设备上的聊天记录？别人手机上的不会被删。')) return;
    localStorage.removeItem('yg_history');
    render();
    toast('删干净了');
  } else if (act === 'backup-records') {
    const arr = historyArr();
    if (!arr.length) return toast('还没有记录可备份');
    const blob = new Blob([JSON.stringify(arr, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `萤光聊天记录-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    toast(`备份了 ${arr.length} 条`);
  } else if (act === 'pick-avatar') {
    document.querySelector('#avatar-file')?.click();
  } else if (act === 'step') {
    const key = el.dataset.key;
    const kind = el.dataset.store || 'cfg';
    const d = Number(el.dataset.d) || 0;
    const loRaw = Number(el.dataset.min);
    const hiRaw = Number(el.dataset.max);
    const lo = Number.isFinite(loRaw) ? loRaw : 1;
    const hi = Number.isFinite(hiRaw) ? hiRaw : 20;
    const cur = Number(store(kind)[key]);
    const v = Math.min(hi, Math.max(lo, (Number.isFinite(cur) ? cur : lo) + d));
    saveStore(kind, { [key]: v });
    render();
  } else if (act === 'pick') {
    const key = el.dataset.key;
    const v = el.dataset.v;
    const kind = el.dataset.store || 'cfg';
    if (!key || v === undefined) return;
    saveStore(kind, { [key]: /^\d+$/.test(v) ? Number(v) : v });
    render();
  } else if (act === 'back') {
    state.page = 'list';
    render();
  } else if (act === 'reopen') {
    reopenRoom(el.dataset.code);
  } else if (act === 'close-room') {
    closeRoom();
  } else if (act === 'open-unused') {
    state.chatId = null;
    state.page = 'list';
    render();
  } else if (act === 'chat-back') {
    state.page = 'list';
    state.chatId = null;
    render();
  } else if (act === 'create') {
    createRoom();
  } else if (act === 'join-near') {
    const nm = saveName();
    if (!nm.ok) {
      if (nm.empty) toast('先填个名字，别人好认你');
      return;
    }
    enterRoom(el.dataset.code);
  } else if (act === 'join-by-code') {
    const nm = saveName();
    if (!nm.ok) {
      if (nm.empty) toast('先填个名字，别人好认你');
      return;
    }
    const input = app.querySelector('#code-input');
    /* 只认数字：空格、全角空格、连字符都当分隔符扔掉 */
    const digits = (input?.value || '').replace(/\D/g, '');
    if (digits.length !== 6) return toast('码是六位数字，像 001025');
    enterRoom(digits.slice(0, 3) + ' ' + digits.slice(3));
  } else if (act === 'room-menu') {
    state.page = 'room-menu';
    render();
  } else if (act === 'rename-room') {
    if (!state.isHost) return;
    state.renaming = 'room';
    render();
    const ri = document.getElementById('roomname-input');
    if (ri) {
      ri.focus();
      ri.select();
    }
  } else if (act === 'ai-save') {
    saveAiCfgUI(false);
  } else if (act === 'ai-off') {
    saveAiCfgUI(true);
  } else if (act === 'rename-self-start') {    state.page = 'room';
    state.renaming = 'self';
    render();
    const ri = document.getElementById('roomname-input');
    if (ri) {
      ri.focus();
      ri.select();
    }
  } else if (act === 'go-room-ai') {
    state.roomMenu = false;
    state.page = 'ai';
    render();
  } else if (act === 'go-members') {
    state.roomMenu = false;
    state.page = 'members';
    render();
    if (state.room) refreshMembers(state.room.code);
  } else if (act === 'go-roomcode') {
    state.roomMenu = false;
    state.page = 'roomcode';
    render();
  } else if (act === 'back-room') {
    state.page = 'room';
    render();
  } else if (act === 'help') {
    state.page = 'help';
    render();
  } else if (act === 'back-profile') {
    state.page = 'profile';
    render();
  } else if (act === 'pick-icon') {
    state.newAiIcon = el.dataset.ic || '✦';
    render();
  } else if (act === 'edit-icon') {
    state.iconFor = state.iconFor === el.dataset.id ? '' : el.dataset.id;
    render();
  } else if (act === 'set-icon') {
    const list = myAis().map((a) => (a.id === el.dataset.id ? { ...a, icon: el.dataset.ic, img: '' } : a));
    saveAis(list);
    state.iconFor = '';
    render();
  } else if (act === 'set-app-icon') {
    const n = parseInt(el.dataset.n, 10) || 1;
    if (!(window.YGShell && window.YGShell.setIcon)) {
      toast('这条只在 APP 里管用');
      return;
    }
    askBox('换图标之后，APP 会退到桌面，图标才会更新。要换吗？', '换', () => {
      try {
        window.YGShell.setIcon(n);
        state.appIcon = n;
        if (window.YGShell.exit) window.YGShell.exit();
        else render();
      } catch {
        toast('换不了，重开一次再试');
      }
    });
  } else if (act === 'refresh') {
    refreshToLatest();
  } else if (act === 'crop-cancel') {
    cropCancel();
  } else if (act === 'crop-ok') {
    cropOk();
  } else if (act === 'pick-ai-img') {
    state.imgFor = el.dataset.id;
    document.querySelector('#ai-file')?.click();
  } else if (act === 'add-ai') {
    state.addingAi = true;
    render();
    const ni = document.getElementById('new-ai-name');
    if (ni) ni.focus();
  } else if (act === 'del-ai') {
    delAi(el.dataset.id);
  } else if (act === 'invite-ai') {
    inviteAi(el.dataset.name, el);
  } else if (act === 'mute-ai') {
    muteAi(el.dataset.name, el.dataset.off === '1');
  } else if (act === 'kick') {
    kickMember(el.dataset.id);
  } else if (act === 'ai-guide') {
    state.page = 'ai-guide';
    render();
  } else if (act === 'export-pack') {
    if (window.YGShell && window.YGShell.export) {
      window.YGShell.export();
      toast('导出到 Download/萤光 了，里面有 dsh-yingguang-0.1.0.zip');
    } else {
      toast('这条只在 APP 里管用');
    }
  } else if (act === 'copy-ai-guide') {
    copyText(aiGuideText(), '全文抄好了，粘给那台的 AI');
  } else if (act === 'copy-endpoint') {
    const el = document.getElementById('ai-endpoint');
    copyText(el ? el.value : '', '接口抄好了');
  } else if (act === 'copy-code') {
    copyText((state.room && state.room.code) || '', '房间码抄好了');
  } else if (act === 'copy-addr') {
    copyText(state.lanAddr || '', '地址抄好了');
  } else if (act === 'leave-room') {
    leaveRoom();
  }
});

/* 名字边打边存，滑条拖着走 */
app.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'name-input') {
    /* 打字的时候不出声，超了先不存；点保存才提醒 */
    const v = t.value.trim();
    if (nameUnits(v) <= NAME_MAX_UNITS) localStorage.setItem('yg_name2', v);
  } else if (t.id === 'ai-name-input') {
    const v = t.value.trim();
    if (nameUnits(v) <= NAME_MAX_UNITS) saveCfg({ aiName: v });
  } else if (t.dataset && t.dataset.slider) {
    const v = Number(t.value);
    saveCfg({ [t.dataset.slider]: v });
    const lab = app.querySelector('#prob-val');
    if (lab) {
      const pct = (x) => (x >= 70 ? '很爱说话' : x >= 30 ? '偶尔插一句' : x > 0 ? '很少开口' : '不主动说');
      lab.textContent = v + '% · ' + pct(v);
    }
  }
});

/* 名字改完离开输入框：超长了提醒一句，然后把上面那个名字刷一下 */
app.addEventListener('focusout', (e) => {
  const t = e.target;
  if ((t.id === 'name-input' || t.id === 'ai-name-input') && nameUnits(t.value.trim()) > NAME_MAX_UNITS) {
    alertBox(`昵称最多 ${NAME_MAX_UNITS} 个字，数字和字母各算半个。`);
  }
  if (t.id === 'name-input' && state.page === 'profile') render();
});

/* 换头像 */
app.addEventListener('change', (e) => {
  if (e.target.id === 'ai-file') {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    openCrop(f, state.imgFor);
    return;
  }
  if (e.target.id !== 'avatar-file') return;
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!f) return;
  openCrop(f, 'me');
});

/* 改名框点开以后，点到别处就收起来，不留下光标 */
document.addEventListener('click', (e) => {
  if (!state.renaming) return;
  const t = e.target;
  if (t && t.closest && t.closest('#rename-form')) return;
  /* 刚点出来的那一下：目标元素已被 render 换掉，页面还停在房间页 */
  if (t && t.isConnected === false && state.page === 'room') return;
  state.renaming = false;
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  render();
});

app.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (e.target && e.target.id === 'add-ai-form') {
    const nm = (e.target.querySelector('input').value || '').trim();
    if (!nm) return;
    const list = myAis();
    if (list.length >= 12) return toast('够了，12 个已经是上限');
    list.push({ id: newAiId(), name: nm.slice(0, 12), icon: state.newAiIcon || '✦' });
    saveAis(list);
    /* 第一个 AI 顺手同步到「说话习惯」里 */
    if (list.length === 1) saveCfg({ aiName: nm.slice(0, 12), aiOn: true });
    state.addingAi = false;
    state.newAiIcon = '✦';
    render();
    toast('加好了');
    return;
  }
  if (e.target && e.target.id === 'rename-form') {
    await saveRoomName(e.target.querySelector('input').value);
    return;
  }
  const input = app.querySelector('#msg-input');
  if (!input) return;
  const text = input.value.trim();
  if (!text) return;

  if (state.page === 'room') {
    input.value = '';
    await sendToRoom(text);
    return;
  }

  /* 假私聊：本地追加 */
  render();
  const again = app.querySelector('#msg-input');
  if (again) again.focus();
});

function nowHM() {
  const d = new Date();
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

/* 改房间名 */
let savingName = false;
async function saveRoomName(v) {
  if (savingName) return;
  const code = state.room && state.room.code;
  if (!code) return;
  const asSelf = state.renaming === 'self';
  savingName = true;
  try {
    const r = asSelf
      ? await post('/api/rename-self', { code, memberId: state.room.memberId, name: v })
      : await post('/api/rename', { code, name: v });
    if (!r.ok) return toast(r.error || '改不了名');
    if (asSelf) {
      if (r.members) state.room.members = r.members;
    } else if (state.room) {
      state.room.name = r.name || '';
    }
    state.renaming = false;
    render();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  } catch {
    toast('改名没送到，再试一次');
  } finally {
    savingName = false;
  }
}

function delAi(id) {
  if (!id) return;
  const gone = myAis().find((a) => a.id === id);
  saveAis(myAis().filter((a) => a.id !== id));
  /* 老配置里还留着同一个名字的话，一起清掉，免得用户主页还挂着 */
  if (gone && gone.name && gone.name === (cfg().aiName || '')) saveCfg({ aiName: '', aiOn: false });
  render();
  toast('删了');
}

/* 把自己的 AI 拉进当前房间 */
async function inviteAi(name, btn) {
  if (!name || !state.room) return;
  if (btn) btn.disabled = true;
  const mine = myAis().find((a) => a.name === name);
  try {
    const r = await post('/api/invite-ai', {
      code: state.room.code,
      name,
      aiId: mine ? mine.id : '',
      host: !!state.isHost,
    });
    if (!r.ok) {
      if (btn) btn.disabled = false;
      return toast(r.error || '拉不进来');
    }
    state.room.members = r.members || state.room.members;
    render();
    toast('进来了');
  } catch {
    if (btn) btn.disabled = false;
    toast('没送到，再试一次');
  }
}

/* 禁言一个 AI：房主改全房间，客人只改自己这台 */
async function muteAi(name, currentlyOff) {
  if (!name || !state.room) return;
  const want = !currentlyOff;
  if (!state.isHost) {
    setLocalMute(name, want);
    render();
    toast(want ? '它不吵你了' : '又能听到它了');
    return;
  }
  const one = (state.room.members || []).find((m) => m.ai && m.name === name);
  if (!one) return toast('这个人不在了');
  try {
    const r = await post('/api/mute', { code: state.room.code, memberId: one.id, muted: want, host: true });
    if (!r.ok) return toast(r.error || '改不了');
    state.room.members = r.members || state.room.members;
    render();
    toast(want ? '禁言了' : '解开了');
  } catch {
    toast('没送到，再试一次');
  }
}

/* 请人出去 */
async function kickMember(id) {
  if (!id || !state.room) return;
  try {
    const r = await post('/api/kick', { code: state.room.code, memberId: id, host: !!state.isHost });
    if (!r.ok) return toast(r.error || '请不动');
    state.room.members = r.members || state.room.members;
    render();
    toast('请出去了');
  } catch {
    toast('没送到，再试一次');
  }
}

/* 抄一段字。手机上 navigator.clipboard 不一定有，退一回老办法 */
function copyText(t, okMsg) {
  if (!t) return;
  const done = () => toast(okMsg || '抄好了');
  const old = () => {
    const ta = document.createElement('textarea');
    ta.value = t;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let good = false;
    try {
      good = document.execCommand('copy');
    } catch {
      good = false;
    }
    document.body.removeChild(ta);
    if (good) done();
    else toast('复制不了，手动抄一下');
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(t).then(done, old);
  } else {
    old();
  }
}

let toastTimer;
function toast(msg) {
  let t = document.querySelector('.toast');
  if (!t) {
    t = document.createElement('div');
    t.className = 'toast';
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 1900);
}

render();

/* 本机 IP 也算房主：APP 里用 192.168.x.y 打开，其实还是这台机器。
   问 server 一句它自己的 IP，对上了就说明「跑服务的就是我」。 */
fetch('/api/whoami')
  .then((r) => r.json())
  .then((d) => {
    const ips = d.ips || [];
    if (ips[0]) state.lanAddr = `${ips[0]}:${location.port || 8088}`;
    if (!IS_HOST && ips.includes(location.hostname)) IS_HOST = true;
    render();
  })
  .catch(() => {});
