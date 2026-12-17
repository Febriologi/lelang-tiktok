const fs = require("fs");
let c = fs.readFileSync("app.js", "utf8");

const startIdx = c.indexOf("function startTimer()");
const endIdx = c.indexOf("function isValidBidAmount");

if (startIdx === -1 || endIdx === -1) {
  console.error("Blok timer tidak ditemukan!");
  process.exit(1);
}

const cleanStartTimer = `function startTimer() {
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
        } else {
          auction.running = false;
          clearInterval(timerInterval);
          console.log('[FASE] Lelang Selesai');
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

`;

c = c.slice(0, startIdx) + cleanStartTimer + c.slice(endIdx);

// Pastikan bid sah saat fase sniper me-reset timer ke sniperDuration
c = c.replace(
  /if \(auction\.timeLeft <= auction\.sniperDuration\) \{[\s\S]*?\}/,
  "if (auction.sniperActive) { auction.timeLeft = auction.sniperDuration; }"
);

// Pastikan inSniperZone mengikuti status sniperActive
c = c.replace(
  "const inSniperZone = auction.sniperActive || (auction.timeLeft <= auction.sniperDuration);",
  "const inSniperZone = auction.sniperActive;"
);

// Pastikan saat klik Mulai ulang dari 0s, kembali ke fase utama
c = c.replace(
  /socket\.on\('start_auction', \(\) => \{[\s\S]*?\}\);/,
  `socket.on('start_auction', () => {
    if (auction.timeLeft <= 0) {
      auction.timeLeft = auction.mainDuration;
      auction.sniperActive = false;
    }
    startTimer();
    broadcastState();
  });`
);

fs.writeFileSync("app.js", c);
console.log("TIMER UTAMA -> SNIPER BERHASIL DIPERBAIKI");
