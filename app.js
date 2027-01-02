const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { TikTokLiveConnection, SignConfig } = require('tiktok-live-connector');

const app = express();

// Rute eksplisit PWA agar tidak pernah 404
const _pPath = require('path');
app.use(express.static(_pPath.join(__dirname, 'public')));
app.get('/manifest.json', (req, res) => res.sendFile(_pPath.join(__dirname, 'public', 'manifest.json')));
app.get('/sw.js', (req, res) => res.sendFile(_pPath.join(__dirname, 'public', 'sw.js')));

app.use(express.json());
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

let tiktokConn = null;
let currentRoom = '';
let timerInterval = null;
let recentChats = [];
let winnerHistory = [];
const fs = require('fs');
const path = require('path');
app.use(express.static(__dirname));
const LOT_CONFIG_FILE = path.join(__dirname, 'lot_config.json');
const WINNERS_FILE = path.join(__dirname, 'winners.json');
const ARCHIVE_FILE = path.join(__dirname, 'arsip-sesi.json');
function loadArchives() {
  try {
    if (fs.existsSync(ARCHIVE_FILE)) {
      const a = JSON.parse(fs.readFileSync(ARCHIVE_FILE, 'utf8'));
      return Array.isArray(a) ? a : [];
    }
  } catch (e) {}
  return [];
}
function saveArchives(list) {
  try {
    const tmp = ARCHIVE_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8');
    fs.renameSync(tmp, ARCHIVE_FILE);
  } catch (e) {}
}
try {
  if (fs.existsSync(WINNERS_FILE)) {
    const lw = JSON.parse(fs.readFileSync(WINNERS_FILE, 'utf8'));
    if (Array.isArray(lw)) winnerHistory = lw;
  }
} catch (e) {}
function saveWinners() {
  try { fs.writeFileSync(WINNERS_FILE, JSON.stringify(winnerHistory, null, 2)); } catch (e) {}
}

let lotState = {
  currentLot: '1',
  currentQty: 1,
  currentSupplier: 'KM',
  suppliers: ['KM'],
  autoIncrement: true
};

try {
  if (fs.existsSync(LOT_CONFIG_FILE)) {
    const loaded = JSON.parse(fs.readFileSync(LOT_CONFIG_FILE, 'utf8'));
    if (loaded && typeof loaded === 'object') {
      lotState.currentLot = String(loaded.currentLot || '1').trim();
      lotState.suppliers = Array.isArray(loaded.suppliers) && loaded.suppliers.length ? loaded.suppliers : ['KM'];
      lotState.currentSupplier = String(loaded.currentSupplier || lotState.suppliers[0] || 'KM').trim().toUpperCase();
      lotState.autoIncrement = loaded.autoIncrement !== false;
    }
  }
} catch (e) {}

function saveLotState() {
  try {
    fs.writeFileSync(LOT_CONFIG_FILE, JSON.stringify(lotState, null, 2));
  } catch (e) {}
}

function nextLotNumber(raw) {
  const s = String(raw === undefined || raw === null ? '1' : raw).trim();
  if (!s) return '1';
  let idx = s.length - 1;
  while (idx >= 0 && s[idx] >= '0' && s[idx] <= '9') idx--;
  const prefix = s.slice(0, idx + 1);
  const digits = s.slice(idx + 1);
  if (!digits) return s + '1';
  const next = parseInt(digits, 10) + 1;
  return prefix + String(next);
}

function pushWinnerWithLot() {
  if (auction.bids.length > 0 && auction.highestBidder !== '-') {
    const timeStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    winnerHistory.unshift({
      lot: lotState.currentLot || '1',
      supplier: lotState.currentSupplier || '',
      title: auction.title,
      winner: auction.highestBidderId || auction.leaderId || auction.highestBidder,
      nick: auction.highestBidder,
      amount: auction.highestBid,
      time: timeStr
    });
    if (lotState.autoIncrement) {
      lotState.currentLot = nextLotNumber(lotState.currentLot);
      saveLotState();
    }
    saveWinners();
  }
}

let auction = {
  title: 'LELANG BRUTAL',
  ob: 0,
  nb: 5,
  mainDuration: 30,
  sniperDuration: 10,
  sniperMode: 'nobid',
  timeLeft: 30,
  running: false,
  isClosed: true,
  sniperActive: false,
  highestBid: 0,
  highestBidder: '-', highestBidderId: "",
  bids: [],
  allowedUsers: {}
};

function pushChatMarker(kind, label) {
  if (kind === 'start') auction.isClosed = false;
  if (kind === 'close') auction.isClosed = true;
  const item = { isMarker: true, kind, text: label };
  recentChats.push(item);
  if (recentChats.length > 25) recentChats.shift();
  io.emit('chat_marker', item);
}

function broadcastState() {
  io.emit('auction_state', {
    ...auction,
    recapList: auction.bids.slice(0, 10),
    winnerHistory,
    totalBids: auction.bids.length,
    totalUsers: Object.keys(auction.allowedUsers).length,
    lotState
  });
}

function startTimer() {
  if (timerInterval) clearInterval(timerInterval);
  auction.running = true;
  timerInterval = setInterval(() => {
    if (!auction.running || auction.isClosed) return;
    if (auction.timeLeft > 0) {
      auction.timeLeft -= 1;
      if (auction.timeLeft === 0) {
        if (!auction.sniperActive && auction.sniperDuration > 0) {
          auction.sniperActive = true;
          auction.timeLeft = auction.sniperDuration;
          console.log('[FASE] Masuk Zona Sniper: ' + auction.sniperDuration );
          pushChatMarker('sniper', 'SNIPER TIME');
        } else {
          auction.running = false;
          clearInterval(timerInterval);
          console.log('[FASE] Lelang Selesai');
          pushChatMarker('close', 'CLOSE');
          if (auction.highestBid > 0 && auction.highestBidder && auction.highestBidder !== '-') {
            io.emit('winner_popup', {
              winner: auction.highestBidder,
              username: auction.highestUsername || '',
              bid: auction.highestBid,
              title: auction.title || 'LELANG SELESAI'
            });
          }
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
  if (auction.bids.length === 0) {
    if (auction.ob > 0) {
      if (val < auction.ob) return false;
      if (auction.nb > 0 && ((val - auction.ob) % auction.nb !== 0)) return false;
      return true;
    } else {
      if (val < 0) return false;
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
    val = auction.ob;
  } else {
    const cleanBidRaw = cleaned.replace(/^(ob|nb|bid|gas|masuk)\s*[:=-]?\s*/i, '').trim();
    // Konversi shorthand titik/huruf o: 5. -> 50, 1.. -> 100, 5o -> 50, 1oo -> 100
    const cleanBid = /^(\d+)([.o]+)$/i.test(cleanBidRaw)
      ? cleanBidRaw.replace(/[.o]/gi, '0')
      : cleanBidRaw;
    const match = cleanBid.match(/^(\d+(?:[.,]\d{3})*|\d+(?:[.,]\d+)?)\s*(k|rb|ribu)?$/i);
    if (!match) return;
    let rawNum = match[1];
    if (/^\d{1,3}(\.\d{3})+$/.test(rawNum)) rawNum = rawNum.replace(/\./g, '');
    else rawNum = rawNum.replace(',', '.');
    val = parseFloat(rawNum);
  }

  if (isNaN(val) || val < 0) return;

  const userKey = String(uniqueId || nickname).toLowerCase().trim();
  const rawUniqueId = String(uniqueId || nickname).replace(/^@/, "").trim();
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
  auction.highestBidderId = typeof rawUniqueId !== "undefined" ? rawUniqueId : (typeof uniqueId !== "undefined" ? String(uniqueId).replace(/^@/, "").trim() : auction.leaderId || displayUser);
  auction.allowedUsers[userKey] = displayUser;
  const timeStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  auction.bids.unshift({ user: displayUser, amount: val, time: timeStr });
  if (auction.bids.length > 50) auction.bids.pop();

  // Anti-snipe reset dimatikan: waktu sniper tetap jalan mundur normal
  console.log('[BID SAH] @' + uniqueId + ' -> ' + val);
      if (typeof io !== 'undefined') io.emit('bid_sah_chat', { uniqueId: uniqueId, val: val });
  broadcastState();
}

let chatTall = false;
io.on('connection', (socket) => {
  socket.emit('chatSize', chatTall);
  socket.on('setChatSize', (val) => {
    chatTall = !!val;
    io.emit('chatSize', chatTall);
  });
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
    pushChatMarker('start', 'OB' + auction.ob + (auction.nb === 0 ? ' NB BEBAS' : ' NB' + auction.nb) + ' MULAI');
    startTimer();
    broadcastState();
  });

  socket.on('update_lot_state', (data) => {
    if (!data) return;
    if (data.currentLot !== undefined) lotState.currentLot = String(data.currentLot).trim() || '1';
    if (data.currentSupplier !== undefined) {
      const sup = String(data.currentSupplier).trim().toUpperCase();
      lotState.currentSupplier = sup;
      if (sup && !lotState.suppliers.includes(sup)) lotState.suppliers.push(sup);
    }
    if (data.autoIncrement !== undefined) lotState.autoIncrement = !!data.autoIncrement;
    saveLotState();
    broadcastState();
  });

  socket.on('add_supplier', (name) => {
    const sup = String(name || '').trim().toUpperCase();
    if (!sup) return;
    if (!lotState.suppliers.includes(sup)) lotState.suppliers.push(sup);
    lotState.currentSupplier = sup;
    saveLotState();
    broadcastState();
  });

  socket.on('remove_supplier', (name) => {
    const sup = String(name || '').trim().toUpperCase();
    if (lotState.suppliers.length <= 1) return;
    lotState.suppliers = lotState.suppliers.filter(x => x !== sup);
    if (lotState.currentSupplier === sup) lotState.currentSupplier = lotState.suppliers[0] || 'KM';
    saveLotState();
    broadcastState();
  });

  socket.on('step_lot', () => {
    lotState.currentLot = nextLotNumber(lotState.currentLot);
    saveLotState();
    broadcastState();
  });

  socket.on('pause_auction', () => {
    auction.running = false;
    if (timerInterval) clearInterval(timerInterval);
    broadcastState();
  });

  
  
  socket.on('quick_obnb_start', (data) => {
    // 1. Simpan pemenang sebelumnya jika ada
    pushWinnerWithLot();
    // 2. Hentikan timer lama jika masih jalan
    if (timerInterval) clearInterval(timerInterval);
    // 3. Update OB & NB baru
    auction.ob = Number(data.ob) || 0;
    auction.nb = Number(data.nb) || 0;
    // 4. Reset data bid & durasi pakai auction.mainDuration
    auction.bids = [];
    auction.highestBid = 0;
    auction.highestBidder = '-';
    auction.highestBidderId = '';
    auction.sniperActive = false;
    auction.timeLeft = auction.mainDuration || 30;
    auction.isClosed = false;
    // 5. Mulai timer persis seperti start_auction
    pushChatMarker('start', 'OB' + auction.ob + (auction.nb === 0 ? ' NB BEBAS' : ' NB' + auction.nb) + ' MULAI');
    startTimer();
    broadcastState();
  });

  socket.on('undo_bid', () => {
    if (!auction.bids.length) return;
    auction.bids.shift();
    if (auction.bids.length > 0) {
      auction.highestBid = auction.bids[0].amount;
      auction.highestBidder = auction.bids[0].user;
      auction.highestBidderId = auction.bids[0].uniqueId || auction.bids[0].user;
    } else {
      auction.highestBid = 0;
      auction.highestBidder = '-';
    auction.highestBidderId = '';
    }
    broadcastState();
  });

  socket.on('clear_winners', () => {
    winnerHistory = [];
    saveWinners();
    broadcastState();
  });

  socket.on('reset_auction', () => {
    pushWinnerWithLot();
    auction.running = false;
    auction.isClosed = true;
    auction.sniperActive = false;
    if (timerInterval) clearInterval(timerInterval);
    auction.timeLeft = auction.mainDuration;
    auction.highestBid = 0;
    auction.highestBidder = '-';
    auction.highestBidderId = '';
    auction.bids = [];
    auction.allowedUsers = {};
    broadcastState();
  });
});


app.get('/api/chat-size', (req, res) => res.json({ tall: !!chatTall }));
app.post('/api/chat-size', (req, res) => {
  chatTall = !!(req.body && req.body.tall);
  if (typeof io !== 'undefined') io.emit('chatSize', chatTall);
  res.json({ ok: true, tall: chatTall });
});

app.get('/api/winners', (req, res) => res.json(typeof winnerHistory !== 'undefined' ? winnerHistory : []));
app.get('/', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lelang Brutal Live</title>
<script src="/socket.io/socket.io.js">
async function fetchOverlayWinners() {
  if (!document.body.classList.contains('overlay-mode')) return;
  const box = document.querySelector('.ov-winners');
  if (!box) return;
  try {
    const res = await fetch('/api/winners?t=' + Date.now());
    const arr = await res.json();
    if (!Array.isArray(arr) || arr.length === 0) {
      box.innerHTML = '<div class="ov-win-title">RIWAYAT PEMENANG</div><div style="font-size:10px;opacity:.75;margin-top:4px;text-align:center">Belum ada pemenang</div>';
      return;
    }
    const html = arr.slice(0, 5).map((w, i) => {
      const nama = w.winner || w.name || '-';
      const nominal = w.amount || w.bid || 0;
      return '<div style="font-size:10px;line-height:1.35;margin-top:2px;flex-shrink:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-shadow:0 1px 2px #000">' +
        (i + 1) + '. ' + nama + ' <b style="color:#fde047">' + nominal + '</b></div>';
    }).join('');
    box.innerHTML = '<div class="ov-win-title" style="margin-bottom:4px">RIWAYAT PEMENANG</div><div style="display:block;overflow-y:auto;width:100%">' + html + '</div>';
  } catch (e) {}
}
// polling fetchOverlayWinners dimatikan
setTimeout(fetchOverlayWinners, 300);

</script>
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
  position:fixed!important;
  top:188px!important;
  left:50%!important;
  transform:translateX(-50%)!important;
  right:auto!important;
  display:flex!important;
  flex-direction:row!important;
  justify-content:center!important;
  gap:6px!important;
  width:auto!important;
  white-space:nowrap!important;
  z-index:60!important;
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


/* === LAYOUT 3 KOLOM ATAS (KIRI: PEMENANG, TENGAH: TIMER BESAR, KANAN: REKAP MAKS 10) === */
body.overlay-mode .ov-winners{
  display:flex!important;flex-direction:column;gap:2px;
  position:fixed!important;top:64px!important;left:8px!important;right:auto!important;
  width:31%!important;max-width:120px!important;
  border-left:none!important;border-right:1px solid rgba(255,255,255,.25)!important;
  padding:2px 6px 0 0!important;text-align:left!important;
  font-size:9px;z-index:20;
  text-shadow:0 2px 4px rgba(0,0,0,.95),1px 1px 0 #000,-1px -1px 0 #000;
}
body.overlay-mode .ov-winners:empty{display:flex!important;align-items:center;justify-content:center}
body.overlay-mode .ov-win-hd{font-size:8px;font-weight:900;color:#4ade80;letter-spacing:.5px;margin-bottom:1px}
body.overlay-mode .ov-win-row{display:flex;justify-content:space-between;gap:4px;color:#fff;font-size:9px}
body.overlay-mode .ov-win-row b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700}
body.overlay-mode .ov-win-row span{color:#fde047;font-weight:900;flex-shrink:0}

body.overlay-mode .timer-box,
body.overlay-mode .ov-center{
  left:50%!important;transform:translateX(-50%)!important;
  text-align:center!important;width:36%!important;
}
body.overlay-mode #ovTimer,
body.overlay-mode .ov-timer-num{
  font-size:38px!important;line-height:1!important;font-weight:900!important;
  letter-spacing:1px!important;
}
body.overlay-mode .recap-box,
body.overlay-mode .ov-recap{
  top:64px!important;right:8px!important;left:auto!important;
  width:31%!important;max-width:120px!important;
  border-left:1px solid rgba(255,255,255,.25)!important;
  padding-left:6px!important;
}


/* === OVERRIDE 3 KOLOM ATAS EXACT === */
body.overlay-mode .wrap{
  grid-template-columns:1fr 1fr 1fr!important;
  grid-template-rows:auto 1fr!important;
  gap:6px!important;
  top:52px!important;
}
/* Kolom 1 (Kiri): Riwayat Pemenang */
body.overlay-mode .ov-winners{
  display:flex!important;flex-direction:column!important;gap:2px!important;
  grid-column:1 / 2!important;grid-row:1 / 2!important;
  position:static!important;width:auto!important;max-width:none!important;
  border:none!important;border-right:1px solid rgba(255,255,255,.25)!important;
  padding:2px 6px 0 0!important;text-align:left!important;
  font-size:9px!important;
  text-shadow:0 2px 4px rgba(0,0,0,.95),1px 1px 0 #000,-1px -1px 0 #000!important;
}
/* Kolom 2 (Tengah): Judul, OB/NB, Timer Besar, Mode */
body.overlay-mode .main-grid{
  grid-column:2 / 3!important;grid-row:1 / 2!important;
  align-items:center!important;text-align:center!important;
  transform:none!important;left:auto!important;width:auto!important;
}
body.overlay-mode .box-obnb,
body.overlay-mode .timer-box{
  align-items:center!important;text-align:center!important;width:100%!important;
}
/* Sembunyikan teks "SNP: 10s" di overlay (fungsi sniper tetap jalan) */
body.overlay-mode [id*="Snp"],
body.overlay-mode [id*="snp"],
body.overlay-mode .snp-info,
body.overlay-mode .sniper-lbl{
  display:none!important;
}
/* Angka timer besar & jelas */
body.overlay-mode [id*="Timer"],
body.overlay-mode [id*="timer"],
body.overlay-mode .timer-num{
  font-size:42px!important;line-height:1!important;font-weight:900!important;
  text-align:center!important;
}
/* Kolom 3 (Kanan): Rekap Bid Maks 10 */
body.overlay-mode .recap-box{
  grid-column:3 / 4!important;grid-row:1 / 2!important;
  position:static!important;width:auto!important;max-width:none!important;
  border-left:1px solid rgba(255,255,255,.25)!important;
  padding-left:6px!important;
}
/* Log chat tetap rata kiri di bawah membentang penuh */
body.overlay-mode .ov-chat{
  grid-column:1 / 4!important;grid-row:2 / 3!important;
}


/* === RAPATKAN REKAP BID & TAMPILKAN MODE DI TENGAH === */
body.overlay-mode #uCount{display:none!important}
body.overlay-mode .recap-hd{
  justify-content:center!important;
  font-size:9px!important;
  font-weight:900!important;
  letter-spacing:.5px!important;
}
.ov-mode-badge{display:none}
body.overlay-mode .ov-mode-badge{
  display:block!important;
  grid-column:2 / 3!important;
  text-align:center!important;
  font-size:9px!important;
  font-weight:800!important;
  color:#fde047!important;
  margin-top:2px!important;
  letter-spacing:.3px!important;
  text-shadow:0 2px 4px rgba(0,0,0,.95),1px 1px 0 #000,-1px -1px 0 #000!important;
}


/* === POSISIKAN STATUS SIAP/JEDA KE TENGAH DI BAWAH NO BID NO SNIPER === */
body.overlay-mode .ov-winners{
  top:52px!important;
}
body.overlay-mode .status-badge,
body.overlay-mode #uStatus,
body.overlay-mode .st-txt,
body.overlay-mode .status-pill{
  position:fixed!important;
  top:190px!important;
  left:50%!important;
  transform:translateX(-50%)!important;
  text-align:center!important;
  white-space:nowrap!important;
  z-index:60!important;
  font-size:9px!important;
}


/* === BINGKAI TIPIS KEREN & PENDEKKAN KOTAK CHAT === */
body.overlay-mode .wrap{
  grid-template-columns:1fr 1fr 1fr!important;
  grid-template-rows:auto!important;
  gap:6px!important;
  top:52px!important;
  bottom:auto!important;
}

/* Kolom 1 (Kiri): Riwayat Pemenang - Bingkai Hijau Neon Tipis */
body.overlay-mode .ov-winners{
  display:flex!important;flex-direction:column!important;gap:2px!important;
  grid-column:1 / 2!important;grid-row:1 / 2!important;
  position:static!important;width:auto!important;max-width:none!important;
  border:1px solid rgba(74,222,128,.45)!important;
  border-radius:8px!important;
  background:rgba(0,0,0,.18)!important;
  box-shadow:0 0 8px rgba(74,222,128,.18),inset 0 0 4px rgba(74,222,128,.1)!important;
  padding:5px 6px!important;
  min-height:92px!important;
}

/* Kolom 2 (Tengah): Judul & Timer - Bingkai Emas Tipis */
body.overlay-mode .main-grid{
  grid-column:2 / 3!important;grid-row:1 / 2!important;
  border:1px solid rgba(250,204,21,.5)!important;
  border-radius:8px!important;
  background:rgba(0,0,0,.22)!important;
  box-shadow:0 0 10px rgba(250,204,21,.2),inset 0 0 4px rgba(250,204,21,.12)!important;
  padding:5px 4px!important;
  min-height:92px!important;
  justify-content:center!important;
}

/* Kolom 3 (Kanan): Rekap Bid - Bingkai Cyan Tipis */
body.overlay-mode .recap-box{
  grid-column:3 / 4!important;grid-row:1 / 2!important;
  position:static!important;width:auto!important;max-width:none!important;
  border:1px solid rgba(56,189,248,.45)!important;
  border-radius:8px!important;
  background:rgba(0,0,0,.18)!important;
  box-shadow:0 0 8px rgba(56,189,248,.18),inset 0 0 4px rgba(56,189,248,.1)!important;
  padding:5px 6px!important;
  min-height:92px!important;
}

/* Kotak Chat: Pendek, nempel bawah, Bingkai Putih Tipis (area ikan lega!) */
body.overlay-mode .ov-chat{
  position:fixed!important;
  left:8px!important;
  right:8px!important;
  bottom:18px!important;
  height:210px!important;
  max-height:210px!important;
  overflow:hidden!important;
  display:flex!important;
  flex-direction:column!important;
  justify-content:flex-end!important;
  border:1px solid rgba(255,255,255,.28)!important;
  border-radius:8px!important;
  background:rgba(0,0,0,.16)!important;
  box-shadow:0 0 8px rgba(255,255,255,.1)!important;
  padding:6px 8px!important;
  font-size:10px!important;
  line-height:1.25!important;
  z-index:30!important;
}


/* === HAPUS GARIS HORIZONTAL BAWAAN DI DALAM KOTAK REKAP & TIMER === */
body.overlay-mode .recap-hd,
body.overlay-mode .box-obnb,
body.overlay-mode .timer-box,
body.overlay-mode .last-bid,
body.overlay-mode .feed,
body.overlay-mode .card,
body.overlay-mode .main-grid > *,
body.overlay-mode .recap-box > *{
  border-top:none!important;
  border-bottom:none!important;
}
body.overlay-mode hr{
  display:none!important;
}





/* === FINAL OVERRIDE: PAKAI BADGE ASLI (.badge-row) & BERSIHKAN DUPLIKAT === */
#ovModeBadge{display:none!important}
body.overlay-mode #ovModeBadge{display:none!important}

body.overlay-mode .badge-row{
  position:fixed!important;
  top:172px!important;
  left:50%!important;
  right:auto!important;
  transform:translateX(-50%)!important;
  display:flex!important;
  flex-direction:row!important;
  justify-content:center!important;
  align-items:center!important;
  gap:6px!important;
  width:auto!important;
  max-width:96vw!important;
  white-space:nowrap!important;
  z-index:99!important;
  margin:0!important;
  padding:0!important;
}


/* === PISAHKAN SOLD! DAN NO BID NO SNIPER AGAR TIDAK TUMPUK === */
body.overlay-mode .badge-row{
  position:fixed!important;
  top:164px!important;
  left:50%!important;
  transform:translateX(-50%)!important;
  display:flex!important;
  flex-direction:row!important;
  justify-content:center!important;
  align-items:center!important;
  gap:10px!important;
  width:auto!important;
  white-space:nowrap!important;
}
body.overlay-mode .badge-row > *{
  position:static!important;
  transform:none!important;
  margin:0!important;
}


/* === TAMPILKAN BADGE MODE SNIPER ASLI DI SEBELAH SIAP/JEDA === */
body.overlay-mode .badge-row > *{
  display:inline-block!important;
  visibility:visible!important;
  opacity:1!important;
}


/* === HAPUS GARIS DI DALAM REKAP BID & RAPIKAN RIWAYAT PEMENANG === */
body.overlay-mode .recap-box *{
  border-top:none!important;
  border-bottom:none!important;
  box-shadow:none!important;
}
body.overlay-mode .ov-winners{
  justify-content:flex-start!important;
  align-items:stretch!important;
}
body.overlay-mode .ov-win-hd{
  display:block!important;
  text-align:center!important;
  font-size:9px!important;
  font-weight:900!important;
  color:#4ade80!important;
  letter-spacing:.4px!important;
  margin-bottom:3px!important;
}
body.overlay-mode .ov-win-empty{
  text-align:center!important;
  font-size:9px!important;
  color:rgba(255,255,255,.75)!important;
  margin-top:8px!important;
}


/* === BERSIHKAN SEKAT/GARIS DI DALAM REKAP BID === */
body.overlay-mode .recap-box,
body.overlay-mode .recap-box *,
body.overlay-mode .recap-box::before,
body.overlay-mode .recap-box::after,
body.overlay-mode .recap-box *::before,
body.overlay-mode .recap-box *::after{
  border-top:0!important;
  border-bottom:0!important;
  box-shadow:none!important;
}
body.overlay-mode .recap-box > *{
  background:transparent!important;
}
body.overlay-mode #uRecap,
body.overlay-mode .empty-row{
  background:transparent!important;
}


/* === MATIKAN SEMUA GARIS MELINTANG DI LUAR 4 BINGKAI UTAMA === */
body.overlay-mode .box-obnb,
body.overlay-mode .box-top,
body.overlay-mode .box-bid,
body.overlay-mode .last-bid,
body.overlay-mode .bid-box,
body.overlay-mode .top-bid,
body.overlay-mode .card > *:not(.ov-winners):not(.main-grid):not(.recap-box):not(.ov-chat){
  border:none!important;
  box-shadow:none!important;
  background:transparent!important;
  outline:none!important;
}
body.overlay-mode .recap-box *{
  border:none!important;
  box-shadow:none!important;
  background:transparent!important;
  outline:none!important;
}


/* === SUPER CLEAN: MATIKAN GARIS PEMBATAS BID TERATAS & REKAP === */
body.overlay-mode div:not(.ov-winners):not(.main-grid):not(.recap-box):not(.ov-chat){
  border-top:0 none transparent!important;
  border-bottom:0 none transparent!important;
  border-left:0 none transparent!important;
  border-right:0 none transparent!important;
  box-shadow:none!important;
  outline:none!important;
}


/* === CEGAH TEKS OB/NB MEMBENGKAK & TURUNKAN BADGE AGAR TIDAK TUMPUK === */
body.overlay-mode .main-grid .box-obnb,
body.overlay-mode .main-grid [class*="obnb"]{
  font-size:11px!important;
  white-space:nowrap!important;
  overflow:hidden!important;
  text-overflow:ellipsis!important;
}
body.overlay-mode .badge-row{
  top:186px!important;
}


body.overlay-mode .ov-win-title{
  font-size:11px!important;
  font-weight:800!important;
  letter-spacing:.5px!important;
  color:#86efac!important;
  text-align:center!important;
  margin-bottom:4px!important;
  text-shadow:0 1px 2px rgba(0,0,0,.9)!important;
}


body.overlay-mode .chat-size-ctrl{display:none!important;}
.ov-chat.chat-tall{
  height:480px!important;
  max-height:70vh!important;
}


/* === FONT HALUS & MODERN OVERLAY === */
body.overlay-mode,
body.overlay-mode *{
  font-family:'Poppins','Segoe UI',system-ui,-apple-system,sans-serif!important;
  -webkit-font-smoothing:antialiased!important;
  -moz-osx-font-smoothing:grayscale!important;
  paint-order:stroke fill!important;
  -webkit-text-stroke-linejoin:round!important;
}
body.overlay-mode .ov-winners,
body.overlay-mode .ov-winners *,
body.overlay-mode .main-grid *,
body.overlay-mode .recap-box *,
body.overlay-mode .badge-row *,
body.overlay-mode .ov-chat *{
  -webkit-text-stroke:0px transparent!important;
  text-shadow:
    0 1px 2px rgba(0,0,0,0.95),
    0 0 3px rgba(0,0,0,0.85),
    0 2px 6px rgba(0,0,0,0.6)!important;
  letter-spacing:0.2px!important;
}
/* Khusus angka timer besar agar tetap tegas tapi tetap halus */
body.overlay-mode .main-grid .timer,
body.overlay-mode .main-grid [class*="timer"]{
  -webkit-text-stroke:2px rgba(0,0,0,0.85)!important;
  paint-order:stroke fill!important;
  text-shadow:0 3px 10px rgba(0,0,0,0.65)!important;
}


/* === PERPANJANG REKAP BID & TENGAHKAN LAST BID ANTI-TUMPUK === */
body.overlay-mode .recap-box{
  display:flex!important;
  flex-direction:column!important;
  justify-content:space-between!important;
  height:auto!important;
  min-height:170px!important;
  max-height:240px!important;
  padding-bottom:8px!important;
}
body.overlay-mode .recap-box .last-bid,
body.overlay-mode .recap-box .top-bid,
body.overlay-mode .recap-box .bid-box,
body.overlay-mode .recap-box .box-bid,
body.overlay-mode .last-bid,
body.overlay-mode .top-bid,
body.overlay-mode .bid-box{
  position:static!important;
  margin-top:6px!important;
  width:100%!important;
  display:flex!important;
  justify-content:center!important;
  align-items:center!important;
  text-align:center!important;
  gap:6px!important;
}


/* === HENTIKAN KOTAK KIRI & TENGAH IKUT MEMANJANG === */
body.overlay-mode .ov-winners,
body.overlay-mode .main-grid,
body.overlay-mode .recap-box{
  align-self:flex-start!important;
  height:auto!important;
}
body.overlay-mode .ov-winners,
body.overlay-mode .main-grid{
  min-height:0!important;
  max-height:138px!important;
}
body.overlay-mode .recap-box{
  min-height:120px!important;
  max-height:220px!important;
  justify-content:flex-start!important;
  gap:4px!important;
}
/* Pastikan badge SOLD / NO BID NO SNIPER tetap di bawah kotak tengah */
body.overlay-mode .badge-row{
  position:fixed!important;
  top:186px!important;
  left:50%!important;
  transform:translateX(-50%)!important;
}


/* === LAYOUT FINAL: 3 KOTAK ATAS SEUKURAN (155px) & LAST BID DI BAWAH TIMER === */
body.overlay-mode .ov-winners,
body.overlay-mode .main-grid,
body.overlay-mode .recap-box{
  height:155px!important;
  min-height:155px!important;
  max-height:155px!important;
  overflow:hidden!important;
  box-sizing:border-box!important;
  padding:6px 6px!important;
  align-self:flex-start!important;
}
body.overlay-mode .recap-box{
  display:flex!important;
  flex-direction:column!important;
  justify-content:flex-start!important;
  gap:2px!important;
}
/* Sembunyikan elemen Last Bid yang lama di dalam Rekap Bid agar tidak bertumpuk */
body.overlay-mode .recap-box .last-bid,
body.overlay-mode .recap-box .top-bid,
body.overlay-mode .recap-box .bid-box,
body.overlay-mode .recap-box .box-bid{
  display:none!important;
}
/* Rapikan baris di kotak Riwayat & Rekap agar pas 5 baris */
body.overlay-mode .ov-win-item,
body.overlay-mode .recap-item{
  font-size:10.5px!important;
  line-height:1.35!important;
  white-space:nowrap!important;
  overflow:hidden!important;
  text-overflow:ellipsis!important;
}
/* Last Bid baru di bawah timer di dalam kotak tengah */
body.overlay-mode #ovCenterLastBid{
  font-size:11px!important;
  font-weight:800!important;
  text-align:center!important;
  color:#ffffff!important;
  margin-top:2px!important;
  white-space:nowrap!important;
  overflow:hidden!important;
  text-overflow:ellipsis!important;
  width:100%!important;
  text-shadow:0 1px 2px rgba(0,0,0,0.95)!important;
}
body.overlay-mode #ovCenterLastBid b{
  color:#fde047!important;
  margin-left:3px!important;
}
/* Badge SOLD! / FREE SNIPER tepat di bawah 3 kotak 155px */
body.overlay-mode .badge-row{
  position:fixed!important;
  top:198px!important;
  left:50%!important;
  transform:translateX(-50%)!important;
}


/* === KOMPAK 112px: LEGA UNTUK IKAN, FONT TIPIS JELAS, LAST BID DI TENGAH === */
body.overlay-mode .ov-winners,
body.overlay-mode .main-grid,
body.overlay-mode .recap-box{
  height:112px!important;
  min-height:112px!important;
  max-height:112px!important;
  padding:5px 5px!important;
  overflow:hidden!important;
  box-sizing:border-box!important;
  align-self:flex-start!important;
}
body.overlay-mode .ov-win-title,
body.overlay-mode .recap-box .title,
body.overlay-mode .recap-box > div:first-child{
  font-size:9px!important;
  font-weight:700!important;
  margin-bottom:2px!important;
  letter-spacing:0.3px!important;
}
/* Perkecil & tipiskan tulisan isi Riwayat dan Rekap agar jelas & muat 5 baris */
body.overlay-mode .ov-winners .ov-win-item,
body.overlay-mode .recap-box .recap-item{
  font-size:9px!important;
  font-weight:600!important;
  line-height:1.25!important;
  margin-top:1px!important;
  text-shadow:0 1px 2px rgba(0,0,0,0.9)!important;
}
/* Sembunyikan elemen Last Bid lama (- 0) yang masih terselip di dalam kotak kanan */
/* removed wrong selector */
body.overlay-mode .recap-box .last-bid,
body.overlay-mode .recap-box .top-bid,
body.overlay-mode .recap-box .bid-box,
body.overlay-mode .recap-box .box-bid{
  display:none!important;
}
/* Perkecil sedikit judul/obnb/timer di kotak tengah agar Last Bid muat di bawah timer */
body.overlay-mode .main-grid .title{ font-size:9.5px!important; line-height:1.1!important; }
body.overlay-mode .main-grid [class*="obnb"]{ font-size:12px!important; line-height:1.15!important; font-weight:800!important; }
body.overlay-mode .main-grid .timer,
body.overlay-mode .main-grid [class*="timer"]{ font-size:32px!important; line-height:1!important; }
/* Last Bid baru di bawah timer (dalam kotak tengah) */
body.overlay-mode #ovCenterLastBid{
  font-size:9.5px!important;
  font-weight:700!important;
  margin-top:2px!important;
  line-height:1.1!important;
  color:#ffffff!important;
  text-align:center!important;
  white-space:nowrap!important;
  overflow:hidden!important;
  text-overflow:ellipsis!important;
}
/* Badge SIAP/JEDA & FREE SNIPER tepat di bawah 3 kotak 112px */
body.overlay-mode .badge-row{
  position:fixed!important;
  top:156px!important;
  left:50%!important;
  transform:translateX(-50%)!important;
}


body.overlay-mode .recap-box > div:last-child{
  display:block!important;
}


/* === SEMBUNYIKAN BID-ROW ASLI DI KOTAK KANAN === */
body.overlay-mode .bid-row{
  display:none!important;
}
body.overlay-mode #ovCenterLastBid{
  display:block!important;
  font-size:10px!important;
  font-weight:700!important;
  color:#ffffff!important;
  text-align:center!important;
  margin-top:2px!important;
  line-height:1.15!important;
  white-space:nowrap!important;
  overflow:hidden!important;
  text-overflow:ellipsis!important;
  width:100%!important;
  text-shadow:0 1px 2px rgba(0,0,0,0.95)!important;
}
body.overlay-mode #ovCenterLastBid b{
  color:#fde047!important;
  margin-left:3px!important;
}


/* === ANTI-GETAR & TURUNKAN STATUS DI BAWAH KOTAK === */
body.overlay-mode #uTime,
body.overlay-mode .t-val{
  font-variant-numeric:tabular-nums!important;
  display:inline-block!important;
  min-width:2ch!important;
  text-align:center!important;
}
body.overlay-mode #ovCenterLastBid{
  height:14px!important;
  line-height:14px!important;
  overflow:hidden!important;
}
body.overlay-mode .badge-row,
body.overlay-mode .box-status,
body.overlay-mode .ov-mode-badge{
  margin-top:8px!important;
}


/* === JUDUL TENGAH, ISI RATA KIRI === */
/* Kotak Kiri: Judul RIWAYAT PEMENANG tengah, daftar pemenang kiri */
body.overlay-mode .ov-win-title{
  text-align:center!important;
  justify-content:center!important;
  width:100%!important;
  display:block!important;
}
body.overlay-mode #ovWinners > div:not(.ov-win-title),
body.overlay-mode #ovWinners > div:not(.ov-win-title) *{
  text-align:left!important;
  justify-content:flex-start!important;
}

/* Kotak Kanan: Judul REKAP BID tengah, daftar bid kiri */
body.overlay-mode .recap-hd{
  text-align:center!important;
  justify-content:center!important;
  width:100%!important;
}
body.overlay-mode #uRecap,
body.overlay-mode #uRecap > div{
  text-align:left!important;
}


/* === LURUSKAN SEMUA ISI KOTAK TENGAH TEPAT DI TENGAH === */
body.overlay-mode #tBox,
body.overlay-mode .timer{
  display:flex!important;
  flex-direction:column!important;
  align-items:center!important;
  justify-content:center!important;
  text-align:center!important;
  padding-left:0!important;
  padding-right:0!important;
}
body.overlay-mode #tLbl,
body.overlay-mode .t-lbl{
  width:100%!important;
  text-align:center!important;
  margin-left:0!important;
  margin-right:0!important;
}
body.overlay-mode #uTime,
body.overlay-mode .t-val{
  display:block!important;
  width:100%!important;
  min-width:0!important;
  text-align:center!important;
  margin:0 auto!important;
  padding:0!important;
}
body.overlay-mode #ovCenterLastBid{
  left:0!important;
  right:0!important;
  width:100%!important;
  text-align:center!important;
  padding:0 4px!important;
  box-sizing:border-box!important;
}


/* === RIWAYAT PEMENANG DI MODE ADMIN: RATA KIRI === */
body:not(.overlay-mode) #ovWinners{
  text-align:left!important;
  display:flex!important;
  flex-direction:column!important;
  align-items:flex-start!important;
  margin-top:8px!important;
  margin-bottom:8px!important;
}
body:not(.overlay-mode) #ovWinners .ov-win-title,
body:not(.overlay-mode) #ovWinners > div,
body:not(.overlay-mode) #ovWinners > div *{
  text-align:left!important;
  justify-content:flex-start!important;
}


/* === WARNA CHAT UNTUK BID SAH / MASUK REKAP === */
body.overlay-mode .ov-chat-item.bid-sah{
  color:#4ade80!important;
  font-weight:700!important;
  border-left:3px solid #4ade80!important;
  padding-left:6px!important;
  background:rgba(74,222,128,0.12)!important;
  border-radius:3px!important;
}
body.overlay-mode .ov-chat-item.bid-sah b{
  color:#86efac!important;
}


/* chat-rata-kanan */
#chatBox, #chatLog, .chat-box, .chat-container, .chat-list {
  text-align: right !important;
  display: flex !important;
  flex-direction: column !important;
  align-items: flex-end !important;
}
.chat-item, .chat-msg {
  text-align: right !important;
  margin-left: auto !important;
}







/* === FIX ADMIN RATA KIRI & OVERLAY CHAT 48% KANAN BAWAH === */
body:not(.overlay-mode) .panel,
body:not(.overlay-mode) .panel label,
body:not(.overlay-mode) .panel .sec,
body:not(.overlay-mode) .panel .chat-mon,
body:not(.overlay-mode) #ovWinners {
  text-align: left !important;
}
body:not(.overlay-mode) .panel .grid,
body:not(.overlay-mode) .panel input,
body:not(.overlay-mode) .panel select {
  text-align: left !important;
}
body.overlay-mode #ovChat,
body.overlay-mode .ov-chat {
  position: fixed !important;
  left: auto !important;
  right: 8px !important;
  bottom: 15px !important;
  width: 48% !important;
  max-width: 48% !important;
  text-align: right !important;
  align-items: flex-end !important;
}

/* === PERJELAS TEKS & KONTRAS OVERLAY (UKURAN & POSISI TETAP) === */
body.overlay-mode .ov-winners,
body.overlay-mode .main-grid,
body.overlay-mode .recap-box {
  background: rgba(0, 0, 0, 0.62) !important;
  backdrop-filter: blur(2px) !important;
  border-width: 1.5px !important;
}
body.overlay-mode .ov-win-title,
body.overlay-mode .recap-hd,
body.overlay-mode .main-grid .title-sm {
  font-size: 11px !important;
  font-weight: 900 !important;
  letter-spacing: 0.4px !important;
  text-shadow: 0 1px 2px #000, 1px 1px 0 #000, -1px -1px 0 #000 !important;
}
body.overlay-mode .ov-win-item,
body.overlay-mode .recap-box .row,
body.overlay-mode .ov-winners > div:not(.ov-win-title) {
  font-size: 11px !important;
  font-weight: 700 !important;
  line-height: 1.3 !important;
  text-shadow: 0 1px 2px #000, 1px 1px 0 #000, -1px -1px 0 #000 !important;
}
body.overlay-mode .main-grid .obnb-txt {
  font-size: 12.5px !important;
  font-weight: 900 !important;
  text-shadow: 0 1px 2px #000, 1px 1px 0 #000 !important;
}
body.overlay-mode .badge-row {
  font-size: 10.5px !important;
  font-weight: 900 !important;
  text-shadow: 0 1px 3px #000, 1px 1px 0 #000, -1px -1px 0 #000 !important;
}
body.overlay-mode .ov-marker {
  font-size: 10.5px !important;
  font-weight: 800 !important;
  text-shadow: 0 1px 2px #000, 1px 1px 0 #000, -1px -1px 0 #000 !important;
}
/* === OPTIMASI KETAJAMAN TEKS OVERLAY 720x1280 === */
body.overlay-mode {
  -webkit-font-smoothing: antialiased !important;
  -moz-osx-font-smoothing: grayscale !important;
  text-rendering: geometricPrecision !important;
}
body.overlay-mode .ov-winners,
body.overlay-mode .main-grid,
body.overlay-mode .recap-box {
  background: rgba(0, 0, 0, 0.72) !important;
  border-width: 1.5px !important;
}
body.overlay-mode .ov-win-title,
body.overlay-mode .recap-hd,
body.overlay-mode .main-grid .title-sm {
  font-size: 12.5px !important;
  font-weight: 800 !important;
  letter-spacing: 0.6px !important;
  text-shadow: 0 1px 2px rgba(0,0,0,0.9) !important;
}
body.overlay-mode .ov-win-item,
body.overlay-mode .recap-box .row,
body.overlay-mode .ov-winners > div:not(.ov-win-title) {
  font-size: 12.5px !important;
  font-weight: 700 !important;
  line-height: 1.35 !important;
  letter-spacing: 0.3px !important;
  text-shadow: 0 1px 2px rgba(0,0,0,0.9) !important;
}
body.overlay-mode .main-grid .obnb-txt {
  font-size: 14px !important;
  font-weight: 900 !important;
  letter-spacing: 0.4px !important;
  text-shadow: 0 1px 2px rgba(0,0,0,0.9) !important;
}
body.overlay-mode .badge-row {
  font-size: 12px !important;
  font-weight: 800 !important;
  letter-spacing: 0.3px !important;
  text-shadow: 0 1px 2px rgba(0,0,0,0.9) !important;
}
body.overlay-mode #ovChat,
body.overlay-mode .ov-chat {
  font-size: 12.5px !important;
  line-height: 1.35 !important;
  letter-spacing: 0.2px !important;
  text-shadow: 0 1px 2px rgba(0,0,0,0.9) !important;
}
/* === BOOST KETAJAMAN KOTAK ATAS (RIWAYAT, TIMER, REKAP) 720x1280 === */
body.overlay-mode .ov-winners,
body.overlay-mode .main-grid,
body.overlay-mode .recap-box {
  background: rgba(0, 0, 0, 0.85) !important;
  border-width: 2px !important;
}
body.overlay-mode .ov-win-title,
body.overlay-mode .recap-hd,
body.overlay-mode .main-grid .title-sm {
  font-size: 14px !important;
  font-weight: 900 !important;
  letter-spacing: 0.7px !important;
}
body.overlay-mode .ov-win-item,
body.overlay-mode .recap-box .row,
body.overlay-mode .ov-winners > div:not(.ov-win-title) {
  font-size: 14px !important;
  font-weight: 800 !important;
  line-height: 1.4 !important;
  letter-spacing: 0.4px !important;
}
body.overlay-mode .main-grid .obnb-txt {
  font-size: 16px !important;
  font-weight: 900 !important;
  letter-spacing: 0.5px !important;
}
body.overlay-mode .badge-row {
  font-size: 13.5px !important;
  font-weight: 900 !important;
  letter-spacing: 0.4px !important;
}
body.overlay-mode .timer-val,
body.overlay-mode #ovTimer {
  font-weight: 900 !important;
  text-shadow: 0 2px 4px rgba(0, 0, 0, 0.95) !important;
}
/* === RAPIKAN JARAK JUDUL LELANG BRUTAL & OBNB === */
body.overlay-mode .main-grid .title-sm {
  line-height: 1.35 !important;
  margin-bottom: 4px !important;
  display: block !important;
}
body.overlay-mode .main-grid .obnb-txt {
  line-height: 1.35 !important;
  margin-top: 2px !important;
  margin-bottom: 4px !important;
  display: block !important;
}
/* === FIX TERPOTONG & RAPIKAN KOTAK TIMER 720x1280 === */
body.overlay-mode .main-grid {
  overflow: visible !important;
  height: auto !important;
  min-height: 0 !important;
  padding-top: 6px !important;
  padding-bottom: 6px !important;
}
body.overlay-mode .main-grid .title-sm {
  font-size: 12px !important;
  line-height: 1.15 !important;
  margin: 0 !important;
  padding: 0 !important;
}
body.overlay-mode .main-grid .obnb-txt {
  font-size: 13.5px !important;
  line-height: 1.15 !important;
  margin: 2px 0 !important;
  padding: 0 !important;
}
body.overlay-mode .badge-row {
  font-size: 12px !important;
  line-height: 1.15 !important;
  margin: 2px 0 0 0 !important;
}
/* === FINAL FIX KOTAK TIMER: TIDAK TERPOTONG & BADGE MASUK KOTAK === */
body.overlay-mode .main-grid {
  display: flex !important;
  flex-direction: column !important;
  align-items: center !important;
  justify-content: center !important;
  height: auto !important;
  min-height: 118px !important;
  padding: 8px 10px !important;
  box-sizing: border-box !important;
  overflow: visible !important;
  gap: 2px !important;
}
body.overlay-mode .main-grid .title-sm {
  font-size: 12px !important;
  line-height: 1.2 !important;
  margin: 0 !important;
  padding: 0 !important;
  display: block !important;
}
body.overlay-mode .main-grid .obnb-txt {
  font-size: 13.5px !important;
  line-height: 1.2 !important;
  margin: 0 !important;
  padding: 0 !important;
  display: block !important;
}
body.overlay-mode .main-grid .timer-val,
body.overlay-mode .main-grid #ovTimer {
  line-height: 1.05 !important;
  margin: 0 !important;
}
body.overlay-mode .badge-row {
  position: static !important;
  margin: 4px 0 0 0 !important;
  padding: 0 !important;
  font-size: 11.5px !important;
  line-height: 1.2 !important;
}
/* === RAPIKAN POSISI & TAMPILAN SIAP/JEDA & NO BID NO SNIPER === */
body.overlay-mode .main-grid {
  padding-bottom: 22px !important;
}
body.overlay-mode .badge-row {
  position: relative !important;
  top: -20px !important;
  margin: 0 auto !important;
  display: flex !important;
  justify-content: center !important;
  align-items: center !important;
  gap: 8px !important;
  font-size: 11.5px !important;
  font-weight: 900 !important;
  letter-spacing: 0.4px !important;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.95) !important;
  z-index: 10 !important;
}
/* === FINAL FIX KOTAK TIMER: TEKS ATAS UTUH & BADGE DI TENGAH BAWAH === */
body.overlay-mode .main-grid {
  position: relative !important;
  display: flex !important;
  flex-direction: column !important;
  align-items: center !important;
  justify-content: flex-start !important;
  height: auto !important;
  min-height: 122px !important;
  padding: 10px 8px 26px 8px !important;
  box-sizing: border-box !important;
  overflow: visible !important;
  gap: 2px !important;
}
body.overlay-mode .main-grid .title-sm {
  font-size: 12px !important;
  line-height: 1.2 !important;
  margin: 0 !important;
  padding: 0 !important;
}
body.overlay-mode .main-grid .obnb-txt {
  font-size: 13.5px !important;
  line-height: 1.2 !important;
  margin: 0 !important;
  padding: 0 !important;
}
body.overlay-mode .badge-row {
  position: relative !important;
  top: -24px !important;
  left: 0 !important;
  right: 0 !important;
  width: 100% !important;
  margin: 0 auto !important;
  display: flex !important;
  justify-content: center !important;
  align-items: center !important;
  gap: 8px !important;
  font-size: 11px !important;
  font-weight: 900 !important;
  letter-spacing: 0.3px !important;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.95) !important;
  z-index: 10 !important;
}
/* === SEMBUNYIKAN BADGE SIAP/JEDA & NO BID NO SNIPER + RAPIKAN KOTAK TIMER === */
body.overlay-mode .badge-row {
  display: none !important;
}
body.overlay-mode .main-grid {
  padding: 12px 8px !important;
  justify-content: center !important;
  align-items: center !important;
  min-height: 112px !important;
  height: auto !important;
  overflow: visible !important;
}
body.overlay-mode .main-grid .title-sm {
  font-size: 12.5px !important;
  line-height: 1.25 !important;
  margin: 0 !important;
}
body.overlay-mode .main-grid .obnb-txt {
  font-size: 13.5px !important;
  line-height: 1.25 !important;
  margin: 2px 0 !important;
}
/* === FIX TOTAL: JUDUL LELANG BRUTAL & OB/NB TIDAK TERPOTONG === */
body.overlay-mode .main-grid {
  display: flex !important;
  flex-direction: column !important;
  justify-content: flex-start !important;
  align-items: center !important;
  height: auto !important;
  min-height: 132px !important;
  padding: 12px 8px 10px 8px !important;
  box-sizing: border-box !important;
  overflow: visible !important;
  gap: 2px !important;
}
body.overlay-mode .main-grid .title-sm {
  font-size: 12px !important;
  line-height: 1.25 !important;
  margin: 0 !important;
  padding: 0 !important;
  display: block !important;
}
body.overlay-mode .main-grid .obnb-txt {
  font-size: 13px !important;
  line-height: 1.25 !important;
  margin: 0 !important;
  padding: 0 !important;
  display: block !important;
}
body.overlay-mode .main-grid .timer-val,
body.overlay-mode .main-grid #ovTimer {
  font-size: 38px !important;
  line-height: 1.05 !important;
  margin: 2px 0 !important;
}
/* === TEMA ADU BERAT: RIWAYAT, TIMER, REKAP BID & CHAT OVERLAY === */
body.overlay-mode .ov-winners,
body.overlay-mode .main-grid,
body.overlay-mode .recap-box {
  background: linear-gradient(180deg, rgba(6, 28, 38, 0.76) 0%, rgba(4, 16, 24, 0.72) 100%) !important;
  border: 1.5px solid rgba(72, 239, 200, 0.55) !important;
  border-radius: 12px !important;
  box-shadow: 0 0 10px rgba(72, 239, 200, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.08) !important;
  backdrop-filter: blur(2px) !important;
}
body.overlay-mode .ov-win-title,
body.overlay-mode .recap-hd {
  color: #fde047 !important;
  font-size: 12px !important;
  font-weight: 800 !important;
  letter-spacing: 0.5px !important;
  border-bottom: 1px solid rgba(72, 239, 200, 0.3) !important;
  padding-bottom: 3px !important;
  margin-bottom: 4px !important;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9) !important;
}
body.overlay-mode .ov-win-item,
body.overlay-mode .recap-box .row,
body.overlay-mode .ov-winners > div:not(.ov-win-title) {
  color: #f8fafc !important;
  font-size: 12px !important;
  font-weight: 700 !important;
  line-height: 1.35 !important;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.95) !important;
}
body.overlay-mode .main-grid .title-sm {
  color: #5eead4 !important;
  font-size: 12px !important;
  font-weight: 800 !important;
  letter-spacing: 0.6px !important;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9) !important;
}
body.overlay-mode .main-grid .obnb-txt {
  color: #fde047 !important;
  font-size: 13px !important;
  font-weight: 900 !important;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.95) !important;
}
body.overlay-mode .main-grid .timer-val,
body.overlay-mode .main-grid #ovTimer {
  color: #ffffff !important;
  text-shadow: 0 0 10px rgba(94, 234, 212, 0.4), 0 2px 4px rgba(0, 0, 0, 0.95) !important;
}
body.overlay-mode #ovChat,
body.overlay-mode .ov-chat {
  background: rgba(5, 22, 32, 0.42) !important;
  border: 1px solid rgba(72, 239, 200, 0.35) !important;
  border-radius: 10px !important;
  padding: 6px 8px !important;
  box-shadow: 0 0 8px rgba(72, 239, 200, 0.12) !important;
  backdrop-filter: blur(1.5px) !important;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.95) !important;
}
/* === HAPUS GERIGI TEKS OVERLAY (ANTI-ALIASING MULUS UNTUK 720x1280) === */
body.overlay-mode,
body.overlay-mode * {
  font-family: "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif !important;
  text-rendering: optimizeLegibility !important;
  -webkit-font-smoothing: subpixel-antialiased !important;
  -moz-osx-font-smoothing: auto !important;
}
body.overlay-mode .ov-winners,
body.overlay-mode .main-grid,
body.overlay-mode .recap-box,
body.overlay-mode #ovChat,
body.overlay-mode .ov-chat {
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}
body.overlay-mode .ov-win-title,
body.overlay-mode .recap-hd,
body.overlay-mode .main-grid .title-sm {
  font-weight: 700 !important;
  text-shadow: none !important;
  letter-spacing: 0.3px !important;
}
body.overlay-mode .ov-win-item,
body.overlay-mode .recap-box .row,
body.overlay-mode .ov-winners > div:not(.ov-win-title),
body.overlay-mode #ovChat,
body.overlay-mode .ov-chat {
  font-weight: 600 !important;
  text-shadow: 0 1px 1px rgba(0, 0, 0, 0.75) !important;
  letter-spacing: 0.2px !important;
}
body.overlay-mode .main-grid .obnb-txt {
  font-weight: 800 !important;
  text-shadow: none !important;
}
/* === TEMA SOLID PREMIUM & INTERAKTIF (RIWAYAT, TIMER, REKAP) === */
body.overlay-mode .ov-winners,
body.overlay-mode .main-grid,
body.overlay-mode .recap-box {
  background: linear-gradient(180deg, #0d1b2a 0%, #070f1a 100%) !important;
  opacity: 1 !important;
  border: 2px solid #2dd4bf !important;
  border-radius: 12px !important;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.14) !important;
  transition: border-color 0.25s ease, box-shadow 0.25s ease !important;
}

/* Header Solid Kontras Tinggi */
body.overlay-mode .ov-win-title,
body.overlay-mode .recap-hd {
  background: #132a3e !important;
  color: #fde047 !important;
  font-size: 12px !important;
  font-weight: 800 !important;
  letter-spacing: 0.6px !important;
  padding: 5px 8px !important;
  margin: -6px -6px 6px -6px !important;
  border-radius: 10px 10px 0 0 !important;
  border-bottom: 1.5px solid rgba(45, 212, 191, 0.5) !important;
  text-shadow: none !important;
}

/* Teks Isi Tajam di Atas Latar Solid */
body.overlay-mode .ov-win-item,
body.overlay-mode .recap-box .row,
body.overlay-mode .ov-winners > div:not(.ov-win-title) {
  color: #f8fafc !important;
  font-size: 12px !important;
  font-weight: 700 !important;
  line-height: 1.4 !important;
  text-shadow: none !important;
  padding: 2px 4px !important;
  border-radius: 4px !important;
}

/* Aksen Baris Interaktif / Zebra Halus */
body.overlay-mode .recap-box .row:nth-child(even) {
  background: rgba(255, 255, 255, 0.04) !important;
}

/* Kotak Timer Tengah: Judul, OB/NB & Angka Menonjol */
body.overlay-mode .main-grid {
  border-color: #38bdf8 !important;
  box-shadow: 0 0 16px rgba(56, 189, 248, 0.25), 0 6px 18px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.16) !important;
}
body.overlay-mode .main-grid .title-sm {
  color: #5eead4 !important;
  font-size: 12px !important;
  font-weight: 800 !important;
  letter-spacing: 0.7px !important;
  text-shadow: none !important;
}
body.overlay-mode .main-grid .obnb-txt {
  color: #fde047 !important;
  font-size: 13px !important;
  font-weight: 900 !important;
  letter-spacing: 0.4px !important;
  text-shadow: none !important;
}
body.overlay-mode .main-grid .timer-val,
body.overlay-mode .main-grid #ovTimer {
  color: #ffffff !important;
  text-shadow: 0 2px 0 rgba(0, 0, 0, 0.8) !important;
  transition: transform 0.15s ease, color 0.15s ease !important;
}

/* Kotak Chat Kanan Bawah: Tetap Transparan & Serasi */
body.overlay-mode #ovChat,
body.overlay-mode .ov-chat {
  background: rgba(9, 18, 29, 0.55) !important;
  border: 1.5px solid rgba(45, 212, 191, 0.55) !important;
  border-radius: 10px !important;
  padding: 6px 8px !important;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35) !important;
}
/* === HAPUS BACKGROUND JUDUL & BERSIHKAN RENDER TEKS 720x1280 === */
body.overlay-mode,
body.overlay-mode * {
  -webkit-font-smoothing: antialiased !important;
  -moz-osx-font-smoothing: grayscale !important;
  text-rendering: auto !important;
}
body.overlay-mode .ov-win-title,
body.overlay-mode .recap-hd {
  background: transparent !important;
  margin: 0 0 4px 0 !important;
  padding: 0 0 4px 0 !important;
  border-radius: 0 !important;
  border-bottom: 1px solid rgba(45, 212, 191, 0.35) !important;
  box-shadow: none !important;
  text-shadow: none !important;
  font-weight: 700 !important;
}
body.overlay-mode .ov-win-item,
body.overlay-mode .recap-box .row,
body.overlay-mode .ov-winners > div:not(.ov-win-title) {
  background: transparent !important;
  box-shadow: none !important;
  text-shadow: none !important;
  font-weight: 600 !important;
}
body.overlay-mode .ov-winners,
body.overlay-mode .main-grid,
body.overlay-mode .recap-box {
  box-shadow: none !important;
}
body.overlay-mode #ovChat,
body.overlay-mode .ov-chat {
  background: rgba(9, 18, 29, 0.45) !important;
  border: 1px solid rgba(45, 212, 191, 0.35) !important;
  box-shadow: none !important;
  text-shadow: none !important;
}

/* === FIX RIWAYAT PEMENANG ANTI-TERPOTONG === */
.ov-win-title { margin-bottom: 4px !important; line-height: 1.1 !important; }
.ov-win-row, .ov-win-item { font-size: 11px !important; line-height: 1.25 !important; white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; margin: 1px 0 !important; }
</style>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Poppins:wght@500;700;800;900&display=swap" rel="stylesheet">
<link rel="manifest" href="/manifest.json">
<meta name="theme-color" content="#0f172a">
<script>
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
</script>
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
      <div class="recap-hd"><span>REKAP BID</span><span id="uCount" class="admin-only">0/10 BID</span></div>
      <div class="feed" id="uRecap"><div class="empty-row">Belum ada bid masuk</div></div>
    </div>
  </div>

  <div id="ovWinners" class="ov-winners"><div class="ov-win-title">RIWAYAT PEMENANG</div><div style="font-size:10px;opacity:.75;margin-top:4px">Belum ada pemenang</div></div>
  
<div class="chat-size-ctrl" style="display:flex;justify-content:flex-end;gap:6px;margin-bottom:4px">
  <button id="btnChatSize" class="btn" style="background:#334155;font-size:10px;padding:4px 10px" onclick="toggleChatHeight(this)">Chat: Normal</button>
</div>
<div id="ovChat" class="ov-chat"></div>

  <div class="panel admin-only">
    <div class="sec-row">
      <div class="sec">Kontrol Lelang</div>
      <button id="btnCopy" class="btn-sm" onclick="copyRecap()">Salin Rekap</button>
    </div>
    <div style="display:grid;grid-template-columns:1fr auto 0.7fr 1fr;gap:6px;align-items:end;margin-bottom:6px;background:rgba(255,255,255,.04);padding:7px;border-radius:8px;border:1px solid rgba(250,204,21,.28)">
      <div>
        <label style="color:#fde047">Nomor Lot</label>
        <input id="inLotNo" type="text" value="1" oninput="syncLotInput()" onchange="syncLotInput()" style="padding:6px 8px;font-weight:800">
      </div>
      <button type="button" class="btn" style="background:#334155;padding:7px 9px;font-size:11px" onclick="socket.emit('step_lot')">+1</button>
      <div>
        <label style="color:#fde047">Ekor</label>
        <input id="inLotQty" type="number" min="1" value="1" oninput="syncQtyInput()" onchange="syncQtyInput()" style="padding:6px 8px;font-weight:800">
      </div>
      <div>
        <label style="color:#fde047">Suplier</label>
        <select id="inSupSelect" onchange="syncSupSelect()" style="padding:6px 8px;font-weight:800"></select>
      </div>
    </div>
    <div class="acts">
      <button id="btnGo" class="btn b-go" onclick="socket.emit('start_auction')">Mulai</button>
      <button id="btnPa" class="btn b-pa" onclick="socket.emit('pause_auction')">Jeda</button>
      <button id="btnRe" class="btn b-re" onclick="safeReset()">Reset</button>
    </div>
    <button id="btnUndoBid" class="btn" style="background:#334155;width:100%" onclick="confirmUndoBid(this)">Undo Bid Tertinggi</button>

  <div id="quickBtnRow" style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:6px">
    <button id="qBtn0" class="btn" style="background:#0f766e;font-size:11px;padding:8px 2px" onclick="runQuickPreset(0)">OB0 NB0</button>
    <button id="qBtn1" class="btn" style="background:#0369a1;font-size:11px;padding:8px 2px" onclick="runQuickPreset(1)">OB0 NB5</button>
    <button id="qBtn2" class="btn" style="background:#6d28d9;font-size:11px;padding:8px 2px" onclick="runQuickPreset(2)">OB10 NB5</button>
    <button id="qBtn3" class="btn" style="background:#b45309;font-size:11px;padding:8px 2px" onclick="runQuickPreset(3)">OB25 NB5</button>
  </div>
  <details style="margin-top:6px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.12);border-radius:6px;padding:6px 8px">
    <summary style="cursor:pointer;font-size:11px;color:#93c5fd;font-weight:700">Setting Custom Quick Start (OB / NB)</summary>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:8px">
      <div style="display:flex;gap:4px;align-items:center"><span style="font-size:10px;width:20px">P1</span><input id="qOb0" type="number" placeholder="OB" style="width:100%;padding:4px;font-size:11px"><input id="qNb0" type="number" placeholder="NB" style="width:100%;padding:4px;font-size:11px"></div>
      <div style="display:flex;gap:4px;align-items:center"><span style="font-size:10px;width:20px">P2</span><input id="qOb1" type="number" placeholder="OB" style="width:100%;padding:4px;font-size:11px"><input id="qNb1" type="number" placeholder="NB" style="width:100%;padding:4px;font-size:11px"></div>
      <div style="display:flex;gap:4px;align-items:center"><span style="font-size:10px;width:20px">P3</span><input id="qOb2" type="number" placeholder="OB" style="width:100%;padding:4px;font-size:11px"><input id="qNb2" type="number" placeholder="NB" style="width:100%;padding:4px;font-size:11px"></div>
      <div style="display:flex;gap:4px;align-items:center"><span style="font-size:10px;width:20px">P4</span><input id="qOb3" type="number" placeholder="OB" style="width:100%;padding:4px;font-size:11px"><input id="qNb3" type="number" placeholder="NB" style="width:100%;padding:4px;font-size:11px"></div>
    </div>
    <button class="btn" style="background:#16a34a;width:100%;margin-top:8px;padding:6px;font-size:11px" onclick="saveQuickPresets()">Simpan Preset Quick Start</button>
    <div style="margin-top:10px;padding-top:8px;border-top:1px solid rgba(255,255,255,.12)">
      <div style="font-size:11px;font-weight:700;color:#fde047;margin-bottom:6px">Setting Suplier &amp; Auto Lot</div>
      <label style="display:flex;align-items:center;gap:6px;font-size:11px;color:#e2e8f0;margin-bottom:8px;cursor:pointer">
        <input id="chkAutoLot" type="checkbox" style="width:auto" onchange="syncAutoLot()"> Auto +1 Nomor Lot tiap sesi selesai
      </label>
      <div style="display:grid;grid-template-columns:1fr auto auto;gap:5px">
        <input id="inNewSup" type="text" placeholder="Kode/Nama Suplier (mis: B / Budi)" style="padding:5px 7px;font-size:11px">
        <button type="button" class="btn" style="background:#0284c7;padding:5px 9px;font-size:11px" onclick="addSupplierUI()">Tambah</button>
        <button type="button" class="btn" style="background:#7f1d1d;padding:5px 9px;font-size:11px" onclick="delSupplierUI()">Hapus</button>
      </div>
    </div>
  </details>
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

  <div class="panel admin-only">
    <div class="sec-row">
      <div class="sec">Riwayat Pemenang Sesi</div>
      <div style="display:flex;gap:5px">
        <button id="btnCopyAll" class="btn-sm" onclick="copyAllWinners()">Salin Semua</button>
        <button class="btn-sm" style="color:#fde047" onclick="archiveSession()">Arsipkan Sesi</button>
        <button class="btn-sm" style="color:#6ee7b7" onclick="exportWinnersCSV()">Export CSV</button>
        <button class="btn-sm" style="color:#fca5a5" onclick="safeClearWinners()">Hapus</button>
      </div>
    </div>
    <div class="feed" id="uWinners" style="grid-template-columns:1fr;max-height:140px">
      <div class="empty-row">Belum ada pemenang tersimpan</div>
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


async function exportWinnersCSV() {
  try {
    const res = await fetch('/api/winners?t=' + Date.now());
    const list = await res.json();
    if (!Array.isArray(list) || !list.length) {
      alert('Belum ada pemenang untuk diexport.');
      return;
    }
    const rows = [
      ['No', 'Waktu', 'Lot', 'Suplier', 'Judul Lelang', 'UniqueId', 'Nick', 'Qty', 'Format', 'Nominal', 'Status']
    ];
    list.forEach((w, idx) => {
      const waktu = String(w.time || w.waktu || w.tanggal || w.date || '').replace(/"/g, '""');
      const lot = String(w.lot || '').replace(/"/g, '""');
      const supMatch = lot.match(/-([A-Za-z0-9]+)$/);
      const sup = String(w.supplier || w.suplier || (supMatch ? supMatch[1] : '')).replace(/"/g, '""');
      const title = String(w.title || w.judul || '').replace(/"/g, '""');
      const uid = String(w.winner || w.uniqueId || w.user || '').replace(/^@/, '').replace(/"/g, '""');
      const nick = String(w.nick || w.nickname || uid).replace(/"/g, '""');
      const qty = Math.max(1, Number(w.qty || 1));
      const rawNom = Number(w.amount ?? w.harga ?? w.price ?? w.bid ?? 0);
      const nom = (rawNom > 0 && rawNom < 1000) ? rawNom * 1000 : rawNom;
      const rb = nom >= 1000 ? Math.round(nom / 1000) : nom;
      const format = rb + '/' + qty;
      const status = String(w.status || 'Pending').replace(/"/g, '""');
      rows.push([
        idx + 1,
        '"' + waktu + '"',
        '"' + lot + '"',
        '"' + sup + '"',
        '"' + title + '"',
        '"' + uid + '"',
        '"' + nick + '"',
        qty,
        '"' + format + '"',
        nom,
        '"' + status + '"'
      ]);
    });
    const csvContent = rows.map(r => r.join(',')).join(String.fromCharCode(10));
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const tgl = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = 'rekap-lelang-' + tgl + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch (err) {
    alert('Gagal export CSV: ' + err.message);
  }
}

function safeClearWinners(){
  if (!latestState || !latestState.winnerHistory || !latestState.winnerHistory.length) {
    return alert('Tidak ada data pemenang untuk dihapus.');
  }
  const jawab = prompt('PERINGATAN: Semua riwayat pemenang sesi ini akan dikosongkan! Ketik HAPUS (huruf besar) untuk konfirmasi:');
  if (jawab !== 'HAPUS') return alert('Dibatalkan. Data pemenang tetap aman.');
  socket.emit('clear_winners');
}

function archiveSession(){
  if (!latestState || !latestState.winnerHistory || !latestState.winnerHistory.length) {
    return alert('Belum ada pemenang di sesi ini untuk diarsipkan.');
  }
  const tgl = new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
  const defaultName = tgl + ' | ' + (latestState.title || 'LELANG');
  const name = prompt('Masukkan nama arsip sesi ini (bisa langsung OK):', defaultName);
  if (name === null) return;
  fetch('/api/arsip/simpan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: name.trim() || defaultName })
  })
  .then(r => r.json())
  .then(d => {
    if (d.ok) alert('Berhasil diarsipkan: ' + d.name + ' (' + d.count + ' lot)');
    else alert('Gagal mengarsipkan: ' + (d.error || 'Error'));
  })
  .catch(() => alert('Gagal terhubung ke server.'));
}

function copyAllWinners(){
  if (!latestState || !latestState.winnerHistory || !latestState.winnerHistory.length) return;
  const lines = ['REKAP PEMENANG LIVE', '---'];
  latestState.winnerHistory.forEach((w, i) => lines.push((i+1) + '. ' + w.title + ' - ' + w.winner + ' : ' + w.amount));
  navigator.clipboard?.writeText(lines.join(String.fromCharCode(10)));
  const b = document.getElementById('btnCopyAll');
  b.textContent = 'Tersalin!';
  setTimeout(() => b.textContent = 'Salin Semua', 1500);
}



const DEFAULT_PRESETS = [
  { ob: 0, nb: 0 },
  { ob: 0, nb: 5 },
  { ob: 10, nb: 5 },
  { ob: 25, nb: 5 }
];
function getQuickPresets() {
  try {
    const saved = JSON.parse(localStorage.getItem('quickPresetsOBNB'));
    if (Array.isArray(saved) && saved.length === 4) return saved;
  } catch (e) {}
  return DEFAULT_PRESETS;
}
function renderQuickPresets() {
  const list = getQuickPresets();
  list.forEach((p, i) => {
    const btn = document.getElementById('qBtn' + i);
    if (btn) btn.textContent = 'OB' + p.ob + ' NB' + p.nb;
    const inOb = document.getElementById('qOb' + i);
    const inNb = document.getElementById('qNb' + i);
    if (inOb) inOb.value = p.ob;
    if (inNb) inNb.value = p.nb;
  });
}
function saveQuickPresets() {
  const next = [0,1,2,3].map(i => ({
    ob: Number(document.getElementById('qOb' + i)?.value) || 0,
    nb: Number(document.getElementById('qNb' + i)?.value) || 0
  }));
  localStorage.setItem('quickPresetsOBNB', JSON.stringify(next));
  renderQuickPresets();
}
function runQuickPreset(idx) {
  const p = getQuickPresets()[idx] || { ob: 0, nb: 0 };
  quickStartOBNB(p.ob, p.nb);
}
setTimeout(renderQuickPresets, 200);

function quickStartOBNB(ob, nb) {
  const obEl = document.getElementById('inOb') || document.querySelector('input[placeholder*="OB"]');
  const nbEl = document.getElementById('inNb') || document.querySelector('input[placeholder*="NB"]');
  if (obEl) obEl.value = ob;
  if (nbEl) nbEl.value = nb;
  socket.emit('quick_obnb_start', { ob: Number(ob), nb: Number(nb) });
}


let undoConfirmTimer = null;
function confirmUndoBid(btn) {
  if (btn.dataset.confirming === '1') {
    // Klik ke-2: Eksekusi Undo Bid
    clearTimeout(undoConfirmTimer);
    btn.dataset.confirming = '0';
    btn.style.background = '#334155';
    btn.textContent = 'Undo Bid Tertinggi';
    socket.emit('undo_bid');
  } else {
    // Klik ke-1: Minta konfirmasi selama 3 detik
    btn.dataset.confirming = '1';
    btn.style.background = '#dc2626';
    btn.textContent = 'Yakin Undo? (Klik lagi)';
    clearTimeout(undoConfirmTimer);
    undoConfirmTimer = setTimeout(() => {
      btn.dataset.confirming = '0';
      btn.style.background = '#334155';
      btn.textContent = 'Undo Bid Tertinggi';
    }, 3000);
  }
}


function toggleChatHeight(btn) {
  const targets = document.querySelectorAll('.ov-chat, #chatBox, #chatLog, .chat-log, .chat-box');
  if (!targets.length) {
    console.log('Kotak chat tidak ditemukan');
    return;
  }
  const isTall = btn.dataset.tall !== '1';
  btn.dataset.tall = isTall ? '1' : '0';

  targets.forEach(box => {
    if (isTall) {
      box.style.setProperty('height', '480px', 'important');
      box.style.setProperty('max-height', '75vh', 'important');
    } else {
      box.style.removeProperty('height');
      box.style.removeProperty('max-height');
    }
    box.scrollTop = box.scrollHeight;
  });

  btn.textContent = isTall ? 'Chat: Panjang (Verifikasi)' : 'Chat: Normal';
  btn.style.background = isTall ? '#0369a1' : '#334155';
}


function syncOverlayWinners(list) {
  const box = document.querySelector('.ov-winners');
  if (!box) return;
  const arr = Array.isArray(list) ? list : [];
  if (arr.length === 0) {
    box.innerHTML = '<div class="ov-win-title">RIWAYAT PEMENANG</div><div style="font-size:10px;opacity:.75;margin-top:4px;text-align:center">Belum ada pemenang</div>';
    return;
  }
  const html = arr.slice(0, 5).map((w, i) => {
    const nama = w.winner || w.name || '-';
    const nominal = w.amount || w.bid || 0;
    return '<div style="font-size:10px;line-height:1.35;margin-top:2px;flex-shrink:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-shadow:0 1px 2px #000">' +
      (i + 1) + '. ' + nama + ' <b style="color:#fde047">' + nominal + '</b></div>';
  }).join('');
  box.innerHTML = '<div class="ov-win-title" style="margin-bottom:3px">RIWAYAT PEMENANG</div><div style="display:block;width:100%;overflow-y:auto">' + html + '</div>';
}

function syncLotInput(){
  const el = document.getElementById('inLotNo');
  if (!el) return;
  const v = el.value.trim();
  if (!v) return;
  socket.emit('update_lot_state', { currentLot: v });
}
function syncSupSelect(){
  const el = document.getElementById('inSupSelect');
  if (el) socket.emit('update_lot_state', { currentSupplier: el.value });
}
function syncAutoLot(){
  const el = document.getElementById('chkAutoLot');
  if (el) socket.emit('update_lot_state', { autoIncrement: el.checked });
}
function addSupplierUI(){
  const el = document.getElementById('inNewSup');
  if (!el || !el.value.trim()) return;
  socket.emit('add_supplier', el.value.trim());
  el.value = '';
}
function delSupplierUI(){
  const sel = document.getElementById('inSupSelect');
  if (!sel || !sel.value) return;
  if (confirm('Hapus suplier "' + sel.value + '" dari daftar?')) {
    socket.emit('remove_supplier', sel.value);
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



function ensureWinnersHeader() {
  if (!document.body.classList.contains('overlay-mode')) return;
  const ovW = document.getElementById('ovWinners');
  if (!ovW) return;
  if (!ovW.innerHTML.trim() || !ovW.textContent.includes('RIWAYAT PEMENANG')) {
    if (!ovW.querySelector('.ov-win-row')) {
      ovW.innerHTML = '<div class="ov-win-hd" style="display:block!important;text-align:center!important;font-size:9px!important;font-weight:900!important;color:#4ade80!important;letter-spacing:.4px!important;margin-bottom:4px!important;text-shadow:0 2px 4px rgba(0,0,0,.95),1px 1px 0 #000,-1px -1px 0 #000!important;">RIWAYAT PEMENANG</div><div class="ov-win-empty" style="text-align:center!important;font-size:9px!important;color:rgba(255,255,255,.85)!important;margin-top:6px!important;text-shadow:0 1px 3px rgba(0,0,0,.9)!important;">Belum ada pemenang</div>';
    } else {
      ovW.insertAdjacentHTML('afterbegin', '<div class="ov-win-hd" style="display:block!important;text-align:center!important;font-size:9px!important;font-weight:900!important;color:#4ade80!important;letter-spacing:.4px!important;margin-bottom:4px!important;text-shadow:0 2px 4px rgba(0,0,0,.95),1px 1px 0 #000,-1px -1px 0 #000!important;">RIWAYAT PEMENANG</div>');
    }
  }
}

setTimeout(ensureWinnersHeader, 300);
socket.on('auction_state', s => {
  setTimeout(ensureWinnersHeader, 50);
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

  if (s.lotState) {
    const lotEl = document.getElementById('inLotNo');
    if (lotEl && document.activeElement !== lotEl) lotEl.value = s.lotState.currentLot || '1';
    const chkEl = document.getElementById('chkAutoLot');
    if (chkEl) chkEl.checked = s.lotState.autoIncrement !== false;
    const supEl = document.getElementById('inSupSelect');
    if (supEl) {
      const listSup = Array.isArray(s.lotState.suppliers) && s.lotState.suppliers.length ? s.lotState.suppliers : ['KM'];
      const curKey = listSup.join('|');
      if (supEl.dataset.keys !== curKey) {
        supEl.innerHTML = listSup.map(x => '<option value="' + x + '">' + x + '</option>').join('');
        supEl.dataset.keys = curKey;
      }
      if (document.activeElement !== supEl) supEl.value = s.lotState.currentSupplier || listSup[0];
    }
  }
  document.getElementById('uTitle').textContent = s.title;
  const nbTxt = s.nb === 0 ? 'NB Bebas' : 'NB' + s.nb;
  document.getElementById('uObNb').innerHTML = 'OB' + s.ob + '<span>' + nbTxt + '</span>';
  document.getElementById('uTime').textContent = s.timeLeft ;
  document.getElementById('uSnpSub').textContent = '' + s.sniperDuration ;
  document.getElementById('uWin').textContent = s.highestBidder;
  var _uAmtEl = document.getElementById('uAmt');
  _uAmtEl.textContent = s.highestBid;
  var _uid = (s.highestBidderId || s.leaderId || '').replace(/^@/, '').trim();
  var _nick = (s.highestBidder || '').trim();
  if (_uid && _nick && _nick !== '-' && _uid.toLowerCase() !== _nick.toLowerCase()) {
    _uAmtEl.dataset.uid = _uid;
  } else {
    _uAmtEl.dataset.uid = '';
  }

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
  document.getElementById('uCount').textContent = list.length + '/10 BID';
  const f = document.getElementById('uRecap');
  f.innerHTML = !list.length
    ? '<div class="empty-row">Belum ada bid masuk</div>'
    : list.map((x,i) => '<div class="row'+(i===0?' top1':'')+'"><b>#'+(i+1)+' '+x.user+'</b><span>'+x.amount+'</span></div>').join('');

  const wList = s.winnerHistory || [];
  if (typeof syncOverlayWinners === 'function') syncOverlayWinners(wList);
  const wf = document.getElementById('uWinners');
  if (wf) {
    wf.innerHTML = !wList.length
      ? '<div class="empty-row">Belum ada pemenang tersimpan</div>'
      : wList.map((w,i) => '<div class="row"><b>'+(wList.length-i)+'. Lot #'+(w.lot||'-')+(w.supplier?' ['+w.supplier+']':'')+' - '+w.winner+'</b><span>'+w.amount+'</span></div>').join('');
  }
});
</script>

<script>
(function() {
  function isOverlayPage() {
    return location.search.includes('overlay=1') || (document.body && document.body.classList.contains('overlay-mode'));
  }
  async function renderOvWinnersDirect() {
    if (!isOverlayPage()) return;
    var box = document.querySelector('.ov-winners');
    if (!box) return;
    try {
      var res = await fetch('/api/winners?t=' + Date.now());
      var arr = await res.json();
      if (!Array.isArray(arr) || arr.length === 0) {
        box.innerHTML = '<div class="ov-win-title">RIWAYAT PEMENANG</div><div style="font-size:10px;opacity:.75;margin-top:4px;text-align:center">Belum ada pemenang</div>';
        return;
      }
      var rows = arr.slice(0, 5).map(function(w) {
        var nama = w.winner || w.name || '-';
        var nominal = w.amount || w.bid || 0;
        return '<div class="ov-win-item" style="text-align:center;margin-top:2px">' +
          nama + ' <b style="color:#fde047">' + nominal + '</b></div>';
      }).join('');
      box.innerHTML = '<div class="ov-win-title">RIWAYAT PEMENANG</div>' + rows;
    } catch (e) {
      console.log('ERR_OV_WIN:', e);
    }
  }
  // polling /api/winners dimatikan (sudah via socket auction_state)
  setTimeout(renderOvWinnersDirect, 200);
})();
</script>


<script>
(function() {
  function isOv() {
    return location.search.includes('overlay=1') || (document.body && document.body.classList.contains('overlay-mode'));
  }
  function syncCenterLastBid() {
    if (!isOv()) return;
    var mid = document.querySelector('.main-grid');
    if (!mid) return;
    var el = document.getElementById('ovCenterLastBid');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ovCenterLastBid';
      mid.appendChild(el);
    }
    // Ambil teks dari elemen Last Bid lama (.last-bid / .top-bid / .bid-box) atau baris #1 di .recap-box
    var src = document.querySelector('.last-bid, .top-bid, .bid-box, .box-bid');
    if (src && src.textContent.trim()) {
      var txt = src.textContent.trim().replace(/^\s*-\s*/, '');
      if (txt === '0' || txt === '-') {
        el.innerHTML = 'Belum ada bid';
      } else {
        var m = txt.match(/^(.*?)\s+(\d+)$/);
        el.innerHTML = m ? (m[1] + ' <b>' + m[2] + '</b>') : txt;
      }
    } else {
      var firstRow = document.querySelector('.recap-box .recap-item');
      el.innerHTML = firstRow ? firstRow.textContent.replace(/^#\d+\s*/, '') : '';
    }
  }
  /* disabled duplicate syncCenterLastBid */
  /* disabled duplicate syncCenterLastBid */
})();
</script>


<script>
(function() {
  function isOv() {
    return location.search.includes('overlay=1') || (document.body && document.body.classList.contains('overlay-mode'));
  }
  function syncExactLastBid() {
    if (!isOv()) return;
    var tBox = document.getElementById('tBox') || document.querySelector('.main-grid');
    if (!tBox) return;
    var el = document.getElementById('ovCenterLastBid');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ovCenterLastBid';
      tBox.appendChild(el);
    }
    var uWin = document.getElementById('uWin');
    var uAmt = document.getElementById('uAmt');
    var nama = uWin ? uWin.textContent.trim() : '-';
    var amt = uAmt ? uAmt.textContent.trim() : '0';
    var uidTag = (uAmt && uAmt.dataset && uAmt.dataset.uid) ? ' <span style="font-size:0.6em;opacity:0.75;font-weight:500">@' + uAmt.dataset.uid + '</span>' : '';
    amt = amt + uidTag;
    var nextHtml = (!nama || nama === '-')
      ? '<span style="opacity:.7;font-weight:500">- 0</span>'
      : (nama + ' <b>' + amt + '</b>');
    if (el.innerHTML !== nextHtml) el.innerHTML = nextHtml;
  }
  setInterval(syncExactLastBid, 300);
  setTimeout(syncExactLastBid, 100);
})();
</script>


<script>
(function() {
  function applyChatTall(isTall) {
    var chatEl = document.querySelector('.ov-chat') || document.getElementById('ovChat');
    var btn = document.getElementById('btnChatSize');
    if (isTall) {
      document.body.classList.add('chat-tall');
      if (chatEl) chatEl.style.setProperty('height', '480px', 'important');
      if (btn) btn.textContent = 'Chat: Panjang';
    } else {
      document.body.classList.remove('chat-tall');
      if (chatEl) chatEl.style.removeProperty('height');
      if (btn) btn.textContent = 'Chat: Normal';
    }
  }

  if (typeof socket !== 'undefined' && socket && socket.on) {
    socket.on('chatSize', function(isTall) {
      applyChatTall(isTall);
    });
  }

  document.addEventListener('click', function(e) {
    var btn = e.target && e.target.closest('#btnChatSize');
    if (!btn) return;
    setTimeout(function() {
      var isTall = btn.textContent.toLowerCase().includes('panjang') || document.body.classList.contains('chat-tall');
      if (typeof socket !== 'undefined' && socket && socket.emit) {
        socket.emit('setChatSize', isTall);
      }
    }, 50);
  });
})();
</script>


<style>
body.overlay-mode.chat-tall .ov-chat,
body.overlay-mode.chat-tall #ovChat,
body.chat-tall .ov-chat,
body.chat-tall #ovChat{
  height:480px!important;
  max-height:480px!important;
  min-height:480px!important;
}
/* chat-half-bottom-right */
body.overlay-mode [class*="ov-chat"]:not([class*="item"]):not([class*="row"]):not([class*="line"]):not([class*="msg"]),
body.overlay-mode .chat-list,
body.overlay-mode .ov-feed,
body.overlay-mode #chatLog,
body.overlay-mode #chatBox {
  display: flex !important;
  flex-direction: column !important;
  justify-content: flex-end !important;
  align-items: flex-end !important;
  gap: 3px !important;
  width: 48% !important;
  max-width: 48% !important;
  max-height: 28vh !important;
  overflow: hidden !important;
  position: fixed !important;
  right: 8px !important;
  left: auto !important;
  bottom: 15px !important;
  text-align: right !important;
}

/* Reset posisi SEMUA elemen baris di dalam kotak chat agar tidak menumpuk */
body.overlay-mode [class*="ov-chat"] *,
body.overlay-mode .chat-list *,
body.overlay-mode .ov-feed *,
body.overlay-mode #chatLog *,
body.overlay-mode #chatBox * {
  position: static !important;
  float: none !important;
  transform: none !important;
}

body.overlay-mode [class*="ov-chat"] > div,
body.overlay-mode .chat-list > div,
body.overlay-mode .ov-feed > div,
body.overlay-mode #chatLog > div,
body.overlay-mode #chatBox > div {
  display: block !important;
  width: 100% !important;
  line-height: 1.35 !important;
  white-space: normal !important;
  word-break: break-word !important;
  text-align: right !important;
}

/* Pastikan tiap baris bidder turun ke bawah & tidak saling menumpuk */
body.overlay-mode [class*="ov-chat"] > div,
body.overlay-mode [class*="chat-list"] > div,
body.overlay-mode [class*="ov-feed"] > div,
body.overlay-mode #chatLog > div,
body.overlay-mode #chatBox > div {
  position: static !important;
  display: block !important;
  width: 100% !important;
  line-height: 1.35 !important;
  white-space: normal !important;
  word-break: break-word !important;
  text-align: right !important;
}
/* perbesar-bid-tertinggi */
body.overlay-mode #ovCenterLastBid {
  font-size: 16px !important; /* ubah ke 18px jika masih kurang besar */
  height: auto !important;
  line-height: 1.25 !important;
  font-weight: 900 !important;
  color: #fde047 !important;
  text-shadow:
    0 0 8px rgba(250, 204, 21, 0.8),
    1.5px 1.5px 0 #000,
    -1.5px -1.5px 0 #000,
    1.5px -1.5px 0 #000,
    -1.5px 1.5px 0 #000 !important;
}
/* === OPTIMASI KETAJAMAN TEKS OVERLAY 720x1280 === */
body.overlay-mode {
  -webkit-font-smoothing: antialiased !important;
  -moz-osx-font-smoothing: grayscale !important;
  text-rendering: geometricPrecision !important;
}
body.overlay-mode .ov-winners,
body.overlay-mode .main-grid,
body.overlay-mode .recap-box {
  background: rgba(0, 0, 0, 0.72) !important;
  border-width: 1.5px !important;
}
body.overlay-mode .ov-win-title,
body.overlay-mode .recap-hd,
body.overlay-mode .main-grid .title-sm {
  font-size: 12.5px !important;
  font-weight: 800 !important;
  letter-spacing: 0.6px !important;
  text-shadow: 0 1px 2px rgba(0,0,0,0.9) !important;
}
body.overlay-mode .ov-win-item,
body.overlay-mode .recap-box .row,
body.overlay-mode .ov-winners > div:not(.ov-win-title) {
  font-size: 12.5px !important;
  font-weight: 700 !important;
  line-height: 1.35 !important;
  letter-spacing: 0.3px !important;
  text-shadow: 0 1px 2px rgba(0,0,0,0.9) !important;
}
body.overlay-mode .main-grid .obnb-txt {
  font-size: 14px !important;
  font-weight: 900 !important;
  letter-spacing: 0.4px !important;
  text-shadow: 0 1px 2px rgba(0,0,0,0.9) !important;
}
body.overlay-mode .badge-row {
  font-size: 12px !important;
  font-weight: 800 !important;
  letter-spacing: 0.3px !important;
  text-shadow: 0 1px 2px rgba(0,0,0,0.9) !important;
}
body.overlay-mode #ovChat,
body.overlay-mode .ov-chat {
  font-size: 12.5px !important;
  line-height: 1.35 !important;
  letter-spacing: 0.2px !important;
  text-shadow: 0 1px 2px rgba(0,0,0,0.9) !important;
}
/* === BOOST KETAJAMAN KOTAK ATAS (RIWAYAT, TIMER, REKAP) 720x1280 === */
body.overlay-mode .ov-winners,
body.overlay-mode .main-grid,
body.overlay-mode .recap-box {
  background: rgba(0, 0, 0, 0.85) !important;
  border-width: 2px !important;
}
body.overlay-mode .ov-win-title,
body.overlay-mode .recap-hd,
body.overlay-mode .main-grid .title-sm {
  font-size: 14px !important;
  font-weight: 900 !important;
  letter-spacing: 0.7px !important;
}
body.overlay-mode .ov-win-item,
body.overlay-mode .recap-box .row,
body.overlay-mode .ov-winners > div:not(.ov-win-title) {
  font-size: 14px !important;
  font-weight: 800 !important;
  line-height: 1.4 !important;
  letter-spacing: 0.4px !important;
}
body.overlay-mode .main-grid .obnb-txt {
  font-size: 16px !important;
  font-weight: 900 !important;
  letter-spacing: 0.5px !important;
}
body.overlay-mode .badge-row {
  font-size: 13.5px !important;
  font-weight: 900 !important;
  letter-spacing: 0.4px !important;
}
body.overlay-mode .timer-val,
body.overlay-mode #ovTimer {
  font-weight: 900 !important;
  text-shadow: 0 2px 4px rgba(0, 0, 0, 0.95) !important;
}
/* === RAPIKAN JARAK JUDUL LELANG BRUTAL & OBNB === */
body.overlay-mode .main-grid .title-sm {
  line-height: 1.35 !important;
  margin-bottom: 4px !important;
  display: block !important;
}
body.overlay-mode .main-grid .obnb-txt {
  line-height: 1.35 !important;
  margin-top: 2px !important;
  margin-bottom: 4px !important;
  display: block !important;
}
/* === FIX TERPOTONG & RAPIKAN KOTAK TIMER 720x1280 === */
body.overlay-mode .main-grid {
  overflow: visible !important;
  height: auto !important;
  min-height: 0 !important;
  padding-top: 6px !important;
  padding-bottom: 6px !important;
}
body.overlay-mode .main-grid .title-sm {
  font-size: 12px !important;
  line-height: 1.15 !important;
  margin: 0 !important;
  padding: 0 !important;
}
body.overlay-mode .main-grid .obnb-txt {
  font-size: 13.5px !important;
  line-height: 1.15 !important;
  margin: 2px 0 !important;
  padding: 0 !important;
}
body.overlay-mode .badge-row {
  font-size: 12px !important;
  line-height: 1.15 !important;
  margin: 2px 0 0 0 !important;
}
/* === FINAL FIX KOTAK TIMER: TIDAK TERPOTONG & BADGE MASUK KOTAK === */
body.overlay-mode .main-grid {
  display: flex !important;
  flex-direction: column !important;
  align-items: center !important;
  justify-content: center !important;
  height: auto !important;
  min-height: 118px !important;
  padding: 8px 10px !important;
  box-sizing: border-box !important;
  overflow: visible !important;
  gap: 2px !important;
}
body.overlay-mode .main-grid .title-sm {
  font-size: 12px !important;
  line-height: 1.2 !important;
  margin: 0 !important;
  padding: 0 !important;
  display: block !important;
}
body.overlay-mode .main-grid .obnb-txt {
  font-size: 13.5px !important;
  line-height: 1.2 !important;
  margin: 0 !important;
  padding: 0 !important;
  display: block !important;
}
body.overlay-mode .main-grid .timer-val,
body.overlay-mode .main-grid #ovTimer {
  line-height: 1.05 !important;
  margin: 0 !important;
}
body.overlay-mode .badge-row {
  position: static !important;
  margin: 4px 0 0 0 !important;
  padding: 0 !important;
  font-size: 11.5px !important;
  line-height: 1.2 !important;
}
/* === RAPIKAN POSISI & TAMPILAN SIAP/JEDA & NO BID NO SNIPER === */
body.overlay-mode .main-grid {
  padding-bottom: 22px !important;
}
body.overlay-mode .badge-row {
  position: relative !important;
  top: -20px !important;
  margin: 0 auto !important;
  display: flex !important;
  justify-content: center !important;
  align-items: center !important;
  gap: 8px !important;
  font-size: 11.5px !important;
  font-weight: 900 !important;
  letter-spacing: 0.4px !important;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.95) !important;
  z-index: 10 !important;
}
/* === FINAL FIX KOTAK TIMER: TEKS ATAS UTUH & BADGE DI TENGAH BAWAH === */
body.overlay-mode .main-grid {
  position: relative !important;
  display: flex !important;
  flex-direction: column !important;
  align-items: center !important;
  justify-content: flex-start !important;
  height: auto !important;
  min-height: 122px !important;
  padding: 10px 8px 26px 8px !important;
  box-sizing: border-box !important;
  overflow: visible !important;
  gap: 2px !important;
}
body.overlay-mode .main-grid .title-sm {
  font-size: 12px !important;
  line-height: 1.2 !important;
  margin: 0 !important;
  padding: 0 !important;
}
body.overlay-mode .main-grid .obnb-txt {
  font-size: 13.5px !important;
  line-height: 1.2 !important;
  margin: 0 !important;
  padding: 0 !important;
}
body.overlay-mode .badge-row {
  position: relative !important;
  top: -24px !important;
  left: 0 !important;
  right: 0 !important;
  width: 100% !important;
  margin: 0 auto !important;
  display: flex !important;
  justify-content: center !important;
  align-items: center !important;
  gap: 8px !important;
  font-size: 11px !important;
  font-weight: 900 !important;
  letter-spacing: 0.3px !important;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.95) !important;
  z-index: 10 !important;
}
/* === SEMBUNYIKAN BADGE SIAP/JEDA & NO BID NO SNIPER + RAPIKAN KOTAK TIMER === */
body.overlay-mode .badge-row {
  display: none !important;
}
body.overlay-mode .main-grid {
  padding: 12px 8px !important;
  justify-content: center !important;
  align-items: center !important;
  min-height: 112px !important;
  height: auto !important;
  overflow: visible !important;
}
body.overlay-mode .main-grid .title-sm {
  font-size: 12.5px !important;
  line-height: 1.25 !important;
  margin: 0 !important;
}
body.overlay-mode .main-grid .obnb-txt {
  font-size: 13.5px !important;
  line-height: 1.25 !important;
  margin: 2px 0 !important;
}
/* === FIX TOTAL: JUDUL LELANG BRUTAL & OB/NB TIDAK TERPOTONG === */
body.overlay-mode .main-grid {
  display: flex !important;
  flex-direction: column !important;
  justify-content: flex-start !important;
  align-items: center !important;
  height: auto !important;
  min-height: 132px !important;
  padding: 12px 8px 10px 8px !important;
  box-sizing: border-box !important;
  overflow: visible !important;
  gap: 2px !important;
}
body.overlay-mode .main-grid .title-sm {
  font-size: 12px !important;
  line-height: 1.25 !important;
  margin: 0 !important;
  padding: 0 !important;
  display: block !important;
}
body.overlay-mode .main-grid .obnb-txt {
  font-size: 13px !important;
  line-height: 1.25 !important;
  margin: 0 !important;
  padding: 0 !important;
  display: block !important;
}
body.overlay-mode .main-grid .timer-val,
body.overlay-mode .main-grid #ovTimer {
  font-size: 38px !important;
  line-height: 1.05 !important;
  margin: 2px 0 !important;
}
/* === TEMA ADU BERAT: RIWAYAT, TIMER, REKAP BID & CHAT OVERLAY === */
body.overlay-mode .ov-winners,
body.overlay-mode .main-grid,
body.overlay-mode .recap-box {
  background: linear-gradient(180deg, rgba(6, 28, 38, 0.76) 0%, rgba(4, 16, 24, 0.72) 100%) !important;
  border: 1.5px solid rgba(72, 239, 200, 0.55) !important;
  border-radius: 12px !important;
  box-shadow: 0 0 10px rgba(72, 239, 200, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.08) !important;
  backdrop-filter: blur(2px) !important;
}
body.overlay-mode .ov-win-title,
body.overlay-mode .recap-hd {
  color: #fde047 !important;
  font-size: 12px !important;
  font-weight: 800 !important;
  letter-spacing: 0.5px !important;
  border-bottom: 1px solid rgba(72, 239, 200, 0.3) !important;
  padding-bottom: 3px !important;
  margin-bottom: 4px !important;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9) !important;
}
body.overlay-mode .ov-win-item,
body.overlay-mode .recap-box .row,
body.overlay-mode .ov-winners > div:not(.ov-win-title) {
  color: #f8fafc !important;
  font-size: 12px !important;
  font-weight: 700 !important;
  line-height: 1.35 !important;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.95) !important;
}
body.overlay-mode .main-grid .title-sm {
  color: #5eead4 !important;
  font-size: 12px !important;
  font-weight: 800 !important;
  letter-spacing: 0.6px !important;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9) !important;
}
body.overlay-mode .main-grid .obnb-txt {
  color: #fde047 !important;
  font-size: 13px !important;
  font-weight: 900 !important;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.95) !important;
}
body.overlay-mode .main-grid .timer-val,
body.overlay-mode .main-grid #ovTimer {
  color: #ffffff !important;
  text-shadow: 0 0 10px rgba(94, 234, 212, 0.4), 0 2px 4px rgba(0, 0, 0, 0.95) !important;
}
body.overlay-mode #ovChat,
body.overlay-mode .ov-chat {
  background: rgba(5, 22, 32, 0.42) !important;
  border: 1px solid rgba(72, 239, 200, 0.35) !important;
  border-radius: 10px !important;
  padding: 6px 8px !important;
  box-shadow: 0 0 8px rgba(72, 239, 200, 0.12) !important;
  backdrop-filter: blur(1.5px) !important;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.95) !important;
}
/* === HAPUS GERIGI TEKS OVERLAY (ANTI-ALIASING MULUS UNTUK 720x1280) === */
body.overlay-mode,
body.overlay-mode * {
  font-family: "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif !important;
  text-rendering: optimizeLegibility !important;
  -webkit-font-smoothing: subpixel-antialiased !important;
  -moz-osx-font-smoothing: auto !important;
}
body.overlay-mode .ov-winners,
body.overlay-mode .main-grid,
body.overlay-mode .recap-box,
body.overlay-mode #ovChat,
body.overlay-mode .ov-chat {
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}
body.overlay-mode .ov-win-title,
body.overlay-mode .recap-hd,
body.overlay-mode .main-grid .title-sm {
  font-weight: 700 !important;
  text-shadow: none !important;
  letter-spacing: 0.3px !important;
}
body.overlay-mode .ov-win-item,
body.overlay-mode .recap-box .row,
body.overlay-mode .ov-winners > div:not(.ov-win-title),
body.overlay-mode #ovChat,
body.overlay-mode .ov-chat {
  font-weight: 600 !important;
  text-shadow: 0 1px 1px rgba(0, 0, 0, 0.75) !important;
  letter-spacing: 0.2px !important;
}
body.overlay-mode .main-grid .obnb-txt {
  font-weight: 800 !important;
  text-shadow: none !important;
}
/* === TEMA SOLID PREMIUM & INTERAKTIF (RIWAYAT, TIMER, REKAP) === */
body.overlay-mode .ov-winners,
body.overlay-mode .main-grid,
body.overlay-mode .recap-box {
  background: linear-gradient(180deg, #0d1b2a 0%, #070f1a 100%) !important;
  opacity: 1 !important;
  border: 2px solid #2dd4bf !important;
  border-radius: 12px !important;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.14) !important;
  transition: border-color 0.25s ease, box-shadow 0.25s ease !important;
}

/* Header Solid Kontras Tinggi */
body.overlay-mode .ov-win-title,
body.overlay-mode .recap-hd {
  background: #132a3e !important;
  color: #fde047 !important;
  font-size: 12px !important;
  font-weight: 800 !important;
  letter-spacing: 0.6px !important;
  padding: 5px 8px !important;
  margin: -6px -6px 6px -6px !important;
  border-radius: 10px 10px 0 0 !important;
  border-bottom: 1.5px solid rgba(45, 212, 191, 0.5) !important;
  text-shadow: none !important;
}

/* Teks Isi Tajam di Atas Latar Solid */
body.overlay-mode .ov-win-item,
body.overlay-mode .recap-box .row,
body.overlay-mode .ov-winners > div:not(.ov-win-title) {
  color: #f8fafc !important;
  font-size: 12px !important;
  font-weight: 700 !important;
  line-height: 1.4 !important;
  text-shadow: none !important;
  padding: 2px 4px !important;
  border-radius: 4px !important;
}

/* Aksen Baris Interaktif / Zebra Halus */
body.overlay-mode .recap-box .row:nth-child(even) {
  background: rgba(255, 255, 255, 0.04) !important;
}

/* Kotak Timer Tengah: Judul, OB/NB & Angka Menonjol */
body.overlay-mode .main-grid {
  border-color: #38bdf8 !important;
  box-shadow: 0 0 16px rgba(56, 189, 248, 0.25), 0 6px 18px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.16) !important;
}
body.overlay-mode .main-grid .title-sm {
  color: #5eead4 !important;
  font-size: 12px !important;
  font-weight: 800 !important;
  letter-spacing: 0.7px !important;
  text-shadow: none !important;
}
body.overlay-mode .main-grid .obnb-txt {
  color: #fde047 !important;
  font-size: 13px !important;
  font-weight: 900 !important;
  letter-spacing: 0.4px !important;
  text-shadow: none !important;
}
body.overlay-mode .main-grid .timer-val,
body.overlay-mode .main-grid #ovTimer {
  color: #ffffff !important;
  text-shadow: 0 2px 0 rgba(0, 0, 0, 0.8) !important;
  transition: transform 0.15s ease, color 0.15s ease !important;
}

/* Kotak Chat Kanan Bawah: Tetap Transparan & Serasi */
body.overlay-mode #ovChat,
body.overlay-mode .ov-chat {
  background: rgba(9, 18, 29, 0.55) !important;
  border: 1.5px solid rgba(45, 212, 191, 0.55) !important;
  border-radius: 10px !important;
  padding: 6px 8px !important;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35) !important;
}
/* === HAPUS BACKGROUND JUDUL & BERSIHKAN RENDER TEKS 720x1280 === */
body.overlay-mode,
body.overlay-mode * {
  -webkit-font-smoothing: antialiased !important;
  -moz-osx-font-smoothing: grayscale !important;
  text-rendering: auto !important;
}
body.overlay-mode .ov-win-title,
body.overlay-mode .recap-hd {
  background: transparent !important;
  margin: 0 0 4px 0 !important;
  padding: 0 0 4px 0 !important;
  border-radius: 0 !important;
  border-bottom: 1px solid rgba(45, 212, 191, 0.35) !important;
  box-shadow: none !important;
  text-shadow: none !important;
  font-weight: 700 !important;
}
body.overlay-mode .ov-win-item,
body.overlay-mode .recap-box .row,
body.overlay-mode .ov-winners > div:not(.ov-win-title) {
  background: transparent !important;
  box-shadow: none !important;
  text-shadow: none !important;
  font-weight: 600 !important;
}
body.overlay-mode .ov-winners,
body.overlay-mode .main-grid,
body.overlay-mode .recap-box {
  box-shadow: none !important;
}
body.overlay-mode #ovChat,
body.overlay-mode .ov-chat {
  background: rgba(9, 18, 29, 0.45) !important;
  border: 1px solid rgba(45, 212, 191, 0.35) !important;
  box-shadow: none !important;
  text-shadow: none !important;
}
</style>
<script>
(function() {
  var _lastChatTall = null;
  var _ignorePollUntil = 0;

  function applyChatTallUI(isTall) {
    var chatEl = document.querySelector('.ov-chat') || document.getElementById('ovChat');
    var btn = document.getElementById('btnChatSize');
    if (isTall) {
      document.body.classList.add('chat-tall');
      if (chatEl) {
        chatEl.style.setProperty('height', '480px', 'important');
        chatEl.style.setProperty('max-height', '480px', 'important');
      }
      if (btn) btn.textContent = 'Chat: Panjang (Klik untuk Kecilkan)';
    } else {
      document.body.classList.remove('chat-tall');
      if (chatEl) {
        chatEl.style.removeProperty('height');
        chatEl.style.removeProperty('max-height');
      }
      if (btn) btn.textContent = 'Chat: Normal (Klik untuk Perpanjang)';
    }
    _lastChatTall = isTall;
  }

  // polling /api/chat-size dimatikan (sudah sinkron via socket chatSize)

  document.addEventListener('click', function(e) {
    var btn = e.target && e.target.closest('#btnChatSize');
    if (!btn) return;
    e.preventDefault();
    e.stopImmediatePropagation();

    var nextTall = !_lastChatTall;
    _ignorePollUntil = Date.now() + 1500;
    applyChatTallUI(nextTall);

    fetch('/api/chat-size', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tall: nextTall })
    }).catch(function() {});
  }, true);
})();
</script>


<script>
(function() {
  function markBidSahChat(data) {
    var box = document.getElementById('ovChat');
    if (!box || !data) return;
    var items = box.querySelectorAll('.ov-chat-item');
    var valStr = String(data.val || '');
    var uid = String(data.uniqueId || '').toLowerCase();
    for (var i = items.length - 1; i >= Math.max(0, items.length - 10); i--) {
      var el = items[i];
      var txt = (el.textContent || '').toLowerCase();
      if (valStr && txt.indexOf(valStr) !== -1 && (el.dataset.uid === uid || txt.indexOf(uid) !== -1 || i === items.length - 1)) {
        el.classList.add('bid-sah');
        break;
      }
    }
  }

  function attachBidSahListener() {
    if (typeof socket !== 'undefined' && socket && socket.on) {
      socket.on('bid_sah_chat', function(d) {
        setTimeout(function() { markBidSahChat(d); }, 80);
      });
      return true;
    }
    return false;
  }

  if (!attachBidSahListener()) {
    var _try = setInterval(function() {
      if (attachBidSahListener()) clearInterval(_try);
    }, 500);
  }
})();
</script>

</script>
<script>
/* sfx-lelang-mp3 */
(function() {
  const sfxStart  = new Audio('/start.mp3');
  const sfxSniper = new Audio('/snip.mp3');
  const sfxClose  = new Audio('/close.mp3');

  // Atur volume (0.1 sampai 1.0)
  sfxStart.volume  = 0.85;
  sfxSniper.volume = 0.80;
  sfxClose.volume  = 0.95;

  function playSound(audio) {
    try {
      audio.currentTime = 0; // ulang dari awal jika masih berbunyi
      audio.play().catch(function() {});
    } catch (e) {}
  }

  function attachAudio() {
    if (typeof socket === 'undefined' || !socket || !socket.on) return false;
    socket.on('chat_marker', function(m) {
      if (!m || !m.kind) return;
      if (m.kind === 'start')  playSound(sfxStart);
      if (m.kind === 'sniper') playSound(sfxSniper);
      if (m.kind === 'close')  playSound(sfxClose);
    });
    return true;
  }

  // Buka kunci autoplay browser saat klik pertama di layar
  document.addEventListener('click', function() {
    [sfxStart, sfxSniper, sfxClose].forEach(a => {
      a.play().then(() => { a.pause(); a.currentTime = 0; }).catch(() => {});
    });
  }, { once: true });

  if (!attachAudio()) {
    const _t = setInterval(() => { if (attachAudio()) clearInterval(_t); }, 500);
  }
})();
</script>
<script>
// === PRELOAD & UNLOCK AUDIO UNTUK iOS / PRISM LIVE STUDIO ===
(function() {
  window.__sfx = {
    start: new Audio('/start.mp3'),
    snip: new Audio('/snip.mp3'),
    close: new Audio('/close.mp3')
  };
  Object.values(window.__sfx).forEach(function(a) {
    a.preload = 'auto';
    a.load();
  });

  var audioUnlocked = false;
  function unlockAudio() {
    if (audioUnlocked) return;
    audioUnlocked = true;
    Object.values(window.__sfx).forEach(function(a) {
      a.muted = true;
      a.play().then(function() {
        a.pause();
        a.currentTime = 0;
        a.muted = false;
      }).catch(function() {});
    });
  }
  window.addEventListener('touchstart', unlockAudio, { once: true });
  window.addEventListener('click', unlockAudio, { once: true });

  window.playSfxSafe = function(name) {
    var a = window.__sfx[name];
    if (!a) return;
    try {
      a.pause();
      a.currentTime = 0;
      a.play().catch(function(err) { console.log('Audio blocked:', name, err); });
    } catch (e) {}
  };
})();
</script>
<script>
// === TOMBOL ON/OFF BOT WHATSAPP (HANYA DI PANEL ADMIN) ===
(function() {
  if (location.search.includes('overlay=1')) return;
  var btn = document.createElement('button');
  btn.id = 'waToggleBtn';
  btn.style.cssText = 'position:fixed;bottom:14px;right:14px;z-index:9999;padding:8px 14px;border:none;border-radius:8px;font-weight:700;font-size:13px;cursor:pointer;color:#fff;box-shadow:0 4px 12px rgba(0,0,0,0.4);';
  function updateUI(active) {
    btn.textContent = active ? 'Bot WA: ON' : 'Bot WA: OFF';
    btn.style.background = active ? '#10b981' : '#ef4444';
  }
  fetch('/api/wa/status').then(function(r){ return r.json(); }).then(function(d){ updateUI(d.active); }).catch(function(){});
  btn.onclick = function() {
    fetch('/api/wa/toggle', { method: 'POST' }).then(function(r){ return r.json(); }).then(function(d){ updateUI(d.active); }).catch(function(){});
  };
  document.addEventListener('DOMContentLoaded', function() { document.body.appendChild(btn); });
})();
</script>
<script>
// === TOMBOL EXPORT CSV & HAPUS REKAP (HANYA DI PANEL ADMIN) ===
(function() {
  if (location.search.includes('overlay=1')) return;
  document.addEventListener('DOMContentLoaded', function() {
    var wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;bottom:14px;left:14px;z-index:9999;display:flex;gap:8px;';

    var btnCsv = document.createElement('button');
    btnCsv.textContent = 'Export CSV';
    btnCsv.style.cssText = 'padding:8px 12px;border:none;border-radius:8px;font-weight:700;font-size:12px;cursor:pointer;color:#fff;background:#0ea5e9;box-shadow:0 4px 12px rgba(0,0,0,0.4);';
    btnCsv.onclick = function() {
      window.location.href = '/api/rekap/export';
    };

    var btnDel = document.createElement('button');
    btnDel.textContent = 'Hapus Rekap';
    btnDel.style.cssText = 'padding:8px 12px;border:none;border-radius:8px;font-weight:700;font-size:12px;cursor:pointer;color:#fff;background:#b91c1c;box-shadow:0 4px 12px rgba(0,0,0,0.4);';
    btnDel.onclick = function() {
      var jawab = prompt('PERINGATAN: Semua data pemenang di rekap.json akan dikosongkan! Ketik HAPUS (huruf besar) untuk konfirmasi:');
      if (jawab !== 'HAPUS') {
        alert('Dibatalkan. Data pemenang tetap aman.');
        return;
      }
      fetch('/api/rekap/clear', { method: 'POST' })
        .then(function(r) { return r.json(); })
        .then(function(d) {
          if (d.ok) alert('Berhasil! Data rekap pemenang sudah dikosongkan.');
          else alert('Gagal menghapus: ' + (d.error || 'Error'));
        })
        .catch(function() { alert('Gagal terhubung ke server.'); });
    };

    wrap.appendChild(btnCsv);
    wrap.appendChild(btnDel);
    document.body.appendChild(wrap);
  });
})();
</script>

<style>
#winnerPopup {
  display: none;
  position: fixed;
  top: 50%; left: 50%;
  transform: translate(-50%, -50%) scale(0.85);
  z-index: 99999;
  min-width: 340px;
  max-width: 90vw;
  padding: 24px 32px;
  border-radius: 18px;
  background: linear-gradient(145deg, rgba(15,23,42,0.96), rgba(30,41,59,0.96));
  border: 2px solid #facc15;
  box-shadow: 0 0 40px rgba(250,204,21,0.45);
  color: #fff;
  text-align: center;
  font-family: system-ui, -apple-system, sans-serif;
  opacity: 0;
  transition: opacity 0.25s ease, transform 0.25s ease;
  pointer-events: none;
}
body.overlay-mode #winnerPopup.show {
  display: block;
  opacity: 1;
  transform: translate(-50%, -50%) scale(1);
}
#winnerPopup .wp-badge {
  display: inline-block;
  background: #facc15;
  color: #0f172a;
  font-weight: 900;
  font-size: 13px;
  letter-spacing: 1px;
  padding: 4px 14px;
  border-radius: 999px;
  margin-bottom: 10px;
}
#winnerPopup .wp-name {
  font-size: 28px;
  font-weight: 900;
  color: #fef08a;
  line-height: 1.2;
}
#winnerPopup .wp-user {
  font-size: 14px;
  color: #94a3b8;
  margin-top: 2px;
}
#winnerPopup .wp-bid {
  font-size: 38px;
  font-weight: 900;
  color: #4ade80;
  margin-top: 10px;
}
</style>
<div id="winnerPopup">
  <div class="wp-badge">SOLD! PEMENANG</div>
  <div class="wp-name" id="wpName">-</div>
  <div class="wp-user" id="wpUser"></div>
  <div class="wp-bid" id="wpBid">0</div>
</div>
<script>
(function(){
  if (typeof socket === 'undefined') return;
  let wpTimer = null;
  socket.on('winner_popup', function(d) {
    const el = document.getElementById('winnerPopup');
    if (!el || !d) return;
    document.getElementById('wpName').textContent = d.winner || '-';
    document.getElementById('wpUser').textContent = d.username ? ('@' + d.username.replace(/^@/, '')) : '';
    document.getElementById('wpBid').textContent = d.bid || 0;
    el.style.display = 'block';
    requestAnimationFrame(() => el.classList.add('show'));
    if (wpTimer) clearTimeout(wpTimer);
    wpTimer = setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => { el.style.display = 'none'; }, 280);
    }, 5500);
  });
})();
</script>
</body>
</html>`);
});

const PORT = process.env.SERVER_PORT || process.env.PORT || 3000;

// === API & HALAMAN LAPORAN SUPPLIER ===
app.get('/laporan', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'laporan.html'));
});

app.get('/api/arsip', (req, res) => {
  res.json(loadArchives());
});

app.post('/api/arsip/simpan', (req, res) => {
  if (!Array.isArray(winnerHistory) || winnerHistory.length === 0) {
    return res.status(400).json({ ok: false, error: 'Tidak ada data pemenang untuk diarsipkan.' });
  }
  const now = new Date();
  const labelWaktu = now.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) + ' ' +
    now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  const namaSesi = (req.body && req.body.name) ? String(req.body.name).trim() : (labelWaktu + ' | ' + (auction.title || 'LELANG'));
  const list = loadArchives();
  const entry = {
    id: 'sesi-' + Date.now(),
    name: namaSesi,
    createdAt: now.toISOString(),
    count: winnerHistory.length,
    items: JSON.parse(JSON.stringify(winnerHistory))
  };
  list.unshift(entry);
  saveArchives(list);
  winnerHistory = [];
  saveWinners();
  broadcastState();
  res.json({ ok: true, id: entry.id, name: entry.name, count: entry.count });
});

app.post('/api/arsip/pulihkan', (req, res) => {
  const id = req.body && req.body.id;
  if (!id) return res.status(400).json({ ok: false, error: 'ID arsip tidak valid.' });
  const list = loadArchives();
  const found = list.find(x => x.id === id);
  if (!found) return res.status(404).json({ ok: false, error: 'Arsip tidak ditemukan.' });
  winnerHistory = JSON.parse(JSON.stringify(found.items || []));
  saveWinners();
  broadcastState();
  res.json({ ok: true, name: found.name, count: winnerHistory.length });
});

app.post('/api/arsip/hapus', (req, res) => {
  const id = req.body && req.body.id;
  if (!id) return res.status(400).json({ ok: false, error: 'ID arsip tidak valid.' });
  const list = loadArchives().filter(x => x.id !== id);
  saveArchives(list);
  res.json({ ok: true });
});

app.get('/api/rekap', (req, res) => {
  const fileRekap = WINNERS_FILE;
  if (!fs.existsSync(fileRekap)) return res.json([]);
  try {
    res.json(JSON.parse(fs.readFileSync(fileRekap, 'utf8')));
  } catch (e) {
    res.json([]);
  }
});

app.post('/api/rekap/update', (req, res) => {
  const { index, status } = req.body || {};
  const fileRekap = WINNERS_FILE;
  if (!fs.existsSync(fileRekap)) return res.status(404).json({ ok: false });
  try {
    const data = JSON.parse(fs.readFileSync(fileRekap, 'utf8'));
    if (data[index]) {
      data[index].status = status;
      const tmp = fileRekap + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
      fs.renameSync(tmp, fileRekap);
      return res.json({ ok: true });
    }
    res.status(400).json({ ok: false });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('SERVER LELANG AKTIF: http://localhost:' + PORT);
});















// Jalankan Bot WhatsApp bersamaan dengan server lelang
try {
  const { startWaBot } = require('./wa-bot');
  startWaBot();
} catch (err) {
  console.error('Bot WA gagal dijalankan:', err.message);
}

// === ROUTE API ON/OFF BOT WHATSAPP ===
try {
  const waMod = require('./wa-bot');
  app.get('/api/wa/status', (req, res) => res.json({ active: waMod.getWaStatus() }));
  app.post('/api/wa/toggle', (req, res) => res.json({ active: waMod.setWaStatus(!waMod.getWaStatus()) }));
} catch (err) {
  console.error('Gagal pasang route WA:', err.message);
}

// === ROUTE API REKAP AMAN (EXPORT CSV & HAPUS DENGAN KONFIRMASI) ===
try {
  const rekapStore = require('./rekap-store');
  app.get('/api/rekap/list', (req, res) => {
    res.json({ ok: true, count: rekapStore.loadRekap().length, data: rekapStore.loadRekap() });
  });
  app.get('/api/rekap/export', (req, res) => {
    const rawRekap = rekapStore.loadRekap(); const data = (Array.isArray(rawRekap) && rawRekap.length) ? rawRekap : (typeof winnerHistory !== 'undefined' ? winnerHistory : []);
    const csv = rekapStore.toCsv(data);
    const tgl = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="rekap-lelang-' + tgl + '.csv"');
    res.send(csv);
  });
  app.post('/api/rekap/clear', (req, res) => {
    rekapStore.clearRekap();
    winnerHistory = [];
    saveWinners();
    broadcastState();
    res.json({ ok: true, count: 0 });
  });
} catch (err) {
  console.error('Gagal pasang route rekap:', err.message);
}

