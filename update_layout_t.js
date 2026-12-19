const fs = require('fs');
let c = fs.readFileSync('app.js', 'utf8');

// 1. Tambah logika ketik "ob"/"OB" tanpa angka -> bid sesuai nominal auction.ob
if (!c.includes("cleaned.toLowerCase() === 'ob'")) {
  c = c.replace(
    "const cleanBid = cleaned.replace(/^(ob|nb|bid|gas|masuk)\\s*[:=-]?\\s*/i, '');",
    `let val = NaN;
  if (/^ob$/i.test(cleaned)) {
    if (auction.ob > 0) val = auction.ob;
    else return;
  } else {
    const cleanBid = cleaned.replace(/^(ob|nb|bid|gas|masuk)\\s*[:=-]?\\s*/i, '');
    const match = cleanBid.match(/^(\\d+(?:[.,]\\d{3})*|\\d+(?:[.,]\\d+)?)\\s*(k|rb|ribu)?$/i);
    if (!match) return;
    let rawNum = match[1];
    if (/^\\d{1,3}(\\.\\d{3})+$/.test(rawNum)) rawNum = rawNum.replace(/\\./g, '');
    else rawNum = rawNum.replace(',', '.');
    val = parseFloat(rawNum);
  }`
  );
  // Hapus blok parse lama yang duplikat jika ada
  c = c.replace(
    /\s*const match = cleanBid\.match[\s\S]*?const val = parseFloat\(rawNum\);/,
    ''
  );
}

// 2. Pastikan recentChats mendukung tipe event garis (start, sniper, close)
if (!c.includes('let recentChats = [];')) {
  c = c.replace('let timerInterval = null;', 'let timerInterval = null;\nlet recentChats = [];');
}
if (!c.includes('function pushChatMarker(')) {
  c = c.replace(
    'function broadcastState() {',
    `function pushChatMarker(kind, label) {
  const item = { isMarker: true, kind, text: label };
  recentChats.push(item);
  if (recentChats.length > 25) recentChats.shift();
  io.emit('chat_marker', item);
}
function broadcastState() {`
  );
}

// 3. Picu garis hijau (start), kuning (sniper), dan merah (close)
if (!c.includes("pushChatMarker('start'")) {
  c = c.replace(
    "startTimer();\n    broadcastState();",
    "pushChatMarker('start', 'OB NB MULAI');\n    startTimer();\n    broadcastState();"
  );
}
if (!c.includes("pushChatMarker('sniper'")) {
  c = c.replace(
    "console.log('[FASE] Masuk Zona Sniper: ' + auction.sniperDuration + 's');",
    "console.log('[FASE] Masuk Zona Sniper: ' + auction.sniperDuration + 's');\n          pushChatMarker('sniper', 'SNIPER TIME');"
  );
}
if (!c.includes("pushChatMarker('close'")) {
  c = c.replace(
    "console.log('[FASE] Lelang Selesai');",
    "console.log('[FASE] Lelang Selesai');\n          pushChatMarker('close', 'CLOSE');"
  );
}

// 4. CSS Layout T (1 Kiri Atas, 2 Kanan Atas, 3 Kanan Bawah) + Garis Status Chat
const tLayoutCss = `
/* RESET & OVERLAY MODE T-LAYOUT */
body.overlay-mode{background:transparent!important;padding:0!important;margin:0!important;overflow:hidden}
body.overlay-mode .wrap{
  position:fixed!important;top:8px!important;left:8px!important;right:8px!important;bottom:10px!important;
  width:auto!important;max-width:none!important;margin:0!important;
  display:grid!important;
  grid-template-columns:1fr 195px!important;
  grid-template-rows:auto 1fr!important;
  gap:6px!important;
  text-shadow:0 2px 4px rgba(0,0,0,.95),0 0 6px rgba(0,0,0,.95),1px 1px 0 #000,-1px -1px 0 #000,1px -1px 0 #000,-1px 1px 0 #000;
}
body.overlay-mode .card{
  display:contents!important;
}
/* AREA 1: KIRI ATAS (Judul/OBNB -> Timer -> Status Sniper) */
body.overlay-mode .main-grid{
  grid-column:1 / 2!important;grid-row:1 / 2!important;
  display:flex!important;flex-direction:column!important;gap:4px!important;
  margin:0!important;align-items:flex-start!important;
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
  padding:0!important;align-items:flex-start!important;text-align:left!important;
}
body.overlay-mode .timer.sniper .t-val{color:#ff4d4d!important}
body.overlay-mode .t-lbl{font-size:9px!important;letter-spacing:1px!important;color:#fde047!important}
body.overlay-mode .t-val{font-size:40px!important;font-weight:900!important;line-height:.95!important;color:#fff!important}
body.overlay-mode .t-sub{font-size:9px!important;color:#e2e8f0!important}

/* STATUS SNIPER DI BAWAH TIMER (AREA 1 BAWAH) */
body.overlay-mode .badge-row{
  order:3!important;display:flex!important;flex-direction:column!important;align-items:flex-start!important;gap:1px!important;margin-top:2px!important;
}
body.overlay-mode .badge,body.overlay-mode .snp-pill{
  background:transparent!important;border:none!important;padding:0!important;font-size:9px!important;font-weight:900!important;
}
body.overlay-mode .badge{color:#fbbf24!important}
body.overlay-mode .badge.locked{color:#ff4d4d!important}
body.overlay-mode .snp-pill{color:#fca5a5!important}
body.overlay-mode .snp-pill.free{color:#6ee7b7!important}

/* AREA 2: KANAN ATAS (Rekap Peringkat Bid + Last Bidder di bawahnya) */
body.overlay-mode .recap-box{
  grid-column:2 / 3!important;grid-row:1 / 2!important;
  background:transparent!important;border:none!important;
  border-left:1px solid rgba(255,255,255,.35)!important;
  border-radius:0!important;padding:0 0 0 8px!important;
  display:flex!important;flex-direction:column!important;justify-content:flex-start!important;
  max-height:130px!important;
}
body.overlay-mode .recap-hd{font-size:9px!important;margin-bottom:2px!important;color:#fbbf24!important}
body.overlay-mode .feed{
  display:flex!important;flex-direction:column!important;gap:2px!important;
  max-height:75px!important;overflow-y:auto!important;scrollbar-width:none;
}
body.overlay-mode .feed::-webkit-scrollbar{display:none}
body.overlay-mode .row,body.overlay-mode .row.top1{
  background:transparent!important;border:none!important;padding:0!important;
  font-size:10px!important;justify-content:space-between!important;gap:4px!important;
}
body.overlay-mode .row.top1{font-size:11px!important;color:#fde047!important}
body.overlay-mode .empty-row{text-align:right!important;color:#e2e8f0!important;font-size:10px!important}

/* LAST BIDDER DIPINDAHKAN KE BAWAH REKAP (AREA 2 BAWAH) */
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

/* AREA 3: KANAN BAWAH (Monitoring 20 Chat + Garis Status) */
body.overlay-mode .ov-chat{
  grid-column:2 / 3!important;grid-row:2 / 3!important;
  display:flex!important;flex-direction:column!important;justify-content:flex-end!important;align-items:flex-end!important;
  overflow-y:auto!important;gap:3px!important;
  border-left:1px solid rgba(255,255,255,.35)!important;
  border-top:1px solid rgba(255,255,255,.35)!important;
  padding:6px 0 4px 8px!important;margin-top:26px!important;scrollbar-width:none;
}
body.overlay-mode .ov-chat::-webkit-scrollbar{display:none}
body.overlay-mode .ov-chat-item{
  font-size:11px!important;line-height:1.2!important;color:#fff!important;
  background:transparent!important;padding:0!important;text-align:right!important;max-width:100%!important;word-break:break-word;
}
body.overlay-mode .ov-chat-item b{color:#fde047!important;margin-left:4px!important}

/* GARIS MELINTANG STATUS DI KOLOM CHAT */
.ov-marker{
  width:100%;display:flex;align-items:center;gap:5px;margin:3px 0;
  font-size:9px;font-weight:900;letter-spacing:.8px;text-transform:uppercase;
}
.ov-marker::before,.ov-marker::after{content:'';flex:1;height:2px;border-radius:2px}
.ov-marker.start{color:#4ade80}
.ov-marker.start::before,.ov-marker.start::after{background:#22c55e;box-shadow:0 0 6px #22c55e}
.ov-marker.sniper{color:#facc15}
.ov-marker.sniper::before,.ov-marker.sniper::after{background:#eab308;box-shadow:0 0 6px #eab308}
.ov-marker.close{color:#f87171}
.ov-marker.close::before,.ov-marker.close::after{background:#ef4444;box-shadow:0 0 6px #ef4444}
`;
c = c.replace('</style>', tLayoutCss + '\n</style>');

// 5. Render marker garis hijau/kuning/merah di kolom chat JS
if (!c.includes('function addOvMarker(')) {
  const markerJs = `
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
`;
  c = c.replace(
    "socket.on('chat_history', list => {",
    markerJs + "\nsocket.on('chat_history', list => {"
  );
  c = c.replace(
    "(list || []).forEach(c => addOvChat(c.user, c.text));",
    "(list || []).forEach(c => c.isMarker ? addOvMarker(c.kind, c.text) : addOvChat(c.user, c.text));"
  );
}

fs.writeFileSync('app.js', c);
console.log('BERHASIL: Layout T (1-2-3), garis chat status, dan logika OB sudah diterapkan!');
