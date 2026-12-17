const fs = require("fs");
let c = fs.readFileSync("app.js", "utf8");

// 1. Tambah properti sniperMode di objek auction (default: 'nobid')
if (!c.includes("sniperMode:")) {
  c = c.replace(
    "sniperDuration: 10,",
    "sniperDuration: 10,\n  sniperMode: 'nobid',"
  );
}

// 2. Ubah validasi Zona Sniper agar mengikuti sniperMode
c = c.replace(
  "if (inSniperZone && !auction.allowedUsers[userKey]) {",
  "if (inSniperZone && auction.sniperMode === 'nobid' && !auction.allowedUsers[userKey]) {"
);

// 3. Simpan sniperMode saat tombol Simpan Aturan ditekan
if (!c.includes("auction.sniperMode =")) {
  c = c.replace(
    "auction.sniperDuration = !isNaN(pSnp) && pSnp >= 2 ? pSnp : 10;",
    "auction.sniperDuration = !isNaN(pSnp) && pSnp >= 2 ? pSnp : 10;\n    auction.sniperMode = cfg.sniperMode === 'free' ? 'free' : 'nobid';"
  );
}

// 4. Tambahkan tampilan teks tepat di bawah kotak OB NB & SNIPER
if (!c.includes('id="uSnpMode"')) {
  c = c.replace(
    '<div class="recap-box">',
    '<div id="uSnpMode" style="text-align:center;font-size:10px;font-weight:800;letter-spacing:.6px;padding:3px 6px;border-radius:6px;margin-bottom:7px;background:rgba(239,68,68,.18);color:#fca5a5;border:1px solid rgba(239,68,68,.35)">NO BID NO SNIPER</div>\n       <div class="recap-box">'
  );
}

// 5. Tambahkan dropdown Mode Sniper di panel Aturan Lelang
if (!c.includes('id="inSnpMode"')) {
  c = c.replace(
    '<div class="full"><button id="btnSave"',
    '<div class="full"><label>Mode Sniper</label><select id="inSnpMode" style="width:100%;background:#090b10;border:1px solid rgba(255,255,255,.15);border-radius:8px;padding:7px 9px;color:#fff;font-size:13px"><option value="nobid">No Bid No Sniper (Khusus Rekap)</option><option value="free">Free Sniper (Semua Boleh Bid)</option></select></div>\n         <div class="full"><button id="btnSave"'
  );
}

// 6. Kirim sniperMode di fungsi saveCfg()
if (!c.includes("sniperMode: document.getElementById('inSnpMode')")) {
  c = c.replace(
    "sniperDuration: document.getElementById('inSnp').value",
    "sniperDuration: document.getElementById('inSnp').value,\n       sniperMode: document.getElementById('inSnpMode').value"
  );
}

// 7. Sinkronisasi dropdown & tampilan label di auction_state
if (!c.includes("document.getElementById('inSnpMode').value = s.sniperMode")) {
  c = c.replace(
    "document.getElementById('inSnp').value = s.sniperDuration;",
    "document.getElementById('inSnp').value = s.sniperDuration;\n       document.getElementById('inSnpMode').value = s.sniperMode || 'nobid';"
  );
}

if (!c.includes("const sm = document.getElementById('uSnpMode')")) {
  c = c.replace(
    "document.getElementById('uSnp').textContent = s.sniperDuration + ' dtk';",
    `document.getElementById('uSnp').textContent = s.sniperDuration + ' dtk';
  const sm = document.getElementById('uSnpMode');
  if (s.sniperMode === 'free') {
    sm.textContent = 'FREE SNIPER';
    sm.style.background = 'rgba(16,185,129,.18)';
    sm.style.color = '#6ee7b7';
    sm.style.borderColor = 'rgba(16,185,129,.35)';
  } else {
    sm.textContent = 'NO BID NO SNIPER';
    sm.style.background = 'rgba(239,68,68,.18)';
    sm.style.color = '#fca5a5';
    sm.style.borderColor = 'rgba(239,68,68,.35)';
  }`
  );
}

// 8. Sesuaikan badge saat Zona Sniper aktif
c = c.replace(
  "b.textContent = 'SNIPER (KHUSUS REKAP)';",
  "b.textContent = s.sniperMode === 'free' ? 'SNIPER (BEBAS)' : 'SNIPER (KHUSUS REKAP)';"
);

fs.writeFileSync("app.js", c);
console.log("MODE SNIPER BERHASIL DITAMBAHKAN");
