const fs = require("fs");
let c = fs.readFileSync("app.js", "utf8");

// 1. Reset default timeLeft ke mainDuration saja (30), bukan 40
c = c.replace(/timeLeft:\s*\d+,/, "timeLeft: 30,");
c = c.replaceAll("auction.mainDuration + auction.sniperDuration", "auction.mainDuration");

// 2. Ganti fungsi startTimer agar fase utama berjalan 30s -> 0s dulu, baru pindah ke sniperDuration (10s)
const newStartTimer = `function startTimer() {
  if (timerInterval) clearInterval(timerInterval);
  auction.running = true;
  timerInterval = setInterval(() => {
    if (!auction.running) return;
    if (auction.timeLeft > 0) {
      auction.timeLeft -= 1;
      if (auction.timeLeft === 0 && !auction.sniperActive) {
        if (auction.highestBid > 0 && auction.sniperDuration > 0) {
          auction.sniperActive = true;
          auction.timeLeft = auction.sniperDuration;
        } else {
          auction.running = false;
          clearInterval(timerInterval);
        }
      } else if (auction.timeLeft === 0 && auction.sniperActive) {
        auction.running = false;
        clearInterval(timerInterval);
      }
      broadcastState();
    } else {
      auction.running = false;
      clearInterval(timerInterval);
      broadcastState();
    }
  }, 1000);
}`;
c = c.replace(/function startTimer\(\) \{[\s\S]*?\n\}\n/, newStartTimer + "\n");

// 3. Sniper hanya aktif saat sudah pindah ke fase sniperActive (bukan detik ke-10 fase utama)
c = c.replace(
  "const inSniperZone = auction.sniperActive || (auction.timeLeft <= auction.sniperDuration);",
  "const inSniperZone = auction.sniperActive;"
);
c = c.replace(
  "if (auction.timeLeft <= auction.sniperDuration) {\n    auction.timeLeft = auction.sniperDuration;\n    auction.sniperActive = true;\n  }",
  "if (auction.sniperActive) {\n    auction.timeLeft = auction.sniperDuration;\n  }"
);
c = c.replace(
  "auction.sniperActive = auction.timeLeft <= auction.sniperDuration;",
  "if (auction.timeLeft <= 0) { auction.timeLeft = auction.mainDuration; auction.sniperActive = false; }"
);

fs.writeFileSync("app.js", c);
console.log("FASE UTAMA -> SNIPER BERURUTAN OK");
