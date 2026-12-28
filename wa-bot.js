const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');
const pino = require('pino');
const fs = require('fs');
const path = require('path');

const NOMOR_BOT = '6289612345975';

// State per nomor: { stage: 'IDLE' | 'MENUNGGU_DATA' | 'SELESAI', username: '', lastPromptAt: 0, lastRemindAt: 0 }
const userState = new Map();

// Cooldown 1 hari (24 jam)
const COOLDOWN_MS = 24 * 60 * 60 * 1000;
// Jeda minimal antar pengingat alamat / rekap ulang saat kirim banyak foto sekaligus (5 menit)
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

// Ambil nama TikTok dari teks (dengan atau tanpa tanda @)
function ekstrakUsernameTiktok(teks) {
  const match = teks.match(/(?:nama\s*)?tiktok\s*[:=-]?\s*(.+)/i);
  if (match && match[1]) {
    return match[1].split('\n')[0].replace(/^@/, '').trim();
  }
  const atMatch = teks.match(/@([a-zA-Z0-9._]+)/);
  if (atMatch && atMatch[1]) return atMatch[1].trim();
  return null;
}

function buatRincianTagihan(rawUsername) {
  const fileRekap = path.join(__dirname, 'rekap.json');
  if (!fs.existsSync(fileRekap)) return { found: false, reason: 'no_file' };

  let dataLelang = [];
  try {
    dataLelang = JSON.parse(fs.readFileSync(fileRekap, 'utf8'));
  } catch (e) {
    return { found: false, reason: 'no_file' };
  }

  const cleanName = rawUsername.replace(/^@/, '').trim();
  const targetLower = cleanName.toLowerCase();
  const targetNorm = normalisasiNama(cleanName);

  let menang = dataLelang.filter(item =>
    String(item.user || '').toLowerCase().replace(/^@/, '').trim() === targetLower
  );

  if (menang.length === 0 && targetNorm.length >= 3) {
    menang = dataLelang.filter(item => {
      const dbNorm = normalisasiNama(item.user);
      return dbNorm === targetNorm || (dbNorm.length >= 4 && dbNorm.includes(targetNorm));
    });
  }

  if (menang.length === 0) return { found: false, reason: 'not_found' };

  let total = 0;
  const rincian = menang.map((m, i) => {
    const harga = Number(m.harga || 0);
    total += harga;
    return `${i + 1}. ${m.lot || 'Lot'} - Rp${harga.toLocaleString('id-ID')}`;
  }).join('\n');

  const teks =
`Terima kasih Kak! Berikut rincian *semua* kemenangan lelang untuk *${cleanName}*:

${rincian}

*Total Ikan (${menang.length} item): Rp${total.toLocaleString('id-ID')}*

_(Belum termasuk ongkir dari Salatiga — admin akan segera info total akhir & rekening pembayaran)_

*Info:* Kamu bisa ketik *CEK ${cleanName}* kapan saja untuk melihat rekap terbaru.`;

  return { found: true, text: teks };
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

      const now = Date.now();
      let current = userState.get(pengirim) || { stage: 'IDLE', username: '', lastPromptAt: 0, lastRemindAt: 0 };

      // Reset otomatis jika sudah lewat 1 hari (24 jam)
      if (current.lastPromptAt > 0 && (now - current.lastPromptAt) >= COOLDOWN_MS) {
        current = { stage: 'IDLE', username: '', lastPromptAt: 0, lastRemindAt: 0 };
        userState.set(pengirim, current);
      }

      // 1. Trigger manual kapan saja: "cek namatiktok" atau "total namatiktok"
      if (lower.startsWith('cek ') || lower.startsWith('total ')) {
        const username = ekstrakUsernameTiktok(teks) || teks.split(/\s+/).slice(1).join(' ').replace(/^@/, '').trim();
        if (!username) return;
        const hasil = buatRincianTagihan(username);
        if (hasil.found) {
          await sock.sendMessage(pengirim, { text: hasil.text });
        } else {
          await sock.sendMessage(pengirim, {
            text: `Nama TikTok *${username}* belum ditemukan di rekap lelang terakhir. Tidak masalah Kak, admin akan bantu cek manual dari screenshot yang dikirim ya.`
          });
        }
        return;
      }

      // 2. Pembeli mengirim Screenshot (gambar) konfirmasi lelang
      if (isImage) {
        await sock.sendMessage(pengirim, {
          react: { text: '👍', key: msg.key }
        });

        // A. Jika SUDAH kirim alamat -> jempol + kirim ulang rekap total biaya terbaru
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

        // B. Jika BELUM kirim alamat -> jempol + ingatkan singkat (jeda 5 menit)
        if (current.stage === 'MENUNGGU_DATA') {
          if ((now - current.lastRemindAt) >= REMIND_GAP_MS) {
            current.lastRemindAt = now;
            userState.set(pengirim, current);
            setTimeout(async () => {
              if (!isBotActive) return;
              await sock.sendMessage(pengirim, {
                text: 'Bukti tambahan diterima ya Kak!\nKalau sudah selesai nge-bid semua, jangan lupa balas dengan *Nama TikTok*, *Nama Penerima*, *No HP*, dan *Alamat Lengkap* agar bisa kami hitung totalnya.'
              });
            }, 1500);
          }
          return;
        }

        // C. SS pertama dalam 1 hari ini -> kirim form simpel tanpa @
        userState.set(pengirim, { stage: 'MENUNGGU_DATA', username: '', lastPromptAt: now, lastRemindAt: now });
        const balasanMintaData =
`Halo Kak! Terima kasih sudah mengirim bukti konfirmasi lelang *Kirana Molly*.

Jika menang lebih dari 1 lot, silakan kirim semua screenshot-nya dulu ya.
Kalau sudah selesai, cukup balas *1x saja* dengan format ini:

Nama TikTok:
Nama Penerima:
No HP:
Alamat Lengkap (Kec/Kota):

_Tulis nama TikTok tanpa tanda @ ya Kak (contoh: budi123). Jika nanti ada tambahan lot, bisa ketik *CEK namatiktok* untuk melihat rekap._`;

        setTimeout(async () => {
          if (!isBotActive) return;
          await sock.sendMessage(pengirim, { text: balasanMintaData });
        }, 1500);
        return;
      }

      // 3. Pembeli mengirim balasan data lengkap
      if (current.stage === 'MENUNGGU_DATA' && teks.length > 0) {
        const username = ekstrakUsernameTiktok(teks);
        if (!username) return;

        const cleanName = username.replace(/^@/, '').trim();
        const hasil = buatRincianTagihan(cleanName);

        setTimeout(async () => {
          if (!isBotActive) return;
          if (hasil.found) {
            await sock.sendMessage(pengirim, { text: hasil.text });
          } else {
            await sock.sendMessage(pengirim, {
              text: `Terima kasih datanya sudah diterima! Namun nama TikTok *${cleanName}* belum ditemukan di rekap lelang terakhir. Tidak masalah Kak, admin akan bantu cek manual dari semua screenshot yang Kakak kirim ya.`
            });
          }
        }, 2000);

        userState.set(pengirim, { stage: 'SELESAI', username: cleanName, lastPromptAt: now, lastRemindAt: now });
      }
    } catch (e) {
      console.error('Error proses pesan WA:', e.message);
    }
  });
}

module.exports = { startWaBot, getWaStatus, setWaStatus };
