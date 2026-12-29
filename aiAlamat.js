const { GoogleGenAI, Type } = require('@google/genai');

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

async function ekstrakAlamat(pesanTeks) {
  const prompt = `
Kamu adalah asisten admin toko ikan hias Kirana Molly (pengiriman dari Kec. Sidorejo, Kota Salatiga menggunakan J&T Express).
Tugasmu: analisis pesan pembeli berikut.
1. Tentukan apakah pesan ini berisi informasi alamat pengiriman atau bukan (is_alamat).
2. Jika ya, ekstrak data: nama, no_hp, alamat_lengkap (jalan/RT/RW/desa), kecamatan, dan kota.
3. Periksa kelengkapan: data dianggap "lengkap" jika minimal kecamatan DAN kota sudah jelas (nama & no_hp juga disarankan untuk label resi).
4. Jika belum lengkap atau ada data penting yang kurang (misalnya nama penerima, nomor HP, atau kecamatan belum disebut), buat "pesan_pengingat" yang ramah, singkat, ala admin WhatsApp Indonesia untuk meminta data yang kurang saja. Jika sudah lengkap, kosongkan "pesan_pengingat".

Pesan pembeli:
"""${pesanTeks}"""
`;

  const response = await ai.models.generateContent({
    model: 'gemini-3.5-flash-lite',
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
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
      },
    },
  });

  return JSON.parse(response.text);
}

module.exports = { ekstrakAlamat };
