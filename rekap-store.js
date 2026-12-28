const fs = require('fs');
const path = require('path');

const FILE_REKAP = path.join(__dirname, 'rekap.json');
const FILE_TEMP = path.join(__dirname, 'rekap.json.tmp');

function loadRekap() {
  try {
    if (!fs.existsSync(FILE_REKAP)) return [];
    const raw = fs.readFileSync(FILE_REKAP, 'utf8').trim();
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error('Gagal baca rekap.json:', err.message);
    return [];
  }
}

// Atomic write: aman dari korup saat restart/mati mendadak
function saveRekapSafe(data) {
  const safeData = Array.isArray(data) ? data : [];
  fs.writeFileSync(FILE_TEMP, JSON.stringify(safeData, null, 2), 'utf8');
  fs.renameSync(FILE_TEMP, FILE_REKAP);
  return safeData;
}

function clearRekap() {
  return saveRekapSafe([]);
}

function toCsv(data) {
  const header = ['No', 'Tanggal', 'Lot', 'Username', 'Harga', 'Status'];
  const rows = data.map((item, i) => {
    const tgl = item.tanggal || item.date || '';
    const lot = String(item.lot || '').replace(/"/g, '""');
    const user = String(item.user || '').replace(/"/g, '""');
    const harga = Number(item.harga || 0);
    const status = String(item.status || '').replace(/"/g, '""');
    return [i + 1, `"${tgl}"`, `"${lot}"`, `"${user}"`, harga, `"${status}"`].join(',');
  });
  return [header.join(','), ...rows].join('\n');
}

module.exports = { loadRekap, saveRekapSafe, clearRekap, toCsv };
