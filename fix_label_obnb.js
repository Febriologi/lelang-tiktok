const fs = require("fs");
let c = fs.readFileSync("app.js", "utf8");

// 1. Ganti HTML kotak aturan agar lebih ringkas (OB & NB tanpa label panjang)
c = c.replace(
  '<div class="r-box"><span>OPEN BID</span><strong id="uOb">0</strong></div>\n         <div class="r-box"><span>KELIPATAN</span><strong id="uNb">Kelipatan 5</strong></div>',
  '<div class="r-box" style="display:flex;align-items:center;justify-content:center;gap:6px;grid-column:span 2"><strong id="uOb" style="font-size:13px">OB0</strong><strong id="uNb" style="font-size:13px;color:#fde047">NB5</strong></div>'
);

// Fallback jika spasi/indentasi berbeda
if (!c.includes('grid-column:span 2"><strong id="uOb"')) {
  c = c.replace(
    /<div class="r-box"><span>OPEN BID<\/span><strong id="uOb">[^<]*<\/strong><\/div>\s*<div class="r-box"><span>KELIPATAN<\/span><strong id="uNb">[^<]*<\/strong><\/div>/,
    '<div class="r-box" style="display:flex;align-items:center;justify-content:center;gap:6px;grid-column:span 2"><strong id="uOb" style="font-size:13px">OB0</strong><strong id="uNb" style="font-size:13px;color:#fde047">NB5</strong></div>'
  );
}

// 2. Ubah format teks dinamis di JavaScript browser
c = c.replace(
  "document.getElementById('uOb').textContent = s.ob;",
  "document.getElementById('uOb').textContent = 'OB' + s.ob;"
);
c = c.replace(
  "document.getElementById('uNb').textContent = s.nb === 0 ? 'Bebas' : 'Kel. ' + s.nb;",
  "document.getElementById('uNb').textContent = s.nb === 0 ? 'NB Bebas' : 'NB' + s.nb;"
);

fs.writeFileSync("app.js", c);
console.log("TAMPILAN OB/NB BERHASIL DIUBAH");
