const fs = require("fs");
let c = fs.readFileSync("app.js", "utf8");

// 1. Cek dan perbaiki update_config di server
if (!/auction\.sniperMode\s*=/.test(c)) {
  c = c.replace(
    /socket\.on\(['"]update_config['"],\s*\(cfg\)\s*=>\s*\{/,
    `socket.on('update_config', (cfg) => {\n    auction.sniperMode = (cfg.sniperMode === 'free') ? 'free' : 'nobid';`
  );
}

// 2. Pastikan properti default sniperMode ada di auction
if (!/sniperMode\s*:/.test(c)) {
  c = c.replace(/sniperDuration\s*:\s*\d+,/, (m) => m + "\n  sniperMode: 'nobid',");
}

// 3. Pastikan fungsi saveCfg() di browser selalu mengirim sniperMode
if (!c.includes("inSnpMode').value")) {
  c = c.replace(
    /function saveCfg\(\)\s*\{[\s\S]*?\}/,
    `function saveCfg(){
      const smEl = document.getElementById('inSnpMode');
      socket.emit('update_config', {
        title: document.getElementById('inTitle').value,
        ob: document.getElementById('inOb').value,
        nb: document.getElementById('inNb').value,
        mainDuration: document.getElementById('inMain').value,
        sniperDuration: document.getElementById('inSnp').value,
        sniperMode: smEl ? smEl.value : 'nobid'
      });
    }`
  );
}

// 4. Pastikan auction_state di browser SELALU memperbarui teks & warna uSnpMode
if (!c.includes("FREE SNIPER")) {
  c = c.replace(
    /document\.getElementById\(['"]uSnp['"]\)\.textContent\s*=[^;]+;/,
    (m) => m + `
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

fs.writeFileSync("app.js", c);
console.log("HASIL CEK:");
console.log("- Server sniperMode:", /auction\.sniperMode\s*=/.test(c));
console.log("- Browser kirim inSnpMode:", c.includes("inSnpMode"));
console.log("- Browser update FREE SNIPER:", c.includes("FREE SNIPER"));
