const fs = require("fs");
let c = fs.readFileSync("app.js", "utf8");
const a = c.indexOf("tiktokConn = new TikTokLiveConnection");
const b = c.indexOf("tiktokConn.on('disconnected'");
const rep = `tiktokConn = new TikTokLiveConnection(cleanUser, { enableExtendedGiftInfo: false });
      tiktokConn.on("chat", (d) => {
        const u = d?.user || d?.userInfo || d?.sender || {};
        const uid = u?.uniqueId || u?.displayId || u?.nickname || d?.uniqueId || "user";
        const nick = u?.nickname || u?.nickName || uid;
        let txt = d?.comment ?? d?.content ?? d?.text ?? d?.message ?? "";
        if (!txt && d) {
          for (const k of Object.keys(d)) {
            if (typeof d[k] === "string" && d[k].length > 0 && d[k].length < 200 && !k.toLowerCase().includes("id")) { txt = d[k]; break; }
          }
        }
        if (String(txt).trim()) processComment(uid, nick, String(txt));
      });
      `;
c = c.slice(0, a) + rep + c.slice(b);
fs.writeFileSync("app.js", c);
console.log("FIX SUKSES");
