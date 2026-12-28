const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');
const pino = require('pino');
const fs = require('fs');
const path = require('path');

const NOMOR_BOT = '6289612345975';
const userState = new Map();

// Saklar ON/OFF (default: true / ON)
let isBotActive = true;

function getWaStatus() {
  return isBotActive;
}

function setWaStatus(status) {
  isBotActive = Boolean(status);
  console.log('Status Bot WA diubah menjadi:', isBotActive ? 'ON' : 'OFF');
  return isBotActive;
}

function ekstrakUsernameTiktok(teks) {
  const match = teks.match(/(?:nama\s*)?tiktok\s*[:=-]?\s*@?([a-zA-Z0-9._]+)/i);
  if (match && match[1]) return match[1].toLowerCase().trim();
  const atMatch = teks.match(/@([a-zA-Z0-9._]+)/);
  if (atMatch && atMatch[1]) return atMatch[1].toLowerCase().trim();
  return null;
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
      // Jika saklar OFF, langsung abaikan semua pesan masuk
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

      const status = userState.get(pengirim);

      if (isImage) {
        userState.set(pengirim, 'MENUNGGU_DATA');
        const balasanMintaData =
`Halo Kak! Terima kasih sudah mengirim bukti konfirmasi lelang *Kirana Molly*.

Silakan balas pesan ini dengan format berikut ya:
Nama TikTok: @
Nama Penerima:
No HP:
Alamat Lengkap (Kec/Kota):`;

        setTimeout(async () => {
          if (!isBotActive) return;
          await sock.sendMessage(pengirim, { text: balasanMintaData });
        }, 1500);
        return;
      }

      if (status === 'MENUNGGU_DATA' && teks.length > 0) {
        const username = ekstrakUsernameTiktok(teks);

        if (!username) {
          await sock.sendMessage(pengirim, {
            text: 'Mohon sertakan *Nama TikTok* kamu ya Kak (contoh: `Nama TikTok: @budi123`) agar kami bisa langsung mengecek rincian biaya lelangnya.'
          });
          return;
        }

        const fileRekap = path.join(__dirname, 'rekap.json');
        if (!fs.existsSync(fileRekap)) {
          await sock.sendMessage(pengirim, {
            text: 'Terima kasih datanya sudah diterima! Saat ini data rekap lelang sedang disiapkan, admin akan segera mengirimkan rincian biayanya ya.'
          });
          userState.delete(pengirim);
          return;
        }

        const dataLelang = JSON.parse(fs.readFileSync(fileRekap, 'utf8'));
        const menang = dataLelang.filter(item =>
          (item.user || '').toLowerCase().replace('@', '').trim() === username
        );

        if (menang.length > 0) {
          let total = 0;
          const rincian = menang.map((m, i) => {
            const harga = Number(m.harga || 0);
            total += harga;
            return `${i + 1}. ${m.lot || 'Lot'} - Rp${harga.toLocaleString('id-ID')}`;
          }).join('\n');

          const balasanBiaya =
`Terima kasih Kak! Data sudah kami terima.
Berikut rincian biaya ikan lelang untuk *@${username}*:

${rincian}

*Total Ikan: Rp${total.toLocaleString('id-ID')}*

_(Belum termasuk ongkir dari Salatiga — admin akan segera info total akhir & rekening pembayaran)_`;

          setTimeout(async () => {
            if (!isBotActive) return;
            await sock.sendMessage(pengirim, { text: balasanBiaya });
          }, 2000);
        } else {
          await sock.sendMessage(pengirim, {
            text: `Terima kasih datanya sudah kami terima! Namun username *@${username}* belum ditemukan di rekap lelang terakhir. Admin akan segera mengecek manual dari screenshot yang Kakak kirim ya.`
          });
        }

        userState.delete(pengirim);
      }
    } catch (e) {
      console.error('Error proses pesan WA:', e.message);
    }
  });
}

module.exports = { startWaBot, getWaStatus, setWaStatus };
