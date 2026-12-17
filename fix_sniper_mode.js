const fs = require("fs");
let c = fs.readFileSync("app.js", "utf8");

// 1. Pastikan properti sniperMode ada di objek auction
if (!c.includes("sniperMode:")) {
  c = c.replace(/sniperDuration:\s*\d+,/, (m) => m + "\n  sniperMode: 'nobid',");
}

// 2. Pastikan update_config di server selalu menyimpan sniperMode
if (!c.includes("auction.sniperMode =")) {
  c = c.replace(
    /auction\.sniperDuration\s*=\s*[^;]+;/,
    (m) => m + "\n    auction.sniperMode = (cfg.sniperMode === 'free') ? 'free' : 'nobid';"
  );
}

// 3. Pastikan filter bid di Zona Sniper mengecek sniperMode
c = c.replace(
  /if\s*\(inSniperZone\s*&&\s*!auction\.allowedUsers\[userKey\]\)\s*\{/,
  "if (inSniperZone && auction.sniperMode !== 'free' && !auction.allowedUsers[userKey]) {"
);

// 4. Pastikan fungsi saveCfg() di browser mengirim sniperMode
if (!c.includes("sniperMode: document.getElementById('inSnpMode')")) {
  c = c.replace(
    /sniperDuration:\s*document\.getElementById\('inSnp'\)\.value/,
    "sniperDuration: document.getElementById('inSnp').value,\n       sniperMode: document.getElementById('inSnpMode').value"
  );
}

// 5. Pastikan saat auction_state diterima, teks & warna uSnpMode langsung berubah
if (!c.includes("uSnpMode').textContent")) {
  c = c.replace(
    /document\.getElementById\('uSnp'\)\.textContent\s*=\s*s\.sniperDuration\s*\+\s*' dtk';/,
    `document.getElementById('uSnp').textContent = s.sniperDuration + ' dtk';
  const _sm = document.getElementById('uSnpMode');
  if (_sm) {
    if (s.sniperMode === 'free') {
      _sm.textContent = 'FREE SNIPER';
      _sm.style.background = 'rgba(16,185,129,.22)';
      _sm.style.color = '#6ee7b7';
      _sm.style.borderColor = 'rgba(16,185,129,.45)';
    } else {
      _sm.textContent = 'NO BID NO SNIPER';
      _sm.style.background = 'rgba(239,68,68,.18)';
      _sm.style.color = '#fca5a5';
      _sm.style.borderColor = 'rgba(239,68,68,.35)';
    }
  }`
  );
}

// 6. Sinkronisasi nilai dropdown saat halaman pertama kali dibuka
if (!c.includes("inSnpMode').value =")) {
  c = c.replace(
    /document\.getElementById\('inSnp'\)\.value\s*=\s*s\.sniperDuration;/,
    "document.getElementById('inSnp').value = s.sniperDuration;\n       const _sel = document.getElementById('inSnpMode'); if (_sel) _sel.value = s.sniperMode || 'nobid';"
  );
}

fs.writeFileSync("app.js", c);
console.log("SINKRONISASI MODE SNIPER OK");
