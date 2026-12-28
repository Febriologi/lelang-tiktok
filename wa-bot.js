const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');
const pino = require('pino');
const fs = require('fs');
const path = require('path');

// Ganti dengan nomor WA khusus bot (format 628xxx tanpa + atau spasi)
const NOMOR_BOT = '6289612345975'; 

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
      const msg = messages[0];
      if (!msg.message || msg.key.fromMe) return;

      const pengirim = msg.key.remoteJid;
      const teks = (msg.message.conversation || msg.message.extendedTextMessage?.text || '').trim();
      const lower = teks.toLowerCase();

      if (lower.startsWith('konfirmasi ') || lower.startsWith('cek ')) {
        const username = lower.split(' ')[1]?.replace('@', '').trim();
        if (!username) return;

        const fileRekap = path.join(__dirname, 'rekap.json');
        if (!fs.existsSync(fileRekap)) {
          await sock.sendMessage(pengirim, { text: 'Data rekap lelang belum tersedia. Tunggu sebentar ya.' });
          return;
        }

        const dataLelang = JSON.parse(fs.readFileSync(fileRekap, 'utf8'));
        const menang = dataLelang.filter(item => (item.user || '').toLowerCase() === username);

        if (menang.length > 0) {
          let total = 0;
          const rincian = menang.map((m, i) => {
            const harga = Number(m.harga || 0);
            total += harga;
            return `${i + 1}. ${m.lot || 'Lot'} - Rp${harga.toLocaleString('id-ID')}`;
          }).join('\n');

          const balasan = `Halo @${username}!\nTerima kasih sudah ikut lelang *Kirana Molly*.\n\nBerikut rincian kemenangan kamu:\n${rincian}\n\n*Total: Rp${total.toLocaleString('id-ID')}*\n\nSilakan kirim format alamat:\nNama:\nNo HP:\nAlamat Lengkap (Kec/Kota):`;
          
          setTimeout(async () => {
            await sock.sendMessage(pengirim, { text: balasan });
          }, 2000);
        } else {
          await sock.sendMessage(pengirim, { text: `Username @${username} belum ditemukan di rekap lelang terakhir. Pastikan ejaan sesuai atau tunggu admin cek manual ya.` });
        }
      }
    } catch (e) {
      console.error('Error proses pesan WA:', e.message);
    }
  });
}

module.exports = { startWaBot };
