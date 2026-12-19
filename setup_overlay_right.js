const fs = require('fs');
let c = fs.readFileSync('app.js', 'utf8');

// 1. Pastikan wadah 20 chat ada di HTML
if (!c.includes('id="ovChat"')) {
  c = c.replace(
    '<div class="panel admin-only">',
    '<div id="ovChat" class="ov-chat"></div>\n  <div class="panel admin-only">'
  );
}

// 2. Pastikan penyimpanan 20 chat ada di server & JS browser
if (!c.includes('let recentChats = [];')) {
  c = c.replace('let timerInterval = null;', 'let timerInterval = null;\nlet recentChats = [];');
}
if (!c.includes('recentChats.push(')) {
  c = c.replace(
    "io.emit('last_chat', { user: nickname || uniqueId, text: cleaned });",
    `const chatObj = { user: nickname || uniqueId, text: cleaned };
  recentChats.push(chatObj);
  if (recentChats.length > 20) recentChats.shift();
  io.emit('last_chat', chatObj);`
  );
  c = c.replace(
    "io.on('connection', (socket) => {\n  broadcastState();",
    "io.on('connection', (socket) => {\n  broadcastState();\n  socket.emit('chat_history', recentChats);"
  );
}
if (!c.includes('function addOvChat(')) {
  const chatJs = `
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
  while (box.children.length > 20) box.removeChild(box.firstChild);
  box.scrollTop = box.scrollHeight;
}
socket.on('chat_history', list => {
  const box = document.getElementById('ovChat');
  if (box) box.innerHTML = '';
  (list || []).forEach(c => addOvChat(c.user, c.text));
});
`;
  c = c.replace(
    "socket.on('last_chat', c => { document.getElementById('lastChat').textContent = 'Chat: ' + c.user + ' -> ' + c.text; });",
    chatJs + "\nsocket.on('last_chat', c => { document.getElementById('lastChat').textContent = 'Chat: ' + c.user + ' -> ' + c.text; addOvChat(c.user, c.text); });"
  );
}

// 3. CSS Khusus Mode Overlay Kanan-Bawah 100% Transparan + Teks Tajam
const rightOverlayCss = `
.ov-chat{display:none}
body.overlay-mode{background:transparent!important;padding:0!important;margin:0!important;overflow:hidden}
body.overlay-mode .wrap{
  position:fixed;top:10px;right:8px;bottom:10px;width:195px;max-width:48vw;
  margin:0!important;display:flex;flex-direction:column;justify-content:flex-start;gap:6px;
  text-align:right;
  text-shadow:0 2px 4px rgba(0,0,0,.95),0 0 6px rgba(0,0,0,.95),1px 1px 0 #000,-1px -1px 0 #000,1px -1px 0 #000,-1px 1px 0 #000;
}
body.overlay-mode .card{
  background:transparent!important;border:none!important;box-shadow:none!important;
  backdrop-filter:none!important;padding:0!important;margin:0!important;
}
body.overlay-mode .main-grid{display:flex!important;flex-direction:column-reverse!important;gap:6px!important;margin-bottom:4px!important}
body.overlay-mode .left-col{display:flex!important;flex-direction:column!important;gap:4px!important;align-items:flex-end!important}

/* 1. TIMER DI ATAS */
body.overlay-mode .timer{background:transparent!important;border:none!important;box-shadow:none!important;padding:0!important;align-items:flex-end!important;text-align:right!important}
body.overlay-mode .timer.sniper{animation:none!important;color:#ff4d4d!important}
body.overlay-mode .timer.sniper .t-val{color:#ff4d4d!important}
body.overlay-mode .t-lbl{font-size:10px;letter-spacing:1px;color:#fde047!important}
body.overlay-mode .t-val{font-size:44px!important;font-weight:900;line-height:.95;color:#fff!important}
body.overlay-mode .t-sub{font-size:10px;color:#e2e8f0!important}

/* 2. OB NB & JUDUL */
body.overlay-mode .box-obnb{background:transparent!important;border:none!important;padding:0!important;flex-direction:column!important;align-items:flex-end!important;gap:1px}
body.overlay-mode .title-sm{font-size:11px;color:#fbbf24!important;max-width:190px;text-align:right}
body.overlay-mode .obnb-txt{font-size:17px!important;font-weight:900;color:#fff!important}
body.overlay-mode .obnb-txt span{color:#fde047!important}

/* 3. LAST BID / BID TERTINGGI */
body.overlay-mode .box-status{background:transparent!important;border:none!important;padding:0!important;align-items:flex-end!important;gap:2px}
body.overlay-mode .badge-row{justify-content:flex-end!important}
body.overlay-mode .badge,body.overlay-mode .snp-pill{background:transparent!important;border:none!important;padding:0 2px!important;font-size:9px!important;font-weight:900}
body.overlay-mode .badge{color:#fbbf24!important}
body.overlay-mode .badge.locked{color:#ff4d4d!important}
body.overlay-mode .snp-pill{color:#fca5a5!important}
body.overlay-mode .snp-pill.free{color:#6ee7b7!important}
body.overlay-mode .bid-row{flex-direction:column!important;align-items:flex-end!important;gap:0!important}
body.overlay-mode .l-lbl{font-size:9px;color:#cbd5e1!important}
body.overlay-mode .l-name{font-size:13px!important;color:#fff!important;max-width:190px;text-align:right}
body.overlay-mode .l-amt{font-size:32px!important;color:#fde047!important;line-height:1!important}

/* 4. REKAP BID RINGKAS */
body.overlay-mode .recap-box{background:transparent!important;border:none!important;border-top:1px solid rgba(255,255,255,.35)!important;border-radius:0!important;padding:4px 0 0 0!important}
body.overlay-mode .recap-hd{font-size:9px;margin-bottom:2px;color:#fbbf24!important}
body.overlay-mode .feed{display:flex!important;flex-direction:column!important;gap:2px!important;max-height:110px!important;overflow-y:auto;scrollbar-width:none}
body.overlay-mode .feed::-webkit-scrollbar{display:none}
body.overlay-mode .row,body.overlay-mode .row.top1{background:transparent!important;border:none!important;padding:0!important;font-size:11px!important;justify-content:flex-end!important;gap:6px}
body.overlay-mode .row.top1{font-size:12px!important;color:#fde047!important}
body.overlay-mode .empty-row{text-align:right!important;color:#e2e8f0!important;font-size:10px!important}

/* 5. 20 CHAT TERBARU (DI BAWAH, AUTO-SCROLL) */
body.overlay-mode .ov-chat{
  display:flex!important;flex:1;min-height:80px;overflow-y:auto;
  flex-direction:column;justify-content:flex-end;align-items:flex-end;gap:3px;
  border-top:1px solid rgba(255,255,255,.35);padding-top:4px;scrollbar-width:none;
}
body.overlay-mode .ov-chat::-webkit-scrollbar{display:none}
body.overlay-mode .ov-chat-item{
  font-size:11px;line-height:1.2;color:#fff;background:transparent!important;
  padding:0!important;text-align:right;max-width:100%;word-break:break-word;
}
body.overlay-mode .ov-chat-item b{color:#fde047;margin-left:4px}
body.overlay-mode .exit-btn{bottom:4px;left:6px;right:auto;opacity:.2}
`;

c = c.replace('</style>', rightOverlayCss + '\n</style>');

fs.writeFileSync('app.js', c);
console.log('BERHASIL: Overlay kanan-bawah transparan sudah dipasang!');
