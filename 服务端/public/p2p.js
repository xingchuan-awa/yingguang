/* 萤光 · P2P 通道（2026-11-29）
   房主当 hub：每个客人各连一条；客人之间不直连。
   信令走 server 的 /api/sig，数据走 DataChannel。
   通道没建起来的时候，app.js 那边照旧走 /api/send，功能不坏。 */
(function () {
  'use strict';

  var ICE = [
    { urls: 'stun:stun.miwifi.com:3478' },
    { urls: 'stun:stun.l.google.com:19302' }
  ];

  var S = {
    code: '',
    me: '',
    isHost: false,
    peers: {},      /* 房主：id -> { pc, dc }，一个客人一条 */
    main: null,     /* 客人：只有一条，通到房主 */
    poll: null,
    onText: null,
    onStatus: null,
    seen: {}
  };

  function rid() {
    return Math.random().toString(36).slice(2, 9);
  }

  function post(body) {
    return fetch('/api/sig', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) { return r.json(); }).catch(function () { return null; });
  }

  function live(dc) {
    return !!(dc && dc.readyState === 'open');
  }

  /* 有没有一条能用的通道 */
  function hasLink() {
    if (S.isHost) {
      return Object.keys(S.peers).some(function (id) { return live(S.peers[id].dc); });
    }
    return live(S.main && S.main.dc);
  }

  function report() {
    if (S.onStatus) S.onStatus(hasLink() ? 'open' : 'waiting');
  }

  /* 房主：给某个客人搭一条 */
  function addPeer(id) {
    if (S.peers[id]) return S.peers[id];
    var pc = new RTCPeerConnection({ iceServers: ICE });
    var peer = { pc: pc, dc: null, id: id };
    S.peers[id] = peer;

    pc.onicecandidate = function (e) {
      if (!e.candidate) return;
      post({ code: S.code, from: S.me, to: id, kind: 'ice', data: e.candidate.toJSON() });
    };
    pc.ondatachannel = function (e) { bind(peer, e.channel); };
    pc.onconnectionstatechange = function () {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') drop(id);
    };
    return peer;
  }

  function drop(id) {
    var p = S.peers[id];
    if (!p) return;
    try { p.pc.close(); } catch (e) {}
    delete S.peers[id];
    report();
  }

  function bind(peer, dc) {
    peer.dc = dc;
    dc.onopen = function () { report(); };
    dc.onclose = function () { report(); };
    dc.onerror = function () { report(); };
    dc.onmessage = function (e) {
      var m;
      try { m = JSON.parse(e.data); } catch (err) { return; }
      if (!m || m.t !== 'msg') return;
      if (m.mid) {
        if (S.seen[m.mid]) return;
        S.seen[m.mid] = 1;
      }
      if (S.onText) S.onText({ name: m.name, text: m.text, ts: m.ts });
      /* 房主收到客人的话，转给别的客人 */
      if (S.isHost) relay(m, peer.id);
    };
  }

  function relay(m, from) {
    var s = JSON.stringify(m);
    Object.keys(S.peers).forEach(function (id) {
      if (id === from) return;
      var p = S.peers[id];
      if (!live(p.dc)) return;
      try { p.dc.send(s); } catch (e) {}
    });
  }

  /* 发一句。返回 true = 至少走通了一条通道 */
  function send(msg) {
    var m = { t: 'msg', mid: rid(), name: msg.name || '', text: msg.text, ts: Date.now() };
    var s = JSON.stringify(m);
    var sent = 0;
    if (S.isHost) {
      Object.keys(S.peers).forEach(function (id) {
        var p = S.peers[id];
        if (!live(p.dc)) return;
        try { p.dc.send(s); sent++; } catch (e) {}
      });
    } else if (live(S.main && S.main.dc)) {
      try { S.main.dc.send(s); sent++; } catch (e) {}
    }
    return sent > 0;
  }

  function handle(it) {
    var from = it.from;
    if (!from || from === S.me) return;

    if (it.kind === 'offer') {
      if (!S.isHost) return;                       /* 客人不接 offer */
      var peer = addPeer(from);
      if (peer.pc.remoteDescription) return;        /* 重复的 offer 不接 */
      peer.pc.setRemoteDescription(it.data).then(function () {
        return peer.pc.createAnswer();
      }).then(function (ans) {
        return peer.pc.setLocalDescription(ans);
      }).then(function () {
        return post({ code: S.code, from: S.me, to: from, kind: 'answer', data: peer.pc.localDescription });
      }).catch(function () {});

    } else if (it.kind === 'answer') {
      if (S.isHost || !S.main) return;
      if (S.main.pc.remoteDescription) return;
      S.main.pc.setRemoteDescription(it.data).catch(function () {});

    } else if (it.kind === 'ice') {
      var q = S.isHost ? S.peers[from] : S.main;
      if (!q) return;
      q.pc.addIceCandidate(it.data).catch(function () {});
    }
  }

  function startPoll() {
    stopPoll();
    var url = '/api/sig?code=' + encodeURIComponent(S.code) + '&me=' + S.me;
    S.poll = setInterval(function () {
      fetch(url).then(function (r) { return r.json(); }).then(function (r) {
        if (!r || !r.ok) return;
        (r.items || []).forEach(handle);
      }).catch(function () {});
    }, 900);
  }

  function stopPoll() {
    if (S.poll) { clearInterval(S.poll); S.poll = null; }
  }

  /* 进房了：房主等人来，客人自己敲过去 */
  function start(opt) {
    stop();
    S.code = opt.code;
    S.me = rid();
    S.isHost = !!opt.isHost;
    S.onText = opt.onText;
    S.onStatus = opt.onStatus;
    startPoll();

    if (S.isHost) {
      report();
      return;
    }

    /* 客人：开一条到房主的通道，提 offer */
    var pc = new RTCPeerConnection({ iceServers: ICE });
    var main = { pc: pc, dc: null, id: 'hub' };
    S.main = main;

    pc.onicecandidate = function (e) {
      if (!e.candidate) return;
      post({ code: S.code, from: S.me, kind: 'ice', data: e.candidate.toJSON() });
    };
    pc.onconnectionstatechange = function () {
      if (pc.connectionState === 'failed') report();
    };

    bind(main, pc.createDataChannel('chat'));

    pc.createOffer().then(function (off) {
      return pc.setLocalDescription(off);
    }).then(function () {
      return post({ code: S.code, from: S.me, kind: 'offer', data: pc.localDescription });
    }).catch(function () {});

    report();
  }

  function stop() {
    stopPoll();
    Object.keys(S.peers).forEach(function (id) {
      try { S.peers[id].pc.close(); } catch (e) {}
    });
    S.peers = {};
    if (S.main) {
      try { S.main.pc.close(); } catch (e) {}
      S.main = null;
    }
    S.seen = {};
    S.code = '';
  }

  window.YG = window.YG || {};
  window.YG.p2p = { start: start, stop: stop, send: send, hasLink: hasLink };
})();
