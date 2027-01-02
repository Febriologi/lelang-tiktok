const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, downloadMediaMessage } = require('@whiskeysockets/baileys');
const pino = require('pino');
const fs = require('fs');
const path = require('path');
const { ekstrakAlamat: ekstrakAlamatAi, ekstrakAlamatDariGambar } = require('./aiAlamat');

const NOMOR_BOT = '6289612345975';
const RAJAONGKIR_KEY = process.env.RAJAONGKIR_API_KEY || '';
let cachedOriginId = null;

// State per nomor: { stage: 'IDLE' | 'MENUNGGU_DATA' | 'SELESAI', username: '', lastPromptAt: 0, lastRemindAt: 0 }
const userState = new Map();
const draftAlamat = new Map(); // { teks: string, updatedAt: number }

// Cooldown 1 hari (24 jam)
const COOLDOWN_MS = 24 * 60 * 60 * 1000;
// Jeda minimal antar pengingat alamat / rekap ulang (5 menit)
const REMIND_GAP_MS = 5 * 60 * 1000;

let isBotActive = true;

function getWaStatus() {
  return isBotActive;
}

function setWaStatus(status) {
  isBotActive = Boolean(status);
  console.log('Status Bot WA diubah menjadi:', isBotActive ? 'ON' : 'OFF');
  return isBotActive;
}

function normalisasiNama(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/@/g, '')
    .replace(/[\s._-]+/g, '')
    .trim();
}

// === FUZZY MATCH NAMA TIKTOK (contoh: "andii" -> "andiii") ===
function hitungJarakTeks(a, b) {
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function getDaftarPemenangTerbaru() {
  const kandidat = [
    { file: 'rekap.json', isArsip: false },
    { file: 'winners.json', isArsip: false },
    { file: 'arsip-sesi.json', isArsip: true }
  ];
  for (const k of kandidat) {
    const p = path.join(__dirname, k.file);
    if (!fs.existsSync(p)) continue;
    try {
      const json = JSON.parse(fs.readFileSync(p, 'utf8'));
      const list = k.isArsip
        ? (Array.isArray(json) && json[0] && Array.isArray(json[0].items) ? json[0].items : [])
        : (Array.isArray(json) ? json : []);
      if (list.length > 0) {
        return list.map(item => {
          const rawLot = String(item.lot || item.label || item.lotNo || '').trim();
          const lotLabel = rawLot
            ? (/^lot\b/i.test(rawLot) ? rawLot : 'Lot ' + rawLot)
            : 'Lot';
          const rawHarga = Number(item.harga || item.price || item.bid || item.nominal || item.amount || 0);
          const hargaAsli = (rawHarga > 0 && rawHarga < 1000) ? rawHarga * 1000 : rawHarga;
          return {
            user: item.user || item.username || item.winner || item.name || '',
            nick: item.nick || item.nickname || '',
            lot: lotLabel,
            harga: hargaAsli
          };
        });
      }
    } catch (e) {}
  }
  return [];
}

function cariNamaMirip(input) {
  const target = normalisasiNama(input);
  if (!target) return null;
  const data = getDaftarPemenangTerbaru();
  if (data.length === 0) return null;

  const daftarUnik = [...new Set(data.flatMap((d) => [d.user, d.nick, d.username, d.name]).filter(Boolean).map((n) => String(n).replace(/^@/, '').trim()).filter(Boolean))];
  if (daftarUnik.length === 0) return null;

  // 1. Cek cocok persis dulu
  const persis = daftarUnik.find((u) => normalisasiNama(u) === target);
  if (persis) return { nama: persis, mirip: false };

  // 2. Cek kemiripan (beda maksimal 2 huruf, atau mengandung/diawali teks yang sama)
  let terbaik = null;
  let skorTerbaik = Infinity;

  for (const u of daftarUnik) {
    const norm = normalisasiNama(u);
    const jarak = hitungJarakTeks(target, norm);
    const maxBeda = target.length <= 4 ? 1 : 2;

    if (jarak <= maxBeda && jarak < skorTerbaik) {
      skorTerbaik = jarak;
      terbaik = u;
    } else if (!terbaik && target.length >= 4 && (norm.includes(target) || target.includes(norm) || norm.startsWith(target.slice(0, 4)))) {
      terbaik = u;
    }
  }

  return terbaik ? { nama: terbaik, mirip: true } : null;
}


function ekstrakUsernameTiktok(teks) {
  const match = teks.match(/(?:nama\s*)?tiktok\s*[:=-]?\s*(.+)/i);
  if (match && match[1]) {
    return match[1].split('\n')[0].replace(/^@/, '').trim();
  }
  const atMatch = teks.match(/@([a-zA-Z0-9._]+)/);
  if (atMatch && atMatch[1]) return atMatch[1].trim();
  return null;
}

function ekstrakAlamat(teks) {
  const match = teks.match(/alamat(?:\s*lengkap)?[^:]*[:=-]\s*(.+)/i);
  return match && match[1] ? match[1].split('\n')[0].trim() : '';
}

async function getOriginIdSalatiga() {
  if (cachedOriginId) return cachedOriginId;
  const res = await fetch(
    'https://rajaongkir.komerce.id/api/v1/destination/domestic-destination?search=Sidorejo%20Salatiga&limit=1&offset=0',
    { headers: { key: RAJAONGKIR_KEY } }
  );
  const json = await res.json();
  const id = json?.data?.[0]?.id;
  if (id) cachedOriginId = id;
  return id;
}

async function cekOngkirJnt(tujuanAlamat, beratGram = 1000) {
  if (!RAJAONGKIR_KEY || !tujuanAlamat) {
    console.log('[ONGKIR] RAJAONGKIR_API_KEY kosong atau alamat kosong.');
    return { ok: false, reason: 'no_key_or_addr' };
  }

  try {
    const originId = await getOriginIdSalatiga();
    if (!originId) {
      console.log('[ONGKIR] Gagal mendapatkan origin ID Sidorejo Salatiga.');
      return { ok: false, reason: 'origin_not_found' };
    }

    const q = encodeURIComponent(tujuanAlamat.trim());
    const destRes = await fetch(
      `https://rajaongkir.komerce.id/api/v1/destination/domestic-destination?search=${q}&limit=5&offset=0`,
      { headers: { key: RAJAONGKIR_KEY } }
    );
    const destJson = await destRes.json();
    const list = destJson?.data || [];

    if (list.length === 0) {
      console.log('[ONGKIR] Tujuan tidak ditemukan:', tujuanAlamat, JSON.stringify(destJson));
      return { ok: false, reason: 'area_not_found' };
    }

    // Prioritaskan hasil yang paling cocok dengan kata kunci kecamatan + kota pembeli
    const qLower = tujuanAlamat.toLowerCase();
    const qWords = qLower.split(/\s+/).filter(w => w.length >= 3);
    const exactMatch = list.find(item => {
      const dist = String(item.district_name || '').toLowerCase();
      const city = String(item.city_name || '').toLowerCase();
      return dist && city && qLower.includes(dist) && qLower.includes(city);
    });

    let dest = exactMatch || null;

    if (!dest && list.length > 1) {
      const opsiUnik = [];
      const seen = new Set();
      for (const item of list) {
        const key = (item.district_name || '') + '|' + (item.city_name || '');
        if (!seen.has(key)) {
          seen.add(key);
          opsiUnik.push(item.label || `${item.district_name}, ${item.city_name}`);
        }
      }
      if (opsiUnik.length > 1) {
        // Coba skor kecocokan kata tertinggi dulu
        let best = list[0];
        let bestScore = -1;
        for (const item of list) {
          const text = `${item.district_name || ''} ${item.city_name || ''} ${item.province_name || ''}`.toLowerCase();
          const score = qWords.reduce((s, w) => s + (text.includes(w) ? 1 : 0), 0);
          if (score > bestScore) { bestScore = score; best = item; }
        }
        if (bestScore >= 2) {
          dest = best;
        } else {
          return { ok: false, reason: 'ambiguous', options: opsiUnik.slice(0, 5) };
        }
      }
    }

    if (!dest) dest = list[0];

    const body = new URLSearchParams({
      origin: String(originId),
      destination: String(dest.id),
      weight: String(beratGram),
      courier: 'jnt'
    });

    const costRes = await fetch('https://rajaongkir.komerce.id/api/v1/calculate/domestic-cost', {
      method: 'POST',
      headers: {
        key: RAJAONGKIR_KEY,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: body.toString()
    });
    const costJson = await costRes.json();
    const jnt = costJson?.data?.[0];

    if (!jnt || !jnt.cost) {
      console.log('[ONGKIR] Tarif J&T tidak tersedia:', JSON.stringify(costJson));
      return { ok: false, reason: 'rate_not_found' };
    }

    return {
      ok: true,
      areaName: dest.label || dest.district_name || tujuanAlamat,
      price: Number(jnt.cost),
      service: jnt.service || 'EZ',
      etd: jnt.etd || '-'
    };
  } catch (e) {
    console.error('[ONGKIR] Error RajaOngkir:', e.message);
    return { ok: false, reason: 'error' };
  }
}

const pilihanAkunPending = {};

function buatRincianTagihan(rawUsername, infoOngkirObj = null) {
  const dataLelang = getDaftarPemenangTerbaru();
  if (dataLelang.length === 0) return { found: false, reason: 'no_file' };

  const cleanName = rawUsername.replace(/^@/, '').trim();
  const targetLower = cleanName.toLowerCase();
  const targetNorm = normalisasiNama(cleanName);

  let menang = dataLelang.filter(item => {
    const u = String(item.user || '').toLowerCase().replace(/^@/, '').trim();
    const n = String(item.nick || item.nickname || '').toLowerCase().trim();
    return u === targetLower || (n && n === targetLower);
  });

  if (menang.length === 0 && targetNorm.length >= 3) {
    menang = dataLelang.filter(item => {
      const uNorm = normalisasiNama(item.user);
      const nNorm = normalisasiNama(item.nick || item.nickname || '');
      return uNorm === targetNorm || nNorm === targetNorm ||
        (uNorm.length >= 4 && uNorm.includes(targetNorm)) ||
        (nNorm.length >= 4 && nNorm.includes(targetNorm));
    });
  }

  if (menang.length === 0) return { found: false, reason: 'not_found' };

  // Cek jika ada lebih dari 1 uniqueId berbeda (nama/nickname kembar)
  const uniqueIds = [...new Set(menang.map(m => String(m.user || '').replace(/^@/, '').trim()).filter(Boolean))];
  if (uniqueIds.length > 1) {
    const pilihan = uniqueIds.map(uid => {
      const items = menang.filter(m => String(m.user || '').replace(/^@/, '').trim() === uid);
      const nick = items[0].nick || items[0].nickname || uid;
      const lots = items.map(m => 'Lot ' + (m.lot || '-')).join(', ');
      return { user: uid, nick, lots, count: items.length };
    });
    return { found: true, multiple: true, pilihan };
  }

  let total = 0;
  const rincian = menang.map((m, i) => {
    const harga = Number(m.harga || 0);
    total += harga;
    const _l = String(m.lot || '').trim(); const _lot = _l ? (/^lot\b/i.test(_l) ? _l : 'Lot ' + _l) : 'Lot'; return `${i + 1}. ${_lot} - Rp${harga.toLocaleString('id-ID')}`;
  }).join('\n');

  let bagianOngkir = `_(Belum termasuk ongkir dari Salatiga — admin akan segera info total akhir & rekening pembayaran)_`;
  if (infoOngkirObj && infoOngkirObj.ok) {
    const totalAkhir = total + infoOngkirObj.price;
    bagianOngkir =
`Ongkir J&T (${infoOngkirObj.service}) ke *${infoOngkirObj.areaName}*: *Rp${infoOngkirObj.price.toLocaleString('id-ID')}* (Est: ${infoOngkirObj.etd})
*Total Akhir (Ikan + Ongkir): Rp${totalAkhir.toLocaleString('id-ID')}*

_Catatan: Ongkir dihitung per 1 kg. Jika ikan melebihi 1 kg, selisih ongkir akan dikonfirmasi admin saat kirim nomor rekening._
_(Admin akan segera konfirmasi nomor rekening pembayaran)_`;
  }

  const teks =
`Terima kasih Kak! Berikut rincian *semua* kemenangan lelang untuk *${cleanName}*:

${rincian}

*Total Ikan (${menang.length} item): Rp${total.toLocaleString('id-ID')}*
${bagianOngkir}

*Info:* Kamu bisa ketik *CEK ${cleanName}* untuk lihat rekap atau *ONGKIR kecamatan* untuk cek tarif kirim.`;

  return { found: true, text: teks, total };
}

async function startWaBot() {
  const { state, saveCreds } = await useMultiFileAuthState(path.join(__dirname, 'auth_wa'));

  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    browser: ['Kirana Molly Bot', 'Chrome', '1.0.0']
  });

  sock.ev.on('creds.update', saveCreds);

  if (!sock.authState.creds.registered) {
    setTimeout(async () => {
      try {
        const code = await sock.requestPairingCode(NOMOR_BOT);
        console.log('\n====================================');
        console.log('KODE PAIRING WA BOT:', code);
        console.log('Masukkan kode ini di WA -> Perangkat Tertaut -> Tautkan dengan Nomor Telepon');
        console.log('====================================\n');
      } catch (err) {
        console.error('Gagal minta pairing code:', err.message);
      }
    }, 3000);
  }

  sock.ev.on('connection.update', ({ connection, lastDisconnect }) => {
    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      console.log('Koneksi WA terputus. Reconnect:', shouldReconnect);
      if (shouldReconnect) setTimeout(startWaBot, 5000);
    } else if (connection === 'open') {
      console.log('Bot WhatsApp Kirana Molly siap digunakan!');
    }
  });

  sock.ev.on('messages.upsert', async ({ messages }) => {
    try {
      if (!isBotActive) return;

      const msg = messages[0];
      if (!msg.message || msg.key.fromMe) return;

      const pengirim = msg.key.remoteJid;
      if (pengirim.endsWith('@g.us')) return;

      const isImage = Boolean(msg.message.imageMessage);
      const teks = (
        msg.message.conversation ||
        msg.message.extendedTextMessage?.text ||
        msg.message.imageMessage?.caption ||
        ''
      ).trim();
      const lower = teks.toLowerCase();

      // === PERINTAH ADMIN: rekap & lunas ===
      const ADMIN_NUMBERS = ['62822112234551', '49954949197874']; // <-- Ganti dengan nomor WA admin (format 62...)
      const pengirimNum = String(pengirim || '').replace(/@.*/, '').replace(/[^0-9]/g, '');
      const isAdmin = ADMIN_NUMBERS.includes(pengirimNum) || (msg.key && msg.key.fromMe);

      if (isAdmin && /^(rekap|lunas\b|reset\b)/i.test(teks)) {
        const lowerCmd = teks.toLowerCase().trim();
        const winPath = require('path').join(__dirname, 'winners.json');
        let listWin = [];
        try {
          if (fs.existsSync(winPath)) {
            const raw = JSON.parse(fs.readFileSync(winPath, 'utf8'));
            listWin = Array.isArray(raw) ? raw : (raw.winners || []);
          }
        } catch (e) {}

        if (lowerCmd === 'rekap') {
          let totalLunas = 0, cLunas = 0, ekorLunas = 0;
          let cPending = 0, ekorPending = 0, cCancel = 0;
          const daftarLunas = [];

          for (const w of listWin) {
            const st = String(w.status || 'Pending').toLowerCase();
            const hrg = Number(w.amount || w.price || w.bid || 0);
            const qty = Math.max(1, Number(w.qty || 1));
            const rb = hrg >= 1000 ? Math.round(hrg / 1000) : hrg;
            const lotName = w.lot || '-';
            const uid = String(w.winner || w.uniqueId || '-').replace(/^@/, '');

            if (st === 'lunas') {
              cLunas++;
              totalLunas += hrg;
              ekorLunas += qty;
              daftarLunas.push(`\u2022 ${lotName} ${rb}/${qty} \u2014 @${uid} (Rp${hrg.toLocaleString('id-ID')})`);
            } else if (st === 'cancel' || st === 'batal') {
              cCancel++;
            } else {
              cPending++;
              ekorPending += qty;
            }
          }

          let balasanRekap =
`*REKAP CEPAT LELANG*
Total Data Lot: ${listWin.length}
\u2705 Lunas: ${cLunas} lot (Rp${totalLunas.toLocaleString('id-ID')} | ${ekorLunas} ekor)
\u23F3 Pending: ${cPending} lot (${ekorPending} ekor)
\u274C Cancel: ${cCancel} lot`;

          if (daftarLunas.length > 0) {
            balasanRekap += `\n\n*RINCIAN LUNAS:*\n` + daftarLunas.join('\n');
          }

          await sock.sendMessage(pengirim, { text: balasanRekap });
          return;
        }

        if (lowerCmd.startsWith('reset')) {
          const arg = teks.slice(5).trim().toLowerCase();
          if (arg === 'all') {
            userState.clear();
            draftAlamat.clear();
            Object.keys(pilihanAkunPending).forEach(k => delete pilihanAkunPending[k]);
            await sock.sendMessage(pengirim, { text: '\u2705 Semua sesi pembeli berhasil di-reset ke IDLE.' });
            return;
          }
          const num = arg.replace(/[^0-9]/g, '');
          if (!num) {
            await sock.sendMessage(pengirim, { text: 'Format: *reset 628123456789* atau *reset all*' });
            return;
          }
          const jidTarget = num + '@s.whatsapp.net';
          userState.delete(jidTarget);
          draftAlamat.delete(jidTarget);
          delete pilihanAkunPending[jidTarget];
          await sock.sendMessage(pengirim, { text: `\u2705 Sesi *${num}* berhasil di-reset ke IDLE.` });
          return;
        }

        if (lowerCmd.startsWith('lunas ')) {
          const target = teks.slice(6).trim().replace(/^@/, '').toLowerCase();
          if (!target) {
            await sock.sendMessage(pengirim, { text: 'Format: *lunas <no lot>* atau *lunas @uniqueId*' });
            return;
          }
          let diubah = [];
          for (const w of listWin) {
            const lotStr = String(w.lot || '').toLowerCase();
            const uidStr = String(w.winner || w.uniqueId || '').replace(/^@/, '').toLowerCase();
            const cocokLot = lotStr && (lotStr === target || lotStr === 'lot-' + target || lotStr.startsWith('lot-' + target + '-'));
            const cocokUid = uidStr && uidStr === target;
            if (cocokLot || cocokUid) {
              w.status = 'Lunas';
              diubah.push(w.lot || uidStr);
            }
          }
          if (diubah.length > 0) {
            fs.writeFileSync(winPath, JSON.stringify(listWin, null, 2), 'utf8');
            await sock.sendMessage(pengirim, { text: `\u2705 Berhasil diubah ke *Lunas* (${diubah.length} lot):\n${diubah.join(', ')}` });
          } else {
            await sock.sendMessage(pengirim, { text: `\u26A0\uFE0F Tidak ditemukan lot/uniqueId yang cocok dengan "${target}".` });
          }
          return;
        }
      }

      // Cek jika user sedang membalas pilihan angka (1, 2, dst.) untuk nama kembar
      if (pilihanAkunPending[pengirim] && /^\d+$/.test(teks)) {
        const idxPilih = parseInt(teks, 10) - 1;
        const pendingPilih = pilihanAkunPending[pengirim];
        const listPilih = Array.isArray(pendingPilih) ? pendingPilih : (pendingPilih ? pendingPilih.list : []);
        const ongkirTersimpan = (!Array.isArray(pendingPilih) && pendingPilih) ? (pendingPilih.ongkir || null) : null;
        if (listPilih[idxPilih]) {
          const akunTerpilih = listPilih[idxPilih];
          delete pilihanAkunPending[pengirim];
          const hasilPilih = buatRincianTagihan(akunTerpilih.user, ongkirTersimpan);
          if (hasilPilih && hasilPilih.found && hasilPilih.text) {
            await sock.sendMessage(pengirim, { text: hasilPilih.text });
          } else {
            await sock.sendMessage(pengirim, { text: 'Maaf, data akun tersebut tidak ditemukan.' });
          }
          return;
        }
      }

      const now = Date.now();
      let current = userState.get(pengirim) || { stage: 'IDLE', username: '', lastPromptAt: 0, lastRemindAt: 0 };

      // Reset otomatis jika sudah lewat 1 hari (24 jam)
      if (current.lastPromptAt > 0 && (now - current.lastPromptAt) >= COOLDOWN_MS) {
        current = { stage: 'IDLE', username: '', lastPromptAt: 0, lastRemindAt: 0 };
        userState.set(pengirim, current);
      }

      // 0. Perintah manual cek ongkir: "ongkir <kecamatan>"
      if (lower.startsWith('ongkir ')) {
        const kecamatan = teks.slice(7).trim();
        if (!kecamatan) {
          await sock.sendMessage(pengirim, {
            text: 'Ketik dengan format: *ONGKIR nama kecamatan*\nContoh: *ONGKIR Banyumanik Semarang*'
          });
          return;
        }

        const ongkir = await cekOngkirJnt(kecamatan, 1000);
        if (ongkir.ok) {
          await sock.sendMessage(pengirim, {
            text:
`Estimasi Ongkir *J&T (${ongkir.service})* dari Salatiga (1 kg):
Tujuan: *${ongkir.areaName}*
Tarif: *Rp${ongkir.price.toLocaleString('id-ID')}*
Estimasi: ${ongkir.etd}

_Catatan: Tarif dihitung per 1 kg._`
          });
        } else if (ongkir.reason === 'ambiguous') {
          const daftar = ongkir.options.map((o, i) => `${i + 1}. ${o}`).join('\n');
          await sock.sendMessage(pengirim, {
            text: `Ada beberapa lokasi bernama *${kecamatan}*:\n\n${daftar}\n\nKetik lebih lengkap dengan nama kotanya ya Kak. Contoh: *ONGKIR ${kecamatan} <nama kota>*`
          });
        } else if (ongkir.reason === 'no_key_or_addr') {
          await sock.sendMessage(pengirim, {
            text: 'Fitur cek ongkir otomatis belum aktif. Admin akan segera bantu cek ongkir manual ya Kak.'
          });
        } else {
          await sock.sendMessage(pengirim, {
            text: `Kecamatan *${kecamatan}* belum ditemukan. Coba tambahkan nama kotanya ya Kak (contoh: *ONGKIR Banyumanik Semarang*).`
          });
        }
        return;
      }

      // 1. Trigger manual: "cek namatiktok" atau "total namatiktok"
      // 0.5. Ekstrak alamat (mendukung teks cicilan & screenshot alamat) pakai Gemini AI
      const bisaCekAlamatTeks = !isImage && teks.length >= 4 && !lower.startsWith('cek ') && !lower.startsWith('total ') && !lower.startsWith('ongkir ');
      if (isImage || bisaCekAlamatTeks) {
        try {
          const prevDraft = draftAlamat.get(pengirim);
          const draftAktif = prevDraft && (now - prevDraft.updatedAt) < 30 * 60 * 1000 ? prevDraft.teks : '';
          let hasilAi = null;

          if (isImage) {
            const buffer = await downloadMediaMessage(msg, 'buffer', {});
            const mimeType = msg.message.imageMessage?.mimetype || 'image/jpeg';
            hasilAi = await ekstrakAlamatDariGambar(buffer, mimeType, teks, draftAktif);
          } else {
            hasilAi = await ekstrakAlamatAi(teks, draftAktif);
          }

          if (hasilAi && hasilAi.is_alamat) {
            const gabunganTeks = [
              hasilAi.nama ? `Nama: ${hasilAi.nama}` : '',
              hasilAi.no_hp ? `HP: ${hasilAi.no_hp}` : '',
              hasilAi.alamat_lengkap ? `Alamat: ${hasilAi.alamat_lengkap}` : '',
              hasilAi.kecamatan ? `Kecamatan: ${hasilAi.kecamatan}` : '',
              hasilAi.kota ? `Kota: ${hasilAi.kota}` : '',
            ].filter(Boolean).join(', ');

            if (!hasilAi.lengkap) {
              // Simpan cicilan alamat selama 30 menit agar chat berikutnya digabung
              draftAlamat.set(pengirim, { teks: gabunganTeks, updatedAt: now });
              await sock.sendMessage(pengirim, { text: hasilAi.pesan_pengingat });
              return;
            }

            // Cek apakah di pesan atau state sebelumnya sudah ada Nama TikTok
            const detectedTiktok = ekstrakUsernameTiktok(teks) || current.username || '';
            let namaTiktokFinal = '-';
            let infoCocok = '';
            if (detectedTiktok) {
              const cocok = cariNamaMirip(detectedTiktok);
              namaTiktokFinal = cocok ? cocok.nama : detectedTiktok;
              if (cocok && cocok.mirip && normalisasiNama(detectedTiktok) !== normalisasiNama(cocok.nama)) {
                infoCocok = ` _(cocok otomatis dari "${detectedTiktok}")_`;
              }
              current.username = namaTiktokFinal;
              userState.set(pengirim, current);
            }

            // Alamat sudah lengkap -> hapus draft & langsung cek ongkir J&T
            draftAlamat.delete(pengirim);
            const queryTujuan = `${hasilAi.kecamatan} ${hasilAi.kota}`.trim();
            const ongkir = await cekOngkirJnt(queryTujuan, 1000);
            let balasan =
`Alamat sudah kami rapikan:
Nama TikTok: *${namaTiktokFinal}*${infoCocok}
Nama: *${hasilAi.nama || '-'}*
HP: ${hasilAi.no_hp || '-'}
Alamat: ${hasilAi.alamat_lengkap || '-'}
Kecamatan: ${hasilAi.kecamatan}
Kota/Kab: ${hasilAi.kota}`;

            // Ambil rincian kemenangan jika nama TikTok sudah terdeteksi
            let totalIkan = 0;
            if (namaTiktokFinal && namaTiktokFinal !== '-') {
              const dataLelang = getDaftarPemenangTerbaru();
              const tNorm = normalisasiNama(namaTiktokFinal);
              const menang = dataLelang.filter(item => {
                const dbNorm = normalisasiNama(item.user);
                return dbNorm === tNorm || (dbNorm.length >= 4 && dbNorm.includes(tNorm));
              });
              if (menang.length > 0) {
                const rincianLot = menang.sort((a,b) => (parseInt(String(a.lot).replace(/\D/g,''))||0) - (parseInt(String(b.lot).replace(/\D/g,''))||0)).map((m, i) => {
                  const h = Number(m.harga || 0);
                  totalIkan += h;
                  return `${i + 1}. ${m.lot || 'Lot'} - Rp${h.toLocaleString('id-ID')}`;
                }).join('\n');
                balasan += `\n\n*Rincian Lelang (${menang.length} lot):*\n${rincianLot}\n*Total Ikan: Rp${totalIkan.toLocaleString('id-ID')}*`;
              }
            }

            if (ongkir.ok) {
              balasan +=
`

Estimasi Ongkir *J&T (${ongkir.service})* dari Salatiga (1 kg):
Tujuan: *${ongkir.areaName}*
Tarif: *Rp${ongkir.price.toLocaleString('id-ID')}*
Estimasi: ${ongkir.etd}`;
              if (totalIkan > 0) {
                balasan += `\n\n*Total Akhir (Ikan + Ongkir): Rp${(totalIkan + ongkir.price).toLocaleString('id-ID')}*`;
              }
            } else if (ongkir.reason === 'ambiguous') {
              const daftar = ongkir.options.map((o, i) => `${i + 1}. ${o}`).join('\n');
              balasan += `\n\nAda beberapa lokasi bernama *${hasilAi.kecamatan}*:\n${daftar}\n\nKetik nama kota lengkapnya ya Kak.`;
            } else {
              balasan += `\n\nOngkir J&T belum bisa dicek otomatis, admin akan bantu cek manual ya Kak.`;
            }

            balasan += `\n\n_Catatan: Ongkir dihitung per 1 kg. Jika ikan melebihi 1 kg, selisih ongkir akan dikonfirmasi admin saat kirim nomor rekening._
_Admin akan segera cek ulang & kirimkan nomor rekening pembayaran ya Kak._`;

            const copasJnt = [
              hasilAi.nama || '',
              hasilAi.no_hp || '',
              hasilAi.alamat_lengkap || '',
              hasilAi.kecamatan || '',
              hasilAi.kota || '',
            ].map((s) => String(s).replace(/,/g, ' ').trim()).filter(Boolean).join(',');

            await sock.sendMessage(pengirim, { text: balasan });
            await sock.sendMessage(pengirim, { text: copasJnt });
            return;
          }
        } catch (err) {
          console.error('Error AI ekstrak alamat:', err.message);
        }
      }

      // 0.8. Trigger singkat: "tiktok <namatiktok>" -> simpan sesi & konfirmasi jumlah lot sementara
      if (/^tiktok\s+/i.test(teks)) {
        const rawName = teks.replace(/^tiktok\s+/i, '').replace(/^@/, '').trim();
        if (rawName) {
          const cocok = cariNamaMirip(rawName);
          const finalName = cocok ? cocok.nama : rawName;
          current.username = finalName;
          current.stage = 'MENUNGGU_DATA';
          current.lastPromptAt = now;
          userState.set(pengirim, current);

          const dataLelang = getDaftarPemenangTerbaru();
          const tNorm = normalisasiNama(finalName);
          const menang = dataLelang.filter(item => {
            const dbNorm = normalisasiNama(item.user);
            return dbNorm === tNorm || (dbNorm.length >= 4 && dbNorm.includes(tNorm));
          });

          if (menang.length > 0) {
            const totalIkan = menang.reduce((s, m) => s + Number(m.harga || 0), 0);
            await sock.sendMessage(pengirim, {
              text:
`Halo Kak *${finalName}*! Data menang ditemukan (*${menang.length} lot* | *Rp${totalIkan.toLocaleString('id-ID')}*).

Lanjut kirim *Nama Penerima, No HP, dan Alamat Lengkap (Kec/Kota)* ya Kak agar kami hitung total akhir beserta ongkir J&T dari Salatiga.`
            });
          } else {
            await sock.sendMessage(pengirim, {
              text:
`Halo Kak *${finalName}*, nama belum ditemukan otomatis di rekap terakhir.
Tetap lanjut kirim *Nama Penerima, No HP, dan Alamat Lengkap (Kec/Kota)* ya Kak agar nanti dibantu cek manual oleh admin.`
            });
          }
          return;
        }
      }

      if (lower.startsWith('cek ') || lower.startsWith('total ')) {
        const username = ekstrakUsernameTiktok(teks) || teks.split(/\s+/).slice(1).join(' ').replace(/^@/, '').trim();
        if (!username) return;
        let usernameDipakai = username;
        let catatanTypo = '';
        let hasil = buatRincianTagihan(usernameDipakai);
        if (!hasil || !hasil.found) {
          const cocok = cariNamaMirip(usernameDipakai);
          if (cocok && cocok.mirip) {
            usernameDipakai = cocok.nama;
            hasil = buatRincianTagihan(usernameDipakai);
            catatanTypo = `(Menampilkan data untuk *${usernameDipakai}* \u2014 dikoreksi otomatis dari "${username}")\n\n`;
          }
        }
        if (hasil.found && hasil.multiple) {
          pilihanAkunPending[pengirim] = hasil.pilihan;
          const daftarTeks = hasil.pilihan.map((p, idx) =>
            `${idx + 1}. *${p.nick}* (@${p.user}) \u2014 ${p.lots}`
          ).join('\n');
          await sock.sendMessage(pengirim, {
            text: `Ada beberapa akun TikTok dengan nama mirip:\n\n${daftarTeks}\n\nBalas dengan *angka* (misal: *1* atau *2*) sesuai akun Kakak ya!`
          });
          return;
        }
        if (hasil.found) {
          await sock.sendMessage(pengirim, { text: catatanTypo + hasil.text });
        } else {
          await sock.sendMessage(pengirim, {
            text: `Nama TikTok *${username}* belum ditemukan di rekap lelang terakhir. Tidak masalah Kak, admin akan bantu cek manual dari screenshot yang dikirim ya.`
          });
        }
        return;
      }

      // 2. Pembeli mengirim Screenshot (gambar)
      if (isImage) {
        await sock.sendMessage(pengirim, {
          react: { text: '\uD83D\uDC4D', key: msg.key }
        });

        // A. Jika SUDAH kirim alamat -> jempol + kirim ulang rekap total terbaru
        if (current.stage === 'SELESAI') {
          if (current.username && (now - current.lastRemindAt) >= REMIND_GAP_MS) {
            current.lastRemindAt = now;
            userState.set(pengirim, current);
            const hasil = buatRincianTagihan(current.username);
            setTimeout(async () => {
              if (!isBotActive) return;
              if (hasil.found) {
                await sock.sendMessage(pengirim, { text: hasil.text });
              } else {
                await sock.sendMessage(pengirim, {
                  text: `Bukti tambahan diterima ya Kak! Untuk nama TikTok *${current.username}* belum ditemukan otomatis di rekap, nanti admin akan bantu rekap manual.`
                });
              }
            }, 1500);
          }
          return;
        }

        // B. Jika BELUM kirim alamat -> jempol + pengingat singkat (jeda 5 menit)
        if (current.stage === 'MENUNGGU_DATA') {
          if ((now - current.lastRemindAt) >= REMIND_GAP_MS) {
            current.lastRemindAt = now;
            userState.set(pengirim, current);
            setTimeout(async () => {
              if (!isBotActive) return;
              await sock.sendMessage(pengirim, {
                text: 'Bukti tambahan diterima ya Kak!\nKalau sudah selesai nge-bid semua, jangan lupa balas dengan *Nama TikTok*, *Nama Penerima*, *No HP*, dan *Alamat Lengkap (Kec/Kota)* agar bisa kami hitung total & ongkirnya.'
              });
            }, 1500);
          }
          return;
        }

        // C. SS pertama dalam 1 hari ini -> kirim form simpel tanpa @
        userState.set(pengirim, { stage: 'MENUNGGU_DATA', username: '', lastPromptAt: now, lastRemindAt: now });
        const balasanNotice =
`Halo Kak! Terima kasih sudah mengirim bukti konfirmasi lelang *Kirana Molly*.

Jika menang lebih dari 1 lot, silakan kirim semua screenshot-nya dulu ya.
Kalau sudah selesai, cukup balas *1x saja* menggunakan format pada pesan di bawah ini.

_Tulis nama TikTok tanpa tanda @ ya Kak (contoh: budi123)._`;

        const balasanFormat =
`Nama TikTok: 
Nama Penerima: 
No HP: 
Alamat Lengkap (Kec/Kota): `;

        setTimeout(async () => {
          try {
            await sock.sendMessage(pengirim, { text: balasanNotice });
            await sock.sendMessage(pengirim, { text: balasanFormat });
          } catch (e) {
            console.error('Gagal kirim balasan awal:', e.message);
          }
        }, 1500);
        return;
      }

      // 3. Pembeli mengirim balasan data lengkap -> hitung total ikan + cek ongkir Biteship
      if ((current.stage === 'MENUNGGU_DATA' || current.stage === 'WELCOME_SENT') && teks.length > 0) {
        const username = ekstrakUsernameTiktok(teks);
        if (!username) return;

        const cleanName = username.replace(/^@/, '').trim();
        const alamatTujuan = ekstrakAlamat(teks);

        // Cek ongkir J&T dari Salatiga via Biteship (default 1 kg)
        const ongkir = alamatTujuan ? await cekOngkirJnt(alamatTujuan, 1000) : null;
        const hasil = buatRincianTagihan(cleanName, ongkir);

        // Ekstrak data penerima & No HP sederhana dari pesan untuk Chat 2 (J&T)
        const getField = (label) => {
          const m = teks.match(new RegExp(label + '\\s*[:=]?\\s*(.+)', 'i'));
          return m ? m[1].trim() : '-';
        };
        const namaPenerima = getField('Nama Penerima');
        const noHp = getField('No\\s*HP');
        const chat2Jnt =
`*DATA KIRIM J&T (Salin & Tempel)*
Penerima: ${namaPenerima}
No HP: ${noHp}
Alamat: ${alamatTujuan || '-'}
Tujuan: ${ongkir && ongkir.ok ? ongkir.areaName : '-'}
Ongkir: ${ongkir && ongkir.ok ? 'Rp' + ongkir.price.toLocaleString('id-ID') : 'Cek manual'}`;

        setTimeout(async () => {
          if (!isBotActive) return;
          if (hasil.found && hasil.multiple) {
            pilihanAkunPending[pengirim] = { list: hasil.pilihan, ongkir: ongkir };
            const daftarTeks = hasil.pilihan.map((p, idx) =>
              `${idx + 1}. *${p.nick}* (@${p.user}) \u2014 ${p.lots}`
            ).join('\n');
            await sock.sendMessage(pengirim, {
              text: `Ada beberapa akun TikTok dengan nama mirip:\n\n${daftarTeks}\n\nBalas dengan *angka* (misal: *1* atau *2*) sesuai akun Kakak ya!`
            });
            await sock.sendMessage(pengirim, { text: chat2Jnt });
          } else if (hasil.found) {
            // Chat 1: Rincian Lot & Total Akhir
            await sock.sendMessage(pengirim, { text: hasil.text });
            // Chat 2: Format copy-paste J&T
            await sock.sendMessage(pengirim, { text: chat2Jnt });
          } else {
            await sock.sendMessage(pengirim, {
              text: `Terima kasih datanya sudah diterima! Namun nama TikTok *${cleanName}* belum ditemukan di rekap lelang terakhir. Tidak masalah Kak, admin akan bantu cek manual dari semua screenshot yang Kakak kirim ya.`
            });
            await sock.sendMessage(pengirim, { text: chat2Jnt });
          }
        }, 1500);

        userState.set(pengirim, { stage: 'SELESAI', username: cleanName, lastPromptAt: now, lastRemindAt: now });
        return;
      }

      // 4. Fallback chat di luar skenario (hanya 1x per 24 jam saat IDLE)
      if (current.stage === 'IDLE' && !isImage && teks.length > 0) {
        userState.set(pengirim, { stage: 'WELCOME_SENT', username: '', lastPromptAt: now, lastRemindAt: now });
        const sapaanAwal =
`Halo Kak! Selamat datang di *Kirana Molly* \uD83D\uDC1F\uD83D\uDC4B
Untuk konfirmasi kemenangan lelang & hitung ongkir dari Salatiga, silakan balas dengan format berikut:

Nama TikTok: 
Nama Penerima: 
No HP: 
Alamat Lengkap (Kec/Kota): 

_Jika ada pertanyaan lain di luar lelang, ditunggu ya, admin akan membalas langsung._`;
        await sock.sendMessage(pengirim, { text: sapaanAwal });
        return;
      }
    } catch (e) {
      console.error('Error proses pesan WA:', e.message);
    }
  });
}

module.exports = { startWaBot, getWaStatus, setWaStatus };
