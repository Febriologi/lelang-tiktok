const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { TikTokLiveConnection, SignConfig } = require('tiktok-live-connector');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

let tiktokConn = null;
let currentRoom = '';
let timerInterval = null;
let recentChats = [];

let auction = {
  title: 'LELANG BRUTAL',
  ob: 0,
  nb: 5,
  mainDuration: 30,
  sniperDuration: 10,
  sniperMode: 'nobid',
  timeLeft: 30,
  running: false,
  sniperActive: false,
  highestBid: 0,
  highestBidder: '-',
  bids: [],
  allowedUsers: {}
};

function pushChatMarker(kind, label) {
  const item = { isMarker: true, kind, text: label };
  recentChats.push(item);
  if (recentChats.length > 25) recentChats.shift();
  io.emit('chat_marker', item);
}

function broadcastState() {
  io.emit('auction_state', {
    ...auction,
    recapList: auction.bids.slice(0, 20),
    totalBids: auction.bids.length,
    totalUsers: Object.keys(auction.allowedUsers).length
  });
}

function startTimer() {
  if (timerInterval) clearInterval(timerInterval);
  auction.running = true;
  timerInterval = setInterval(() => {
    if (!auction.running) return;
    if (auction.timeLeft > 0) {
      auction.timeLeft -= 1;
      if (auction.timeLeft === 0) {
        if (!auction.sniperActive && auction.sniperDuration > 0) {
          auction.sniperActive = true;
          auction.timeLeft = auction.sniperDuration;
          console.log('[FASE] Masuk Zona Sniper: ' + auction.sniperDuration + 's');
          pushChatMarker('sniper', 'SNIPER TIME');
        } else {
          auction.running = false;
          clearInterval(timerInterval);
          console.log('[FASE] Lelang Selesai');
          pushChatMarker('close', 'CLOSE');
        }
      }
      broadcastState();
    } else {
      auction.running = false;
      clearInterval(timerInterval);
      broadcastState();
    }
  }, 1000);
}

function isValidBidAmount(val) {
  if (auction.highestBid === 0) {
    if (auction.ob > 0) {
      if (val < auction.ob) return false;
      if (auction.nb > 0 && ((val - auction.ob) % auction.nb !== 0)) return false;
      return true;
    } else {
      if (val <= 0) return false;
      if (auction.nb > 0 && (val % auction.nb !== 0)) return false;
      return true;
    }
  } else {
    if (val <= auction.highestBid) return false;
    if (auction.nb > 0 && ((val - auction.highestBid) % auction.nb !== 0)) return false;
    return true;
  }
}

function processComment(uniqueId, nickname, commentText) {
  const cleaned = String(commentText || '').trim();
  if (!cleaned) return;
  console.log('[CHAT] @' + uniqueId + ': ' + cleaned);

  const chatObj = { user: nickname || uniqueId, text: cleaned };
  recentChats.push(chatObj);
  if (recentChats.length > 25) recentChats.shift();
  io.emit('last_chat', chatObj);

  if (!auction.running) return;

  let val = NaN;
  if (/^ob$/i.test(cleaned)) {
    if (auction.ob > 0) val = auction.ob;
    else return;
  } else {
    const cleanBid = cleaned.replace(/^(ob|nb|bid|gas|masuk)\s*[:=-]?\s*/i, '');
    const match = cleanBid.match(/^(\d+(?:[.,]\d{3})*|\d+(?:[.,]\d+)?)\s*(k|rb|ribu)?$/i);
    if (!match) return;
    let rawNum = match[1];
    if (/^\d{1,3}(\.\d{3})+$/.test(rawNum)) rawNum = rawNum.replace(/\./g, '');
    else rawNum = rawNum.replace(',', '.');
    val = parseFloat(rawNum);
  }

  if (isNaN(val) || val <= 0) return;

  const userKey = String(uniqueId || nickname).toLowerCase().trim();
  const displayUser = nickname || uniqueId;

  if (auction.sniperActive && auction.sniperMode !== 'free' && !auction.allowedUsers[userKey]) {
    console.log('[SNIPER TOLAK] @' + uniqueId + ' belum terekap');
    return;
  }
  if (!isValidBidAmount(val)) {
    console.log('[BID TOLAK] @' + uniqueId + ' nominal ' + val);
    return;
  }

  auction.highestBid = val;
  auction.highestBidder = displayUser;
  auction.allowedUsers[userKey] = displayUser;
  const timeStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  auction.bids.unshift({ user: displayUser, amount: val, time: timeStr });
  if (auction.bids.length > 50) auction.bids.pop();

  if (auction.sniperActive) {
    auction.timeLeft = auction.sniperDuration;
  }
  console.log('[BID SAH] @' + uniqueId + ' -> ' + val);
  broadcastState();
}

io.on('connection', (socket) => {
  broadcastState();
  socket.emit('chat_history', recentChats);
  if (currentRoom) socket.emit('tiktok_status', { connected: true, username: currentRoom });

  socket.on('connect_tiktok', async ({ username, apiKey, sessionId }) => {
    const cleanUser = String(username || '').replace(/^@/, '').trim();
    const cleanKey = String(apiKey || '').trim();
    if (!cleanUser) return socket.emit('tiktok_error', 'Username TikTok wajib diisi.');

    try {
      if (tiktokConn) {
        try { await tiktokConn.disconnect(); } catch (_) {}
        tiktokConn = null;
      }
      if (cleanKey && SignConfig) SignConfig.apiKey = cleanKey;
      const opts = { enableExtendedGiftInfo: false };
      if (cleanKey) { opts.apiKey = cleanKey; opts.signApiKey = cleanKey; }
      if (sessionId && String(sessionId).trim()) opts.sessionId = String(sessionId).trim();

      tiktokConn = new TikTokLiveConnection(cleanUser, opts);
      tiktokConn.on('chat', (d) => {
        const u = d?.user || d?.userInfo || d?.sender || {};
        const uid = u?.uniqueId || u?.displayId || u?.nickname || d?.uniqueId || 'user';
        const nick = u?.nickname || u?.nickName || uid;
        let txt = d?.comment ?? d?.content ?? d?.text ?? d?.message ?? '';
        if (!txt && d) {
          for (const k of Object.keys(d)) {
            if (typeof d[k] === 'string' && d[k].length > 1 && d[k].length < 200 && !k.toLowerCase().includes('id')) {
              txt = d[k]; break;
            }
          }
        }
        if (String(txt).trim()) processComment(uid, nick, String(txt));
      });

      tiktokConn.on('disconnected', () => {
        currentRoom = '';
        io.emit('tiktok_status', { connected: false, username: '' });
      });

      const state = await tiktokConn.connect();
      currentRoom = cleanUser;
      console.log('[TERHUBUNG] Room ID:', state?.roomId || 'OK', 'User:', cleanUser);
      io.emit('tiktok_status', { connected: true, username: cleanUser });
    } catch (err) {
      currentRoom = '';
      socket.emit('tiktok_error', 'Gagal terhubung ke @' + cleanUser + ': ' + (err?.message || err));
    }
  });

  socket.on('update_config', (cfg) => {
    auction.title = String(cfg.title || 'LELANG BRUTAL').trim();
    const pOb = Number(cfg.ob), pNb = Number(cfg.nb), pMain = Number(cfg.mainDuration), pSnp = Number(cfg.sniperDuration);
    auction.ob = !isNaN(pOb) && pOb >= 0 ? pOb : 0;
    auction.nb = !isNaN(pNb) && pNb >= 0 ? pNb : 0;
    auction.mainDuration = !isNaN(pMain) && pMain >= 3 ? pMain : 30;
    auction.sniperDuration = !isNaN(pSnp) && pSnp >= 2 ? pSnp : 10;
    auction.sniperMode = (cfg.sniperMode === 'free') ? 'free' : 'nobid';
    if (!auction.running) { auction.timeLeft = auction.mainDuration; auction.sniperActive = false; }
    console.log('[ATURAN] Mode Sniper:', auction.sniperMode, '| OB:', auction.ob, '| NB:', auction.nb);
    socket.emit('config_saved');
    broadcastState();
  });

  socket.on('start_auction', () => {
    if (auction.timeLeft <= 0) {
      auction.timeLeft = auction.mainDuration;
      auction.sniperActive = false;
    }
    pushChatMarker('start', 'OB NB MULAI');
    startTimer();
    broadcastState();
  });

  socket.on('pause_auction', () => {
    auction.running = false;
    if (timerInterval) clearInterval(timerInterval);
    broadcastState();
  });

  socket.on('reset_auction', () => {
    auction.running = false;
    auction.sniperActive = false;
    if (timerInterval) clearInterval(timerInterval);
    auction.timeLeft = auction.mainDuration;
    auction.highestBid = 0;
    auction.highestBidder = '-';
    auction.bids = [];
    auction.allowedUsers = {};
    broadcastState();
  });
});

app.get('/', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lelang Brutal Live</title>
<script src="/socket.io/socket.io.js"></script>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:system-ui,-apple-system,sans-serif;background:#090b10;color:#f8fafc;padding:10px;min-height:100vh}
.exit-btn{display:none;position:fixed;bottom:4px;left:6px;background:rgba(15,23,42,.8);color:#cbd5e1;border:1px solid rgba(255,255,255,.25);padding:4px 9px;border-radius:99px;font-size:10px;opacity:.2;z-index:99}
.wrap{max-width:420px;margin:0 auto;display:flex;flex-direction:column;gap:8px}
.top{display:flex;justify-content:space-between;align-items:center;background:#111827;border:1px solid rgba(255,255,255,.1);padding:7px 10px;border-radius:10px}
.pill{font-size:11px;font-weight:700;padding:3px 9px;border-radius:99px;background:rgba(245,158,11,.15);color:#fbbf24;border:1px solid rgba(245,158,11,.35)}
.pill.ok{background:rgba(16,185,129,.15);color:#34d399;border-color:rgba(16,185,129,.4)}
.btn-sm{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.15);color:#fff;font-size:11px;font-weight:700;padding:5px 9px;border-radius:8px;cursor:pointer}
.card{background:#111622;border:1.5px solid rgba(251,191,36,.45);border-radius:16px;padding:10px;box-shadow:0 8px 24px rgba(0,0,0,.5)}
.main-grid{display:grid;grid-template-columns:1fr 94px;gap:8px;margin-bottom:8px;align-items:stretch}
.left-col{display:flex;flex-direction:column;gap:6px}
.box-obnb{background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1);border-radius:10px;padding:7px 10px;display:flex;justify-content:space-between;align-items:center}
.title-sm{font-size:12px;font-weight:800;color:#fbbf24;letter-spacing:.3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:130px}
.obnb-txt{font-size:15px;font-weight:900;color:#fff}
.obnb-txt span{color:#fde047;margin-left:5px}
.box-status{background:linear-gradient(135deg,rgba(251,191,36,.16),rgba(15,23,42,.88));border:1px solid rgba(251,191,36,.4);border-radius:10px;padding:7px 10px;flex:1;display:flex;flex-direction:column;justify-content:space-between;gap:5px}
.badge-row{display:flex;gap:5px;flex-wrap:wrap;align-items:center}
.badge{font-size:9px;font-weight:800;background:#fbbf24;color:#090b10;padding:2px 6px;border-radius:4px}
.badge.locked{background:#ef4444;color:#fff}
.snp-pill{font-size:9px;font-weight:800;padding:2px 6px;border-radius:4px;border:1px solid rgba(239,68,68,.4);background:rgba(239,68,68,.18);color:#fca5a5}
.snp-pill.free{border-color:rgba(16,185,129,.5);background:rgba(16,185,129,.22);color:#6ee7b7}
.bid-row{display:flex;justify-content:space-between;align-items:flex-end;gap:6px}
.l-lbl{font-size:9px;font-weight:800;color:#fbbf24;text-transform:uppercase}
.l-name{font-size:14px;font-weight:800;color:#fff;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.l-amt{font-size:26px;font-weight:900;color:#fde047;line-height:1;text-align:right}
.timer{background:#0f172a;border:1.5px solid rgba(255,255,255,.2);border-radius:12px;padding:8px 6px;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center}
.timer.sniper{background:rgba(220,38,38,.38);border-color:#ef4444;animation:pulse .8s infinite alternate}
@keyframes pulse{from{box-shadow:0 0 4px #ef4444}to{box-shadow:0 0 14px #ef4444}}
.t-lbl{font-size:9px;font-weight:800;color:#cbd5e1;letter-spacing:.5px}
.t-val{font-size:32px;font-weight:900;color:#fff;line-height:1.1;margin:2px 0}
.t-sub{font-size:9px;font-weight:700;color:#fbbf24}
.recap-box{background:rgba(9,11,16,.65);border:1px solid rgba(251,191,36,.28);border-radius:10px;padding:6px 8px}
.recap-hd{display:flex;justify-content:space-between;align-items:center;font-size:9px;font-weight:800;color:#fbbf24;text-transform:uppercase;margin-bottom:5px}
.feed{display:grid;grid-template-columns:1fr 1fr;gap:4px;max-height:165px;overflow-y:auto}
.row{display:flex;justify-content:space-between;align-items:center;gap:4px;background:rgba(15,23,42,.82);padding:3px 7px;border-radius:6px;font-size:11px;border:1px solid rgba(255,255,255,.06)}
.row.top1{background:rgba(251,191,36,.2);border-color:rgba(251,191,36,.55);grid-column:span 2;font-size:12px;padding:4px 8px}
.row b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#f8fafc;font-weight:700}
.row span{color:#fde047;font-weight:900;flex-shrink:0}
.empty-row{grid-column:span 2;text-align:center;color:#94a3b8;font-size:11px;padding:4px}
.panel{background:#111622;border:1px solid rgba(255,255,255,.1);border-radius:14px;padding:11px;display:flex;flex-direction:column;gap:8px}
.sec-row{display:flex;justify-content:space-between;align-items:center}
.sec{font-size:11px;font-weight:800;color:#fbbf24;text-transform:uppercase}
.acts{display:grid;grid-template-columns:1.2fr 1fr 1.2fr;gap:6px}
.btn{border:none;border-radius:9px;padding:10px 6px;font-weight:800;font-size:12px;color:#fff;cursor:pointer;transition:all .15s}
.btn:disabled{opacity:.45;cursor:not-allowed}
.b-go{background:#059669}.b-pa{background:#b45309}
.b-re{background:#7f1d1d;border:1px solid rgba(248,113,113,.35)}.b-re.arm{background:#dc2626;border-color:#fef08a;animation:pulse .6s infinite alternate}
.b-sv{background:#fbbf24;color:#090b10;width:100%}.b-sv.saved{background:#10b981;color:#fff}
.b-cn{background:#dc2626;width:100%}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:7px}.full{grid-column:span 2}
label{display:block;font-size:10px;color:#94a3b8;margin-bottom:2px;font-weight:700}
input,select{width:100%;background:#090b10;border:1px solid rgba(255,255,255,.15);border-radius:8px;padding:7px 9px;color:#fff;font-size:13px}
.err{display:none;background:rgba(239,68,68,.2);border:1px solid #ef4444;color:#fecaca;font-size:11px;padding:7px;border-radius:8px}
.chat-mon{font-size:11px;color:#94a3b8;background:#090b10;padding:5px 8px;border-radius:7px;border:1px solid rgba(255,255,255,.08);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ov-chat{display:none}
.ov-marker{width:100%;display:flex;align-items:center;gap:5px;margin:3px 0;font-size:9px;font-weight:900;letter-spacing:.8px;text-transform:uppercase}
.ov-marker::before,.ov-marker::after{content:'';flex:1;height:2px;border-radius:2px}
.ov-marker.start{color:#4ade80}
.ov-marker.start::before,.ov-marker.start::after{background:#22c55e;box-shadow:0 0 6px #22c55e}
.ov-marker.sniper{color:#facc15}
.ov-marker.sniper::before,.ov-marker.sniper::after{background:#eab308;box-shadow:0 0 6px #eab308}
.ov-marker.close{color:#f87171}
.ov-marker.close::before,.ov-marker.close::after{background:#ef4444;box-shadow:0 0 6px #ef4444}

/* OVERLAY MODE T-LAYOUT (1 KIRI ATAS, 2 KANAN ATAS, 3 KANAN BAWAH) */
body.overlay-mode{background:transparent!important;padding:0!important;margin:0!important;overflow:hidden}
body.overlay-mode .admin-only{display:none!important}
body.overlay-mode .exit-btn{display:block}
body.overlay-mode .wrap{
  position:fixed!important;top:8px!important;left:8px!important;right:8px!important;bottom:10px!important;
  width:auto!important;max-width:none!important;margin:0!important;
  display:grid!important;grid-template-columns:1fr 195px!important;grid-template-rows:auto 1fr!important;gap:6px!important;
  text-shadow:0 2px 4px rgba(0,0,0,.95),0 0 6px rgba(0,0,0,.95),1px 1px 0 #000,-1px -1px 0 #000,1px -1px 0 #000,-1px 1px 0 #000;
}
body.overlay-mode .card{display:contents!important}
body.overlay-mode .main-grid{
  grid-column:1 / 2!important;grid-row:1 / 2!important;
  display:flex!important;flex-direction:column!important;gap:4px!important;margin:0!important;align-items:flex-start!important;
}
body.overlay-mode .left-col{display:contents!important}
body.overlay-mode .box-obnb{
  order:1!important;background:transparent!important;border:none!important;padding:0!important;
  flex-direction:column!important;align-items:flex-start!important;gap:1px!important;text-align:left!important;
}
body.overlay-mode .title-sm{font-size:11px!important;color:#fbbf24!important;max-width:160px!important;text-align:left!important}
body.overlay-mode .obnb-txt{font-size:16px!important;font-weight:900!important;color:#fff!important}
body.overlay-mode .obnb-txt span{color:#fde047!important}
body.overlay-mode .timer{
  order:2!important;background:transparent!important;border:none!important;box-shadow:none!important;
  padding:0!important;align-items:flex-start!important;text-align:left!important;animation:none!important;
}
body.overlay-mode .timer.sniper .t-val{color:#ff4d4d!important}
body.overlay-mode .t-lbl{font-size:9px!important;letter-spacing:1px!important;color:#fde047!important}
body.overlay-mode .t-val{font-size:40px!important;font-weight:900!important;line-height:.95!important;color:#fff!important}
body.overlay-mode .t-sub{font-size:9px!important;color:#e2e8f0!important}
body.overlay-mode .badge-row{
  order:3!important;display:flex!important;flex-direction:column!important;align-items:flex-start!important;gap:1px!important;margin-top:2px!important;
}
body.overlay-mode .badge,body.overlay-mode .snp-pill{background:transparent!important;border:none!important;padding:0!important;font-size:9px!important;font-weight:900!important}
body.overlay-mode .badge{color:#fbbf24!important}
body.overlay-mode .badge.locked{color:#ff4d4d!important}
body.overlay-mode .snp-pill{color:#fca5a5!important}
body.overlay-mode .snp-pill.free{color:#6ee7b7!important}
body.overlay-mode .recap-box{
  grid-column:2 / 3!important;grid-row:1 / 2!important;background:transparent!important;border:none!important;
  border-left:1px solid rgba(255,255,255,.35)!important;border-radius:0!important;padding:0 0 0 8px!important;
  display:flex!important;flex-direction:column!important;justify-content:flex-start!important;max-height:130px!important;
}
body.overlay-mode .recap-hd{font-size:9px!important;margin-bottom:2px!important;color:#fbbf24!important}
body.overlay-mode .feed{display:flex!important;flex-direction:column!important;gap:2px!important;max-height:75px!important;overflow-y:auto!important;scrollbar-width:none}
body.overlay-mode .feed::-webkit-scrollbar{display:none}
body.overlay-mode .row,body.overlay-mode .row.top1{background:transparent!important;border:none!important;padding:0!important;font-size:10px!important;justify-content:space-between!important;gap:4px!important}
body.overlay-mode .row.top1{font-size:11px!important;color:#fde047!important}
body.overlay-mode .empty-row{text-align:right!important;color:#e2e8f0!important;font-size:10px!important}
body.overlay-mode .box-status{
  order:4!important;background:transparent!important;border:none!important;padding:0!important;
  position:fixed!important;top:110px!important;right:8px!important;width:185px!important;
  align-items:flex-end!important;text-align:right!important;
}
body.overlay-mode .bid-row{
  flex-direction:row!important;justify-content:flex-end!important;align-items:baseline!important;gap:6px!important;width:100%!important;
  border-top:1px solid rgba(255,255,255,.35)!important;padding-top:3px!important;
}
body.overlay-mode .l-lbl{display:none!important}
body.overlay-mode .l-name{font-size:12px!important;color:#fff!important;max-width:110px!important;text-align:right!important}
body.overlay-mode .l-amt{font-size:20px!important;color:#fde047!important;line-height:1!important}
body.overlay-mode .ov-chat{
  grid-column:2 / 3!important;grid-row:2 / 3!important;
  display:flex!important;flex-direction:column!important;justify-content:flex-end!important;align-items:flex-end!important;
  overflow-y:auto!important;gap:3px!important;
  border-left:1px solid rgba(255,255,255,.35)!important;border-top:1px solid rgba(255,255,255,.35)!important;
  padding:6px 0 4px 8px!important;margin-top:26px!important;scrollbar-width:none;
}
body.overlay-mode .ov-chat::-webkit-scrollbar{display:none}
body.overlay-mode .ov-chat-item{font-size:11px!important;line-height:1.2!important;color:#fff!important;background:transparent!important;padding:0!important;text-align:right!important;max-width:100%!important;word-break:break-word}
body.overlay-mode .ov-chat-item b{color:#fde047!important;margin-left:4px!important}

/* FIX: SIAP/JEDA & NO BID NO SNIPER DI AREA TIMER (KIRI ATAS) */
body.overlay-mode .badge-row{
  position:fixed!important;
  top:116px!important;
  left:8px!important;
  right:auto!important;
  display:flex!important;
  flex-direction:column!important;
  align-items:flex-start!important;
  gap:2px!important;
  z-index:20!important;
}
/* FIX: LAST BIDDER TETAP DI KANAN ATAS (AREA 2 BAWAH) */
body.overlay-mode .box-status{
  position:fixed!important;
  top:105px!important;
  right:8px!important;
  width:185px!important;
  align-items:flex-end!important;
  text-align:right!important;
}
/* FIX: CHAT RATA KIRI + JARAK USERNAME & TEKS */
body.overlay-mode .ov-chat{
  align-items:flex-start!important;
  text-align:left!important;
  padding:6px 6px 4px 8px!important;
}
body.overlay-mode .ov-chat-item{
  text-align:left!important;
  width:100%!important;
}
body.overlay-mode .ov-chat-item b{
  color:#fde047!important;
  margin-left:0!important;
  margin-right:6px!important;
}

</style>
</head>
<body>
<button class="exit-btn" onclick="toggleOverlay(false)">Keluar Overlay</button>
<div class="wrap">
  <div class="top admin-only">
    <div id="stPill" class="pill">Belum Terhubung</div>
    <button class="btn-sm" onclick="toggleOverlay(true)">Mode Overlay</button>
  </div>

  <div class="card">
    <div class="main-grid">
      <div class="left-col">
        <div class="box-obnb">
          <div class="title-sm" id="uTitle">LELANG BRUTAL</div>
          <div class="obnb-txt" id="uObNb">OB0<span>NB5</span></div>
        </div>
        <div class="box-status">
          <div class="badge-row">
            <span class="badge" id="uBadge">SIAP</span>
            <span class="snp-pill" id="uSnpMode">NO BID NO SNIPER</span>
          </div>
          <div class="bid-row">
            <div><div class="l-lbl">Bid Tertinggi</div><div class="l-name" id="uWin">-</div></div>
            <div class="l-amt" id="uAmt">0</div>
          </div>
        </div>
      </div>
      <div class="timer" id="tBox">
        <div class="t-lbl" id="tLbl">WAKTU</div>
        <div class="t-val" id="uTime">30s</div>
        <div class="t-sub" id="uSnpSub">SNP: 10s</div>
      </div>
    </div>

    <div class="recap-box">
      <div class="recap-hd"><span>REKAP BID (MAKS 20)</span><span id="uCount">0/20 BID</span></div>
      <div class="feed" id="uRecap"><div class="empty-row">Belum ada bid masuk</div></div>
    </div>
  </div>

  <div id="ovChat" class="ov-chat"></div>

  <div class="panel admin-only">
    <div class="sec-row">
      <div class="sec">Kontrol Lelang</div>
      <button id="btnCopy" class="btn-sm" onclick="copyRecap()">Salin Rekap</button>
    </div>
    <div class="acts">
      <button id="btnGo" class="btn b-go" onclick="socket.emit('start_auction')">Mulai</button>
      <button id="btnPa" class="btn b-pa" onclick="socket.emit('pause_auction')">Jeda</button>
      <button id="btnRe" class="btn b-re" onclick="safeReset()">Reset</button>
    </div>
    <div class="chat-mon" id="lastChat">Chat masuk: menunggu komentar LIVE...</div>
  </div>

  <div class="panel admin-only">
    <div class="sec">Koneksi TikTok Live</div>
    <div id="errBox" class="err"></div>
    <div class="grid">
      <div class="full"><label>Username TikTok (tanpa @)</label><input id="inUser" placeholder="Kosong (isi akun LIVE Anda)" autocomplete="off"></div>
      <div class="full"><label>Euler Stream API Key (opsional)</label><input type="password" id="inKey" placeholder="Kosong (opsional)" autocomplete="off"></div>
      <div class="full"><label>TikTok Session ID (opsional)</label><input type="password" id="inSess" placeholder="Kosong (opsional)" autocomplete="off"></div>
      <div class="full"><button class="btn b-cn" onclick="connTT()">Hubungkan TikTok Live</button></div>
    </div>
  </div>

  <div class="panel admin-only">
    <div class="sec">Aturan Lelang</div>
    <div class="grid">
      <div class="full"><label>Judul Lelang</label><input id="inTitle" value="LELANG BRUTAL"></div>
      <div><label>OB (Open Bid)</label><input type="number" id="inOb" value="0"></div>
      <div><label>NB (0=Bebas, &gt;0=Kelipatan)</label><input type="number" id="inNb" value="5"></div>
      <div><label>Timer Utama (dtk)</label><input type="number" id="inMain" value="30"></div>
      <div><label>Waktu Sniper (dtk)</label><input type="number" id="inSnp" value="10"></div>
      <div class="full">
        <label>Mode Sniper</label>
        <select id="inSnpMode">
          <option value="nobid">No Bid No Sniper (Khusus Rekap)</option>
          <option value="free">Free Sniper (Semua Boleh Bid)</option>
        </select>
      </div>
      <div class="full"><button id="btnSave" class="btn b-sv" onclick="saveCfg()">Simpan Aturan</button></div>
    </div>
  </div>
</div>

<script>
const socket = io();
let formInit = false, resetArmTimer = null, latestState = null;
document.getElementById('inUser').value = localStorage.getItem('tt_user') || '';
document.getElementById('inKey').value = localStorage.getItem('tt_key') || '';
document.getElementById('inSess').value = localStorage.getItem('tt_sess') || '';
if (new URLSearchParams(location.search).get('overlay') === '1') toggleOverlay(true);
function toggleOverlay(on){ document.body.classList.toggle('overlay-mode', on); }

function addOvChat(user, text) {
  const box = document.getElementById('ovChat');
  if (!box) return;
  const div = document.createElement('div');
  div.className = 'ov-chat-item';
  const b = document.createElement('b');
  b.textContent = user;
  const span = document.createElement('span');
  span.textContent = text;
  div.appendChild(b);
  div.appendChild(span);
  box.appendChild(div);
  while (box.children.length > 25) box.removeChild(box.firstChild);
  box.scrollTop = box.scrollHeight;
}

function addOvMarker(kind, text) {
  const box = document.getElementById('ovChat');
  if (!box) return;
  const div = document.createElement('div');
  div.className = 'ov-marker ' + kind;
  div.textContent = text;
  box.appendChild(div);
  while (box.children.length > 25) box.removeChild(box.firstChild);
  box.scrollTop = box.scrollHeight;
}

socket.on('chat_marker', m => addOvMarker(m.kind, m.text));
socket.on('chat_history', list => {
  const box = document.getElementById('ovChat');
  if (box) box.innerHTML = '';
  (list || []).forEach(c => c.isMarker ? addOvMarker(c.kind, c.text) : addOvChat(c.user, c.text));
});

function safeReset(){
  const btn = document.getElementById('btnRe');
  if (!btn.classList.contains('arm')) {
    btn.classList.add('arm');
    btn.textContent = 'Yakin Reset?';
    resetArmTimer = setTimeout(() => { btn.classList.remove('arm'); btn.textContent = 'Reset'; }, 3000);
  } else {
    clearTimeout(resetArmTimer);
    btn.classList.remove('arm');
    btn.textContent = 'Reset';
    socket.emit('reset_auction');
  }
}

function copyRecap(){
  if (!latestState || !latestState.recapList || !latestState.recapList.length) return;
  const lines = ['REKAP ' + latestState.title, 'Pemenang: ' + latestState.highestBidder + ' (' + latestState.highestBid + ')', '---'];
  latestState.recapList.forEach((x, i) => lines.push((i+1) + '. ' + x.user + ' : ' + x.amount));
  navigator.clipboard?.writeText(lines.join(String.fromCharCode(10)));
  const b = document.getElementById('btnCopy');
  b.textContent = 'Tersalin!';
  setTimeout(() => b.textContent = 'Salin Rekap', 1500);
}

function connTT(){
  const username = document.getElementById('inUser').value.trim();
  const apiKey = document.getElementById('inKey').value.trim();
  const sessionId = document.getElementById('inSess').value.trim();
  localStorage.setItem('tt_user', username); localStorage.setItem('tt_key', apiKey); localStorage.setItem('tt_sess', sessionId);
  document.getElementById('errBox').style.display = 'none';
  document.getElementById('stPill').className = 'pill';
  document.getElementById('stPill').textContent = 'Menghubungkan...';
  socket.emit('connect_tiktok', { username, apiKey, sessionId });
}

function saveCfg(){
  socket.emit('update_config', {
    title: document.getElementById('inTitle').value,
    ob: document.getElementById('inOb').value,
    nb: document.getElementById('inNb').value,
    mainDuration: document.getElementById('inMain').value,
    sniperDuration: document.getElementById('inSnp').value,
    sniperMode: document.getElementById('inSnpMode').value
  });
}

socket.on('config_saved', () => {
  const btn = document.getElementById('btnSave');
  btn.classList.add('saved'); btn.textContent = 'Aturan Tersimpan!';
  setTimeout(() => { btn.classList.remove('saved'); btn.textContent = 'Simpan Aturan'; }, 1500);
});
socket.on('last_chat', c => {
  document.getElementById('lastChat').textContent = 'Chat: ' + c.user + ' -> ' + c.text;
  addOvChat(c.user, c.text);
});
socket.on('tiktok_status', d => {
  const p = document.getElementById('stPill');
  if (d.connected){ p.className = 'pill ok'; p.textContent = 'Terhubung @' + d.username; document.getElementById('errBox').style.display = 'none'; }
  else { p.className = 'pill'; p.textContent = 'Terputus'; }
});
socket.on('tiktok_error', m => {
  const e = document.getElementById('errBox'); e.textContent = m; e.style.display = 'block';
  document.getElementById('stPill').className = 'pill'; document.getElementById('stPill').textContent = 'Gagal';
});

socket.on('auction_state', s => {
  latestState = s;
  if (!formInit) {
    document.getElementById('inTitle').value = s.title;
    document.getElementById('inOb').value = s.ob;
    document.getElementById('inNb').value = s.nb;
    document.getElementById('inMain').value = s.mainDuration;
    document.getElementById('inSnp').value = s.sniperDuration;
    document.getElementById('inSnpMode').value = s.sniperMode || 'nobid';
    formInit = true;
  }

  document.getElementById('uTitle').textContent = s.title;
  const nbTxt = s.nb === 0 ? 'NB Bebas' : 'NB' + s.nb;
  document.getElementById('uObNb').innerHTML = 'OB' + s.ob + '<span>' + nbTxt + '</span>';
  document.getElementById('uTime').textContent = s.timeLeft + 's';
  document.getElementById('uSnpSub').textContent = 'SNP: ' + s.sniperDuration + 's';
  document.getElementById('uWin').textContent = s.highestBidder;
  document.getElementById('uAmt').textContent = s.highestBid;

  const sm = document.getElementById('uSnpMode');
  if (s.sniperMode === 'free') {
    sm.className = 'snp-pill free';
    sm.textContent = 'FREE SNIPER';
  } else {
    sm.className = 'snp-pill';
    sm.textContent = 'NO BID NO SNIPER';
  }

  document.getElementById('btnGo').disabled = s.running;
  document.getElementById('btnPa').disabled = !s.running;

  const b = document.getElementById('uBadge'), tb = document.getElementById('tBox'), tl = document.getElementById('tLbl');
  if (!s.running && s.timeLeft === 0){ b.className = 'badge'; b.textContent = 'SOLD!'; tb.classList.remove('sniper'); tl.textContent = 'SELESAI'; }
  else if (s.running && s.sniperActive){ b.className = 'badge locked'; b.textContent = 'SNIPER AKTIF'; tb.classList.add('sniper'); tl.textContent = 'SNIPER'; }
  else if (s.running){ b.className = 'badge'; b.textContent = 'BERJALAN'; tb.classList.remove('sniper'); tl.textContent = 'WAKTU'; }
  else { b.className = 'badge'; b.textContent = 'SIAP / JEDA'; tb.classList.remove('sniper'); tl.textContent = 'WAKTU'; }

  const list = s.recapList || [];
  document.getElementById('uCount').textContent = list.length + '/20 BID';
  const f = document.getElementById('uRecap');
  f.innerHTML = !list.length
    ? '<div class="empty-row">Belum ada bid masuk</div>'
    : list.map((x,i) => '<div class="row'+(i===0?' top1':'')+'"><b>#'+(i+1)+' '+x.user+'</b><span>'+x.amount+'</span></div>').join('');
});
</script>
</body>
</html>`);
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log('SERVER LELANG AKTIF: http://localhost:' + PORT);
});
