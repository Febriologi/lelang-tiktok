const fs = require("fs");
let c = fs.readFileSync("app.js", "utf8");

// 1. Default awal: total waktu = mainDuration (30) + sniperDuration (10) = 40
c = c.replace("timeLeft: 30,", "timeLeft: 40,");

// 2. Saat Simpan Aturan, mulai, atau reset -> gunakan total (mainDuration + sniperDuration)
c = c.replace(
  "if (!auction.running) { auction.timeLeft = auction.mainDuration; auction.sniperActive = false; }",
  "if (!auction.running) { auction.timeLeft = auction.mainDuration + auction.sniperDuration; auction.sniperActive = false; }"
);
c = c.replace(
  "if (auction.timeLeft <= 0) auction.timeLeft = auction.mainDuration;",
  "if (auction.timeLeft <= 0) auction.timeLeft = auction.mainDuration + auction.sniperDuration;"
);
c = c.replace(
  "auction.timeLeft = auction.mainDuration;",
  "auction.timeLeft = auction.mainDuration + auction.sniperDuration;"
);

fs.writeFileSync("app.js", c);
console.log("LOGIKA TOTAL WAKTU (UTAMA + SNIPER) BERHASIL");
