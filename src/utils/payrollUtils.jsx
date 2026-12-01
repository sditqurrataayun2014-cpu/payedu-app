import React, { useState, useEffect } from 'react';
import { showAlert } from './dialogService';

// --- DATA DUMMY & KONSTANTA MASTER ---
export const TENURE_RATES = {
  2010: 1921768, 2011: 1812989, 2012: 1710367, 2013: 1613554, 2014: 1522221,
  2015: 1436057, 2016: 1354771, 2017: 1278086, 2018: 1205741, 2019: 1137492,
  2020: 1073105, 2021: 1012364, 2022: 955060, 2023: 901000, 2024: 850000
};

export const EDU_RATES = { 'S2': 400000, 'S1': 300000, 'Diploma': 200000, 'SMA/Pondok': 100000 };

export const JOB_CATEGORIES = ['Kepala Sekolah', 'Kepala Bidang', 'Kepala Sub Bidang', 'Wali Kelas', 'Guru', 'Staff', 'Operasional'];
export const JOB_ROLES = ['Kepala Sekolah', 'Wakil Kepala Sekolah', 'Waka. Sarpras', 'Tata Usaha', 'Waka. Humas', 'Waka. Kesiswaan Putra', 'Waka. Kesiswaan Putri', 'Waka. Kurikulum', 'Waka. Kesiswaan', 'Bendahara Bos', 'Koordinator Tahfidz Putra', 'Koordinator Tahfidz Putri', 'Koord. Bahasa', 'Wali Kelas', 'Guru Mapel', 'Satpam Sekolah Putra', 'Petugas Kebersihan', 'Pengabdian', 'Lainnya'];
export const KINERJA_LEVELS = ['Sangat Baik', 'Baik', 'Cukup', 'Kurang'];
export const KINERJA_RATES = { 'Sangat Baik': 100000, 'Baik': 50000, 'Cukup': 0, 'Kurang': 0 };
export const KOMPETENSI_FIELDS = ['Tahsin Qur\'an', 'Tahsin Tahfidz', 'Komputer Dan Administrasi', 'Bahasa Arab', 'Bahasa Inggris', 'Lainnya'];
export const KOMPETENSI_LEVELS = ['Sangat Ahli', 'Ahli', 'Cukup Ahli', 'Pra Ahli', 'Pemula'];
export const KOMPETENSI_LEVEL_RATES = { 'Sangat Ahli': 150000, 'Ahli': 100000, 'Cukup Ahli': 75000, 'Pra Ahli': 50000, 'Pemula': 25000 };
export const INSENTIF_LIST = ['Koordinator Tahfidz', 'Tugas Harian', 'Operator', 'Kajian & Tahta Guru', 'Pembantu Sarpras', 'Kebersihan Putra', 'Personalia', 'Notulen Rapat', 'Asisten Tu', 'Asisten Wali Kelas', 'Kebersihan & Security Putri', 'Asisten Operator', 'Penguji Tasmi', 'Penguji Kenaikan Iqro', 'Pengabdian', 'Buka/Kunci Pintu Sekolah Lk', 'Buka/Kunci Pintu Sekolah Pr', 'Guru GTT', 'Satpam Sekolah Putra', 'Lainnya'];
export const POTONGAN_LIST = ['Kasbon Sekolah', 'Cicilan Koperasi', 'Iuran PGRI', 'Dana Sosial', 'Pinjaman Rekan Guru', 'Pembayaran Barang', 'Lainnya'];
export const COLORS = ['#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6'];

// Kamus nama bulan bahasa Indonesia & Inggris untuk normalisasi tanggal kebal eror
export const MONTH_NAMES_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

export const MONTH_INDEX_MAP = {
  januari: 0, jan: 0, january: 0,
  februari: 1, feb: 1, february: 1,
  maret: 2, mar: 2, march: 2,
  april: 3, apr: 3,
  mei: 4, may: 4,
  juni: 5, jun: 5, june: 5,
  juli: 6, jul: 6, july: 6,
  agustus: 7, agu: 7, aug: 7, august: 7,
  september: 8, sep: 8, sept: 8,
  oktober: 9, okt: 9, oct: 9, october: 9,
  november: 10, nov: 10,
  desember: 11, des: 11, dec: 11, december: 11
};

// Cek status keaktifan pegawai
export const isTeacherActive = (t) => {
  if (!t) return false;
  const ws = String(t.workStatus || '').trim().toLowerCase();
  if (ws === 'non-aktif' || ws === 'tidak aktif' || ws === 'nonaktif' || ws === 'resign' || ws === 'keluar' || ws === 'berhenti') {
    return false;
  }
  const st = String(t.status || '').trim().toLowerCase();
  if (st === 'non-aktif' || st === 'tidak aktif' || st === 'nonaktif' || st === 'resign' || st === 'keluar' || st === 'berhenti') {
    return false;
  }
  return true;
};

// Helper Failsafe untuk Penyimpanan Lokal
export const safeStorageGet = (key, fallback) => {
  try {
    const item = localStorage.getItem(key);
    if (!item) return fallback;
    const parsed = JSON.parse(item);
    if (typeof parsed === 'string') {
      try { return JSON.parse(parsed); } catch(e) { return fallback; }
    }
    return parsed;
  } catch (e) {
    return fallback;
  }
};

export const safeStorageSet = (key, value) => {
  try {
    const str = typeof value === 'string' ? value : JSON.stringify(value);
    localStorage.setItem(key, str);
  } catch (e) {
    if (e.name === 'QuotaExceededError' || e.code === 22 || e.name === 'NS_ERROR_DOM_QUOTA_REACHED') {
      console.error(`Penyimpanan penuh saat mencoba menyimpan ${key}`);
      showAlert(`PERINGATAN KRITIKAL: Memori Penyimpanan Penuh!\n\nGagal menyimpan data baru. Memori penyimpanan browser Anda telah mencapai batas maksimal.\n\nSolusi: Buka menu Pengaturan > Sistem, lakukan "Backup Database", lalu bersihkan data lama.`);
    } else {
      console.error(`Gagal menyimpan ${key} ke LocalStorage:`, e);
    }
  }
};

export const getLocalIsoDate = (d = new Date()) => {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export const getCurrentCalendarPeriod = () => {
  try {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }).slice(0, 7);
  } catch {
    return getLocalIsoDate().slice(0, 7);
  }
};

export const normalizePeriodKey = (input) => {
  if (!input) return '';
  if (input instanceof Date && !isNaN(input.getTime())) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${input.getFullYear()}-${pad(input.getMonth() + 1)}`;
  }

  const str = String(input).trim();
  if (!str) return '';

  // 1. Format YYYY-MM or YYYY-MM-DD or YYYY/MM/DD or ISO timestamp
  const ymdMatch = str.match(/^(\d{4})[-/](\d{1,2})(?:[-/T].*)?$/);
  if (ymdMatch) {
    const year = parseInt(ymdMatch[1], 10);
    const month = parseInt(ymdMatch[2], 10);
    if (year >= 2000 && month >= 1 && month <= 12) {
      return `${year}-${String(month).padStart(2, '0')}`;
    }
  }

  // 2. Format MM-YYYY or MM/YYYY
  const myMatch = str.match(/^(\d{1,2})[-/](\d{4})$/);
  if (myMatch) {
    const month = parseInt(myMatch[1], 10);
    const year = parseInt(myMatch[2], 10);
    if (year >= 2000 && month >= 1 && month <= 12) {
      return `${year}-${String(month).padStart(2, '0')}`;
    }
  }

  // 3. Format "November 2026" or "20 November 2026"
  const textMatch = str.match(/(?:\d{1,2}\s+)?([a-zA-Z]+)\s+(\d{4})/);
  if (textMatch) {
    const mIdx = MONTH_INDEX_MAP[textMatch[1].toLowerCase()];
    const year = parseInt(textMatch[2], 10);
    if (mIdx !== undefined && year >= 2000) {
      return `${year}-${String(mIdx + 1).padStart(2, '0')}`;
    }
  }

  return '';
};

export const getJurnalEntryPeriodKey = (entry, fallbackPeriod = '') => {
  if (!entry) return normalizePeriodKey(fallbackPeriod);
  return (
    normalizePeriodKey(entry.periodKey) ||
    normalizePeriodKey(entry.tanggal) ||
    normalizePeriodKey(entry.tanggalStr) ||
    normalizePeriodKey(entry.createdAt) ||
    normalizePeriodKey(fallbackPeriod)
  );
};

export const getJurnalEntryIsoDate = (entry, fallbackPeriod = '') => {
  if (!entry) return '';
  const pad = (n) => String(n).padStart(2, '0');
  for (const cand of [entry.tanggal, entry.tanggalStr]) {
    if (!cand) continue;
    const str = String(cand).trim();
    const isoMatch = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (isoMatch) {
      return `${isoMatch[1]}-${pad(isoMatch[2])}-${pad(isoMatch[3])}`;
    }
    const textDayMatch = str.match(/^(\d{1,2})\s+([a-zA-Z]+)\s+(\d{4})/);
    if (textDayMatch) {
      const mIdx = MONTH_INDEX_MAP[textDayMatch[2].toLowerCase()];
      if (mIdx !== undefined) {
        return `${textDayMatch[3]}-${pad(mIdx + 1)}-${pad(textDayMatch[1])}`;
      }
    }
  }
  const period = getJurnalEntryPeriodKey(entry, fallbackPeriod);
  const dayNum = Number(entry.tgl);
  if (period && dayNum >= 1 && dayNum <= 31) {
    return `${period}-${pad(dayNum)}`;
  }
  return '';
};

export const getJurnalEntriesForPeriod = (teacher, periodKey, fallbackPeriod = '') => {
  const entries = Array.isArray(teacher?.payroll?.jurnalKbm) ? teacher.payroll.jurnalKbm : [];
  const normTarget = normalizePeriodKey(periodKey);
  if (!normTarget) return entries;
  return entries.filter(e => getJurnalEntryPeriodKey(e, fallbackPeriod) === normTarget);
};

export const formatRp = (angka) => {
  const num = Number(angka) || 0;
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(num);
};

export const formatInputRupiah = (val) => {
  if (val === null || val === undefined || val === '') return '';
  if (val === 0 || val === '0') return '0';
  const cleanStr = String(val).replace(/\D/g, '');
  if (!cleanStr) return '';
  return new Intl.NumberFormat('id-ID').format(cleanStr);
};

export const parseInputRupiah = (valStr) => {
  if (valStr === null || valStr === undefined || valStr === '') return 0;
  const cleanStr = String(valStr).replace(/\D/g, '');
  return cleanStr ? Number(cleanStr) : 0;
};

export function FormattedRupiahInput({ value, onChange, className = "", placeholder = "0", ...props }) {
  const [displayValue, setDisplayValue] = useState(() => formatInputRupiah(value));

  useEffect(() => {
    setDisplayValue(formatInputRupiah(value));
  }, [value]);

  const handleChange = (e) => {
    if (props.disabled || props.readOnly) return;
    const raw = e.target.value;
    const cleanNumber = raw.replace(/\D/g, '');
    const formatted = cleanNumber ? new Intl.NumberFormat('id-ID').format(cleanNumber) : '';
    setDisplayValue(formatted);
    if (onChange) {
      onChange(cleanNumber ? Number(cleanNumber) : '');
    }
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      value={displayValue}
      onChange={handleChange}
      placeholder={placeholder}
      className={className}
      {...props}
    />
  );
}

export const parseSmartDate = (dateStr) => {
  if (!dateStr) return null;
  if (dateStr instanceof Date && !isNaN(dateStr.getTime())) return dateStr;
  
  let str = String(dateStr).trim();
  if (!str || str === '-' || str.toLowerCase() === 'null' || str.toLowerCase() === 'undefined') return null;

  // Format YYYY-MM-DD
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(str)) {
    const [y, m, d] = str.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  // Format DD-MM-YYYY atau DD/MM/YYYY
  const dmyMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmyMatch) {
    const [_, d, m, y] = dmyMatch.map(Number);
    return new Date(y, m - 1, d);
  }

  // Format DD-Bulan-YYYY (misal: 10 Mei 2020 atau 10-May-2020)
  const bulanMap = { jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, jun: 6, jul: 7, agu: 8, ags: 8, sep: 9, okt: 10, oct: 10, nov: 11, des: 12, dec: 12 };
  const dmyTextMatch = str.toLowerCase().match(/^(\d{1,2})[\/\-\s]+([a-z]+)[\/\-\s]+(\d{2,4})$/);
  if (dmyTextMatch) {
    const d = Number(dmyTextMatch[1]);
    const bKey = dmyTextMatch[2].substring(0, 3);
    const m = bulanMap[bKey] || 1;
    let y = Number(dmyTextMatch[3]);
    if (y < 100) y = y > 30 ? 1900 + y : 2000 + y;
    return new Date(y, m - 1, d);
  }

  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) return parsed;
  return null;
};

export const formatDateId = (dateString, options = { day: 'numeric', month: 'long', year: 'numeric' }) => {
  if (!dateString || dateString === '-') return '-';
  const d = parseSmartDate(dateString);
  if (!d) return String(dateString);
  return d.toLocaleDateString('id-ID', options);
};

// Helper Super Cerdas Konversi Tanggal ke Format ISO (YYYY-MM-DD) untuk <input type="date">
export const formatToInputDate = (dateStr) => {
  if (!dateStr) return '';
  let str = String(dateStr).trim();
  
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  if (/^\d{4}-\d{2}-\d{2}T/.test(str)) return str.split('T')[0];
  
  const matchSlash = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (matchSlash) {
    return `${matchSlash[3]}-${matchSlash[2].padStart(2, '0')}-${matchSlash[1].padStart(2, '0')}`;
  }

  const bulanMap = { 
    'jan': '01', 'januari': '01',
    'feb': '02', 'februari': '02',
    'mar': '03', 'maret': '03',
    'apr': '04', 'april': '04',
    'mei': '05', 'may': '05',
    'jun': '06', 'juni': '06',
    'jul': '07', 'juli': '07',
    'agu': '08', 'agustus': '08', 'aug': '08',
    'sep': '09', 'september': '09',
    'okt': '10', 'oktober': '10', 'oct': '10',
    'nov': '11', 'november': '11',
    'des': '12', 'desember': '12', 'dec': '12' 
  };
  const parts = str.toLowerCase().split(/[\s\-]+/);
  if (parts.length >= 3) {
    const d = parts[0].padStart(2, '0');
    const m = bulanMap[parts[1]] || '01';
    let y = parts[2];
    if (y.length === 2) y = parseInt(y, 10) > 30 ? `19${y}` : `20${y}`;
    if (parseInt(d, 10) > 0 && parseInt(y, 10) > 1900) {
      return `${y}-${m}-${d}`;
    }
  }

  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    return parsed.toISOString().split('T')[0];
  }
  return '';
};

// Fungsi Helper untuk Terbilang (Mengubah Angka menjadi Teks)
export const terbilang = (angka) => {
  const bilangan = ["", "Satu", "Dua", "Tiga", "Empat", "Lima", "Enam", "Tujuh", "Delapan", "Sembilan", "Sepuluh", "Sebelas"];
  let temp = "";
  angka = Math.floor(Math.abs(Number(angka) || 0));
  if (angka < 12) {
    temp = " " + bilangan[angka];
  } else if (angka < 20) {
    temp = terbilang(angka - 10) + " Belas";
  } else if (angka < 100) {
    temp = terbilang(Math.floor(angka / 10)) + " Puluh" + terbilang(angka % 10);
  } else if (angka < 200) {
    temp = " Seratus" + terbilang(angka - 100);
  } else if (angka < 1000) {
    temp = terbilang(Math.floor(angka / 100)) + " Ratus" + terbilang(angka % 100);
  } else if (angka < 2000) {
    temp = " Seribu" + terbilang(angka - 1000);
  } else if (angka < 1000000) {
    temp = terbilang(Math.floor(angka / 1000)) + " Ribu" + terbilang(angka % 1000);
  } else if (angka < 1000000000) {
    temp = terbilang(Math.floor(angka / 1000000)) + " Juta" + terbilang(angka % 1000000);
  } else if (angka < 1000000000000) {
    temp = terbilang(Math.floor(angka / 1000000000)) + " Miliar" + terbilang(angka % 1000000000);
  }
  return temp;
};

export const simpleHash = (str) => {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0;
  }
  return 'qa_' + Math.abs(hash).toString(16);
};

export const generateUniqueId = (prefix = '') => {
  return `${prefix}${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
};

// Helper untuk mengurai berbagai format string periode menjadi Date object valid (Mencegah "Invalid Date")
export const parsePeriodToDate = (periodStr) => {
  if (!periodStr) return new Date();
  if (periodStr instanceof Date && !isNaN(periodStr.getTime())) return periodStr;

  const str = String(periodStr).trim();

  // 1. Cek format nama bulan + tahun, contoh: "Agustus 2026", "Juli 2026", "Des 2025"
  const textMatch = str.match(/^([a-zA-Z]+)\s+(\d{4})$/);
  if (textMatch) {
    const monthName = textMatch[1].toLowerCase();
    const year = parseInt(textMatch[2], 10);
    if (MONTH_INDEX_MAP[monthName] !== undefined && !isNaN(year)) {
      return new Date(year, MONTH_INDEX_MAP[monthName], 1);
    }
  }

  // 2. Cek format YYYY-MM atau YYYY/MM (contoh: "2026-08")
  const yyyyMmMatch = str.match(/^(\d{4})[-/](\d{1,2})$/);
  if (yyyyMmMatch) {
    const year = parseInt(yyyyMmMatch[1], 10);
    const month = parseInt(yyyyMmMatch[2], 10) - 1;
    if (!isNaN(year) && !isNaN(month) && month >= 0 && month <= 11) {
      return new Date(year, month, 1);
    }
  }

  // 3. Cek format MM-YYYY atau MM/YYYY (contoh: "08-2026")
  const mmYyyyMatch = str.match(/^(\d{1,2})[-/](\d{4})$/);
  if (mmYyyyMatch) {
    const month = parseInt(mmYyyyMatch[1], 10) - 1;
    const year = parseInt(mmYyyyMatch[2], 10);
    if (!isNaN(year) && !isNaN(month) && month >= 0 && month <= 11) {
      return new Date(year, month, 1);
    }
  }

  // 4. Standar Date parse (ISO string dsb)
  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    return parsed;
  }

  return new Date();
};

export const getFormattedPeriod = (periodStr) => {
  if (!periodStr) {
    const d = new Date();
    return d.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
  }

  const str = String(periodStr).trim();

  // Jika string SUDAH berformat "Bulan YYYY" (misal "Agustus 2026", "Juli 2026"), langsung rapikan dan kembalikan
  const textMatch = str.match(/^([a-zA-Z]+)\s+(\d{4})$/);
  if (textMatch) {
    const monthLower = textMatch[1].toLowerCase();
    const year = textMatch[2];
    if (MONTH_INDEX_MAP[monthLower] !== undefined) {
      const properMonth = MONTH_NAMES_ID[MONTH_INDEX_MAP[monthLower]];
      return `${properMonth} ${year}`;
    }
  }

  // Jika berformat "YYYY-MM"
  const ymMatch = str.match(/^(\d{4})-(\d{1,2})$/);
  if (ymMatch) {
    const year = ymMatch[1];
    const monthIdx = parseInt(ymMatch[2], 10) - 1;
    if (monthIdx >= 0 && monthIdx < 12) {
      return `${MONTH_NAMES_ID[monthIdx]} ${year}`;
    }
  }

  return str;
};

export const calculatePayroll = (teacher, settings) => {
  if (!teacher) return { tMasaKerja: 0, tJabatan: 0, tPendidikan: 0, tKompetensi: 0, bonusHadir: 0, potongTelat: 0, tDisiplin: 0, tKeluargaWife: 0, tKeluargaAnak: 0, tKeluarga: 0, tTambahan: 0, tMengajar: 0, jamDihitung: 0, jamPlus: 0, tPotonganLainnya: 0, totalKotor: 0, totalPotongan: 0, totalBersih: 0 };
  const p = teacher.payroll || {}; 
  const family = teacher.family || {}; 
  
  const isTetap = teacher.status === 'Tetap';
  
  let tMasaKerja = 0;
  const tmtYear = new Date(teacher.tmt || new Date()).getFullYear();
  
  let manualTenure = p.tunjanganMasaKerjaManual;
  if (manualTenure !== undefined && manualTenure !== null && manualTenure !== "") {
    tMasaKerja = Number(manualTenure) || 0; 
  } else if (!isTetap) {
    tMasaKerja = 0;
  } else {
    tMasaKerja = (settings?.masterRates?.TENURE_RATES || TENURE_RATES)[tmtYear] || 0;
  }

  const tJabatan = (p.jabatans || []).reduce((sum, j) => sum + (Number(j.nominal) || 0), 0);
  
  let tPendidikan = 0;
  if (!isTetap) {
    tPendidikan = 0;
  } else {
    let manualEdu = p.pendidikan?.nominalOverride;
    if (manualEdu === 0) manualEdu = '';
    tPendidikan = manualEdu !== undefined && manualEdu !== '' ? (Number(manualEdu) || 0) : ((settings?.masterRates?.EDU_RATES || EDU_RATES)[teacher.education] || 0);
  }
  
  const tKompetensi = (p.kompetensi || []).reduce((sum, item) => sum + (Number(item.nominal) || 0), 0);
  
  const realJam = Number(p.jamMengajar?.realisasi) || 0;
  const telat = Number(p.disiplin?.telat) || 0;
  const tepatWaktu = Math.max(0, realJam - telat);

  const bonusHadir = tepatWaktu * (Number(p.disiplin?.tarifHadir) || 0);
  const potongTelat = telat * (Number(p.disiplin?.tarifTelat) || 0);
  const tDisiplin = bonusHadir - potongTelat;

  let tKeluarga = 0, tKeluargaWife = 0, tKeluargaAnak = 0;
  if (!isTetap) {
    tKeluarga = 0; tKeluargaWife = 0; tKeluargaAnak = 0;
  } else {
    const tarifSuamiIstri = p.keluarga?.tarifSuamiIstri !== undefined && p.keluarga?.tarifSuamiIstri !== '' ? (Number(p.keluarga.tarifSuamiIstri) || 0) : 200000;
    const tarifAnak = p.keluarga?.tarifAnak !== undefined && p.keluarga?.tarifAnak !== '' ? (Number(p.keluarga.tarifAnak) || 0) : 100000;

    tKeluargaWife = Number(family.wife) === 1 ? tarifSuamiIstri : 0;
    tKeluargaAnak = Number(family.wife) === 1 ? (Number(family.children) || 0) * tarifAnak : 0;
    tKeluarga = tKeluargaWife + tKeluargaAnak;
  }

  const tTambahan = (p.insentifTambahan || []).reduce((sum, item) => sum + (Number(item.nominal) || 0), 0);
  const tPotonganLainnya = (p.potonganLainnya || []).reduce((sum, item) => sum + (Number(item.nominal) || 0), 0);
  
  const tInsidentalJam = (p.kegiatanInsidental || []).reduce((sum, item) => sum + (Number(item.jam) || 0), 0);

  let jamDihitung = 0;
  const targetWajib = p.jamMengajar?.wajib !== undefined && p.jamMengajar?.wajib !== '' ? (Number(p.jamMengajar.wajib) || 0) : (teacher.status === 'Tetap' ? 60 : 0);
  const jsjm = Number(p.jamMengajar?.jsjm) || 0; 
  const jamPlus = Number(p.jamMengajar?.jamPlus) || 0; 
  
  jamDihitung = Math.max(0, (realJam + jsjm) - targetWajib) + jamPlus + tInsidentalJam;
  
  const tMengajar = jamDihitung * (Number(p.jamMengajar?.tarifJPL) || 0);

  const totalKotor = tMasaKerja + tJabatan + tPendidikan + tKompetensi + bonusHadir + tKeluarga + tTambahan + tMengajar;
  const totalPotongan = potongTelat + tPotonganLainnya;
  const totalBersih = Math.max(0, totalKotor - totalPotongan);

  return {
    tMasaKerja, tJabatan, tPendidikan, tKompetensi, 
    bonusHadir, potongTelat, tDisiplin,
    tKeluargaWife, tKeluargaAnak, tKeluarga,
    tTambahan, tMengajar, jamDihitung, jamPlus,
    tPotonganLainnya,
    totalKotor, totalPotongan, totalBersih
  };
};

export const exportToPDF = (elementId, filename) => {
  return new Promise((resolve, reject) => {
    const element = document.getElementById(elementId);
    if (!element) {
      showAlert("Elemen dokumen tidak ditemukan.");
      return reject("Element not found");
    }
    
    const opt = {
      margin:       [4, 5, 4, 5],
      filename:     filename,
      image:        { type: 'jpeg', quality: 0.98 },
      html2canvas:  { 
        scale: 2, 
        useCORS: true, 
        logging: false, 
        scrollY: 0,
        windowWidth: 1024
      },
      jsPDF:        { unit: 'mm', format: 'a4', orientation: 'portrait' },
      pagebreak:    { mode: ['avoid-all', 'css', 'legacy'] }
    };

    const startExport = () => {
      window.html2pdf().set(opt).from(element).save().then(resolve).catch(err => {
         console.error("PDF Error:", err);
         showAlert("Gagal membuat PDF. Coba gunakan peramban (browser) lain atau periksa memori perangkat Anda.");
         reject(err);
      });
    };

    if (window.html2pdf) {
      startExport();
    } else {
      const script = document.createElement('script');
      script.src = 'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js';
      script.onload = startExport;
      script.onerror = () => {
         showAlert("Gagal memuat pustaka PDF. Periksa koneksi internet Anda.");
         reject(new Error("Failed to load html2pdf"));
      };
      document.head.appendChild(script);
    }
  });
};

export const sanitizeTeacherData = (t) => {
  if (!t || typeof t !== 'object') return t;
  let result = { ...t };

  if (typeof result.education === 'string' && result.education.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(result.education);
      if (parsed && typeof parsed === 'object') {
        const cleanEdu = parsed.education || parsed.payroll?.pendidikan?.tingkat || 'S1';
        result = {
          ...parsed,
          ...result,
          education: cleanEdu,
          pob: (result.pob && result.pob !== 'Tetap' && result.pob !== 'Tidak Tetap') ? result.pob : (parsed.pob || '-'),
          dob: result.dob || parsed.dob || '',
          status: (result.status === 'Tetap' || result.status === 'Tidak Tetap') ? result.status : (parsed.status || 'Tetap'),
          position: (result.position && result.position !== 'Tetap' && result.position !== 'Tidak Tetap') ? result.position : (parsed.position || 'Guru'),
          family: result.family || parsed.family || { wife: 0, children: 0 },
          payroll: result.payroll || parsed.payroll || {}
        };
      }
    } catch(e) {}
  }

  if (result.education && typeof result.education === 'object') {
    result.education = result.education.tingkat || 'S1';
  }

  if (!result.education || result.education === '-') {
    result.education = result.payroll?.pendidikan?.tingkat || 'S1';
  }
  if (!result.status || result.status === '-') {
    result.status = 'Tetap';
  }
  if (!result.position || result.position === '-') {
    result.position = result.payroll?.jabatans?.[0]?.detail || result.payroll?.jabatans?.[0]?.kategori || 'Guru';
  }

  return result;
};

export const getWibDateString = (dateObj = new Date()) => {
  try {
    const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
  } catch (e) {
    return '';
  }
};

export const parseLogTimestamp = (log) => {
  if (!log) return 0;
  if (log.timeRaw !== undefined && log.timeRaw !== null) {
    const tr = Number(log.timeRaw);
    if (!isNaN(tr) && tr > 0) return tr;
  }
  if (log.timestamp) {
    const numT = Number(log.timestamp);
    if (!isNaN(numT) && numT > 0) return numT;
    const isoT = new Date(log.timestamp).getTime();
    if (!isNaN(isoT) && isoT > 0) return isoT;
  }
  if (log.created_at) {
    const t = new Date(log.created_at).getTime();
    if (!isNaN(t) && t > 0) return t;
  }
  if (typeof log.id === 'string' && log.id.startsWith('log-')) {
    try {
      const b36 = log.id.replace('log-', '').substring(0, 8);
      const parsed = parseInt(b36, 36);
      if (!isNaN(parsed) && parsed > 1000000000000) return parsed;
    } catch (e) {}
  }
  if (log.time && typeof log.time === 'string') {
    try {
      const cleanTime = log.time.replace(/\s*WIB/i, '').replace(/pukul\s*/i, '').trim();
      const idMonths = {
        januari: 0, jan: 0,
        februari: 1, feb: 1,
        maret: 2, mar: 2,
        april: 3, apr: 3,
        mei: 4, may: 4,
        juni: 5, jun: 5,
        juli: 6, jul: 6,
        agustus: 7, agu: 7, ags: 7,
        september: 8, sep: 8,
        oktober: 9, okt: 9, oct: 9,
        november: 10, nov: 10,
        desember: 11, des: 11, dec: 11
      };
      const match = cleanTime.match(/(\d{1,2})\s+([a-zA-Z]+)\s+(\d{4})(?:[,\s]+(\d{1,2})[.:](\d{1,2}))?/);
      if (match) {
        const day = parseInt(match[1], 10);
        const monthKey = match[2].toLowerCase();
        const year = parseInt(match[3], 10);
        const hour = match[4] ? parseInt(match[4], 10) : 0;
        const minute = match[5] ? parseInt(match[5], 10) : 0;
        if (idMonths[monthKey] !== undefined) {
          return new Date(year, idMonths[monthKey], day, hour, minute).getTime();
        }
      }
      const directParsed = new Date(cleanTime).getTime();
      if (!isNaN(directParsed)) return directParsed;
    } catch (e) {}
  }
  return 0;
};

export const getLogDateWib = (log) => {
  const ts = parseLogTimestamp(log);
  if (ts > 0) return getWibDateString(new Date(ts));
  return '';
};

export const sortLoginLogs = (logs) => {
  if (!Array.isArray(logs)) return [];
  return [...logs].sort((a, b) => parseLogTimestamp(b) - parseLogTimestamp(a));
};

export const mergeLoginLogs = (listA = [], listB = [], maxTotal = 500) => {
  const map = new Map();
  const addItems = (items) => {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const key = item.id
        ? String(item.id)
        : `${item.name || ''}|${item.timeRaw || item.timestamp || item.created_at || item.time || ''}|${item.status || ''}`;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, item);
      } else {
        map.set(key, { ...existing, ...item });
      }
    }
  };
  addItems(listA);
  addItems(listB);

  const sorted = sortLoginLogs(Array.from(map.values()));
  if (sorted.length <= maxTotal) return sorted;

  const todayWib = getWibDateString();
  const result = [];
  for (let i = 0; i < sorted.length; i++) {
    const log = sorted[i];
    if (i < maxTotal || getLogDateWib(log) === todayWib) {
      result.push(log);
    }
  }
  return result;
};

export const calculateYearsFromDate = (dateStr) => {
  if (!dateStr || dateStr === '-') return '?';
  const d = parseSmartDate(dateStr);
  if (!d) return '?';
  const now = new Date();
  let years = now.getFullYear() - d.getFullYear();
  if (now.getMonth() < d.getMonth() || (now.getMonth() === d.getMonth() && now.getDate() < d.getDate())) {
    years--;
  }
  return years >= 0 ? years : '?';
};

export const generateTeacherId = (currentTeachers) => {
  if (!currentTeachers || currentTeachers.length === 0) return 'G01QA';
  let maxNum = 0;
  currentTeachers.forEach(t => {
    const match = String(t.id).match(/^G(\d+)QA$/);
    if (match) {
      const num = parseInt(match[1], 10);
      if (num > maxNum) maxNum = num;
    }
  });
  return `G${String(maxNum + 1).padStart(2, '0')}QA`;
};

// 🪄 FITUR MASTER & SETTINGS DEFAULT UNIVERSAL
export const defaultMasterRates = {
  TENURE_RATES: TENURE_RATES,
  EDU_RATES: EDU_RATES,
  JOB_CATEGORIES: JOB_CATEGORIES,
  JOB_ROLES: JOB_ROLES,
  KINERJA_LEVELS: KINERJA_LEVELS,
  KINERJA_RATES: KINERJA_RATES,
  KOMPETENSI_FIELDS: KOMPETENSI_FIELDS,
  KOMPETENSI_LEVELS: KOMPETENSI_LEVELS,
  KOMPETENSI_LEVEL_RATES: KOMPETENSI_LEVEL_RATES,
  INSENTIF_LIST: INSENTIF_LIST,
  POTONGAN_LIST: POTONGAN_LIST
};

export const defaultGeneralSettings = {
  appName: 'Manajemen Penggajian',
  foundationName: 'YAYASAN DAARUSSALAAM SERUYAN',
  schoolName: 'Sekolah Dasar Islam Terpadu (SD-IT)',
  principalName: 'ILWANI, S.Pd.I', 
  signatureUrl: '', 
  address: 'Jl. Diponegoro Gg. Makam Pahlawan Kuala Pembuang Seruyan',
  logoUrl: 'https://i.ibb.co.com/zVGjvWxV/httpsi-ibb-co-com-GQYf3-Hd81-removebg-preview-png.png',
  avatarMaleUrl: 'https://cdn3d.iconscout.com/3d/premium/thumb/muslim-man-avatar-5813358-4861183.png',
  avatarFemaleUrl: 'https://cdn3d.iconscout.com/3d/premium/thumb/muslim-woman-avatar-5813359-4861184.png',
  payrollStatus: 'Draft', 
  payrollPeriod: (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  })(),
  payrollInfoText: `Sistem penggajian di sekolah ini kami susun secara transparan dan berbasis kinerja. Berikut adalah pedoman dan komponen yang membentuk gaji bersih (Take Home Pay) Anda:

* Tunjangan Masa Kerja: Dihitung berdasarkan tahun Mulai Tugas (TMT) pengabdian Anda di sekolah ini.
* Tunjangan Masa Kerja: Diberikan kepada Guru/Pegawai yang berstatus TETAP. Adapun syarat untuk diangkat sebagai Guru/ Pegawai Tetap adalah minimal masa kerja 2 tahun.
* Tunjangan Pendidikan: Penyesuaian berdasarkan kualifikasi pendidikan terakhir (SMA/Diploma/S1/S2).
* Tunjangan Jabatan: Diberikan kepada pemangku amanah struktural sekolah (Kepsek, Waka, Wali Kelas, dll).
* Tunjangan Keluarga: Diberikan khusus bagi pegawai yang telah menikah (Tunjangan Suami/Istri & Anak).
* Insentif Kehadiran (Tepat Waktu): Apresiasi atas dedikasi dan kedisiplinan waktu kehadiran masuk kelas.
* Insentif Tugas Tambahan: Disesuaikan dengan penugasan dari Kepala Sekolah yang sifanya insidental atau tugas khusus lainnya.
* Pemotongan Kedisiplinan: Pengurangan nominal atas keterlambatan atau ketidakhadiran tanpa keterangan.
* Pemotongan Pinjaman: Angsuran otomatis untuk pelunasan Kasbon sekolah, iuran baju Guru, atau lainnya.
* Adapun Hal lainnya yang belum terakomodir di dalam sistem aplikasi penggajian ini, akan menyesuaikan dengan kebijakan Sekolah/Yayasan. (misalnya: Guru cuti, libur Panjang, dll.) yang berdampak terhadap rekapitulasi jam mengajar.

Jika terdapat ketidaksesuaian data (seperti jumlah kehadiran atau masa kerja), harap segera melapor ke bagian Tata Usaha (TU) Administrasi maksimal 1x24 jam sejak slip gaji diterbitkan/dikonfirmasi.`,
  masterRates: defaultMasterRates
};

// Standarisasi penulisan gelar akademik guru / pendidik sesuai kaidah EYD / PUEBI
export const formatTeacherName = (name) => {
  if (!name || typeof name !== 'string') return '';
  let str = name.trim();

  // Pemetaan gelar akademik standar EYD / PUEBI
  const degreeMap = [
    { pattern: /\bS\.?PD\.?I\b/gi, replacement: 'S.Pd.I' },
    { pattern: /\bS\.?PD\.?SD\b/gi, replacement: 'S.Pd.SD' },
    { pattern: /\bS\.?PD\.?AUD\b/gi, replacement: 'S.Pd.AUD' },
    { pattern: /\bS\.?PD\b\.?/gi, replacement: 'S.Pd.' },
    { pattern: /\bS\.?KOM\b\.?/gi, replacement: 'S.Kom.' },
    { pattern: /\bS\.?AG\b\.?/gi, replacement: 'S.Ag.' },
    { pattern: /\bS\.?E\b\.?/gi, replacement: 'S.E.' },
    { pattern: /\bS\.?SOS\.?I\b/gi, replacement: 'S.Sos.I' },
    { pattern: /\bS\.?SOS\b\.?/gi, replacement: 'S.Sos.' },
    { pattern: /\bS\.?T\b\.?/gi, replacement: 'S.T.' },
    { pattern: /\bS\.?SI\b\.?/gi, replacement: 'S.Si.' },
    { pattern: /\bS\.?PSI\b\.?/gi, replacement: 'S.Psi.' },
    { pattern: /\bS\.?H\b\.?/gi, replacement: 'S.H.' },
    { pattern: /\bS\.?SN\b\.?/gi, replacement: 'S.Sn.' },
    { pattern: /\bM\.?PD\.?I\b/gi, replacement: 'M.Pd.I' },
    { pattern: /\bM\.?PD\b\.?/gi, replacement: 'M.Pd.' },
    { pattern: /\bM\.?AG\b\.?/gi, replacement: 'M.Ag.' },
    { pattern: /\bM\.?SI\b\.?/gi, replacement: 'M.Si.' },
    { pattern: /\bM\.?KOM\b\.?/gi, replacement: 'M.Kom.' },
    { pattern: /\bM\.?M\b\.?/gi, replacement: 'M.M.' },
    { pattern: /\bDRS\b\.?/gi, replacement: 'Drs.' },
    { pattern: /\bDRA\b\.?/gi, replacement: 'Dra.' },
    { pattern: /\bA\.?MA\.?PD\b\.?/gi, replacement: 'A.Ma.Pd.' },
    { pattern: /\bA\.?MA\b\.?/gi, replacement: 'A.Ma.' },
    { pattern: /\bLC\b\.?/gi, replacement: 'Lc.' },
    { pattern: /\bGR\b\.?/gi, replacement: 'Gr.' },
  ];

  degreeMap.forEach(({ pattern, replacement }) => {
    str = str.replace(pattern, replacement);
  });

  // Bersihkan titik berlebih (misal S.Pd..)
  str = str.replace(/\.{2,}/g, '.');

  return str;
};

/**
 * 📚 DAFTAR MATA PELAJARAN STANDAR KBM
 * Diambil langsung dari acuan formulir resmi Absen Mengajar sekolah
 */
export const DEFAULT_MAPEL_KBM = [
  "TAHSIN",
  "TAHFIDZ",
  "ADAB ISLAM",
  "BAHASA ARAB",
  "AL-QUR'AN HADITS",
  "IBADAH PRAKTIS",
  "SEJARAH ISLAM",
  "FIQIH IBADAH",
  "TAUHID",
  "BAHASA INGGRIS",
  "MATEMATIKA",
  "PENDIDIKAN PANCASILA",
  "BAHASA INDONESIA",
  "IPAS",
  "SENI RUPA",
  "PJOK",
  "EKSTRAKURIKULER",
  "CLASS MEETING / EVENT",
  "LAINNYA"
];

/**
 * 🏫 DAFTAR KELAS KBM RESMI
 */
export const DEFAULT_KELAS_KBM = [
  "I A Putra", "I B Putra", "I C Putra", "I A Putri", "I B Putri",
  "II A Putra", "II B Putra", "II A Putri", "II B Putri",
  "III A Putra", "III B Putra", "III A Putri", "III B Putri",
  "IV A Putra", "IV B Putra", "IV A Putri", "IV B Putri",
  "V A Putra", "V B Putra", "V A Putri", "V B Putri",
  "VI Putra", "VI A Putri", "VI B Putri", "Semua Kelas"
];

/**
 * ⏰ DAFTAR PILIHAN JAM PEMBELAJARAN KE- (SESUAI GOOGLE FORM ASLI)
 */
export const DEFAULT_JAM_KBM = [
  { id: 1, label: "Jam 1", time: "07.00 - 07.35", full: "1 (07.00 - 07.35)" },
  { id: 2, label: "Jam 2", time: "07.35 - 08.10", full: "2 (07.35 - 08.10)" },
  { id: 3, label: "Jam 3", time: "08.10 - 08.45", full: "3 (08.10 - 08.45)" },
  { id: 4, label: "Jam 4", time: "09.00 - 09.35", full: "4 (09.00 - 09.35)" },
  { id: 5, label: "Jam 5", time: "09.35 - 10.10", full: "5 (09.35 - 10.10)" },
  { id: 6, label: "Jam 6", time: "10.25 - 11.00", full: "6 (10.25 - 11.00)" },
  { id: 7, label: "Jam 7", time: "11.00 - 11.35", full: "7 (11.00 - 11.35)" },
  { id: 8, label: "Jam 8", time: "15.00 - 15.35", full: "8 (15.00 - 15.35)" },
  { id: 9, label: "Jam 9", time: "15.35 - 16.10", full: "9 (15.35 - 16.10)" }
];

/**
 * 🧮 HELPER RINGKASAN JURNAL KBM & BEBAN KERJA GURU
 * Mengakumulasikan jam masuk kelas/mapel, halaqoh, piket kantor, piket sholat, rapat, dan saldo awal transisi
 */
export const calculateJurnalSummary = (teacher, options = {}) => {
  const p = teacher?.payroll || {};
  const normPeriod = normalizePeriodKey(options?.periodKey);
  const fallbackPeriod = normalizePeriodKey(options?.fallbackPeriod || '');
  const activePeriod = normalizePeriodKey(options?.activePayrollPeriod || options?.fallbackPeriod || '');

  const entries = normPeriod
    ? getJurnalEntriesForPeriod(teacher, normPeriod, fallbackPeriod)
    : (Array.isArray(p.jurnalKbm) ? p.jurnalKbm : []);

  let jamMasukKelas = 0;
  let jamHalaqoh = 0;
  let jamKbm = 0;
  let jamPiketKantor = 0;
  let jamPiketSholat = 0;
  let jamPiket = 0;
  let jamRapat = 0;
  let jamEskul = 0;
  let muhadatsahCount = 0;

  entries.forEach(e => {
    const mk = Number(e.jamMasukKelas);
    const hq = Number(e.jamHalaqoh);
    const pk = Number(e.jamPiketKantor);
    const ps = Number(e.jamPiketSholat);
    const rp = Number(e.jamRapat) || 0;
    const es = Number(e.jamEskul) || 0;

    // Kompatibilitas mundur jika entri lama hanya menyimpan jamKbm & jamPiket
    const hasDetailedKbm = !isNaN(mk) || !isNaN(hq);
    const actualMk = !isNaN(mk) ? mk : (Number(e.jamKbm) || 0);
    const actualHq = !isNaN(hq) ? hq : 0;
    const actualKbm = hasDetailedKbm ? (actualMk + actualHq) : (Number(e.jamKbm) || 0);

    const hasDetailedPiket = !isNaN(pk) || !isNaN(ps);
    const actualPk = !isNaN(pk) ? pk : (Number(e.jamPiket) || 0);
    const actualPs = !isNaN(ps) ? ps : 0;
    const actualPiket = hasDetailedPiket ? (actualPk + actualPs) : (Number(e.jamPiket) || 0);

    jamMasukKelas += actualMk;
    jamHalaqoh += actualHq;
    jamKbm += actualKbm;

    jamPiketKantor += actualPk;
    jamPiketSholat += actualPs;
    jamPiket += actualPiket;

    jamRapat += rp;
    jamEskul += es;

    if (e.hasMuhadatsah || e.muhadatsah) {
      muhadatsahCount += 1;
    }
  });

  // 🗣️ Konversi otomatis Muhadatsah: 15 menit per sesi, 1 JPL = 35 menit
  const totalMenitMuhadatsah = muhadatsahCount * 15;
  const jamMuhadatsah = Math.round(totalMenitMuhadatsah / 35);

  // Total jam KBM (meleburkan Masuk Kelas + Halaqoh + Konversi Muhadatsah ke Card 1)
  const totalJamKbm = jamKbm + jamMuhadatsah;

  const snapshotJam = normPeriod ? p.periodSnapshots?.[normPeriod]?.jamMengajar : undefined;
  const saldoAwal = snapshotJam !== undefined
    ? (Number(snapshotJam.saldoAwalJam) || 0)
    : ((!normPeriod || !activePeriod || normPeriod === activePeriod)
        ? (Number(p.jamMengajar?.saldoAwalJam) || 0)
        : 0);
  const totalAkumulasi = totalJamKbm + jamPiket + jamRapat + jamEskul + saldoAwal;

  return {
    entries,
    entriesCount: entries.length,
    jamMasukKelas,
    jamHalaqoh,
    muhadatsahCount,
    totalMenitMuhadatsah,
    jamMuhadatsah,
    jamKbm: totalJamKbm,
    rawJamKbm: jamKbm,
    jamPiketKantor,
    jamPiketSholat,
    jamPiket,
    jamRapat,
    jamEskul,
    saldoAwal,
    saldoAwalKet: snapshotJam?.saldoAwalKet || ((!normPeriod || !activePeriod || normPeriod === activePeriod) ? (p.jamMengajar?.saldoAwalKet || '') : ''),
    totalAkumulasi
  };
};

/**
 * Helper internal: menghitung matriks harian & realisasi dari daftar entri jurnal untuk 1 periode
 */
const computeJurnalPeriodMetrics = (periodEntries, baseHarianInput, baseRealisasiInput, saldoAwal, existingHarian = []) => {
  const baseHarian = Array.isArray(baseHarianInput) && baseHarianInput.length === 31
    ? [...baseHarianInput]
    : Array(31).fill('');
  const baseRealisasi = Number(baseRealisasiInput) || 0;

  if (periodEntries.length === 0 && saldoAwal === 0) {
    const cleanHarian = baseHarian.map((val, idx) => {
      const ext = String(existingHarian?.[idx] || '').toUpperCase();
      if (['S', 'I', 'A', 'C'].includes(ext) && !val) return ext;
      return val;
    });
    return {
      baseRealisasi,
      baseHarian,
      harian: cleanHarian,
      saldoAwalJam: 0,
      realisasi: baseRealisasi
    };
  }

  const currentHarian = [...baseHarian];
  const dailyMap = {};

  periodEntries.forEach(e => {
    const day = Number(e.tgl);
    if (day >= 1 && day <= 31) {
      const mk = Number(e.jamMasukKelas);
      const hq = Number(e.jamHalaqoh);
      const pk = Number(e.jamPiketKantor);
      const ps = Number(e.jamPiketSholat);
      const rp = Number(e.jamRapat) || 0;
      const es = Number(e.jamEskul) || 0;

      const hasDetailedKbm = !isNaN(mk) || !isNaN(hq);
      const entryKbm = hasDetailedKbm ? ((!isNaN(mk) ? mk : 0) + (!isNaN(hq) ? hq : 0)) : (Number(e.jamKbm) || 0);

      const hasDetailedPiket = !isNaN(pk) || !isNaN(ps);
      const entryPiket = hasDetailedPiket ? ((!isNaN(pk) ? pk : 0) + (!isNaN(ps) ? ps : 0)) : (Number(e.jamPiket) || 0);

      const dayTotal = entryKbm + entryPiket + rp + es;
      dailyMap[day] = (dailyMap[day] || 0) + dayTotal;
    }
  });

  for (let d = 1; d <= 31; d++) {
    const dayIdx = d - 1;
    if (dailyMap[d] !== undefined) {
      currentHarian[dayIdx] = dailyMap[d] > 0 ? dailyMap[d] : '';
    } else {
      const ext = String(existingHarian?.[dayIdx] || '').toUpperCase();
      if (['S', 'I', 'A', 'C'].includes(ext) && !currentHarian[dayIdx]) {
        currentHarian[dayIdx] = ext;
      }
    }
  }

  const totalMuhadatsahCount = periodEntries.filter(e => e.hasMuhadatsah || e.muhadatsah).length;
  const totalMuhadatsahJam = Math.round((totalMuhadatsahCount * 15) / 35);

  const totalJurnal = periodEntries.reduce((s, e) => {
    const mk = Number(e.jamMasukKelas);
    const hq = Number(e.jamHalaqoh);
    const pk = Number(e.jamPiketKantor);
    const ps = Number(e.jamPiketSholat);
    const rp = Number(e.jamRapat) || 0;
    const es = Number(e.jamEskul) || 0;

    const hasDetailedKbm = !isNaN(mk) || !isNaN(hq);
    const entryKbm = hasDetailedKbm ? ((!isNaN(mk) ? mk : 0) + (!isNaN(hq) ? hq : 0)) : (Number(e.jamKbm) || 0);

    const hasDetailedPiket = !isNaN(pk) || !isNaN(ps);
    const entryPiket = hasDetailedPiket ? ((!isNaN(pk) ? pk : 0) + (!isNaN(ps) ? ps : 0)) : (Number(e.jamPiket) || 0);

    return s + entryKbm + entryPiket + rp + es;
  }, 0) + totalMuhadatsahJam;

  let newRealisasi;
  if (saldoAwal > 0) {
    newRealisasi = totalJurnal + saldoAwal;
  } else {
    const sumHarian = currentHarian.reduce((sum, val) => sum + (Number(val) || 0), 0);
    newRealisasi = sumHarian > 0 ? (sumHarian + totalMuhadatsahJam) : (totalJurnal > 0 ? totalJurnal : baseRealisasi);
  }

  return {
    baseRealisasi,
    baseHarian,
    harian: currentHarian,
    saldoAwalJam: saldoAwal,
    realisasi: newRealisasi
  };
};

/**
 * 🔄 HELPER SINKRONISASI JURNAL KBM KE HARIAN & REALISASI GAJI
 * Mendukung partisi periode (YYYY-MM) sehingga entri bulan baru tidak merusak bulan penggajian yang tertunda/disahkan.
 */
export const syncTeacherJurnalKbm = (teacher, newJurnalList, saldoAwalOverride, options = {}) => {
  if (!teacher) return teacher;
  const p = teacher.payroll || {};
  const entries = Array.isArray(newJurnalList) ? newJurnalList : [];
  const activePeriod = normalizePeriodKey(options?.payrollPeriod) || getCurrentCalendarPeriod();
  const targetPeriod = normalizePeriodKey(options?.targetPeriod) || (options?.payrollPeriod ? activePeriod : '');

  // Jika dipanggil tanpa targetPeriod (kompatibilitas lama): sinkron ke top-level seperti sebelumnya
  const usePartition = Boolean(targetPeriod);
  const effectivePeriod = targetPeriod || activePeriod;
  const isUpdatingActivePeriod = !usePartition || effectivePeriod === activePeriod;

  const existingSnapshots = { ...(p.periodSnapshots || {}) };

  // Pastikan snapshot periode penggajian aktif tersimpan aman sebelum menyentuh periode lain
  if (usePartition && !existingSnapshots[activePeriod] && p.jamMengajar) {
    existingSnapshots[activePeriod] = {
      jamMengajar: { ...(p.jamMengajar || {}) },
      disiplin: { ...(p.disiplin || {}) },
      kegiatanInsidental: Array.isArray(p.kegiatanInsidental) ? [...p.kegiatanInsidental] : []
    };
  }

  const targetSnapshot = existingSnapshots[effectivePeriod] || {};
  const jamMengajarSource = isUpdatingActivePeriod
    ? (p.jamMengajar || targetSnapshot.jamMengajar || {})
    : (targetSnapshot.jamMengajar || {});

  const saldoAwal = saldoAwalOverride !== undefined
    ? (Number(saldoAwalOverride) || 0)
    : (Number(jamMengajarSource.saldoAwalJam) || 0);

  const periodEntries = usePartition
    ? entries.filter(e => getJurnalEntryPeriodKey(e, activePeriod) === effectivePeriod)
    : entries;

  const baseRealisasi = jamMengajarSource.baseRealisasi !== undefined
    ? Number(jamMengajarSource.baseRealisasi)
    : (isUpdatingActivePeriod ? (Number(jamMengajarSource.realisasi) || 0) : 0);

  const baseHarian = Array.isArray(jamMengajarSource.baseHarian) && jamMengajarSource.baseHarian.length === 31
    ? [...jamMengajarSource.baseHarian]
    : (isUpdatingActivePeriod && Array.isArray(jamMengajarSource.harian) && jamMengajarSource.harian.length === 31
        ? [...jamMengajarSource.harian]
        : Array(31).fill(''));

  const computed = computeJurnalPeriodMetrics(
    periodEntries,
    baseHarian,
    baseRealisasi,
    saldoAwal,
    jamMengajarSource.harian
  );

  const nextJamMengajarForPeriod = {
    wajib: jamMengajarSource.wajib !== undefined ? jamMengajarSource.wajib : p.jamMengajar?.wajib,
    jsjm: jamMengajarSource.jsjm !== undefined ? jamMengajarSource.jsjm : p.jamMengajar?.jsjm,
    tarifJPL: jamMengajarSource.tarifJPL !== undefined ? jamMengajarSource.tarifJPL : p.jamMengajar?.tarifJPL,
    jamPlus: jamMengajarSource.jamPlus !== undefined ? jamMengajarSource.jamPlus : (isUpdatingActivePeriod ? p.jamMengajar?.jamPlus : 0),
    ...jamMengajarSource,
    ...computed,
    ...(options?.saldoAwalKet !== undefined ? { saldoAwalKet: options.saldoAwalKet } : {})
  };

  existingSnapshots[effectivePeriod] = {
    ...targetSnapshot,
    jamMengajar: nextJamMengajarForPeriod,
    disiplin: targetSnapshot.disiplin || (isUpdatingActivePeriod ? { ...(p.disiplin || {}) } : { hadir: 0, telat: 0 })
  };

  return {
    ...teacher,
    payroll: {
      ...p,
      jurnalKbm: entries,
      periodSnapshots: existingSnapshots,
      // KRUSIAL: hanya ubah jamMengajar utama bila entri memang milik periode penggajian aktif!
      jamMengajar: isUpdatingActivePeriod ? nextJamMengajarForPeriod : (p.jamMengajar || {})
    }
  };
};

/**
 * Mengambil data absen & jam mengajar terisolasi untuk periode (YYYY-MM) tertentu
 */
export const getTeacherPeriodData = (teacher, periodKey, settings = {}) => {
  const p = teacher?.payroll || {};
  const activePeriod = normalizePeriodKey(settings?.payrollPeriod) || '';
  const targetKey = normalizePeriodKey(periodKey) || activePeriod || getCurrentCalendarPeriod();

  if (activePeriod && targetKey === activePeriod) {
    return {
      jamMengajar: p.jamMengajar || {},
      disiplin: p.disiplin || {},
      kegiatanInsidental: Array.isArray(p.kegiatanInsidental) ? p.kegiatanInsidental : []
    };
  }

  const snap = p.periodSnapshots?.[targetKey];
  const baseJam = p.jamMengajar || {};
  const baseDisiplin = p.disiplin || {};
  const fallbackPeriod = activePeriod || targetKey;
  const periodEntries = getJurnalEntriesForPeriod(teacher, targetKey, fallbackPeriod);

  if (snap) {
    const snapJam = snap.jamMengajar || {};
    return {
      jamMengajar: {
        wajib: snapJam.wajib !== undefined ? snapJam.wajib : baseJam.wajib,
        jsjm: snapJam.jsjm !== undefined ? snapJam.jsjm : baseJam.jsjm,
        tarifJPL: snapJam.tarifJPL !== undefined ? snapJam.tarifJPL : baseJam.tarifJPL,
        jamPlus: snapJam.jamPlus ?? 0,
        saldoAwalJam: snapJam.saldoAwalJam ?? 0,
        saldoAwalKet: snapJam.saldoAwalKet ?? '',
        ...snapJam,
        harian: Array.isArray(snapJam.harian) && snapJam.harian.length === 31 ? snapJam.harian : Array(31).fill(''),
        realisasi: Number(snapJam.realisasi) || 0
      },
      disiplin: {
        tarifHadir: baseDisiplin.tarifHadir,
        tarifTelat: baseDisiplin.tarifTelat,
        hadir: 0,
        telat: 0,
        ...(snap.disiplin || {})
      },
      kegiatanInsidental: Array.isArray(snap.kegiatanInsidental) ? snap.kegiatanInsidental : []
    };
  }

  const computed = periodEntries.length > 0
    ? computeJurnalPeriodMetrics(periodEntries, Array(31).fill(''), 0, 0)
    : { harian: Array(31).fill(''), realisasi: 0, saldoAwalJam: 0, baseRealisasi: 0, baseHarian: Array(31).fill('') };

  return {
    jamMengajar: {
      wajib: baseJam.wajib,
      jsjm: baseJam.jsjm,
      tarifJPL: baseJam.tarifJPL,
      jamPlus: 0,
      ...computed
    },
    disiplin: {
      tarifHadir: baseDisiplin.tarifHadir,
      tarifTelat: baseDisiplin.tarifTelat,
      hadir: 0,
      telat: 0
    },
    kegiatanInsidental: []
  };
};

/**
 * Memperbarui data absen & jam mengajar terisolasi untuk periode tertentu
 */
export const updateTeacherPeriodData = (teacher, periodKey, settings = {}, updaterFn) => {
  if (!teacher || typeof updaterFn !== 'function') return teacher;
  const p = teacher.payroll || {};
  const activePeriod = normalizePeriodKey(settings?.payrollPeriod) || getCurrentCalendarPeriod();
  const targetKey = normalizePeriodKey(periodKey) || activePeriod;
  const isUpdatingActive = targetKey === activePeriod;

  const existingSnapshots = { ...(p.periodSnapshots || {}) };
  if (!isUpdatingActive && !existingSnapshots[activePeriod] && p.jamMengajar) {
    existingSnapshots[activePeriod] = {
      jamMengajar: { ...(p.jamMengajar || {}) },
      disiplin: { ...(p.disiplin || {}) },
      kegiatanInsidental: Array.isArray(p.kegiatanInsidental) ? [...p.kegiatanInsidental] : []
    };
  }

  const currentData = getTeacherPeriodData(teacher, targetKey, settings);
  const nextData = updaterFn(currentData) || currentData;

  const nextJam = nextData.jamMengajar !== undefined ? nextData.jamMengajar : currentData.jamMengajar;
  const nextDisiplin = nextData.disiplin !== undefined ? nextData.disiplin : currentData.disiplin;

  existingSnapshots[targetKey] = {
    ...(existingSnapshots[targetKey] || {}),
    jamMengajar: nextJam,
    disiplin: nextDisiplin,
    kegiatanInsidental: nextData.kegiatanInsidental ?? existingSnapshots[targetKey]?.kegiatanInsidental ?? (isUpdatingActive ? (p.kegiatanInsidental || []) : [])
  };

  return {
    ...teacher,
    payroll: {
      ...p,
      periodSnapshots: existingSnapshots,
      ...(isUpdatingActive ? { jamMengajar: nextJam, disiplin: nextDisiplin } : {})
    }
  };
};

/**
 * Mempromosikan data periode berikutnya (misal Desember yang sudah mulai terisi saat November belum tutup buku)
 * menjadi data aktif utama ketika Admin selesai menekan Tutup Buku.
 */
export const promoteTeacherToNextPeriod = (teacher, closedPeriodKey, nextPeriodKey) => {
  if (!teacher) return teacher;
  const p = teacher.payroll || {};
  const normClosed = normalizePeriodKey(closedPeriodKey);
  const normNext = normalizePeriodKey(nextPeriodKey);
  const baseJam = p.jamMengajar || {};
  const baseDisiplin = p.disiplin || {};

  // Simpan snapshot final periode yang baru ditutup agar tetap konsisten
  const existingSnapshots = { ...(p.periodSnapshots || {}) };
  if (normClosed) {
    existingSnapshots[normClosed] = {
      jamMengajar: { ...baseJam },
      disiplin: { ...baseDisiplin },
      kegiatanInsidental: Array.isArray(p.kegiatanInsidental) ? [...p.kegiatanInsidental] : []
    };
  }

  // Pangkas hanya jurnal/snapshot yang terlalu tua (> 6 bulan) agar storage browser tetap lega
  const nextDateObj = parsePeriodToDate(normNext);
  const cutoffDate = new Date(nextDateObj.getFullYear(), nextDateObj.getMonth() - 6, 1);
  const cutoffKey = `${cutoffDate.getFullYear()}-${String(cutoffDate.getMonth() + 1).padStart(2, '0')}`;

  const preservedJurnal = (Array.isArray(p.jurnalKbm) ? p.jurnalKbm : []).filter(e => {
    const ek = getJurnalEntryPeriodKey(e, normClosed);
    return !ek || ek >= cutoffKey;
  });

  Object.keys(existingSnapshots).forEach(k => {
    if (k < cutoffKey) delete existingSnapshots[k];
  });

  // Ambil data periode berikutnya jika guru/admin sudah sempat mengisi sebelum tutup buku
  const nextPeriodData = getTeacherPeriodData(teacher, normNext, { payrollPeriod: '__snapshot_only__' });
  const nextJamSrc = nextPeriodData.jamMengajar || {};
  const nextDisiplinSrc = nextPeriodData.disiplin || {};

  const promotedJam = {
    ...baseJam,
    harian: Array.isArray(nextJamSrc.harian) && nextJamSrc.harian.length === 31 ? nextJamSrc.harian : Array(31).fill(''),
    realisasi: Number(nextJamSrc.realisasi) || 0,
    jamPlus: Number(nextJamSrc.jamPlus) || 0,
    saldoAwalJam: Number(nextJamSrc.saldoAwalJam) || 0,
    saldoAwalKet: nextJamSrc.saldoAwalKet || '',
    baseRealisasi: Number(nextJamSrc.baseRealisasi) || 0,
    baseHarian: Array.isArray(nextJamSrc.baseHarian) && nextJamSrc.baseHarian.length === 31 ? nextJamSrc.baseHarian : Array(31).fill(''),
    wajib: nextJamSrc.wajib !== undefined ? nextJamSrc.wajib : baseJam.wajib,
    jsjm: nextJamSrc.jsjm !== undefined ? nextJamSrc.jsjm : baseJam.jsjm,
    tarifJPL: nextJamSrc.tarifJPL !== undefined ? nextJamSrc.tarifJPL : baseJam.tarifJPL
  };

  const promotedDisiplin = {
    ...baseDisiplin,
    telat: Number(nextDisiplinSrc.telat) || 0,
    hadir: Number(nextDisiplinSrc.hadir) || 0
  };

  if (normNext) {
    existingSnapshots[normNext] = {
      ...(existingSnapshots[normNext] || {}),
      jamMengajar: promotedJam,
      disiplin: promotedDisiplin
    };
  }

  return {
    ...teacher,
    payroll: {
      ...p,
      jurnalKbm: preservedJurnal,
      periodSnapshots: existingSnapshots,
      jamMengajar: promotedJam,
      disiplin: promotedDisiplin
    }
  };
};

/**
 * Memeriksa apakah role / user termasuk akun Yayasan dengan akses Read-Only.
 */
export const isYayasanRole = (role) => String(role || '').trim().toLowerCase() === 'yayasan';

/**
 * Memeriksa apakah pengguna yang sedang login berstatus Read-Only.
 */
export const isReadOnlyUser = (user) => isYayasanRole(user?.role);




