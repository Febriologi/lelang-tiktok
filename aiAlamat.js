const { GoogleGenAI, Type } = require('@google/genai');

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const schemaAlamat = {
  type: Type.OBJECT,
  properties: {
    is_alamat: { type: Type.BOOLEAN },
    lengkap: { type: Type.BOOLEAN },
    nama: { type: Type.STRING },
    no_hp: { type: Type.STRING },
    alamat_lengkap: { type: Type.STRING },
    kecamatan: { type: Type.STRING },
    kota: { type: Type.STRING },
    pesan_pengingat: { type: Type.STRING },
  },
  required: [
    'is_alamat',
    'lengkap',
    'nama',
    'no_hp',
    'alamat_lengkap',
    'kecamatan',
    'kota',
    'pesan_pengingat',
  ],
};

function buatPrompt(pesanTeks, konteksSebelumnya = '') {
  return `
Kamu adalah asisten admin toko ikan hias Kirana Molly (pengiriman dari Kec. Sidorejo, Kota Salatiga menggunakan J&T Express).
Tugasmu: analisis pesan/gambar dari pembeli berikut.
1. Tentukan apakah ini berisi informasi alamat pengiriman atau bukan (is_alamat).
   Catatan: jika berupa screenshot kemenangan lelang TikTok / bukti transfer (bukan alamat), set is_alamat = false.
2. Gabungkan data dari "Konteks sebelumnya" (jika ada) dengan pesan/gambar terbaru.
3. Ekstrak data: nama, no_hp, alamat_lengkap (jalan/RT/RW/desa), kecamatan, dan kota.
4. Data dianggap "lengkap" jika minimal kecamatan DAN kota sudah jelas (nama & no_hp juga disarankan untuk label resi).
5. Jika belum lengkap, buat "pesan_pengingat" yang ramah, singkat, ala admin WhatsApp Indonesia untuk meminta data yang KURANG saja. Jika sudah lengkap, kosongkan "pesan_pengingat".

Konteks sebelumnya (dari chat cicilan):
"""${konteksSebelumnya || '-'}"""

Pesan terbaru pembeli:
"""${pesanTeks || '(lihat gambar)'}"""
`;
}

async function panggilGemini(contents) {
  let response;
  for (let coba = 1; coba <= 3; coba++) {
    try {
      response = await ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents,
        config: {
          responseMimeType: 'application/json',
          responseSchema: schemaAlamat,
        },
      });
      break;
    } catch (err) {
      const sibuk = String(err.status || err.message).includes('503') || String(err.message).includes('UNAVAILABLE');
      if (sibuk && coba < 3) {
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      throw err;
    }
  }
  return JSON.parse(response.text);
}

async function ekstrakAlamat(pesanTeks, konteksSebelumnya = '') {
  return panggilGemini(buatPrompt(pesanTeks, konteksSebelumnya));
}

async function ekstrakAlamatDariGambar(buffer, mimeType = 'image/jpeg', caption = '', konteksSebelumnya = '') {
  const contents = [
    buatPrompt(caption, konteksSebelumnya),
    {
      inlineData: {
        data: buffer.toString('base64'),
        mimeType,
      },
    },
  ];
  return panggilGemini(contents);
}

module.exports = { ekstrakAlamat, ekstrakAlamatDariGambar };
