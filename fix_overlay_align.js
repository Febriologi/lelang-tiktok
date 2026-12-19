const fs = require('fs');
let c = fs.readFileSync('app.js', 'utf8');

const patchCss = `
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
`;

c = c.replace('</style>', patchCss + '\n</style>');
fs.writeFileSync('app.js', c);
console.log('BERHASIL: Badge pindah ke area Timer & chat jadi rata kiri!');
