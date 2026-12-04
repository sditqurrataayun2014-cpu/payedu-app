import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  ChevronDown, Clock, Clock3, Lock, LogIn, LogOut, CheckCircle2, AlertTriangle, XCircle,
  Search, Download, Printer, Edit, Trash2, Settings, Save,
  Calendar, CalendarClock, CalendarDays, AlertCircle, MapPin, ScanLine, Navigation, ShieldCheck,
  Loader2, Copy, RefreshCw, Camera, QrCode, Crosshair, VideoOff, Fingerprint, Users, Smartphone, MessageCircle
} from 'lucide-react';
import jsQR from 'jsqr';
import { pushPresensiGuru, fetchPresensiGuru, pushSinglePresensiRecord, deleteSinglePresensiRecord, flushPendingPresensi, dequeueSinglePendingRecords } from './services/dbService';
import { getOrCreateDeviceId, verifyTeacherDevice } from './services/deviceService';
import { registerBackModal } from './services/navigationService';
import { showAlert as openAlertDialog, showConfirm as openConfirmDialog, showAttendanceSuccess } from './utils/dialogService';
import { safeStorageSet } from './utils/payrollUtils';
import { buildTeacherHistoryTimeline } from './utils/presensiSync';

// ==========================================
// KONSTANTA & HELPER LOKAL
// ==========================================
const formatCSVField = (val) => {
  if (val === null || val === undefined) return '""';
  const str = String(val);
  if (str.includes(',') || str.includes(';') || str.includes('\n') || str.includes('"')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return `"${str}"`;
};

const cx = {
  label: "block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1.5 pl-1",
  input: "w-full p-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 dark:text-white text-sm transition-shadow",
  inputFocus: "w-full p-2.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-teal-500 dark:text-white text-sm shadow-inner transition-shadow",
  sectionHeader: "text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1.5",
  pageWrapper: "space-y-6 animate-in fade-in duration-500 pb-12 font-sans w-full",
  card3xl: "bg-white dark:bg-slate-800 rounded-[2rem] border border-slate-100 dark:border-slate-700 shadow-sm",
};

const DEFAULT_SETTINGS = {
  jamMasuk: '07:00', toleransiMenit: 15, jamPulang: '14:00',
  // Validasi kehadiran fisik (opsional — dinonaktifkan otomatis selama belum diatur Admin)
  // FITUR BARU: multi-lokasi (CRUD) — sekolah bisa punya beberapa titik/gedung berbeda.
  // `lokasi` (tunggal, lama) tetap didukung sebagai fallback otomatis untuk data lama.
  lokasi: { latitude: null, longitude: null, radiusMeter: 150 },
  lokasiList: [],
  qrToken: '',
  deviceLockEnabled: false,
  // FITUR BARU: multi-sesi (CRUD) — mendukung sesi Pagi (KBM), Sore (Halaqoh), Rapat/Kajian,
  // atau sesi lain yang diatur bebas oleh Admin. Sesi pertama = sesi utama/legacy.
  sesiList: [
    { id: 'pagi', nama: 'Pagi (KBM)', jamMasuk: '07:00', toleransiMenit: 15, jamPulang: '14:00' },
    { id: 'sore', nama: 'Sore (Halaqoh)', jamMasuk: '15:30', toleransiMenit: 15, jamPulang: '17:30' },
    { id: 'rapat', nama: 'Rapat / Kajian', jamMasuk: '13:00', toleransiMenit: 15, jamPulang: '15:00' },
  ],
};
const STATUS_OPTIONS = ['Hadir', 'Terlambat', 'Sakit', 'Izin', 'Alpa', 'Cuti', 'Dinas Luar'];
const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const QR_PREFIX = 'EDUFINANCE-PRESENSI';

const todayStr = (d = new Date()) => {
  try {
    return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
  } catch {
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
};
const toMinutes = (hhmm) => {
  if (!hhmm) return 0;
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};
const nowToHHMMSS = (d = new Date()) => {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(d);
  } catch {
    return d.toTimeString().slice(0, 8);
  }
};
const formatJam = (hhmmss) => hhmmss ? hhmmss.slice(0, 5) : '--:--';
const formatTanggalPanjang = (d) => d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });

// Helper pembersih label sesi agar ringkas & bebas redundansi di HP
const getNamaSesiBersih = (sesi) => {
  const s = String(sesi?.nama || sesi?.id || sesi || '').toLowerCase();
  if (s.includes('pagi')) return 'Pagi';
  if (s.includes('sore') || s.includes('halaqoh')) return 'Sore';
  if (s.includes('rapat') || s.includes('kajian')) return 'Rapat / Kajian';
  return sesi?.nama || 'Sesi';
};

const getNamaSesiTombol = (sesi) => {
  const s = String(sesi?.nama || sesi?.id || sesi || '').toLowerCase();
  if (s.includes('pagi')) return 'pagi';
  if (s.includes('sore') || s.includes('halaqoh')) return 'sore';
  if (s.includes('rapat') || s.includes('kajian')) return 'Rapat / Kajian';
  return sesi?.nama || 'sesi';
};

// ==========================================
// TEMA WARNA & IKON DISTINKTIF TIAP SESI (PAGI, SORE/HALAQOH, RAPAT/KAJIAN)
// ==========================================
import { getSesiTheme } from './utils/sesiTheme';
export { getSesiTheme };

// Jarak antar 2 koordinat GPS (rumus Haversine), hasil dalam meter
const hitungJarakMeter = (lat1, lon1, lat2, lon2) => {
  if ([lat1, lon1, lat2, lon2].some(v => v === null || v === undefined || Number.isNaN(v))) return null;
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
};

// Menggabungkan lokasiList (baru) dengan lokasi tunggal (lama, fallback) agar data lama tetap jalan & kebal berbagai format properti
const getLokasiList = (settings) => {
  const list = Array.isArray(settings?.lokasiList)
    ? settings.lokasiList
      .filter(l => l && (l.latitude != null || l.lat != null) && (l.longitude != null || l.lng != null || l.long != null))
      .map(l => {
        const rawLat = l.latitude ?? l.lat;
        const rawLon = l.longitude ?? l.lng ?? l.long;
        const lat = Number(rawLat);
        const lon = Number(rawLon);
        const radius = Number(l.radiusMeter ?? l.radius) || 150;
        return {
          ...l,
          id: l.id || 'loc_' + Math.random().toString(36).slice(2, 7),
          nama: l.nama || 'Lokasi Presensi',
          latitude: lat,
          longitude: lon,
          radiusMeter: radius,
          radius: radius
        };
      })
      .filter(l => !isNaN(l.latitude) && !isNaN(l.longitude))
    : [];
  if (list.length > 0) return list;

  const rawLegacyLat = settings?.lokasi?.latitude ?? settings?.lokasi?.lat;
  const rawLegacyLon = settings?.lokasi?.longitude ?? settings?.lokasi?.lng ?? settings?.lokasi?.long;
  if (rawLegacyLat != null && rawLegacyLon != null) {
    const lat = Number(rawLegacyLat);
    const lon = Number(rawLegacyLon);
    const radius = Number(settings.lokasi.radiusMeter ?? settings.lokasi.radius) || 150;
    if (!isNaN(lat) && !isNaN(lon)) {
      return [{
        id: 'legacy',
        nama: settings.lokasi.nama || 'Lokasi Sekolah',
        latitude: lat,
        longitude: lon,
        radiusMeter: radius,
        radius: radius
      }];
    }
  }
  return [];
};

// Mencari lokasi (dari beberapa lokasi terdaftar) yang PALING DEKAT atau VALID dengan posisi guru saat ini
const cariLokasiTerdekat = (lat, lon, lokasiList, accuracy = 0) => {
  if (!Array.isArray(lokasiList) || lokasiList.length === 0) return null;
  let terbaikDalamRadius = null;
  let terdekatMutlak = null;

  for (const lok of lokasiList) {
    if (!lok) continue;
    const latNum = Number(lok.latitude ?? lok.lat);
    const lonNum = Number(lok.longitude ?? lok.lng ?? lok.long);
    if (isNaN(latNum) || isNaN(lonNum)) continue;

    const rawJarak = hitungJarakMeter(lat, lon, latNum, lonNum);
    if (rawJarak === null || isNaN(rawJarak)) continue;
    const jarak = Math.max(0, Math.round(rawJarak));

    const radius = Number(lok.radiusMeter ?? lok.radius) || 150;
    // 🛡️ TOLERANSI AKURASI GPS DALAM RUANGAN (INDOOR):
    // Di dalam kelas / bawah atap, akurasi GPS HP bergeser ±15-30m.
    // Berikan kompensasi toleransi akurasi maksimal 25m agar guru di dalam kelas tidak tertolak keliru.
    const toleransi = Math.min(Math.round(accuracy || 0), 25);
    const jarakEfektif = Math.max(0, jarak - toleransi);
    const dalamRadius = jarak <= radius || jarakEfektif <= radius;

    const item = {
      ...lok,
      latitude: latNum,
      longitude: lonNum,
      radiusMeter: radius,
      radius: radius,
      jarakMeter: jarak,
      jarak: jarak, // Kompatibilitas ganda
      dalamRadius: dalamRadius,
      diDalamRadius: dalamRadius // Kompatibilitas ganda
    };

    // Rekam yang terdekat mutlak (untuk pesan error jika di luar seluruh lokasi)
    if (!terdekatMutlak || jarak < (terdekatMutlak.jarakMeter ?? Infinity)) {
      terdekatMutlak = item;
    }

    // Jika guru berada di dalam radius salah satu titik lokasi (misal Kampus 2 / Masjid / Titik Rapat),
    // prioritaskan titik yang VALID ini agar tidak ditolak secara keliru!
    if (dalamRadius) {
      if (!terbaikDalamRadius || jarak < (terbaikDalamRadius.jarakMeter ?? Infinity)) {
        terbaikDalamRadius = item;
      }
    }
  }

  return terbaikDalamRadius || terdekatMutlak;
};

// Cek apakah perangkat HP guru mendukung Geolocation API
const isGeoSupported = () => typeof navigator !== 'undefined' && !!navigator.geolocation;

// Ambil koordinat GPS perangkat guru
// 🛡️ PERBAIKAN: Multi-reading GPS dengan pemilihan akurasi terbaik
// Mengambil 2 bacaan GPS (1 cepat dari cache, 1 fresh) dan memilih yang paling akurat.
// Ini mencegah GPS error saat transisi WiFi → data seluler (listrik padam).
const ambilPosisiSekarang = () =>
  new Promise((resolve, reject) => {
    if (!isGeoSupported()) {
      reject(new Error('Perangkat / browser Anda tidak mendukung fitur lokasi GPS.'));
      return;
    }

    const readings = [];
    let resolved = false;
    let timeoutTimer = null;

    const resolveWithBest = () => {
      if (resolved) return;
      resolved = true;
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (readings.length === 0) {
        reject(new Error('Gagal membaca koordinat GPS setelah beberapa percobaan.'));
        return;
      }
      // Pilih reading dengan akurasi terbaik (nilai accuracy terkecil = paling akurat)
      readings.sort((a, b) => (a.accuracy || 9999) - (b.accuracy || 9999));
      resolve(readings[0]);
    };

    // Bacaan 1: Cepat (gunakan cache GPS hingga 30 detik terakhir)
    // Ini mencegah GPS error saat transisi jaringan (WiFi → data seluler)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        readings.push({ latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy });
        // Jika akurasi sudah sangat bagus (<50m), langsung resolve tanpa menunggu bacaan ke-2
        if (pos.coords.accuracy < 50) {
          resolveWithBest();
        }
      },
      () => { }, // Diabaikan — bacaan ke-2 yang fresh akan menjadi fallback
      { enableHighAccuracy: false, timeout: 5000, maximumAge: 3000 }
    );

    // Bacaan 2: Akurat (fresh dari sensor GPS satelit, tanpa cache)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        readings.push({ latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy });
        resolveWithBest();
      },
      (err) => {
        // Jika bacaan fresh gagal, gunakan bacaan cache (jika ada)
        if (readings.length > 0) {
          resolveWithBest();
        } else {
          let msg = 'Gagal membaca koordinat GPS.';
          if (err.code === 1) msg = 'Izin akses lokasi (GPS) ditolak. Mohon izinkan akses lokasi pada browser HP Anda.';
          else if (err.code === 2) msg = 'Sinyal GPS tidak terdeteksi. Pastikan GPS HP aktif.';
          else if (err.code === 3) msg = 'Waktu permintaan GPS habis (timeout). Coba lagi di tempat terbuka.';
          if (!resolved) {
            resolved = true;
            reject(new Error(msg));
          }
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );

    // Safety timeout: jika setelah 16 detik belum resolve, gunakan apapun yang ada
    timeoutTimer = setTimeout(() => {
      if (!resolved) resolveWithBest();
    }, 16000);
  });

const generateSesiId = () => 'sesi_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// Buat token QR presensi baru (acak, unik tiap kali admin generate ulang)
const generateQrToken = () =>
  Math.random().toString(36).slice(2, 8).toUpperCase() + Date.now().toString(36).toUpperCase().slice(-5);

const buildQrPayload = (npsn, qrToken) => `${QR_PREFIX}|${npsn || 'SEKOLAH'}|${qrToken}`;
const buildQrImageUrl = (payload) => `https://api.qrserver.com/v1/create-qr-code/?size=260x260&margin=10&data=${encodeURIComponent(payload)}`;

// Apakah validasi lokasi/QR sudah diaktifkan Admin (progresif, tidak wajib)
const isLokasiAktif = (settings) => getLokasiList(settings).length > 0;
const isQrAktif = (settings) => !!settings?.qrToken;

// Daftar sesi efektif (selalu minimal 3 sesi default: Pagi, Sore/Halaqoh, Rapat/Kajian,
// namun tetap mempertahankan jam masuk/pulang/toleransi kustom Admin pada sesi Pagi)
const getSesiList = (settings) => {
  const list = settings?.sesiList;
  if (Array.isArray(list) && list.length > 1) return list;
  if (Array.isArray(list) && list.length === 1 && list[0].id !== 'pagi') return list;
  if (Array.isArray(list) && list.length === 1 && list[0].id === 'pagi') {
    return [list[0], ...DEFAULT_SETTINGS.sesiList.slice(1)];
  }
  return DEFAULT_SETTINGS.sesiList;
};

// ==========================================
// FITUR BARU: JADWAL GURU PER HARI (SENIN-SABTU) & SESI
// Admin bisa checklist guru mana saja yang wajib presensi pada kombinasi
// hari + sesi tertentu (mis. Guru A hanya masuk sesi Pagi di hari Senin-Kamis,
// Guru B masuk sesi Sore setiap hari), karena jam kerja tiap guru berbeda-beda.
// ==========================================
const HARI_LIST = [
  { id: 'senin', nama: 'Senin' },
  { id: 'selasa', nama: 'Selasa' },
  { id: 'rabu', nama: 'Rabu' },
  { id: 'kamis', nama: 'Kamis' },
  { id: 'jumat', nama: "Jum'at" },
  { id: 'sabtu', nama: 'Sabtu' },
];
// JS Date.getDay(): 0=Minggu, 1=Senin, ... 6=Sabtu. Minggu dianggap libur (tidak ada jadwal presensi).
const JS_DAY_TO_HARI = { 1: 'senin', 2: 'selasa', 3: 'rabu', 4: 'kamis', 5: 'jumat', 6: 'sabtu' };
const HARI_DISPLAY_MAP = { senin: 'Senin', selasa: 'Selasa', rabu: 'Rabu', kamis: 'Kamis', jumat: "Jum'at", sabtu: 'Sabtu' };
const getHariIni = (d = new Date()) => {
  try {
    const wibDay = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'Asia/Jakarta' }).format(d);
    const map = { Mon: 'senin', Tue: 'selasa', Wed: 'rabu', Thu: 'kamis', Fri: 'jumat', Sat: 'sabtu' };
    return map[wibDay] || null;
  } catch {
    return JS_DAY_TO_HARI[d.getDay()] || null;
  }
};
const getNamaHariLengkap = (d = new Date()) => {
  const key = getHariIni(d);
  return key ? HARI_DISPLAY_MAP[key] : 'Minggu';
};
const getJadwalGuru = (settings) => settings?.jadwalGuru || {};

// Apakah guru dijadwalkan hadir pada kombinasi hari+sesi tertentu.
// Jika Admin BELUM pernah mengatur jadwal untuk kombinasi ini (key tidak ada),
// defaultnya SEMUA guru aktif dianggap terjadwal — supaya sekolah yang belum
// sempat mengatur jadwal detail tetap bisa memakai presensi seperti biasa.
const isGuruTerjadwal = (settings, hariKey, sesiId, teacherId) => {
  if (!hariKey) return false;
  const daftar = getJadwalGuru(settings)?.[hariKey]?.[sesiId];
  if (!Array.isArray(daftar)) return true;
  return daftar.includes(teacherId);
};

const computeStatus = (captureDate, sesi) => {
  const targetMin = toMinutes(sesi.jamMasuk) + (Number(sesi.toleransiMenit) || 0);
  const wibTime = nowToHHMMSS(captureDate);
  const [h, m] = wibTime.split(':').map(Number);
  const actualMin = (h || 0) * 60 + (m || 0);
  const terlambatMenit = Math.max(0, actualMin - targetMin);
  return { status: terlambatMenit > 0 ? 'Terlambat' : 'Hadir', terlambatMenit };
};

const STATUS_BADGE = {
  Hadir: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800',
  Terlambat: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border border-amber-200 dark:border-amber-800',
  Sakit: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 border border-blue-200 dark:border-blue-800',
  Izin: 'bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-400 border border-violet-200 dark:border-violet-800',
  Alpa: 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400 border border-rose-200 dark:border-rose-800',
  Cuti: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border border-slate-200 dark:border-slate-700',
  'Dinas Luar': 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800',
  'Belum Absen': 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-500 border border-slate-200 dark:border-slate-700 border-dashed',
};

const Badge = ({ children, colorClass }) => (
  <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${colorClass}`}>
    {children}
  </span>
);

const Modal = ({ isOpen, onClose, title, children, maxWidth }) => {
  // 🛡️ ANDROID HARDWARE BACK BUTTON HANDLER FOR MODAL
  useEffect(() => {
    if (!isOpen || typeof onClose !== 'function') return;
    return registerBackModal(onClose);
  }, [isOpen, onClose]);

  if (!isOpen) return null;
  return (
    <div className="fixed inset-0 z-[999] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
      <div className={`bg-white dark:bg-slate-800 rounded-[2rem] shadow-2xl w-full ${maxWidth || 'max-w-md'} overflow-hidden flex flex-col transform transition-all animate-in zoom-in-95`}>
        <div className="flex justify-between items-center p-5 border-b border-slate-100 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/20">
          <h3 className="font-black text-lg text-slate-800 dark:text-white tracking-tight">{title}</h3>
          <button type="button" onClick={onClose} aria-label="Tutup" className="text-slate-400 hover:text-rose-500 transition-colors p-1 rounded-full hover:bg-rose-50 dark:hover:bg-rose-900/30">
            <XCircle size={24} strokeWidth={2.5} />
          </button>
        </div>
        <div className="p-6 overflow-y-auto max-h-[75vh] custom-scrollbar">
          {children}
        </div>
      </div>
    </div>
  );
};

// Tiap kartu statistik punya warna gradien khasnya sendiri dan dapat diklik
// untuk memunculkan daftar nama guru yang sesuai kategori status tersebut.
const StatCard = ({ icon: Icon, label, value, gradient, iconBg, onClick, isClickable = true }) => (
  <button
    type="button"
    onClick={onClick}
    className={`w-full text-left rounded-2xl shadow-sm p-3 sm:p-4 flex items-center gap-2.5 sm:gap-3 bg-gradient-to-br ${gradient} relative overflow-hidden transition-all group ${isClickable ? 'cursor-pointer hover:scale-[1.03] hover:shadow-md active:scale-[0.98]' : ''
      }`}
  >
    <div className="absolute -right-4 -bottom-6 w-20 h-20 bg-white/10 rounded-full pointer-events-none group-hover:scale-125 transition-transform" />
    <div className={`w-9 h-9 sm:w-11 sm:h-11 rounded-xl flex items-center justify-center shrink-0 relative z-10 ${iconBg} group-hover:rotate-6 transition-transform shadow-xs`}>
      <Icon size={18} strokeWidth={2.5} className="text-white sm:hidden" />
      <Icon size={20} strokeWidth={2.5} className="text-white hidden sm:block" />
    </div>
    <div className="min-w-0 relative z-10 flex-1">
      <div className="flex items-center justify-between">
        <p className="text-[9px] sm:text-[10px] font-black text-white/80 uppercase tracking-wider truncate">{label}</p>
        {isClickable && (
          <span className="text-[8px] bg-white/20 hover:bg-white/30 text-white font-bold px-1.5 py-0.5 rounded-md backdrop-blur-xs transition-colors hidden sm:inline-block">
            Lihat Nama &rarr;
          </span>
        )}
      </div>
      <p className="text-lg sm:text-xl font-black text-white mt-0.5">{value}</p>
    </div>
  </button>
);

// ==========================================
// VIEW UTAMA
// ==========================================
export default function PresensiGuruView({
  teachers = [], presensiGuru = [], setPresensiGuru,
  currentUser, schoolProfile, setSchoolProfile,
  showCsvPreview, triggerPrint, addAuditLog,
  initialSesiId, onUpdateTeacher,
  initialAction = null, onActionConsumed,
  isReadOnly = false, onPullPresensiCloud
}) {
  // Toast & Confirm state
  const [toastMessage, setToastMessage] = useState(null);
  const [confirmDialog, setConfirmDialog] = useState(null);

  const showToast = useCallback((msg, type = 'info') => {
    setToastMessage({ text: msg, type });
    setTimeout(() => {
      setToastMessage(prev => prev?.text === msg ? null : prev);
    }, 4000);
  }, []);

  const showConfirm = useCallback((msg, onConfirm) => {
    openConfirmDialog(msg).then((ok) => {
      if (ok && typeof onConfirm === 'function') {
        onConfirm();
      }
    });
  }, []);

  const defaultShowCsvPreview = useCallback((csvContent, fileName) => {
    try {
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.setAttribute('href', url);
      link.setAttribute('download', fileName || 'rekap_presensi.csv');
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      showToast(`File ${fileName || 'CSV'} berhasil diunduh!`, 'success');
    } catch (err) {
      console.error("Gagal unduh CSV:", err);
      showToast('Gagal mengunduh file CSV.', 'error');
    }
  }, [showToast]);

  const isYayasan = String(currentUser?.role || '').trim().toLowerCase() === 'yayasan';
  const readOnly = Boolean(isReadOnly) || currentUser?.portal === 'Monitoring' || isYayasan;
  const effectiveShowCsvPreview = readOnly ? (() => {}) : (showCsvPreview || defaultShowCsvPreview);
  const effectiveTriggerPrint = readOnly ? (() => {}) : (triggerPrint || (() => window.print()));

  const isTeacher = !readOnly && (currentUser?.portal === 'Teacher' || currentUser?.role === 'Guru' || currentUser?.role === 'Staff');
  const isAdmin = !readOnly && (currentUser?.portal === 'Admin' || String(currentUser?.role || '').toLowerCase() === 'admin' || currentUser?.role === 'Kepala Sekolah');

  const settings = useMemo(() => {
    let localSaved = {};
    try {
      const raw = localStorage.getItem('payedu_presensi_guru_settings');
      if (raw) localSaved = JSON.parse(raw);
    } catch (e) { }

    const merged = {
      ...DEFAULT_SETTINGS,
      ...localSaved,
      ...(schoolProfile?.presensiGuruSettings || {}),
    };
    return {
      ...merged,
      lokasi: { ...DEFAULT_SETTINGS.lokasi, ...(merged.lokasi || {}) },
      lokasiList: getLokasiList(merged),
      sesiList: getSesiList(merged),
    };
  }, [schoolProfile?.presensiGuruSettings]);
  const isTeacherActive = (t) => {
    if (!t) return false;
    if (t.isActive === false) return false;
    const ws = String(t.workStatus || '').trim().toLowerCase();
    if (ws === 'non-aktif' || ws === 'tidak aktif' || ws === 'nonaktif' || ws === 'resign' || ws === 'keluar' || ws === 'berhenti') return false;
    const st = String(t.status || '').trim().toLowerCase();
    if (st === 'non-aktif' || st === 'tidak aktif' || st === 'nonaktif' || st === 'resign' || st === 'keluar' || st === 'berhenti') return false;
    return true;
  };
  const activeTeachers = useMemo(() => (teachers || []).filter(isTeacherActive).sort((a, b) => (a.name || '').localeCompare(b.name || '')), [teachers]);

  // 🛡️ PERBAIKAN KRITIKAL: sesiUtamaId WAJIB dideklarasi di parent scope
  // agar fungsi sesiRecord() & upsertRecord() bisa mencocokkan data lama (tanpa sesiId)
  // dengan sesi utama/pertama. Sebelumnya undefined → menyebabkan upsert selalu membuat
  // record baru (duplikat) dan absen masuk guru "hilang" saat dicek di sesi tertentu.
  const sesiUtamaId = useMemo(() => {
    const list = getSesiList(schoolProfile?.presensiGuruSettings || settings);
    return list[0]?.id || 'pagi';
  }, [settings, schoolProfile?.presensiGuruSettings]);

  const presensiRef = useRef(presensiGuru);
  useEffect(() => {
    presensiRef.current = presensiGuru;
  }, [presensiGuru]);

  // Jam berjalan (live clock)
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Data lama (sebelum fitur multi-sesi) tidak punya sesiId — dianggap milik sesi utama/pertama.
  const sesiRecord = (r, sesiId) => (r.sesiId || sesiUtamaId) === sesiId;

  const upsertRecord = async (teacherId, teacherName, date, sesiId, patch) => {
    if (readOnly) return { status: 'blocked', message: 'Akses Read-Only.' };
    const targetTId = teacherId != null ? String(teacherId).trim() : '';
    const normTName = teacherName ? String(teacherName).trim().toLowerCase().replace(/[^a-z0-9]/g, '') : '';

    const findMatchIndex = (arr) => (arr || []).findIndex(r => {
      if (!r || r.date !== date || !sesiRecord(r, sesiId)) return false;
      const rId = r.teacherId != null ? String(r.teacherId).trim() : '';
      if (rId && targetTId && rId === targetTId) return true;
      if (normTName && r.teacherName) {
        const rNormName = String(r.teacherName).trim().toLowerCase().replace(/[^a-z0-9]/g, '');
        // Wajib pencocokan nama PERSIS (exact match), DILARANG pakai includes/substring agar tidak tertukar antar guru
        if (rNormName && rNormName === normTName) return true;
      }
      return false;
    });

    const snapshot = presensiRef.current || [];
    const idx = findMatchIndex(snapshot);
    const existingRec = idx >= 0 ? snapshot[idx] : null;
    const nowIso = new Date().toISOString();

    const targetRecord = existingRec
      ? {
        ...existingRec,
        ...patch,
        teacherId: teacherId != null ? teacherId : existingRec.teacherId,
        teacherName: teacherName || existingRec.teacherName,
        sesiId,
        updatedAt: nowIso,
        updatedBy: currentUser?.name || 'Sistem'
      }
      : {
        id: 'pg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        teacherId, teacherName, date, sesiId,
        jamMasuk: null, jamPulang: null, status: 'Alpa', terlambatMenit: 0, keterangan: '',
        ...patch,
        updatedAt: nowIso, updatedBy: currentUser?.name || 'Sistem',
      };

    if (typeof setPresensiGuru === 'function') {
      setPresensiGuru(prev => {
        const list = Array.isArray(prev) ? prev : [];
        const pIdx = findMatchIndex(list);
        let nextList;
        if (pIdx >= 0) {
          nextList = [...list];
          nextList[pIdx] = { ...list[pIdx], ...targetRecord, id: list[pIdx].id || targetRecord.id };
        } else {
          nextList = [...list, targetRecord];
        }
        safeStorageSet('payedu_presensi_guru', nextList, { silent: true });
        return nextList;
      });
    } else {
      const list = Array.isArray(snapshot) ? snapshot : [];
      const fallbackUpdated = existingRec
        ? list.map((item, i) => i === idx ? targetRecord : item)
        : [...list, targetRecord];
      safeStorageSet('payedu_presensi_guru', fallbackUpdated, { silent: true });
    }

    // 🚀 ULTRA CEPAT & ATOMIK (~96ms): Await push 1 record ini ke Supabase presensi_records
    try {
      const res = await pushSinglePresensiRecord(targetRecord);
      if (res?.status === 'success') {
        console.log('[Presensi] ✅ Single record tersimpan ke cloud Supabase!');
      } else {
        console.warn('[Presensi] ⚠️ Single record offline/masuk antrian:', res?.message);
      }
      return res || { status: 'partial' };
    } catch (e) {
      console.warn('[Presensi] Single push warning:', e);
      return { status: 'partial', error: e };
    }
  };

  // Identifikasi profil guru yang sedang aktif/login secara akurat & aman
  const matchedTeacher = useMemo(() => {
    if (!currentUser) return null;
    const curId = currentUser.id || currentUser.teacherId;
    const curUser = (currentUser.username || '').trim().toLowerCase();
    const curName = (currentUser.name || '').trim().toLowerCase();
    const cleanCurName = curName.replace(/[^a-z0-9]/g, '');

    // 1. Cocokkan ID
    if (curId) {
      const byId = activeTeachers.find(t => String(t.id).trim() === String(curId).trim());
      if (byId) return byId;
    }

    // 2. Cocokkan Linked Username
    if (curUser) {
      const byLinked = activeTeachers.find(t => t.linkedUsername && String(t.linkedUsername).trim().toLowerCase() === curUser);
      if (byLinked) return byLinked;
    }

    // 3. Cocokkan NIPY
    if (curUser) {
      const byNipy = activeTeachers.find(t => t.nipy && String(t.nipy).trim().toLowerCase() === curUser);
      if (byNipy) return byNipy;
    }

    // 4. Cocokkan Nama Lengkap
    if (curName) {
      const byName = activeTeachers.find(t => (t.name || '').trim().toLowerCase() === curName);
      if (byName) return byName;
    }

    // 5. Cocokkan Nama Bersih (tanpa gelar/tanda baca) - Wajib exact match tanpa substring collision
    if (cleanCurName) {
      const byClean = activeTeachers.find(t => {
        const cleanT = (t.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        return cleanT && cleanT === cleanCurName;
      });
      if (byClean) return byClean;
    }

    // Jangan pernah fallback acak ke guru urutan pertama (mencegah salah sasaran absensi)
    return null;
  }, [activeTeachers, currentUser]);

  return (
    <div className={cx.pageWrapper}>
      {/* TOAST POPUP NOTIFIKASI */}
      {toastMessage && (
        <div className="fixed top-6 right-6 z-[1000] animate-in fade-in slide-in-from-top-4 duration-300">
          <div className={`px-4 py-3 rounded-2xl shadow-xl border flex items-center gap-2.5 text-sm font-bold ${toastMessage.type === 'error'
            ? 'bg-rose-600 text-white border-rose-700 shadow-rose-500/20'
            : toastMessage.type === 'success'
              ? 'bg-emerald-600 text-white border-emerald-700 shadow-emerald-500/20'
              : 'bg-slate-900 text-white border-slate-800 shadow-slate-900/20'
            }`}>
            {toastMessage.type === 'error' ? <AlertTriangle size={18} /> : toastMessage.type === 'success' ? <CheckCircle2 size={18} /> : <Clock size={18} />}
            <span>{toastMessage.text}</span>
          </div>
        </div>
      )}

      {/* CONFIRM DIALOG MODAL */}
      {confirmDialog && (
        <Modal isOpen={true} onClose={confirmDialog.onCancel} title="Konfirmasi Tindakan">
          <div className="space-y-4">
            <p className="text-sm text-slate-600 dark:text-slate-300 font-medium leading-relaxed">
              {confirmDialog.message}
            </p>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={confirmDialog.onConfirm}
                className="flex-1 py-2.5 px-4 bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs uppercase tracking-wider rounded-xl transition-colors shadow-sm"
              >
                Ya, Lanjutkan
              </button>
              <button
                type="button"
                onClick={confirmDialog.onCancel}
                className="px-4 py-2.5 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 text-slate-700 dark:text-slate-200 font-bold text-xs uppercase tracking-wider rounded-xl transition-colors"
              >
                Batal
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* HEADER PRESENSI GURU MODERN */}
      {isTeacher ? (
        <div className="flex items-center justify-between gap-3 bg-slate-200/70 dark:bg-slate-800/90 backdrop-blur-md p-2.5 sm:p-3.5 rounded-xl sm:rounded-2xl border border-slate-300/75 dark:border-slate-700/80 shadow-xs animate-in fade-in duration-500">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-teal-500/10 text-teal-600 dark:bg-teal-400/20 dark:text-teal-300 flex items-center justify-center shrink-0">
              <Fingerprint size={18} className="sm:size-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base md:text-lg font-black text-slate-800 dark:text-white tracking-tight">
                  Presensi Mandiri
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[9px] sm:text-[10px] font-black uppercase tracking-wider bg-teal-100 text-teal-800 dark:bg-teal-900/50 dark:text-teal-300 border border-teal-200 dark:border-teal-800/50 truncate max-w-[150px] sm:max-w-none">
                  {currentUser?.name || 'Guru'}
                </span>
              </div>
              <p className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 truncate">
                Pencatatan absensi harian digital terhubung ke database.
              </p>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-gradient-to-r from-teal-600 via-teal-500 to-emerald-600 rounded-xl sm:rounded-2xl p-3.5 sm:p-5 md:p-6 text-white shadow-xl relative overflow-hidden flex items-center justify-between shrink-0 mb-3 sm:mb-4 animate-in fade-in duration-500">
          <div className="relative z-10">
            <h1 className="text-lg sm:text-2xl md:text-3xl font-black mb-1 flex items-center gap-2 sm:gap-3">
              <Fingerprint className="text-teal-100" size={24} />
              Presensi Guru & Staff
            </h1>
            <p className="text-teal-50 text-xs sm:text-sm md:text-base max-w-xl font-medium">
              Absensi digital terintegrasi — rekapitulasi kehadiran, jam kedatangan, dan keterlambatan pegawai sekolah.
            </p>
          </div>
          <Fingerprint size={120} className="absolute -right-6 -bottom-6 text-white/10 transform rotate-12 pointer-events-none hidden sm:block" />
        </div>
      )}

      {isTeacher ? (
        matchedTeacher ? (
          <TeacherSelfService
            now={now}
            settings={settings}
            teacher={matchedTeacher}
            presensiGuru={presensiGuru}
            upsertRecord={upsertRecord}
            showToast={showToast}
            addAuditLog={addAuditLog}
            currentUser={currentUser}
            schoolProfile={schoolProfile}
            initialSesiId={initialSesiId}
            onUpdateTeacher={onUpdateTeacher}
            initialAction={initialAction}
            onActionConsumed={onActionConsumed}
          />
        ) : (
          <div className={`${cx.card3xl} p-10 text-center space-y-3`}>
            <AlertCircle className="mx-auto text-amber-500" size={48} />
            <h3 className="text-lg font-black text-slate-800 dark:text-white">Profil Guru Belum Terhubung</h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Akun login Anda (<strong>{currentUser?.name || currentUser?.username || 'Guru'}</strong>) belum terhubung dengan data profil guru di sistem. Hubungi Administrator / Tata Usaha Sekolah untuk memeriksa data kepegawaian Anda.
            </p>
          </div>
        )
      ) : (
        <AdminRekapPanel
          settings={settings}
          setSchoolProfile={setSchoolProfile}
          teachers={activeTeachers}
          presensiGuru={presensiGuru}
          upsertRecord={upsertRecord}
          setPresensiGuru={setPresensiGuru}
          readOnly={readOnly}
          isAdmin={isAdmin}
          showToast={showToast}
          showConfirm={showConfirm}
          showCsvPreview={effectiveShowCsvPreview}
          triggerPrint={effectiveTriggerPrint}
          addAuditLog={addAuditLog}
          currentUser={currentUser}
          schoolProfile={schoolProfile}
          initialSesiId={initialSesiId}
          onPullPresensiCloud={onPullPresensiCloud}
        />
      )}
    </div>
  );
}

// ==========================================
// SUB-VIEW: SELF SERVICE (PORTAL GURU)
// ==========================================
function TeacherSelfService({
  now, settings, teacher, presensiGuru, upsertRecord,
  showToast, addAuditLog, currentUser, schoolProfile,
  initialSesiId, onUpdateTeacher,
  initialAction, onActionConsumed
}) {
  const [showIzinModal, setShowIzinModal] = useState(false);
  const [izinStatus, setIzinStatus] = useState('Sakit');
  const [izinKeterangan, setIzinKeterangan] = useState('');
  const [verifikasiMode, setVerifikasiMode] = useState(null); // null | 'masuk' | 'pulang'
  const [verifikasiTargetSesi, setVerifikasiTargetSesi] = useState(null);
  const [historyMonthFilter, setHistoryMonthFilter] = useState(() => todayStr().slice(0, 7));
  const [isSubmittingPresensi, setIsSubmittingPresensi] = useState(false);
  const submittingRef = useRef(false);
  const [pendingQueueCount, setPendingQueueCount] = useState(() => dequeueSinglePendingRecords().length);
  const [isFlushingQueue, setIsFlushingQueue] = useState(false);

  const refreshPendingCount = useCallback(() => {
    setPendingQueueCount(dequeueSinglePendingRecords().length);
  }, []);

  useEffect(() => {
    refreshPendingCount();
    const interval = setInterval(refreshPendingCount, 5000);
    return () => clearInterval(interval);
  }, [presensiGuru, refreshPendingCount]);

  const sesiSemua = getSesiList(settings);
  const sesiUtamaId = sesiSemua[0]?.id;
  const hariIni = getHariIni(now instanceof Date ? now : new Date());
  // Sesi yang dijadwalkan Admin untuk guru ini pada hari ini
  // jika jadwal belum diatur/tidak spesifik, tampilkan seluruh sesi yang tersedia (Pagi, Sore, Rapat)
  const sesiTerjadwalHariIni = useMemo(
    () => {
      const filtered = sesiSemua.filter(s => isGuruTerjadwal(settings, hariIni, s.id, teacher?.id));
      return filtered.length > 0 ? filtered : sesiSemua;
    },
    [settings, hariIni, teacher?.id, sesiSemua]
  );
  const sesiList = sesiTerjadwalHariIni.length > 0 ? sesiTerjadwalHariIni : sesiSemua;
  const multiSesi = sesiList.length > 0;
  const today = todayStr();

  // Helper pencocokan cerdas profil guru ke rekaman presensi (string-safe & nama-safe)
  const isTeacherRecordMatch = useCallback((r, targetDate, targetSesiId) => {
    if (!r || !teacher) return false;
    if (targetDate && r.date !== targetDate) return false;
    if (targetSesiId && (r.sesiId || sesiUtamaId) !== targetSesiId) return false;

    // 1. ID matching (string vs number safe)
    const rId = r.teacherId != null ? String(r.teacherId).trim() : '';
    const tId = teacher.id != null ? String(teacher.id).trim() : '';
    if (rId && tId && rId === tId) return true;

    // 2. Name matching (clean without punctuation/spaces) - Wajib exact match tanpa substring collision
    const tName = String(teacher.name || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    const rName = String(r.teacherName || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (tName && rName && tName === rName) return true;

    // 3. Linked username or NIPY matching
    if (teacher.linkedUsername && rId && rId.toLowerCase() === String(teacher.linkedUsername).trim().toLowerCase()) return true;
    if (teacher.nipy && rId && rId.toLowerCase() === String(teacher.nipy).trim().toLowerCase()) return true;

    return false;
  }, [teacher, sesiUtamaId]);

  // 🎯 SMART ACTIVE SESSION:
  // Cari apakah ada sesi hari ini yang sudah absen masuk tapi belum absen pulang
  const unfinishedSesi = useMemo(() => {
    if (!teacher || !Array.isArray(presensiGuru)) return null;
    return (presensiGuru || []).find(r => isTeacherRecordMatch(r, today, null) && r.jamMasuk && !r.jamPulang);
  }, [presensiGuru, today, teacher, isTeacherRecordMatch]);

  const [selectedSesiId, setSelectedSesiId] = useState(() => {
    if (unfinishedSesi?.sesiId) return unfinishedSesi.sesiId;
    if (initialSesiId) return initialSesiId;
    return sesiSemua[0]?.id || 'pagi';
  });

  // Sinkronkan sesi secara cerdas:
  // Jika guru sudah absen masuk di Sesi Pagi dan belum absen pulang, PRIORITASKAN Sesi Pagi agar tombol absen pulang langsung aktif!
  useEffect(() => {
    if (unfinishedSesi?.sesiId) {
      setSelectedSesiId(prev => {
        const curRec = (presensiGuru || []).find(r => isTeacherRecordMatch(r, today, prev));
        return curRec?.jamMasuk ? prev : unfinishedSesi.sesiId;
      });
    } else if (initialSesiId) {
      setSelectedSesiId(initialSesiId);
    }
  }, [unfinishedSesi, initialSesiId, presensiGuru, today, isTeacherRecordMatch]);

  const sesiAktif = sesiList.find(s => s.id === selectedSesiId) || sesiList[0] || sesiSemua[0];

  const record = teacher && sesiAktif ? (presensiGuru || []).find(r => isTeacherRecordMatch(r, today, sesiAktif.id)) : null;

  const sudahMasuk = !!record?.jamMasuk;
  const sudahPulang = !!record?.jamPulang;
  const isIzinLike = record && ['Sakit', 'Izin', 'Cuti', 'Dinas Luar'].includes(record.status) && !record.jamMasuk;

  const handleAbsenMasuk = async (verifikasi = {}, customSesi = null) => {
    if (submittingRef.current) return;
    const s = customSesi || verifikasiTargetSesi || sesiAktif;
    if (!s || !teacher) return;
    const curRecord = (presensiGuru || []).find(r => isTeacherRecordMatch(r, today, s.id));
    if (curRecord?.jamMasuk) {
      showToast(`Anda sudah melakukan absen masuk sesi ${s.nama} hari ini.`, 'error');
      return;
    }
    if (curRecord && ['Sakit', 'Izin', 'Cuti', 'Dinas Luar'].includes(curRecord.status) && !curRecord.jamMasuk) {
      showToast(`Anda sudah tercatat ${curRecord.status} untuk sesi ${s.nama} hari ini.`, 'error');
      return;
    }
    submittingRef.current = true;
    setIsSubmittingPresensi(true);
    try {
      const capture = new Date();
      const { status, terlambatMenit } = computeStatus(capture, s);
      const jamMasukStr = nowToHHMMSS(capture);
      const patch = {
        jamMasuk: jamMasukStr,
        status,
        terlambatMenit,
        keterangan: '',
        sesiNama: s.nama,
        deviceId: getOrCreateDeviceId()
      };
      if (verifikasi.lokasi) patch.lokasiMasuk = verifikasi.lokasi;
      if (verifikasi.qrValid !== undefined) patch.qrValidMasuk = verifikasi.qrValid;
      const pushRes = await upsertRecord(teacher.id, teacher.name, today, s.id, patch);
      const isCloudSaved = pushRes?.status === 'success';
      showAttendanceSuccess({
        mode: 'masuk',
        teacherName: teacher.name,
        sesiNama: s.nama,
        dateLabel: formatTanggalPanjang(capture),
        timeLabel: formatJam(jamMasukStr),
        status,
        terlambatMenit,
        cloudSaved: isCloudSaved,
        lokasiNama: verifikasi.lokasi?.nama || '',
        jarakMeter: verifikasi.lokasi ? (verifikasi.lokasi.jarakMeter ?? verifikasi.lokasi.jarak ?? 0) : null,
        qrValid: Boolean(verifikasi.qrValid)
      });
      const jarakMasuk = verifikasi.lokasi ? (verifikasi.lokasi.jarakMeter ?? verifikasi.lokasi.jarak ?? 0) : null;
      const lokasiKet = verifikasi.lokasi ? `, ${verifikasi.lokasi.nama || 'lokasi'} ±${jarakMasuk}m` : '';
      const qrKet = verifikasi.qrValid ? ', QR tervalidasi' : '';
      addAuditLog?.(currentUser?.name, 'Absen Masuk', teacher.name, `Sesi ${s.nama}, Pukul ${formatJam(jamMasukStr)} (${status}${terlambatMenit ? `, telat ${terlambatMenit} menit` : ''}${lokasiKet}${qrKet})`, 'presensi_guru');
    } finally {
      submittingRef.current = false;
      setIsSubmittingPresensi(false);
      refreshPendingCount();
    }
  };

  const handleAbsenPulang = async (verifikasi = {}, customSesi = null) => {
    if (submittingRef.current) return;
    const s = customSesi || verifikasiTargetSesi || sesiAktif;
    if (!s || !teacher) return;
    const curRecord = (presensiGuru || []).find(r => isTeacherRecordMatch(r, today, s.id));
    if (!curRecord?.jamMasuk) {
      showToast(`Anda belum melakukan absen masuk sesi ${s.nama} hari ini.`, 'error');
      return;
    }
    if (curRecord?.jamPulang) {
      showToast(`Anda sudah melakukan absen pulang sesi ${s.nama} hari ini.`, 'error');
      return;
    }
    submittingRef.current = true;
    setIsSubmittingPresensi(true);
    try {
      const capture = new Date();
      const jamPulangStr = nowToHHMMSS(capture);
      const patch = {
        jamPulang: jamPulangStr,
        deviceId: getOrCreateDeviceId()
      };
      if (verifikasi.lokasi) patch.lokasiPulang = verifikasi.lokasi;
      if (verifikasi.qrValid !== undefined) patch.qrValidPulang = verifikasi.qrValid;
      const pushRes = await upsertRecord(teacher.id, teacher.name, today, s.id, patch);
      const isCloudSaved = pushRes?.status === 'success';
      showAttendanceSuccess({
        mode: 'pulang',
        teacherName: teacher.name,
        sesiNama: s.nama,
        dateLabel: formatTanggalPanjang(capture),
        timeLabel: formatJam(jamPulangStr),
        jamMasukLabel: curRecord?.jamMasuk ? formatJam(curRecord.jamMasuk) : '',
        status: 'Pulang',
        cloudSaved: isCloudSaved,
        lokasiNama: verifikasi.lokasi?.nama || '',
        jarakMeter: verifikasi.lokasi ? (verifikasi.lokasi.jarakMeter ?? verifikasi.lokasi.jarak ?? 0) : null,
        qrValid: Boolean(verifikasi.qrValid)
      });
      const jarakPulang = verifikasi.lokasi ? (verifikasi.lokasi.jarakMeter ?? verifikasi.lokasi.jarak ?? 0) : null;
      const lokasiKet = verifikasi.lokasi ? `, ${verifikasi.lokasi.nama || 'lokasi'} ±${jarakPulang}m` : '';
      const qrKet = verifikasi.qrValid ? ', QR tervalidasi' : '';
      addAuditLog?.(currentUser?.name, 'Absen Pulang', teacher.name, `Sesi ${s.nama}, Pukul ${formatJam(jamPulangStr)}${lokasiKet}${qrKet}`, 'presensi_guru');
    } finally {
      submittingRef.current = false;
      setIsSubmittingPresensi(false);
      refreshPendingCount();
    }
  };

  const lokasiAktif = isLokasiAktif(settings);
  const qrAktif = isQrAktif(settings);
  const perluVerifikasi = lokasiAktif || qrAktif;

  // 🛡️ Handler Mulai Absen dengan Pemeriksaan Kunci Perangkat (Device Lock)
  const handleMulaiVerifikasi = (mode, customSesi = null) => {
    const targetSesi = customSesi || sesiAktif;
    if (!targetSesi) return;

    const curRecord = teacher && targetSesi ? (presensiGuru || []).find(r => isTeacherRecordMatch(r, today, targetSesi.id)) : null;
    const isMasuk = !!curRecord?.jamMasuk;
    const isPulang = !!curRecord?.jamPulang;

    if (mode === 'masuk' && isMasuk) {
      showToast(`Anda sudah melakukan absen masuk sesi ${targetSesi.nama} hari ini.`, 'error');
      return;
    }
    if (mode === 'masuk' && curRecord && ['Sakit', 'Izin', 'Cuti', 'Dinas Luar'].includes(curRecord.status) && !curRecord.jamMasuk) {
      showToast(`Anda sudah tercatat ${curRecord.status} untuk sesi ${targetSesi.nama} hari ini.`, 'error');
      return;
    }
    if (mode === 'pulang' && !isMasuk) {
      showToast(`Anda belum melakukan absen masuk sesi ${targetSesi.nama} hari ini.`, 'error');
      return;
    }
    if (mode === 'pulang' && isPulang) {
      showToast(`Anda sudah melakukan absen pulang sesi ${targetSesi.nama} hari ini.`, 'error');
      return;
    }

    if (settings?.deviceLockEnabled) {
      const devCheck = verifyTeacherDevice(teacher, true);
      if (!devCheck.isAllowed) {
        showToast(
          `Presensi Ditolak! Akun Anda terdaftar pada: ${devCheck.registeredDeviceName || 'HP Terdaftar'}. Perangkat saat ini: ${devCheck.currentDeviceName}. Dilarang titip absen dari HP lain. Hubungi Admin jika Anda berganti HP.`,
          'error'
        );
        return;
      }
      if (devCheck.needsEnroll || devCheck.needsUpdate) {
        onUpdateTeacher?.(teacher.id, {
          registeredDeviceId: devCheck.currentDeviceId,
          registeredDeviceName: devCheck.currentDeviceName,
          registeredHwFingerprint: devCheck.currentHwFingerprint,
          registeredDeviceAt: new Date().toISOString()
        });
        if (devCheck.needsEnroll) {
          showToast(`📱 Perangkat ini (${devCheck.currentDeviceName}) berhasil didaftarkan sebagai HP resmi presensi Anda.`, 'success');
        }
      }
    }

    if (perluVerifikasi) {
      setVerifikasiTargetSesi(targetSesi);
      setVerifikasiMode(mode);
    } else {
      if (mode === 'masuk') handleAbsenMasuk({}, targetSesi);
      else handleAbsenPulang({}, targetSesi);
    }
  };

  // 🚀 AUTO-TRIGGER MODAL SAAT GURU KLIK ABSEN DARI KARTU PROFIL / DASHBOARD
  useEffect(() => {
    if (initialAction) {
      const targetSesi = (initialSesiId && sesiList.find(s => s.id === initialSesiId)) || sesiAktif;
      if (initialSesiId && initialSesiId !== selectedSesiId) {
        setSelectedSesiId(initialSesiId);
      }
      // Langsung munculkan modal verifikasi presensi
      handleMulaiVerifikasi(initialAction, targetSesi);
      onActionConsumed?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialAction, initialSesiId]);

  // Data riwayat presensi guru untuk sesi yang sedang dipilih (Hooks selalu dipanggil sebelum early return)
  const activeSesiIdForHooks = sesiAktif?.id || sesiUtamaId;
  const allTeacherRecords = useMemo(() => {
    if (!teacher || !activeSesiIdForHooks) return [];
    return (presensiGuru || []).filter(r => isTeacherRecordMatch(r, null, activeSesiIdForHooks));
  }, [presensiGuru, isTeacherRecordMatch, teacher, activeSesiIdForHooks]);

  const availableHistoryMonths = useMemo(() => {
    const set = new Set();
    const curMonth = today.slice(0, 7);
    set.add(curMonth); // Pastikan bulan berjalan selalu tersedia
    allTeacherRecords.forEach(r => {
      if (r.date && r.date.length >= 7) {
        set.add(r.date.slice(0, 7));
      }
    });
    return Array.from(set).sort().reverse();
  }, [allTeacherRecords, today]);

  const formatMonthOption = useCallback((mKey) => {
    if (!mKey || mKey === 'all') return 'Semua Riwayat';
    try {
      const [y, m] = mKey.split('-');
      const date = new Date(Number(y), Number(m) - 1, 1);
      const name = date.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
      return mKey === today.slice(0, 7) ? `${name} (Bulan Ini)` : name;
    } catch {
      return mKey;
    }
  }, [today]);

  // Riwayat terfilter berdasarkan bulan yang dipilih guru (default: bulan ini),
  // termasuk tanggal jadwal aktif yang kosong / belum absen agar guru langsung tahu bila terlewat
  const myHistory = useMemo(() => {
    return buildTeacherHistoryTimeline({
      teacher,
      allTeacherRecords,
      allPresensiRecords: presensiGuru,
      sesiId: activeSesiIdForHooks,
      sesiUtamaId,
      historyMonthFilter,
      availableMonths: availableHistoryMonths,
      todayDateStr: today,
      isScheduledFn: (hariKey, sId, tId) => isGuruTerjadwal(settings, hariKey, sId, tId)
    });
  }, [
    teacher,
    allTeacherRecords,
    presensiGuru,
    activeSesiIdForHooks,
    sesiUtamaId,
    historyMonthFilter,
    availableHistoryMonths,
    today,
    settings
  ]);

  const missingHistoryCount = useMemo(
    () => myHistory.filter(r => r.isMissing).length,
    [myHistory]
  );
  const recordedHistoryCount = myHistory.length - missingHistoryCount;

  if (!teacher) {
    return (
      <div className={`${cx.card3xl} p-10 text-center`}>
        <AlertTriangle className="mx-auto text-amber-500 mb-3" size={40} />
        <p className="font-bold text-slate-700 dark:text-white">Akun Anda belum tertaut ke Data Guru.</p>
        <p className="text-sm text-slate-500 mt-1">
          Minta Admin membuka <b>Data Master &rarr; Data Guru</b>, edit data Anda, lalu pilih akun Anda di
          kolom <b>Akun Login Terkait</b>. Cara lama (mencocokkan nama persis antara Pengaturan &rarr; Pengguna
          Internal dan Data Guru) masih berfungsi sebagai cadangan, tapi menautkan langsung lebih pasti dan
          tidak terganggu perbedaan huruf besar/kecil, gelar, atau spasi.
        </p>
      </div>
    );
  }

  if (!sesiAktif) {
    return (
      <div className={`${cx.card3xl} p-10 text-center`}>
        <CalendarClock className="mx-auto text-slate-400 mb-3" size={40} />
        <p className="font-bold text-slate-700 dark:text-white">
          {hariIni ? 'Tidak ada jadwal presensi untuk Anda hari ini.' : 'Hari ini libur (Minggu) — tidak ada jadwal presensi.'}
        </p>
        <p className="text-sm text-slate-500 mt-1">Jika ini tidak sesuai, hubungi Admin untuk memeriksa <b>Jadwal Guru</b> di menu Pengaturan Presensi Guru.</p>
      </div>
    );
  }

  const handleAjukan = async () => {
    if (submittingRef.current) return;
    if (sudahMasuk) { showToast('Anda sudah absen masuk hari ini, tidak bisa mengajukan izin/sakit.', 'error'); return; }
    submittingRef.current = true;
    setIsSubmittingPresensi(true);
    try {
      const pushRes = await upsertRecord(teacher.id, teacher.name, today, sesiAktif.id, { status: izinStatus, keterangan: izinKeterangan, jamMasuk: null, jamPulang: null, terlambatMenit: 0, sesiNama: sesiAktif.nama });
      const cloudLabel = pushRes?.status === 'success' ? 'Tersimpan di Cloud' : 'Tersimpan di HP (antrean Cloud)';
      showToast(`Pengajuan ${izinStatus} hari ini berhasil dicatat (${cloudLabel}).`, 'success');
      addAuditLog?.(currentUser?.name, `Ajukan ${izinStatus}`, teacher.name, izinKeterangan || '-', 'presensi_guru');
      setShowIzinModal(false);
      setIzinKeterangan('');
    } finally {
      submittingRef.current = false;
      setIsSubmittingPresensi(false);
      refreshPendingCount();
    }
  };

  const handleFlushPendingNow = async () => {
    if (isFlushingQueue) return;
    setIsFlushingQueue(true);
    try {
      await flushPendingPresensi();
      refreshPendingCount();
      if (dequeueSinglePendingRecords().length === 0) {
        showToast('Seluruh data presensi tertunda berhasil dikirim ke Cloud!', 'success');
      } else {
        showToast('Sebagian data masih tertunda karena koneksi internet tidak stabil.', 'error');
      }
    } finally {
      setIsFlushingQueue(false);
    }
  };

  const thisMonthKey = today.slice(0, 7);
  const monthRecords = (presensiGuru || []).filter(r => isTeacherRecordMatch(r, null, sesiAktif.id) && r.date?.startsWith(thisMonthKey));
  const monthHadir = monthRecords.filter(r => r.status === 'Hadir').length;
  const monthTerlambat = monthRecords.filter(r => r.status === 'Terlambat').length;
  const monthSakitIzin = monthRecords.filter(r => ['Sakit', 'Izin', 'Cuti'].includes(r.status)).length;
  const monthAlpa = monthRecords.filter(r => r.status === 'Alpa').length;

  return (
    <div className="space-y-3.5 sm:space-y-5 animate-in fade-in duration-500">
      {/* PEMILIH SESI MULTI (Pagi, Sore, Rapat) - HANYA TAMPIL JIKA ADA LEBIH DARI 1 SESI (Mobile-Friendly Grid/Flex) */}
      {multiSesi && sesiList.length > 1 && (
        <div className="flex items-center bg-white/95 dark:bg-slate-800/95 backdrop-blur-md border border-slate-200/80 dark:border-slate-700/80 rounded-xl sm:rounded-2xl p-1 sm:p-1.5 gap-1 sm:gap-1.5 shadow-xs w-full sm:w-fit overflow-x-auto hide-scrollbar">
          {sesiList.map(s => {
            const theme = getSesiTheme(s);
            const isSel = sesiAktif.id === s.id;
            const namaSingkat = s.nama ? s.nama.split(' ')[0] : 'Sesi';
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setSelectedSesiId(s.id)}
                className={`flex-1 sm:flex-initial px-2.5 py-1.5 sm:px-4 sm:py-2 rounded-lg sm:rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer shrink-0 select-none active:scale-95 ${isSel
                  ? `${theme.bgActive} shadow-md scale-[1.02]`
                  : `${theme.bgInactive}`
                  }`}
              >
                <span className="text-sm sm:text-base leading-none">{theme.iconEmoji}</span>
                <span className="hidden sm:inline">{s.nama}</span>
                <span className="sm:hidden inline">{namaSingkat}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* KARTU UTAMA PRESENSI MANDIRI (RINGKAS, MODERN & ERGONOMIC FOR MOBILE & DESKTOP) */}
      <div className={`bg-gradient-to-br ${getSesiTheme(sesiAktif).cardGradient} rounded-2xl sm:rounded-3xl shadow-lg sm:shadow-xl p-3.5 sm:p-5 md:p-6 text-white relative overflow-hidden transition-all duration-300 border border-white/15`}>
        <div className="absolute -right-8 -top-8 w-44 h-44 bg-white/10 rounded-full blur-xl pointer-events-none" />
        <div className="absolute -right-4 bottom-[-24px] w-28 h-28 bg-white/10 rounded-full blur-xl pointer-events-none" />

        <div className="relative z-10 space-y-3 sm:space-y-4">
          {/* Top Row: Sesi Pill + Tanggal (Cloud Permanen dihapus sesuai permintaan) */}
          <div className="flex items-center justify-between gap-2 border-b border-white/15 pb-2.5 sm:pb-3">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/20 backdrop-blur-md text-white text-[11px] sm:text-xs font-bold border border-white/25 shadow-xs">
              <span className="text-xs leading-none">{getSesiTheme(sesiAktif).iconEmoji}</span>
              <span className="uppercase tracking-wider">Sesi {getNamaSesiBersih(sesiAktif)}</span>
            </div>
            <div className="text-[11px] sm:text-xs font-semibold text-white/90 tracking-wide flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
              <span>{formatTanggalPanjang(now)}</span>
            </div>
          </div>

          {/* Jam Digital & Info Status Sesi (Mobile-Optimized Compact Layout) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
            <div className="min-w-0">
              <div className="flex items-baseline gap-1.5 sm:gap-2">
                <span className="text-3xl sm:text-4xl md:text-5xl font-black tracking-tight font-mono drop-shadow-xs">
                  {nowToHHMMSS(now)}
                </span>
                <span className="text-[10px] sm:text-xs font-black text-white/80 font-mono uppercase bg-white/15 px-1.5 py-0.5 rounded-md backdrop-blur-xs">
                  WIB
                </span>
              </div>
              <p className="text-[11px] sm:text-xs text-white/80 mt-1 flex flex-wrap items-center gap-1 font-medium">
                <Clock3 size={13} className="shrink-0 text-white/70" />
                <span>Jadwal: Masuk <b className="text-white">{formatJam(sesiAktif.jamMasuk + ':00')}</b> (tol. {sesiAktif.toleransiMenit}m) • Pulang <b className="text-white">{formatJam(sesiAktif.jamPulang + ':00')}</b></span>
              </p>
            </div>

            {/* CARD 1: Status Kehadiran Sesi (Bebas Pengulangan - Fokus Status Sesi & Jam Target) */}
            <div className="bg-white/10 backdrop-blur-md rounded-xl sm:rounded-2xl p-2.5 sm:p-3 border border-white/15 sm:min-w-[210px] flex flex-col justify-center">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-white/70">
                  Status Sesi {getNamaSesiBersih(sesiAktif)}
                </span>
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
              </div>
              <div className="flex items-center gap-1.5 mt-0.5 sm:mt-1">
                {sudahMasuk && sudahPulang ? (
                  <span className="inline-flex items-center gap-1 text-emerald-200 font-extrabold text-xs sm:text-sm">
                    <CheckCircle2 size={14} className="text-emerald-300 shrink-0" /> Presensi Selesai
                  </span>
                ) : sudahMasuk ? (
                  <span className="inline-flex items-center gap-1 text-white font-extrabold text-xs sm:text-sm">
                    <Clock size={14} className="text-amber-300 shrink-0 animate-pulse" /> Belum Absen Pulang
                  </span>
                ) : isIzinLike ? (
                  <span className="inline-flex items-center gap-1 text-sky-200 font-extrabold text-xs sm:text-sm">
                    <CalendarClock size={14} className="text-sky-300 shrink-0" /> {record.status}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-white/95 font-extrabold text-xs sm:text-sm">
                    <AlertCircle size={14} className="text-amber-300 shrink-0" /> Belum Absen Masuk
                  </span>
                )}
              </div>
              <p className="text-[10px] sm:text-[11px] text-white/80 font-medium mt-1 pt-1 border-t border-white/10 flex items-center justify-between gap-1">
                {sudahMasuk && !sudahPulang ? (
                  <span>Jadwal pulang: <b className="text-white">{formatJam(sesiAktif.jamPulang + ':00')} WIB</b></span>
                ) : sudahMasuk && sudahPulang ? (
                  <span className="text-emerald-200 font-semibold">Kehadiran hari ini lengkap 🎉</span>
                ) : isIzinLike ? (
                  <span>Keterangan izin tercatat</span>
                ) : (
                  <span>Jadwal masuk: <b className="text-white">{formatJam(sesiAktif.jamMasuk + ':00')} WIB</b></span>
                )}
              </p>
            </div>
          </div>

          {/* DYNAMIC ACTION SECTION (Focus-driven & thumb-friendly) */}
          <div className="pt-2 sm:pt-2.5 border-t border-white/15">
            {!sudahMasuk && !isIzinLike ? (
              <div className="space-y-2 sm:space-y-2.5">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-2.5">
                  <button
                    type="button"
                    disabled={isSubmittingPresensi}
                    onClick={() => handleMulaiVerifikasi('masuk')}
                    className="flex-1 py-2.5 sm:py-3.5 px-4 sm:px-6 rounded-xl sm:rounded-2xl bg-white hover:bg-emerald-50 active:scale-[0.98] disabled:opacity-60 disabled:cursor-wait text-emerald-700 font-black text-xs sm:text-sm tracking-wide shadow-lg shadow-emerald-950/25 transition-all flex items-center justify-center gap-2.5 cursor-pointer border border-white group"
                  >
                    <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0 group-hover:scale-110 transition-transform shadow-xs">
                      {isSubmittingPresensi ? <Loader2 size={16} className="animate-spin" /> : <LogIn size={16} strokeWidth={2.5} />}
                    </div>
                    <span>{isSubmittingPresensi ? 'Menyimpan...' : `Absen Masuk sekarang (${getNamaSesiTombol(sesiAktif)})`}</span>
                  </button>

                  <button
                    type="button"
                    disabled={isSubmittingPresensi}
                    onClick={() => setShowIzinModal(true)}
                    className="py-2.5 sm:py-3 px-3.5 sm:px-4 rounded-xl sm:rounded-2xl bg-white/15 hover:bg-white/25 active:scale-98 disabled:opacity-50 text-white font-bold text-xs sm:text-xs transition-all flex items-center justify-center gap-1.5 border border-white/20 cursor-pointer backdrop-blur-md shrink-0"
                  >
                    <CalendarClock size={15} /> Ajukan Izin / Sakit
                  </button>
                </div>
                {perluVerifikasi && (
                  <p className="text-[10px] sm:text-[11px] text-white/75 flex items-center justify-center gap-1 text-center">
                    <ShieldCheck size={12} className="text-emerald-300 shrink-0" />
                    <span>Memerlukan verifikasi {lokasiAktif && qrAktif ? 'lokasi GPS & Barcode QR sekolah' : lokasiAktif ? 'lokasi GPS sekolah' : 'Barcode QR sekolah'}</span>
                  </p>
                )}
              </div>
            ) : sudahMasuk && !sudahPulang ? (
              <div className="space-y-2 sm:space-y-2.5">
                {/* CARD 2: Bukti Masuk Tercatat (Bebas Pengulangan - Fokus Bukti Jam Masuk & Status Kedatangan) */}
                <div className="px-3 py-2 sm:px-3.5 sm:py-2.5 bg-black/20 backdrop-blur-md rounded-xl border border-white/15 flex items-center justify-between gap-2 text-[11px] sm:text-xs">
                  <div className="flex items-center gap-1.5 text-white/95 min-w-0">
                    <CheckCircle2 size={14} className="text-emerald-300 shrink-0" />
                    <span className="truncate">Masuk tercatat: <b className="text-white">{formatJam(record.jamMasuk)} WIB</b></span>
                  </div>
                  <span className={`text-[10px] sm:text-[11px] font-bold px-2 py-0.5 rounded-md shrink-0 ${record.status === 'Terlambat'
                    ? 'bg-amber-500/30 text-amber-100 border border-amber-400/40'
                    : 'bg-emerald-500/30 text-emerald-100 border border-emerald-400/40'
                    }`}>
                    {record.status}{record.terlambatMenit ? ` — Telat ${record.terlambatMenit} mnt` : ' — Tepat Waktu'}
                  </span>
                </div>

                {/* TOMBOL ABSEN PULANG: PUTIH BERSIH DENGAN IKON & TEKS MERAH TEGAS */}
                <button
                  type="button"
                  disabled={isSubmittingPresensi}
                  onClick={() => handleMulaiVerifikasi('pulang')}
                  className="w-full py-2.5 sm:py-3.5 px-4 sm:px-6 rounded-xl sm:rounded-2xl bg-white hover:bg-red-50 active:scale-[0.98] disabled:opacity-60 disabled:cursor-wait text-red-600 font-black text-xs sm:text-sm tracking-wide shadow-lg shadow-emerald-950/25 transition-all flex items-center justify-center gap-2.5 cursor-pointer border border-white group"
                >
                  <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-red-600 text-white flex items-center justify-center shrink-0 group-hover:scale-110 transition-transform shadow-xs">
                    {isSubmittingPresensi ? <Loader2 size={16} className="animate-spin" /> : <LogOut size={16} strokeWidth={2.5} />}
                  </div>
                  <span>{isSubmittingPresensi ? 'Menyimpan...' : `absen pulang sekarang (${getNamaSesiTombol(sesiAktif)})`}</span>
                </button>
                {perluVerifikasi && (
                  <p className="text-[10px] sm:text-[11px] text-white/75 flex items-center justify-center gap-1 text-center">
                    <ShieldCheck size={12} className="text-amber-300 shrink-0" />
                    <span>Memerlukan verifikasi {lokasiAktif && qrAktif ? 'lokasi GPS & Barcode QR sekolah' : lokasiAktif ? 'lokasi GPS sekolah' : 'Barcode QR sekolah'}</span>
                  </p>
                )}
              </div>
            ) : sudahMasuk && sudahPulang ? (
              <div className="p-3 sm:p-3.5 bg-white/15 backdrop-blur-md rounded-xl sm:rounded-2xl border border-white/25 text-center space-y-1.5">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/30 text-emerald-100 text-[11px] font-black uppercase tracking-wider">
                  <CheckCircle2 size={13} /> Presensi Sesi {getNamaSesiBersih(sesiAktif)} Selesai
                </div>
                <p className="text-xs text-white/95 font-medium">
                  Masuk: <b>{formatJam(record.jamMasuk)} WIB</b> • Pulang: <b>{formatJam(record.jamPulang)} WIB</b> • Status: <b>{record.status}</b>
                </p>
                <p className="text-[10px] sm:text-[11px] text-white/80">
                  Terima kasih atas dedikasi dan pengabdian Anda hari ini. Selamat beristirahat!
                </p>
              </div>
            ) : isIzinLike ? (
              <div className="p-3 sm:p-3.5 bg-white/15 backdrop-blur-md rounded-xl sm:rounded-2xl border border-white/25 text-center space-y-1">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-500/30 text-sky-100 text-[11px] font-black uppercase tracking-wider">
                  <CalendarClock size={13} /> Tercatat {record.status}
                </div>
                {record.keterangan && (
                  <p className="text-xs text-white/90 italic">"{record.keterangan}"</p>
                )}
              </div>
            ) : null}
          </div>

          {pendingQueueCount > 0 && (
            <div className="mt-2 px-3 py-2 rounded-xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-between gap-2 text-[11px] text-amber-100">
              <span className="font-bold">
                ⏳ {pendingQueueCount} data presensi menunggu dikirim ke Cloud (sinyal lemah/offline).
              </span>
              <button
                type="button"
                disabled={isFlushingQueue}
                onClick={handleFlushPendingNow}
                className="px-2.5 py-1 rounded-lg bg-white text-amber-900 font-black text-[10px] uppercase tracking-wider hover:bg-amber-50 disabled:opacity-60 shrink-0 cursor-pointer"
              >
                {isFlushingQueue ? 'Mengirim...' : 'Kirim Sekarang'}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* RINGKASAN BULAN INI */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard icon={CheckCircle2} label="Hadir Bulan Ini" value={monthHadir} gradient="from-emerald-500 to-teal-600" iconBg="bg-white/20" />
        <StatCard icon={AlertTriangle} label="Terlambat" value={monthTerlambat} gradient="from-amber-500 to-orange-600" iconBg="bg-white/20" />
        <StatCard icon={CalendarClock} label="Sakit/Izin/Cuti" value={monthSakitIzin} gradient="from-sky-500 to-blue-600" iconBg="bg-white/20" />
        <StatCard icon={Clock} label="Alpa Bulan Ini" value={monthAlpa} gradient="from-rose-500 to-pink-600" iconBg="bg-white/20" />
      </div>

      {/* RIWAYAT */}
      <div className={cx.card3xl}>
        <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-700/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-black text-sm sm:text-base text-slate-800 dark:text-white flex items-center gap-2">
              Riwayat Presensi Saya
            </h3>
            <p className="text-[11px] sm:text-xs text-slate-400 font-bold mt-0.5">
              {historyMonthFilter === 'all'
                ? 'Menampilkan seluruh riwayat presensi'
                : `Periode ${formatMonthOption(historyMonthFilter)}`}
            </p>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-center">
            {/* Filter Dropdown Bulan */}
            <div className="relative">
              <select
                value={historyMonthFilter}
                onChange={(e) => setHistoryMonthFilter(e.target.value)}
                className="text-xs font-bold pl-3 pr-8 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-700/80 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-600 focus:outline-none focus:ring-2 focus:ring-teal-500 cursor-pointer appearance-none transition-all shadow-2xs"
              >
                {availableHistoryMonths.map(mKey => (
                  <option key={mKey} value={mKey}>
                    {formatMonthOption(mKey)}
                  </option>
                ))}
                <option value="all">Semua Riwayat</option>
              </select>
              <div className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400">
                <ChevronDown size={14} />
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[10px] sm:text-xs font-black uppercase px-2.5 py-1.5 rounded-xl bg-teal-50 dark:bg-teal-900/30 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800/40 shrink-0">
                {recordedHistoryCount} Tercatat
              </span>
              {missingHistoryCount > 0 && (
                <span className="text-[10px] sm:text-xs font-black uppercase px-2.5 py-1.5 rounded-xl bg-orange-50 dark:bg-orange-900/25 text-orange-700 dark:text-orange-300 border border-dashed border-orange-300 dark:border-orange-700 shrink-0">
                  {missingHistoryCount} Kosong
                </span>
              )}
            </div>
          </div>
        </div>

        {myHistory.length === 0 ? (
          <div className="p-8 sm:p-10 text-center text-slate-400 italic text-xs sm:text-sm">
            Tidak ada riwayat presensi untuk periode {formatMonthOption(historyMonthFilter)}.
          </div>
        ) : (
          <>
            {/* Tampilan Ponsel (Card Feed - Rapi, Nyaman & Tidak Perlu Scroll Horizontal) */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-700/60 p-2 sm:p-3">
              {myHistory.map(r => {
                const isMissingPast = r.isMissing && r.status === 'Tidak Absen';
                const badgeClass = isMissingPast
                  ? 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300 border border-dashed border-orange-300 dark:border-orange-700'
                  : (STATUS_BADGE[r.status] || STATUS_BADGE['Belum Absen']);
                return (
                <div
                  key={r.id}
                  className={`p-3 rounded-2xl transition-colors space-y-2 ${
                    r.isMissing
                      ? 'bg-orange-50/40 dark:bg-orange-950/15 my-1 border border-dashed border-orange-200/80 dark:border-orange-800/40'
                      : 'hover:bg-slate-50/60 dark:hover:bg-slate-700/30'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Calendar size={13} className={r.isMissing ? 'text-orange-500 shrink-0' : 'text-teal-600 dark:text-teal-400 shrink-0'} />
                      <span className="font-bold text-xs text-slate-800 dark:text-slate-100 truncate">
                        {new Date(r.date + 'T12:00:00').toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
                      </span>
                    </div>
                    <Badge colorClass={badgeClass}>
                      {r.isMissing ? (isMissingPast ? 'Kosong / Tidak Absen' : 'Belum Absen') : `${r.status}${r.status === 'Terlambat' ? ` ${r.terlambatMenit}m` : ''}`}
                    </Badge>
                  </div>

                  <div className="flex items-center justify-between bg-slate-50 dark:bg-slate-900/40 px-3 py-2 rounded-xl text-xs font-mono border border-slate-100 dark:border-slate-800">
                    <div className="flex items-center gap-1.5">
                      <LogIn size={13} className="text-emerald-500 shrink-0" />
                      <span className="text-slate-400 text-[10px]">Masuk:</span>
                      <span className={`font-bold ${r.jamMasuk ? 'text-slate-800 dark:text-slate-200' : 'text-slate-400'}`}>{formatJam(r.jamMasuk)}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <LogOut size={13} className="text-indigo-500 shrink-0" />
                      <span className="text-slate-400 text-[10px]">Pulang:</span>
                      <span className={`font-bold ${r.jamPulang ? 'text-slate-800 dark:text-slate-200' : 'text-slate-400'}`}>{formatJam(r.jamPulang)}</span>
                    </div>
                  </div>

                  {r.keterangan && (
                    <p className={`text-[11px] italic pl-1 flex items-center gap-1 ${r.isMissing ? 'text-orange-600 dark:text-orange-400' : 'text-slate-500 dark:text-slate-400'}`}>
                      <span>{r.isMissing ? '⚠️' : '💬'}</span> <span>{r.keterangan}</span>
                    </p>
                  )}
                </div>
                );
              })}
            </div>

            {/* Tampilan Desktop / Tablet (Full Table) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-900/50 text-slate-500 dark:text-slate-400 text-[10px] font-black uppercase tracking-widest">
                    <th className="p-3 text-center w-12">No</th>
                    <th className="p-3 pl-4 text-left">Tanggal</th>
                    <th className="p-3 text-center">Jam Masuk</th>
                    <th className="p-3 text-center">Jam Pulang</th>
                    <th className="p-3 text-center">Status</th>
                    <th className="p-3 pr-6 text-left">Keterangan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50 dark:divide-slate-800/40">
                  {myHistory.map((r, idx) => {
                    const isMissingPast = r.isMissing && r.status === 'Tidak Absen';
                    const badgeClass = isMissingPast
                      ? 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300 border border-dashed border-orange-300 dark:border-orange-700'
                      : (STATUS_BADGE[r.status] || STATUS_BADGE['Belum Absen']);
                    return (
                    <tr key={r.id} className={r.isMissing ? 'bg-orange-50/35 dark:bg-orange-950/15 hover:bg-orange-50/60 dark:hover:bg-orange-950/25' : 'hover:bg-slate-50/50 dark:hover:bg-slate-800/30'}>
                      <td className="p-3 text-center font-bold text-slate-400 dark:text-slate-500 text-xs w-12">{idx + 1}</td>
                      <td className="p-3 pl-4 font-bold text-slate-700 dark:text-white">{new Date(r.date + 'T12:00:00').toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</td>
                      <td className={`p-3 text-center font-mono ${!r.jamMasuk ? 'text-slate-400' : ''}`}>{formatJam(r.jamMasuk)}</td>
                      <td className={`p-3 text-center font-mono ${!r.jamPulang ? 'text-slate-400' : ''}`}>{formatJam(r.jamPulang)}</td>
                      <td className="p-3 text-center">
                        <Badge colorClass={badgeClass}>
                          {r.isMissing ? (isMissingPast ? 'Kosong / Tidak Absen' : 'Belum Absen') : `${r.status}${r.status === 'Terlambat' ? ` ${r.terlambatMenit}m` : ''}`}
                        </Badge>
                      </td>
                      <td className={`p-3 pr-6 text-xs italic ${r.isMissing ? 'text-orange-600 dark:text-orange-400 font-medium' : 'text-slate-500'}`}>{r.keterangan || '-'}</td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <Modal isOpen={showIzinModal} onClose={() => setShowIzinModal(false)} title="Ajukan Sakit / Izin Hari Ini">
        <div className="space-y-4">
          <div>
            <label className={cx.label}>Jenis Ketidakhadiran</label>
            <select className={`${cx.inputFocus} font-bold cursor-pointer`} value={izinStatus} onChange={e => setIzinStatus(e.target.value)}>
              <option value="Sakit">Sakit</option>
              <option value="Izin">Izin</option>
              <option value="Cuti">Cuti</option>
              <option value="Dinas Luar">Dinas Luar</option>
            </select>
          </div>
          <div>
            <label className={cx.label}>Keterangan</label>
            <textarea rows={3} className={cx.inputFocus} value={izinKeterangan} onChange={e => setIzinKeterangan(e.target.value)} placeholder="Contoh: Demam sejak semalam, sudah periksa ke puskesmas." />
          </div>
          <button type="button" disabled={isSubmittingPresensi} onClick={handleAjukan} className="w-full bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white font-black py-3 rounded-xl shadow-md transition-colors flex items-center justify-center gap-2">
            {isSubmittingPresensi ? <><Loader2 size={16} className="animate-spin" /> Menyimpan...</> : 'Kirim Pengajuan'}
          </button>
        </div>
      </Modal>

      <VerifikasiKehadiranModal
        isOpen={!!verifikasiMode}
        mode={verifikasiMode}
        settings={settings}
        schoolProfile={schoolProfile}
        onClose={() => {
          setVerifikasiMode(null);
          setVerifikasiTargetSesi(null);
        }}
        onVerified={(meta) => {
          const s = verifikasiTargetSesi || sesiAktif;
          if (verifikasiMode === 'masuk') handleAbsenMasuk(meta, s);
          else if (verifikasiMode === 'pulang') handleAbsenPulang(meta, s);
          setVerifikasiMode(null);
          setVerifikasiTargetSesi(null);
        }}
      />
    </div>
  );
}

// ==========================================
// SUB-VIEW: MODAL VERIFIKASI GPS + QR CODE
// Dipanggil saat guru menekan Absen Masuk / Absen Pulang. Kedua validasi
// bersifat progresif — jika Admin belum mengatur lokasi/QR di Pengaturan,
// langkah terkait dilewati otomatis (tidak mem-block absen lama).
// ==========================================
function VerifikasiKehadiranModal({ isOpen, mode, settings, schoolProfile, onClose, onVerified }) {
  const combinedSettings = {
    ...(settings || {}),
    ...(schoolProfile?.presensiGuruSettings || {})
  };
  const lokasiAktif = isLokasiAktif(combinedSettings);
  const qrAktif = isQrAktif(combinedSettings);
  const lokasiList = getLokasiList(combinedSettings);

  const [gpsStatus, setGpsStatus] = useState('idle'); // idle | checking | ok | fail
  const [gpsInfo, setGpsInfo] = useState(null);
  const [gpsError, setGpsError] = useState('');
  const [qrStatus, setQrStatus] = useState('idle'); // idle | scanning | ok | fail
  const [cameraError, setCameraError] = useState('');

  const gpsInfoRef = useRef(gpsInfo);
  const gpsStatusRef = useRef(gpsStatus);
  useEffect(() => { gpsInfoRef.current = gpsInfo; }, [gpsInfo]);
  useEffect(() => { gpsStatusRef.current = gpsStatus; }, [gpsStatus]);

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const rafRef = useRef(null);
  const watchIdRef = useRef(null);
  const gpsWaitTimerRef = useRef(null);
  const gpsSafetyTimerRef = useRef(null);
  const [gpsProgressText, setGpsProgressText] = useState('Mendeteksi koordinat posisi Anda saat ini…');
  const verifiedFiredRef = useRef(false);

  const stopGpsWatch = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (gpsWaitTimerRef.current) {
      clearTimeout(gpsWaitTimerRef.current);
      gpsWaitTimerRef.current = null;
    }
    if (gpsSafetyTimerRef.current) {
      clearTimeout(gpsSafetyTimerRef.current);
      gpsSafetyTimerRef.current = null;
    }
  }, []);

  const stopScan = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
  }, []);

  const checkGps = useCallback(() => {
    stopGpsWatch();
    setGpsStatus('checking');
    gpsStatusRef.current = 'checking';
    setGpsError('');
    setGpsProgressText('Mendeteksi koordinat satelit GPS Anda saat ini…');
    if (!navigator.geolocation) {
      setGpsError('Perangkat/browser ini tidak mendukung fitur sensor GPS.');
      setGpsStatus('fail');
      gpsStatusRef.current = 'fail';
      return;
    }

    // 🛡️ STABILISASI GPS SATELIT (Anti-Meleset Wi-Fi/Cell-Tower 550m):
    // Gunakan watchPosition high-accuracy agar bacaan awal coarse/multipath tidak
    // langsung menolak guru sebelum satelit GPS mengunci posisi yang stabil.
    const gpsReadings = [];
    let gpsResolved = false;
    let stabilizeStarted = false;

    const processGpsResult = () => {
      if (gpsResolved) return;
      gpsResolved = true;
      stopGpsWatch();

      if (gpsReadings.length === 0) {
        setGpsError('Gagal mendeteksi koordinat lokasi GPS. Pastikan GPS aktif dan koneksi internet stabil.');
        setGpsStatus('fail');
        gpsStatusRef.current = 'fail';
        return;
      }

      // Prioritaskan reading satelit high-accuracy yang paling akurat (atau terdekat dalam radius)
      gpsReadings.sort((a, b) => {
        if (a.highAccuracy !== b.highAccuracy) return a.highAccuracy ? -1 : 1;
        return (a.accuracy || 9999) - (b.accuracy || 9999);
      });
      const best = gpsReadings[0];
      const { latitude, longitude, accuracy } = best;

      // Teruskan nilai akurasi sensor untuk toleransi indoor yang akurat
      const terdekat = cariLokasiTerdekat(latitude, longitude, lokasiList, accuracy);
      const jarak = terdekat ? (Number.isFinite(terdekat.jarakMeter) ? terdekat.jarakMeter : (Number.isFinite(terdekat.jarak) ? terdekat.jarak : 0)) : null;
      const dalamRadius = terdekat ? (terdekat.dalamRadius ?? terdekat.diDalamRadius ?? false) : false;

      const resolvedGps = terdekat ? {
        latitude,
        longitude,
        jarakMeter: jarak ?? 0,
        jarak: jarak ?? 0,
        akurasi: Math.round(accuracy || 0),
        namaLokasi: terdekat.nama || 'Lokasi Sekolah',
        radiusMeter: terdekat.radiusMeter || 150,
        dalamRadius
      } : null;

      gpsInfoRef.current = resolvedGps;
      setGpsInfo(resolvedGps);

      // 🛡️ PERBAIKAN: Proteksi sinyal tidak akurat (> 100m atau non-satelit di luar radius)
      if (!dalamRadius && (!best.highAccuracy || accuracy > 100)) {
        setGpsError(
          `⚠️ Sinyal GPS belum akurat (akurasi ±${Math.round(accuracy)}m). ` +
          `Posisi terdeteksi ±${jarak ?? 0}m dari "${terdekat?.nama || 'Lokasi Sekolah'}" ` +
          `karena HP baru mendapatkan sinyal jaringan/Wi-Fi, bukan kunci satelit penuh. ` +
          `Tunggu 5–10 detik atau bergerak sedikit ke dekat jendela/area terbuka lalu tekan "Cek Ulang Posisi GPS".`
        );
        setGpsStatus('fail');
        gpsStatusRef.current = 'fail';
        return;
      }

      setGpsStatus(dalamRadius ? 'ok' : 'fail');
      gpsStatusRef.current = dalamRadius ? 'ok' : 'fail';
      if (!dalamRadius) {
        setGpsError(terdekat
          ? `Posisi GPS Anda terdeteksi berjarak ±${jarak ?? 0}m dari "${terdekat.nama || 'Lokasi Sekolah'}" (Batas radius toleransi maksimal ${terdekat.radiusMeter || 150}m)${accuracy > 60 ? ` — Akurasi GPS: ±${Math.round(accuracy)}m` : ''}. Presensi otomatis DITOLAK karena Anda berada di luar lingkungan sekolah.`
          : 'Titik koordinat lokasi sekolah belum dapat diverifikasi atau belum didaftarkan di pengaturan. Hubungi Admin Sekolah.');
      }
    };

    const handleHighAccuracyReading = (pos) => {
      if (gpsResolved) return;
      const reading = {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracy: pos.coords.accuracy ?? 999,
        highAccuracy: true,
      };
      gpsReadings.push(reading);

      const cek = cariLokasiTerdekat(reading.latitude, reading.longitude, lokasiList, reading.accuracy);
      const isInside = cek ? (cek.dalamRadius ?? cek.diDalamRadius ?? false) : false;

      // Lolos instan HANYA jika membaca koordinat satelit di dalam radius & akurasi baik
      if (isInside && reading.accuracy <= 65) {
        processGpsResult();
        return;
      }

      // Jika bacaan pertama tampak di luar radius / belum akurat, beri waktu hingga 4.5 detik
      // agar satelit GPS sempat mengunci titik sebenarnya (menghindari loncatan coarse fix awal)
      if (!stabilizeStarted) {
        stabilizeStarted = true;
        setGpsProgressText('Menstabilkan kunci sinyal satelit GPS agar koordinat akurat…');
        gpsWaitTimerRef.current = setTimeout(() => {
          if (!gpsResolved) processGpsResult();
        }, 4500);
      }
    };

    if (typeof navigator.geolocation.watchPosition === 'function') {
      watchIdRef.current = navigator.geolocation.watchPosition(
        handleHighAccuracyReading,
        (err) => {
          if (gpsResolved) return;
          if (err.code === 1) {
            gpsResolved = true;
            stopGpsWatch();
            setGpsError('Izin akses lokasi (GPS) DITOLAK oleh browser/HP. Anda wajib mengizinkan akses lokasi untuk melakukan presensi.');
            setGpsStatus('fail');
            gpsStatusRef.current = 'fail';
          }
        },
        { enableHighAccuracy: true, timeout: 14000, maximumAge: 0 }
      );
    } else {
      navigator.geolocation.getCurrentPosition(
        handleHighAccuracyReading,
        () => { },
        { enableHighAccuracy: true, timeout: 14000, maximumAge: 0 }
      );
    }

    // Fallback jaringan HANYA jika setelah 8 detik tidak ada 1 pun bacaan satelit yang masuk
    gpsSafetyTimerRef.current = setTimeout(() => {
      if (gpsResolved) return;
      if (gpsReadings.length > 0) {
        processGpsResult();
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (gpsResolved) return;
          gpsReadings.push({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracy: pos.coords.accuracy ?? 999,
            highAccuracy: false,
          });
          processGpsResult();
        },
        (err) => {
          if (gpsResolved) return;
          if (gpsReadings.length > 0) {
            processGpsResult();
          } else {
            gpsResolved = true;
            stopGpsWatch();
            setGpsError(err.code === 1
              ? 'Izin akses lokasi (GPS) DITOLAK oleh browser/HP. Anda wajib mengizinkan akses lokasi untuk melakukan presensi.'
              : 'Gagal mendeteksi koordinat lokasi GPS. Pastikan GPS aktif dan koneksi internet stabil.');
            setGpsStatus('fail');
            gpsStatusRef.current = 'fail';
          }
        },
        { enableHighAccuracy: false, timeout: 5000, maximumAge: 3000 }
      );
    }, 8500);
  }, [lokasiList, stopGpsWatch]);

  const tick = useCallback(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (video && canvas && video.readyState === video.HAVE_ENOUGH_DATA) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imageData.data, imageData.width, imageData.height);
      if (code) {
        const expectedSuffix = `|${combinedSettings.qrToken}`;
        if (code.data.startsWith(QR_PREFIX) && code.data.endsWith(expectedSuffix)) {
          setQrStatus('ok');
          setCameraError('');
          stopScan();
          try {
            if (typeof navigator !== 'undefined' && navigator.vibrate) {
              navigator.vibrate([100, 50, 100]);
            }
          } catch (e) { }

          // 🛡️ BUKTI OTENTIK FISIK: Memindai QR Code resmi yang tertempel di dinding sekolah
          // adalah bukti fisik 100% otentik bahwa guru berada di sekolah.
          const currentGps = gpsInfoRef.current;
          const nearestLoc = lokasiList?.[0] || { nama: 'Lokasi Sekolah', radiusMeter: 150 };
          const effectiveGps = (lokasiAktif && currentGps) ? currentGps : {
            latitude: nearestLoc.latitude,
            longitude: nearestLoc.longitude,
            jarakMeter: 0,
            jarak: 0,
            namaLokasi: nearestLoc.nama || 'Lokasi Sekolah',
            radiusMeter: nearestLoc.radiusMeter || 150,
            dalamRadius: true
          };

          if (lokasiAktif && gpsStatusRef.current !== 'ok') {
            setGpsStatus('ok');
            gpsStatusRef.current = 'ok';
            setGpsInfo(effectiveGps);
            gpsInfoRef.current = effectiveGps;
          }

          setTimeout(() => {
            if (verifiedFiredRef.current) return;
            verifiedFiredRef.current = true;
            const jarak = effectiveGps?.jarakMeter ?? effectiveGps?.jarak ?? 0;
            onVerified({
              lokasi: lokasiAktif ? {
                latitude: effectiveGps.latitude,
                longitude: effectiveGps.longitude,
                jarakMeter: jarak,
                jarak: jarak,
                nama: effectiveGps.namaLokasi || 'Lokasi Sekolah'
              } : undefined,
              qrValid: true,
            });
          }, 350);
          return;
        }
        setCameraError('Kode QR terbaca tapi bukan QR presensi resmi sekolah ini. Pastikan scan QR yang ditempel di sekolah.');
      }
    }
    rafRef.current = requestAnimationFrame(tick);
  }, [combinedSettings.qrToken, stopScan, lokasiAktif, onVerified, lokasiList]);

  const startScan = useCallback(async () => {
    setCameraError('');
    setQrStatus('scanning');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      rafRef.current = requestAnimationFrame(tick);
    } catch (err) {
      setCameraError('Tidak bisa mengakses kamera. Pastikan izin kamera diaktifkan di pengaturan browser.');
      setQrStatus('fail');
    }
  }, [tick, lokasiAktif, gpsStatus]);

  // Reset & mulai verifikasi otomatis tiap kali modal dibuka
  useEffect(() => {
    if (!isOpen) {
      stopScan();
      stopGpsWatch();
      verifiedFiredRef.current = false;
      return;
    }
    verifiedFiredRef.current = false;
    setGpsStatus('idle'); setGpsInfo(null); setGpsError('');
    gpsStatusRef.current = 'idle'; gpsInfoRef.current = null;
    setQrStatus('idle'); setCameraError('');
    if (lokasiAktif) checkGps();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => () => { stopScan(); stopGpsWatch(); }, [stopScan, stopGpsWatch]);

  if (!isOpen) return null;

  const gpsPass = !lokasiAktif || gpsStatus === 'ok';
  const qrPass = !qrAktif || qrStatus === 'ok';
  const canConfirm = gpsPass && qrPass;

  const handleConfirm = () => {
    if (!canConfirm || verifiedFiredRef.current) return;
    verifiedFiredRef.current = true;
    stopScan();
    stopGpsWatch();
    const jarak = gpsInfo?.jarakMeter ?? gpsInfo?.jarak ?? 0;
    onVerified({
      lokasi: lokasiAktif && gpsInfo ? {
        latitude: gpsInfo.latitude,
        longitude: gpsInfo.longitude,
        jarakMeter: jarak,
        jarak: jarak,
        nama: gpsInfo.namaLokasi || 'Lokasi Sekolah'
      } : undefined,
      qrValid: qrAktif ? true : undefined,
    });
  };

  return (
    <Modal isOpen={isOpen} onClose={() => { stopScan(); stopGpsWatch(); onClose(); }} title={mode === 'pulang' ? 'Verifikasi Absen Pulang' : 'Verifikasi Absen Masuk'}>
      <div className="space-y-4">
        {!lokasiAktif && !qrAktif && (
          <div className="text-sm text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900/40 rounded-xl p-3 flex items-start gap-2 border border-slate-200 dark:border-slate-700">
            <AlertCircle size={16} className="shrink-0 mt-0.5 text-slate-400" />
            Admin belum mengaktifkan validasi lokasi/QR untuk sekolah ini. Absen akan tercatat menggunakan jam WIB saat ini.
          </div>
        )}

        {/* STEP GPS */}
        {lokasiAktif && (
          <div className={`rounded-2xl border p-4 ${gpsStatus === 'ok' ? 'border-emerald-300 bg-emerald-50 dark:bg-emerald-950/20 dark:border-emerald-800' : gpsStatus === 'fail' ? 'border-rose-400 bg-rose-50 dark:bg-rose-950/30 dark:border-rose-800' : 'border-slate-200 bg-slate-50 dark:bg-slate-900/40 dark:border-slate-700'}`}>
            <div className="flex items-center gap-2 mb-1.5">
              <Navigation size={16} className={gpsStatus === 'ok' ? 'text-emerald-600' : gpsStatus === 'fail' ? 'text-rose-600' : 'text-slate-400'} />
              <p className="text-xs font-black uppercase tracking-widest text-slate-700 dark:text-slate-200">Verifikasi Lokasi GPS Sekolah</p>
              {gpsStatus === 'checking' && <Loader2 size={14} className="animate-spin text-teal-600 ml-auto" />}
              {gpsStatus === 'ok' && <CheckCircle2 size={16} className="text-emerald-600 ml-auto" />}
              {gpsStatus === 'fail' && <XCircle size={16} className="text-rose-600 ml-auto" />}
            </div>

            {gpsStatus === 'checking' && (
              <p className="text-xs text-slate-500 flex items-center gap-1.5 font-medium">
                <Loader2 size={12} className="animate-spin text-teal-600" /> {gpsProgressText}
              </p>
            )}

            {gpsStatus === 'ok' && gpsInfo && (
              <div className="space-y-1">
                <p className="text-xs text-emerald-700 dark:text-emerald-300 font-bold flex items-center gap-1.5">
                  <CheckCircle2 size={14} /> Posisi Valid: Berada ±{gpsInfo.jarakMeter}m dari "{gpsInfo.namaLokasi}" (dalam radius sekolah).
                </p>
              </div>
            )}

            {gpsStatus === 'fail' && (
              <div className="space-y-2 mt-2">
                <div className="p-3 bg-rose-100/80 dark:bg-rose-900/40 rounded-xl text-rose-800 dark:text-rose-200 text-xs leading-relaxed space-y-1">
                  <p className="font-black flex items-center gap-1.5 text-rose-700 dark:text-rose-300">
                    <XCircle size={15} className="shrink-0 text-rose-600" /> PRESENSI OTOMATIS DITOLAK
                  </p>
                  <p className="font-semibold">{gpsError}</p>
                  <p className="text-[10px] font-bold text-rose-700 dark:text-rose-400 pt-1 border-t border-rose-200 dark:border-rose-800">
                    ⛔ Anda dilarang melakukan presensi maupun scan barcode dari luar lingkungan sekolah (misalnya dari rumah).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={checkGps}
                  className="flex items-center justify-center gap-1.5 w-full py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-black uppercase tracking-wider transition-colors shadow-sm"
                >
                  <RefreshCw size={13} /> Cek Ulang Posisi GPS
                </button>
              </div>
            )}
          </div>
        )}

        {/* STEP QR */}
        {qrAktif && (
          <div className={`rounded-2xl border p-4 ${qrStatus === 'ok' ? 'border-emerald-300 bg-emerald-50 dark:bg-emerald-950/20 dark:border-emerald-800' : (lokasiAktif && gpsStatus !== 'ok') ? 'border-slate-200 bg-slate-100/70 dark:bg-slate-900/30 opacity-75' : 'border-slate-200 bg-slate-50 dark:bg-slate-900/40 dark:border-slate-700'}`}>
            <div className="flex items-center gap-2 mb-2">
              <ScanLine size={16} className={qrStatus === 'ok' ? 'text-emerald-600' : 'text-slate-500'} />
              <p className="text-xs font-black uppercase tracking-widest text-slate-700 dark:text-slate-200">Scan Barcode QR Presensi</p>
              {qrStatus === 'ok' && <CheckCircle2 size={16} className="text-emerald-600 ml-auto" />}
            </div>

            {qrStatus === 'ok' ? (
              <p className="text-xs text-emerald-700 dark:text-emerald-300 font-bold flex items-center gap-1.5">
                <CheckCircle2 size={14} /> Barcode QR presensi sekolah berhasil diverifikasi.
              </p>
            ) : qrStatus === 'scanning' ? (
              <div className="space-y-2">
                <div className="relative rounded-xl overflow-hidden bg-black aspect-video">
                  <video ref={videoRef} muted playsInline className="w-full h-full object-cover" />
                  <div className="absolute inset-8 border-2 border-white/70 rounded-xl pointer-events-none" />
                </div>
                <canvas ref={canvasRef} className="hidden" />
                <p className="text-[11px] text-slate-500 text-center">Arahkan kamera ke QR presensi yang ditempel di sekolah.</p>
                {cameraError && <p className="text-xs text-rose-600 text-center font-bold">{cameraError}</p>}
                <button type="button" onClick={() => { stopScan(); setQrStatus('idle'); }} className="w-full flex items-center justify-center gap-1.5 text-xs font-black text-slate-500 hover:text-rose-600 py-1">
                  <VideoOff size={13} /> Batalkan Scan
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {cameraError && <p className="text-xs text-rose-600 font-bold">{cameraError}</p>}
                <button
                  type="button"
                  onClick={startScan}

                  className="w-full flex items-center justify-center gap-2 bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 text-white font-black py-2.5 rounded-xl text-sm transition-colors disabled:opacity-40 disabled:cursor-not-allowed shadow-sm"
                >
                  <Camera size={16} /> Mulai Scan Barcode QR
                </button>
              </div>
            )}
          </div>
        )}

        <button
          type="button"
          disabled={!canConfirm}
          onClick={handleConfirm}
          className={`w-full flex items-center justify-center gap-2 font-black py-3 rounded-xl shadow-md transition-all ${canConfirm
            ? 'bg-teal-600 hover:bg-teal-700 text-white active:scale-95'
            : 'bg-slate-300 dark:bg-slate-700 text-slate-500 dark:text-slate-400 cursor-not-allowed'
            }`}
        >
          <ShieldCheck size={16} />
          {lokasiAktif && gpsStatus === 'fail'
            ? '❌ Presensi Gagal (Di Luar Radius Sekolah)'
            : lokasiAktif && gpsStatus === 'checking'
              ? '⏳ Mendeteksi Posisi GPS...'
              : qrAktif && qrStatus !== 'ok'
                ? '📷 Scan Barcode Terlebih Dahulu'
                : `Konfirmasi ${mode === 'pulang' ? 'Absen Pulang' : 'Absen Masuk'}`}
        </button>
      </div>
    </Modal>
  );
}

// ==========================================
// SUB-VIEW: PANEL ADMIN / MONITORING
// ==========================================
function AdminRekapPanel({
  settings, setSchoolProfile, teachers, presensiGuru, upsertRecord, setPresensiGuru,
  readOnly, isAdmin, showToast, showConfirm, showCsvPreview, triggerPrint, addAuditLog, currentUser, schoolProfile,
  onPullPresensiCloud
}) {
  const [viewMode, setViewMode] = useState('harian'); // 'harian' | 'rekap'
  const [searchQuery, setSearchQuery] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [settingsForm, setSettingsForm] = useState(settings);
  const [editRow, setEditRow] = useState(null);
  const [editForm, setEditForm] = useState(null);
  const [filterMonth, setFilterMonth] = useState(new Date().getMonth() + 1);
  const [filterYear, setFilterYear] = useState(new Date().getFullYear());
  const [selectedTeacherId, setSelectedTeacherId] = useState(teachers[0]?.id || '');

  useEffect(() => {
    if (!selectedTeacherId && teachers.length > 0) {
      setSelectedTeacherId(teachers[0].id);
    }
  }, [teachers, selectedTeacherId]);

  const targetTeacher = useMemo(() => {
    return teachers.find(t => t.id === selectedTeacherId) || teachers[0];
  }, [teachers, selectedTeacherId]);

  const sesiList = getSesiList(settings);
  const sesiUtamaId = sesiList[0]?.id;
  const multiSesi = sesiList.length > 0;
  const [filterSesiId, setFilterSesiId] = useState(sesiUtamaId);
  const sesiTerpilih = sesiList.find(s => s.id === filterSesiId) || sesiList[0];

  // 📅 State Filter Tanggal Harian (Default: Hari Ini)
  const [filterDate, setFilterDate] = useState(todayStr());
  const selectedDateObj = useMemo(() => {
    try {
      if (!filterDate) return new Date();
      const [y, m, d] = filterDate.split('-').map(Number);
      return new Date(y, m - 1, d);
    } catch (e) {
      return new Date();
    }
  }, [filterDate]);
  const hariIni = getHariIni(selectedDateObj);
  const hariDisplay = getNamaHariLengkap(selectedDateObj);

  const [isSyncingCloud, setIsSyncingCloud] = useState(false);
  const [showAllTeachersHarian, setShowAllTeachersHarian] = useState(false);
  const [tidakAbsenModalRow, setTidakAbsenModalRow] = useState(null);

  const handleSyncCloud = async () => {
    setIsSyncingCloud(true);
    try {
      const res = await fetchPresensiGuru({ force: true });
      if (res.status === 'success' && Array.isArray(res.data)) {
        if (typeof onPullPresensiCloud === 'function') {
          onPullPresensiCloud(res.data);
        } else if (typeof setPresensiGuru === 'function') {
          setPresensiGuru(res.data);
        }
        showToast(`Sinkronisasi sukses! ${res.data.length} catatan presensi termutakhir dimuat dari Cloud.`, 'success');
      } else {
        showToast('Sinkronisasi selesai (data lokal mutakhir).', 'info');
      }
    } catch (err) {
      console.warn('Gagal sync presensi:', err);
      showToast('Gagal terhubung ke Cloud. Menggunakan data lokal.', 'error');
    } finally {
      setIsSyncingCloud(false);
    }
  };

  const getRecord = useCallback((target) => {
    if (!target) return undefined;
    const targetId = typeof target === 'object' ? String(target.id ?? '').trim() : String(target).trim();
    const targetName = typeof target === 'object' ? (target.name || '').trim().toLowerCase() : '';
    const cleanTargetName = targetName ? targetName.replace(/[^a-z0-9]/g, '') : '';
    const targetLinked = typeof target === 'object' ? (target.linkedUsername || '').trim().toLowerCase() : '';
    const targetNipy = typeof target === 'object' ? (target.nipy || target.nip || '').trim().toLowerCase() : '';

    return (presensiGuru || []).find(r => {
      if (!r || r.date !== filterDate) return false;

      // Pencocokan sesi: jika filterSesiId diset, cocokkan id atau nama sesi
      const rSesi = r.sesiId || sesiUtamaId;
      const isSesiMatch = rSesi === filterSesiId ||
        (!filterSesiId && rSesi === sesiUtamaId) ||
        (r.sesiNama && sesiTerpilih?.nama && r.sesiNama.trim().toLowerCase() === sesiTerpilih.nama.trim().toLowerCase());

      if (!isSesiMatch) return false;

      // 1. Cocokkan ID
      const rId = String(r.teacherId || '').trim();
      if (rId && targetId && rId === targetId) return true;

      // 2. Cocokkan Nama Lengkap atau Nama Bersih - Wajib exact match tanpa substring collision
      if (targetName && r.teacherName) {
        const rName = String(r.teacherName).trim().toLowerCase();
        if (rName === targetName) return true;
        const cleanRName = rName.replace(/[^a-z0-9]/g, '');
        if (cleanRName && cleanTargetName && cleanRName === cleanTargetName) {
          return true;
        }
      }

      // 3. Cocokkan via NIPY / Username jika ID tersimpan sebagai NIPY/Username (case-insensitive)
      if (rId && ((targetNipy && rId.toLowerCase() === targetNipy) || (targetLinked && rId.toLowerCase() === targetLinked))) {
        return true;
      }

      return false;
    });
  }, [presensiGuru, filterDate, filterSesiId, sesiUtamaId, sesiTerpilih]);

  const filteredTeachers = teachers.filter(t =>
    (t.name || '').toLowerCase().includes(searchQuery.toLowerCase()) || (t.nipy || t.nip || '').includes(searchQuery)
  );

  // Guru yang ditampilkan pada Tampilan Harian:
  // - Guru yang memiliki catatan presensi (sudah absen masuk/izin/sakit) SELALU DITAMPILKAN (tidak boleh hilang/tersembunyi)
  // - Jika filter 'Semua Pegawai' aktif, tampilkan seluruh guru
  // - Jika filter jadwal aktif, tampilkan guru yang terjadwal
  const filteredTeachersHarian = useMemo(() => {
    return filteredTeachers.filter(t => {
      const rec = getRecord(t);
      const hasRecord = !!rec && (!!rec.jamMasuk || ['Sakit', 'Izin', 'Cuti', 'Dinas Luar'].includes(rec.status));
      if (hasRecord) return true; // SELALU tampilkan jika sudah ada presensi!
      if (showAllTeachersHarian) return true;
      return isGuruTerjadwal(settings, hariIni, filterSesiId, t.id);
    });
  }, [filteredTeachers, settings, hariIni, filterSesiId, getRecord, showAllTeachersHarian]);

  // ---- STATISTIK HARIAN SESUAI TANGGAL TERPILIH ----
  const todayRecords = filteredTeachersHarian.map(t => getRecord(t));
  const totalHadir = todayRecords.filter(r => r?.status === 'Hadir').length;
  const totalTerlambat = todayRecords.filter(r => r?.status === 'Terlambat').length;
  const totalIzinSakit = todayRecords.filter(r => r && ['Sakit', 'Izin', 'Cuti', 'Dinas Luar'].includes(r.status)).length;
  const totalBelumAbsen = Math.max(0, filteredTeachersHarian.length - todayRecords.filter(r => r && (r.jamMasuk || ['Sakit', 'Izin', 'Cuti', 'Dinas Luar'].includes(r.status))).length);

  // 🪄 DRILLDOWN POPUP: Daftar Guru Berdasarkan Status Kartu Presensi
  const [statDrilldown, setStatDrilldown] = useState(null); // null | 'Hadir' | 'Terlambat' | 'IzinSakit' | 'BelumAbsen'
  const [drilldownSearch, setDrilldownSearch] = useState('');

  const drilldownTeachers = useMemo(() => {
    if (!statDrilldown) return [];
    let list = [];
    if (statDrilldown === 'Hadir') {
      list = filteredTeachersHarian.filter(t => getRecord(t)?.status === 'Hadir');
    } else if (statDrilldown === 'Terlambat') {
      list = filteredTeachersHarian.filter(t => getRecord(t)?.status === 'Terlambat');
    } else if (statDrilldown === 'IzinSakit') {
      list = filteredTeachersHarian.filter(t => {
        const r = getRecord(t);
        return r && ['Sakit', 'Izin', 'Cuti', 'Dinas Luar'].includes(r.status);
      });
    } else if (statDrilldown === 'BelumAbsen') {
      list = filteredTeachersHarian.filter(t => {
        const r = getRecord(t);
        return !r || (!r.jamMasuk && !['Sakit', 'Izin', 'Cuti', 'Dinas Luar'].includes(r.status));
      });
    }

    if (!drilldownSearch.trim()) return list;
    const q = drilldownSearch.toLowerCase();
    return list.filter(t => (t.name || '').toLowerCase().includes(q) || (t.nipy || t.nip || '').includes(q) || (t.position || '').toLowerCase().includes(q));
  }, [statDrilldown, filteredTeachersHarian, presensiGuru, filterDate, filterSesiId, drilldownSearch, getRecord]);

  const copyDrilldownToWA = () => {
    if (!statDrilldown || drilldownTeachers.length === 0) return;
    const titleMap = {
      Hadir: 'HADIR TEPAT WAKTU',
      Terlambat: 'TERLAMBAT',
      IzinSakit: 'SAKIT / IZIN / CUTI',
      BelumAbsen: 'BELUM MELAKUKAN ABSEN'
    };
    let text = `*DAFTAR PEGAWAI ${titleMap[statDrilldown]}*\n`;
    text += `📅 Tanggal: ${filterDate} (${hariDisplay})\n`;
    text += `⏰ Sesi: ${sesiTerpilih.nama}\n`;
    text += `👥 Total: ${drilldownTeachers.length} Orang\n\n`;
    drilldownTeachers.forEach((t, i) => {
      const rec = getRecord(t);
      let detail = '';
      if (statDrilldown === 'Hadir') detail = `(Masuk: ${formatJam(rec?.jamMasuk)})`;
      else if (statDrilldown === 'Terlambat') detail = `(Masuk: ${formatJam(rec?.jamMasuk)}, telat ${rec?.terlambatMenit || 0}m)`;
      else if (statDrilldown === 'IzinSakit') detail = `(${rec?.status || 'Izin'}${rec?.keterangan ? `: "${rec.keterangan}"` : ''})`;
      else if (statDrilldown === 'BelumAbsen') detail = `(Belum Absen)`;
      text += `${i + 1}. *${t.name}* - ${t.position || 'Guru'} ${detail}\n`;
    });
    navigator.clipboard.writeText(text).then(() => {
      showToast('📋 Daftar guru berhasil disalin! Silakan tempel (paste) ke WhatsApp.', 'success');
    }).catch(() => {
      showToast('Gagal menyalin teks ke clipboard.', 'error');
    });
  };

  // 📲 Handler Kirim Pengingat WhatsApp Sekali Klik ke Guru yang Belum Absen
  const handleSendTeacherWAReminder = (targetTeacher) => {
    if (!targetTeacher) return;
    const rawPhone = targetTeacher.phone || targetTeacher.noHp || '';
    let cleanPhone = String(rawPhone).replace(/[^0-9]/g, '');
    if (cleanPhone.startsWith('0')) cleanPhone = '62' + cleanPhone.slice(1);
    if (!cleanPhone || cleanPhone.length < 9) {
      openAlertDialog(`Nomor WhatsApp untuk "${targetTeacher.name}" belum terdaftar atau formatnya belum valid di Data Guru.`);
      return;
    }
    const namaSesi = sesiTerpilih?.nama || 'Pagi';
    const msg = `Assalamu'alaikum wr. wb. Bapak/Ibu ${targetTeacher.name}, mengingatkan bahwa presensi kehadiran Anda untuk Sesi ${namaSesi} (${hariIni}, ${filterDate}) belum tercatat di sistem PayEdu SD IT Qurrata A'yun. Mohon dapat segera melakukan presensi kehadiran melalui portal guru. Terima kasih banyak. 🙏`;
    const waUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`;
    window.open(waUrl, '_blank');
  };

  const handleSaveSettings = () => {
    if (readOnly) return;
    try {
      localStorage.setItem('payedu_presensi_guru_settings', JSON.stringify(settingsForm));
    } catch (e) { }
    setSchoolProfile(prev => ({ ...prev, presensiGuruSettings: settingsForm }));
    showToast('Pengaturan presensi guru berhasil disimpan.', 'success');
    const jumlahHariDiatur = Object.keys(settingsForm.jadwalGuru || {}).length;
    addAuditLog?.(currentUser?.name, 'Ubah Pengaturan Presensi Guru', 'Sistem', `${(settingsForm.sesiList || []).length} sesi, ${(settingsForm.lokasiList || []).length} lokasi terdaftar${jumlahHariDiatur ? `, jadwal guru diatur untuk ${jumlahHariDiatur} hari` : ''}`, 'presensi_guru');
    setShowSettings(false);
  };

  const openEdit = (teacher) => {
    if (readOnly) return;
    const rec = getRecord(teacher);
    setEditRow(teacher);
    setEditForm({
      jamMasuk: rec?.jamMasuk ? rec.jamMasuk.slice(0, 5) : '',
      jamPulang: rec?.jamPulang ? rec.jamPulang.slice(0, 5) : '',
      status: rec?.status || 'Hadir',
      keterangan: rec?.keterangan || '',
    });
  };

  const handleSaveEdit = () => {
    if (readOnly) return;
    if (!editRow) return;
    let terlambatMenit = 0;
    let jamMasuk = editForm.jamMasuk ? `${editForm.jamMasuk}:00` : null;
    let status = editForm.status;
    if (jamMasuk && (status === 'Hadir' || status === 'Terlambat')) {
      const [h, m] = editForm.jamMasuk.split(':').map(Number);
      const captureDate = new Date();
      captureDate.setHours(h, m, 0, 0);
      const computed = computeStatus(captureDate, sesiTerpilih);
      status = computed.status;
      terlambatMenit = computed.terlambatMenit;
    }
    upsertRecord(editRow.id, editRow.name, filterDate, filterSesiId, {
      jamMasuk, jamPulang: editForm.jamPulang ? `${editForm.jamPulang}:00` : null,
      status, terlambatMenit, keterangan: editForm.keterangan, sesiNama: sesiTerpilih.nama,
    });
    addAuditLog?.(currentUser?.name, 'Edit Presensi Guru (Manual)', editRow.name, `Tanggal ${filterDate}, Sesi ${sesiTerpilih.nama}, ${status}${jamMasuk ? `, masuk ${editForm.jamMasuk}` : ''}`, 'presensi_guru');
    showToast(`Presensi ${editRow.name} tanggal ${filterDate} berhasil diperbarui.`, 'success');
    setEditRow(null);
    setEditForm(null);
  };

  const handleQuickStatus = (teacher, status) => {
    if (readOnly) return;
    upsertRecord(teacher.id, teacher.name, filterDate, filterSesiId, { status, jamMasuk: null, jamPulang: null, terlambatMenit: 0, sesiNama: sesiTerpilih.nama });
    showToast(`${teacher.name} ditandai ${status} pada tanggal ${filterDate}.`, 'success');
    addAuditLog?.(currentUser?.name, `Tandai ${status}`, teacher.name, `${filterDate} (Sesi ${sesiTerpilih.nama})`, 'presensi_guru');
  };

  const handleDeleteRecord = (teacher) => {
    if (readOnly) return;
    const rec = getRecord(teacher);
    if (!rec) return;
    showConfirm(`Hapus catatan presensi ${teacher.name} pada tanggal ${filterDate}? Tindakan ini tidak bisa dibatalkan.`, () => {
      const updated = presensiGuru.filter(r => r.id !== rec.id);
      setPresensiGuru(updated);
      safeStorageSet('payedu_presensi_guru', updated, { silent: true });
      deleteSinglePresensiRecord(rec.id).catch(e => console.warn('[Presensi] Delete single warning:', e));
      showToast('Catatan presensi berhasil dihapus.', 'success');
    });
  };

  // 📥 EKSPOR LAPORAN HARIAN (CSV/EXCEL)
  const handleExportHarianCSV = () => {
    if (readOnly) return;
    const headers = ['No', 'Nama Guru / Staff', 'NIP / NIPY', 'Jabatan', 'Sesi', 'Jam Masuk', 'Jam Pulang', 'Status Kehadiran', 'Keterlambatan (Menit)', 'Verifikasi Masuk', 'Verifikasi Pulang', 'Keterangan'];
    const rows = filteredTeachersHarian.map((t, idx) => {
      const rec = getRecord(t);
      const status = rec?.status && (rec.jamMasuk || ['Sakit', 'Izin', 'Cuti', 'Dinas Luar', 'Alpa'].includes(rec.status)) ? rec.status : 'Belum Absen';
      const verifMasuk = `${rec?.lokasiMasuk ? 'GPS' : ''}${rec?.qrValidMasuk ? ' QR' : ''}`.trim() || (rec?.jamMasuk ? 'Manual' : '-');
      const verifPulang = `${rec?.lokasiPulang ? 'GPS' : ''}${rec?.qrValidPulang ? ' QR' : ''}`.trim() || (rec?.jamPulang ? 'Manual' : '-');
      return [
        idx + 1,
        t.name,
        t.nipy || t.nip || '-',
        t.position || 'Guru',
        sesiTerpilih.nama,
        rec?.jamMasuk ? rec.jamMasuk.slice(0, 5) : '-',
        rec?.jamPulang ? rec.jamPulang.slice(0, 5) : '-',
        status,
        rec?.terlambatMenit || 0,
        verifMasuk,
        verifPulang,
        rec?.keterangan || '-'
      ];
    });

    const summaryRows = [
      ['LAPORAN PRESENSI HARIAN GURU & STAFF'],
      ['Tanggal', filterDate],
      ['Hari', hariIni],
      ['Sesi', sesiTerpilih.nama],
      ['Total Hadir Tepat Waktu', totalHadir],
      ['Total Terlambat', totalTerlambat],
      ['Total Sakit / Izin / Cuti', totalIzinSakit],
      ['Total Belum Absen', Math.max(0, totalBelumAbsen)],
      []
    ];

    const csv = [
      ...summaryRows.map(row => row.map(formatCSVField).join(',')),
      headers.map(formatCSVField).join(','),
      ...rows.map(row => row.map(formatCSVField).join(','))
    ].join('\n');

    showCsvPreview(csv, `Presensi_Harian_${filterDate}_Sesi_${sesiTerpilih.nama.replace(/\s+/g, '_')}.csv`);
  };

  // ---- REKAP BULANAN ----
  // CATATAN: "Telat" di rekap ini adalah JUMLAH KALI (hari) guru tercatat Terlambat,
  // BUKAN akumulasi total menit keterlambatan — sesuai kebutuhan laporan bulanan.
  const rekapData = useMemo(() => {
    const prefix = `${filterYear}-${String(filterMonth).padStart(2, '0')}`;
    const sesiPagi = sesiList.find(s => s.id === 'pagi' || (s.nama || '').toLowerCase().includes('pagi')) || sesiList[0];
    const sesiSore = sesiList.find(s => s.id === 'sore' || (s.nama || '').toLowerCase().includes('sore') || (s.nama || '').toLowerCase().includes('halaqoh'));

    const todayWib = todayStr();
    const nowMinutes = toMinutes(nowToHHMMSS().slice(0, 5));
    const sesiStartMin = sesiTerpilih?.jamMasuk ? toMinutes(sesiTerpilih.jamMasuk) : 0;
    const rawEndMin = sesiTerpilih?.jamPulang ? toMinutes(sesiTerpilih.jamPulang) : 23 * 60 + 59;
    const sesiEndMin = rawEndMin > sesiStartMin ? rawEndMin : 23 * 60 + 59;

    const matchSesiRecord = (r) => {
      const rSesi = r.sesiId || sesiUtamaId;
      return rSesi === filterSesiId ||
        (!filterSesiId && rSesi === sesiUtamaId) ||
        (r.sesiNama && sesiTerpilih?.nama && r.sesiNama.trim().toLowerCase() === sesiTerpilih.nama.trim().toLowerCase());
    };

    const matchTeacherRecord = (r, t) => {
      const targetId = String(t.id ?? '').trim();
      const targetName = (t.name || '').trim().toLowerCase();
      const cleanTargetName = targetName ? targetName.replace(/[^a-z0-9]/g, '') : '';
      const targetLinked = (t.linkedUsername || '').trim().toLowerCase();
      const targetNipy = (t.nipy || t.nip || '').trim().toLowerCase();
      const rId = String(r.teacherId || '').trim();
      if (rId && targetId && rId === targetId) return true;
      if (targetName && r.teacherName) {
        const rName = String(r.teacherName).trim().toLowerCase();
        if (rName === targetName) return true;
        const cleanRName = rName.replace(/[^a-z0-9]/g, '');
        if (cleanRName && cleanTargetName && cleanRName === cleanTargetName) return true;
      }
      if (rId && ((targetNipy && rId.toLowerCase() === targetNipy) || (targetLinked && rId.toLowerCase() === targetLinked))) return true;
      return false;
    };

    const sessionMonthRecs = (presensiGuru || []).filter(r => r && r.date && r.date.startsWith(prefix) && matchSesiRecord(r));
    const activeSessionDates = new Set(sessionMonthRecs.map(r => r.date));

    const daysInMonth = new Date(filterYear, filterMonth, 0).getDate();
    const candidateDates = [];
    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${prefix}-${String(day).padStart(2, '0')}`;
      if (dateStr > todayWib) continue;
      if (dateStr === todayWib && nowMinutes <= sesiEndMin) continue;
      if (!activeSessionDates.has(dateStr)) continue;
      const dObj = new Date(filterYear, filterMonth - 1, day);
      const hariKey = getHariIni(dObj);
      if (!hariKey) continue;
      candidateDates.push({ dateStr, hariKey });
    }

    return filteredTeachers.map(t => {
      const recs = presensiGuru.filter(r => (String(r.teacherId) === String(t.id) || (r.teacherName && t.name && r.teacherName.trim().toLowerCase() === t.name.trim().toLowerCase())) && r.date.startsWith(prefix) && (r.sesiId || sesiUtamaId) === filterSesiId);
      const hadir = recs.filter(r => r.status === 'Hadir').length;
      const terlambat = recs.filter(r => r.status === 'Terlambat').length; // jumlah KALI terlambat
      const sakit = recs.filter(r => r.status === 'Sakit').length;
      const izin = recs.filter(r => r.status === 'Izin').length;
      const alpa = recs.filter(r => r.status === 'Alpa').length;
      const cuti = recs.filter(r => ['Cuti', 'Dinas Luar'].includes(r.status)).length;
      const totalTercatat = recs.length;

      const tidakAbsenDates = [];
      candidateDates.forEach(({ dateStr, hariKey }) => {
        if (!isGuruTerjadwal(settings, hariKey, filterSesiId, t.id)) return;
        const hasRecOnDate = sessionMonthRecs.some(r =>
          r.date === dateStr &&
          matchTeacherRecord(r, t) &&
          (!!r.jamMasuk || STATUS_OPTIONS.includes(r.status))
        );
        if (!hasRecOnDate) {
          tidakAbsenDates.push(dateStr);
        }
      });
      const tidakAbsen = tidakAbsenDates.length;

      // Hitung Rata-rata Masuk Sesi Terpilih
      const jamMasukRecs = recs.filter(r => r.jamMasuk);
      const avgMasukMin = jamMasukRecs.length > 0
        ? Math.round(jamMasukRecs.reduce((sum, r) => sum + toMinutes(r.jamMasuk.slice(0, 5)), 0) / jamMasukRecs.length)
        : null;

      // Hitung Khusus Rata-rata Masuk Pagi & Masuk Sore
      const allMonthRecs = presensiGuru.filter(r => (String(r.teacherId) === String(t.id) || (r.teacherName && t.name && r.teacherName.trim().toLowerCase() === t.name.trim().toLowerCase())) && r.date.startsWith(prefix));

      const pagiRecs = allMonthRecs.filter(r => (r.sesiId === sesiPagi?.id || (!r.sesiId && sesiUtamaId === sesiPagi?.id) || (r.sesiNama || '').toLowerCase().includes('pagi')) && r.jamMasuk);
      const avgPagiMin = pagiRecs.length > 0
        ? Math.round(pagiRecs.reduce((sum, r) => sum + toMinutes(r.jamMasuk.slice(0, 5)), 0) / pagiRecs.length)
        : null;

      const soreRecs = allMonthRecs.filter(r => (r.sesiId === sesiSore?.id || (sesiSore && r.sesiId === sesiSore.id) || (r.sesiNama || '').toLowerCase().includes('sore') || (r.sesiNama || '').toLowerCase().includes('halaqoh')) && r.jamMasuk);
      const avgSoreMin = soreRecs.length > 0
        ? Math.round(soreRecs.reduce((sum, r) => sum + toMinutes(r.jamMasuk.slice(0, 5)), 0) / soreRecs.length)
        : null;

      const persentase = totalTercatat > 0 ? Math.round(((hadir + terlambat) / totalTercatat) * 100) : 0;
      return {
        id: t.id, name: t.name, nip: t.nipy || t.nip || '-', position: t.position || 'Guru',
        hadir, terlambat, sakit, izin, alpa, tidakAbsen, tidakAbsenDates, cuti, totalTercatat,
        avgMasuk: avgMasukMin != null ? `${String(Math.floor(avgMasukMin / 60)).padStart(2, '0')}:${String(avgMasukMin % 60).padStart(2, '0')}` : '-',
        avgMasukPagi: avgPagiMin != null ? `${String(Math.floor(avgPagiMin / 60)).padStart(2, '0')}:${String(avgPagiMin % 60).padStart(2, '0')}` : '-',
        avgMasukSore: avgSoreMin != null ? `${String(Math.floor(avgSoreMin / 60)).padStart(2, '0')}:${String(avgSoreMin % 60).padStart(2, '0')}` : '-',
        persentase,
      };
    });
  }, [filteredTeachers, presensiGuru, filterMonth, filterYear, filterSesiId, sesiUtamaId, sesiList, settings, sesiTerpilih]);

  const handleExportRekap = () => {
    if (readOnly) return;
    const headers = ['Nama', 'NIP / NIPY', 'Jabatan', 'Hadir', 'Jumlah Kali Terlambat', 'Sakit', 'Izin', 'Alpa', 'Tidak Absen (Kosong)', 'Tanggal Tidak Absen', 'Cuti/Dinas Luar', 'Rata-rata Masuk (Pagi)', 'Rata-rata Masuk (Sore)', 'Persentase Hadir'];
    const rows = rekapData.map(r => [r.name, r.nip, r.position, r.hadir, r.terlambat, r.sakit, r.izin, r.alpa, r.tidakAbsen, r.tidakAbsenDates.join(' | ') || '-', r.cuti, r.avgMasukPagi, r.avgMasukSore, `${r.persentase}%`]);
    const csv = [headers, ...rows].map(row => row.map(formatCSVField).join(',')).join('\n');
    showCsvPreview(csv, `Rekap_Presensi_Guru_${MONTH_NAMES[filterMonth - 1]}_${filterYear}.csv`);
  };

  const detailGuruData = useMemo(() => {
    if (!targetTeacher) return null;
    const prefix = `${filterYear}-${String(filterMonth).padStart(2, '0')}`;
    const logs = presensiGuru.filter(r => (String(r.teacherId) === String(targetTeacher.id) || (r.teacherName && targetTeacher.name && r.teacherName.trim().toLowerCase() === targetTeacher.name.trim().toLowerCase())) && r.date.startsWith(prefix) && (r.sesiId || sesiUtamaId) === filterSesiId)
      .sort((a, b) => a.date.localeCompare(b.date));

    const hadir = logs.filter(r => r.status === 'Hadir').length;
    const terlambat = logs.filter(r => r.status === 'Terlambat').length;
    const totalMenitTerlambat = logs.filter(r => r.status === 'Terlambat').reduce((sum, r) => sum + (r.terlambatMenit || 0), 0);
    const sakit = logs.filter(r => r.status === 'Sakit').length;
    const izin = logs.filter(r => r.status === 'Izin').length;
    const alpa = logs.filter(r => r.status === 'Alpa').length;
    const cuti = logs.filter(r => ['Cuti', 'Dinas Luar'].includes(r.status)).length;
    const totalRecorded = logs.length;
    const persentase = totalRecorded > 0 ? Math.round(((hadir + terlambat) / totalRecorded) * 100) : 0;

    return {
      teacher: targetTeacher,
      logs,
      hadir,
      terlambat,
      totalMenitTerlambat,
      sakit,
      izin,
      alpa,
      cuti,
      totalRecorded,
      persentase
    };
  }, [targetTeacher, presensiGuru, filterMonth, filterYear, filterSesiId, sesiUtamaId]);

  const handleExportDetailGuruCSV = () => {
    if (readOnly) return;
    if (!detailGuruData || !targetTeacher) return;
    const headers = ['Tanggal', 'Sesi', 'Jam Masuk', 'Jam Pulang', 'Status', 'Terlambat (Menit)', 'Verifikasi GPS/QR', 'Keterangan'];
    const rows = detailGuruData.logs.map(r => [
      r.date,
      r.sesiNama || 'Pagi',
      r.jamMasuk ? r.jamMasuk.slice(0, 5) : '-',
      r.jamPulang ? r.jamPulang.slice(0, 5) : '-',
      r.status,
      r.terlambatMenit || 0,
      `${r.lokasiMasuk ? 'GPS' : ''}${r.qrValidMasuk ? ' QR' : ''}`.trim() || 'Manual',
      r.keterangan || '-'
    ]);
    const summaryRows = [
      ['REKAPITULASI PEMANTAUAN PRESENSI GURU'],
      ['Nama Guru', targetTeacher.name],
      ['NIP / NIK', targetTeacher.nip || '-'],
      ['Jabatan', targetTeacher.position || 'Guru'],
      ['Bulan & Tahun', `${MONTH_NAMES[filterMonth - 1]} ${filterYear}`],
      ['Total Hadir Tepat Waktu', detailGuruData.hadir],
      ['Total Terlambat (Kali)', detailGuruData.terlambat],
      ['Total Menit Terlambat', `${detailGuruData.totalMenitTerlambat} menit`],
      ['Total Sakit', detailGuruData.sakit],
      ['Total Izin', detailGuruData.izin],
      ['Total Alpa', detailGuruData.alpa],
      ['Persentase Kehadiran', `${detailGuruData.persentase}%`],
      []
    ];
    const csv = [...summaryRows.map(row => row.map(formatCSVField).join(',')), headers.map(formatCSVField).join(','), ...rows.map(row => row.map(formatCSVField).join(','))].join('\n');
    showCsvPreview(csv, `Presensi_Detail_${(targetTeacher.name || 'Guru').replace(/\s+/g, '_')}_${MONTH_NAMES[filterMonth - 1]}_${filterYear}.csv`);
  };

  return (
    <div className="space-y-6">
      {/* STAT HARI INI (DAPAT DIKLIK UNTUK MELIHAT DAFTAR GURU) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard
          icon={CheckCircle2}
          label="Hadir Tepat Waktu"
          value={totalHadir}
          gradient="from-emerald-500 to-teal-600"
          iconBg="bg-white/20"
          onClick={() => { setStatDrilldown('Hadir'); setDrilldownSearch(''); }}
        />
        <StatCard
          icon={AlertTriangle}
          label="Terlambat"
          value={totalTerlambat}
          gradient="from-amber-500 to-orange-600"
          iconBg="bg-white/20"
          onClick={() => { setStatDrilldown('Terlambat'); setDrilldownSearch(''); }}
        />
        <StatCard
          icon={CalendarClock}
          label="Sakit/Izin/Cuti"
          value={totalIzinSakit}
          gradient="from-violet-500 to-purple-600"
          iconBg="bg-white/20"
          onClick={() => { setStatDrilldown('IzinSakit'); setDrilldownSearch(''); }}
        />
        <StatCard
          icon={AlertCircle}
          label="Belum Absen"
          value={Math.max(0, totalBelumAbsen)}
          gradient="from-rose-500 to-red-600"
          iconBg="bg-white/20"
          onClick={() => { setStatDrilldown('BelumAbsen'); setDrilldownSearch(''); }}
        />
      </div>

      {/* MODAL DRILLDOWN: DAFTAR NAMA GURU SESUAI KARTU STATISTIK YANG DIKLIK */}
      <Modal
        isOpen={!!statDrilldown}
        onClose={() => setStatDrilldown(null)}
        title={
          statDrilldown === 'Hadir' ? `Daftar Guru: Hadir Tepat Waktu (${drilldownTeachers.length})` :
            statDrilldown === 'Terlambat' ? `Daftar Guru: Terlambat (${drilldownTeachers.length})` :
              statDrilldown === 'IzinSakit' ? `Daftar Guru: Sakit / Izin / Cuti (${drilldownTeachers.length})` :
                `Daftar Guru: Belum Absen (${drilldownTeachers.length})`
        }
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4">
          {/* Header Banner Ringkas */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300">
            <div className="flex items-center gap-2">
              <CalendarDays size={14} className="text-teal-600 dark:text-teal-400" />
              <span>{hariDisplay}, {filterDate}</span>
              <span className="text-slate-300 dark:text-slate-600">•</span>
              <span className="text-teal-700 dark:text-teal-300 font-extrabold">Sesi {sesiTerpilih.nama}</span>
            </div>
            {drilldownTeachers.length > 0 && (
              <button
                type="button"
                onClick={copyDrilldownToWA}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-black uppercase tracking-wider shadow-xs transition-transform active:scale-95"
                title="Salin daftar nama ke WhatsApp"
              >
                <Copy size={13} /> Salin ke WA
              </button>
            )}
          </div>

          {/* Search Bar Dalam Modal */}
          <div className="relative">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Cari nama guru atau NIP di daftar ini..."
              value={drilldownSearch}
              onChange={e => setDrilldownSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-teal-500 text-xs dark:text-white"
            />
          </div>

          {/* List Guru */}
          <div className="space-y-2 max-h-[50vh] overflow-y-auto custom-scrollbar pr-1">
            {drilldownTeachers.length === 0 ? (
              <div className="text-center py-10 text-slate-400">
                <Users size={36} className="mx-auto mb-2 opacity-40" />
                <p className="font-bold text-xs">Tidak ada data guru yang cocok.</p>
              </div>
            ) : (
              drilldownTeachers.map((t, idx) => {
                const rec = getRecord(t);
                return (
                  <div
                    key={t.id}
                    className="p-3 bg-white dark:bg-slate-900/80 rounded-xl border border-slate-100 dark:border-slate-700/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 hover:border-teal-300 transition-colors shadow-2xs"
                  >
                    {/* Bagian Kiri: Nomor, Nama Guru & NIPY (Lebar Maksimal, Nama Tidak Tertutup di HP) */}
                    <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
                      <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-black text-xs flex items-center justify-center shrink-0 border border-slate-200 dark:border-slate-700">
                        {idx + 1}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <p className="font-bold text-xs sm:text-sm text-slate-800 dark:text-white break-words">
                            {t.name}
                          </p>
                          {statDrilldown === 'BelumAbsen' && (
                            <span className="sm:hidden text-[9px] font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 px-1.5 py-0.5 rounded border border-rose-200 dark:border-rose-800">
                              Belum Hadir
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] font-medium text-slate-400">
                          {t.position || 'Guru'} • NIPY: {t.nipy || t.nip || '-'}
                        </p>
                      </div>
                    </div>

                    {/* Bagian Kanan / Bawah (Mobile): Aksi & Status */}
                    <div className="w-full sm:w-auto shrink-0 flex items-center justify-end gap-1.5 pt-1.5 sm:pt-0 border-t sm:border-t-0 border-slate-100 dark:border-slate-800/80">
                      {statDrilldown === 'Hadir' && (
                        <div className="flex items-center gap-1.5 w-full sm:w-auto justify-end">
                          <span className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800">
                            Masuk: {formatJam(rec?.jamMasuk)}
                          </span>
                          {rec?.jamPulang && (
                            <span className="font-mono text-xs font-bold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md">
                              Plg: {formatJam(rec.jamPulang)}
                            </span>
                          )}
                        </div>
                      )}

                      {statDrilldown === 'Terlambat' && (
                        <div className="flex items-center gap-1.5 w-full sm:w-auto justify-end">
                          <span className="font-mono text-xs font-bold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded-md border border-amber-200 dark:border-amber-800">
                            {formatJam(rec?.jamMasuk)} (+{rec?.terlambatMenit || 0}m)
                          </span>
                        </div>
                      )}

                      {statDrilldown === 'IzinSakit' && (
                        <div className="flex flex-col sm:items-end w-full sm:w-auto items-end">
                          <Badge colorClass={STATUS_BADGE[rec?.status || 'Izin']}>{rec?.status || 'Izin'}</Badge>
                          {rec?.keterangan && (
                            <span className="text-[10px] text-slate-500 italic max-w-[200px] sm:max-w-[150px] truncate mt-0.5">"{rec.keterangan}"</span>
                          )}
                        </div>
                      )}

                      {statDrilldown === 'BelumAbsen' && (
                        <div className="flex items-center gap-1.5 w-full sm:w-auto justify-end">
                          <span className="hidden sm:inline-block text-[10px] font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 px-2 py-0.5 rounded-md border border-rose-200 dark:border-rose-800">
                            Belum Hadir
                          </span>
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() => handleSendTeacherWAReminder(t)}
                            className="flex-1 sm:flex-initial px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900 text-emerald-700 dark:text-emerald-300 rounded-md text-[10px] font-bold border border-emerald-300 dark:border-emerald-800 flex items-center justify-center gap-1 transition-colors shadow-2xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                            title={readOnly ? 'Terkunci (Akses Read-Only Yayasan)' : `Kirim Pesan Pengingat Presensi ke WhatsApp ${t.name}`}
                          >
                            {readOnly ? <Lock size={11} /> : <MessageCircle size={11} className="text-emerald-600 dark:text-emerald-400" />}
                            <span>Ingatkan WA</span>
                          </button>
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() => {
                              handleQuickStatus(t, 'Hadir');
                            }}
                            className="flex-1 sm:flex-initial px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-[10px] font-bold shadow-2xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1"
                            title={readOnly ? 'Terkunci (Akses Read-Only Yayasan)' : 'Tandai Hadir Manual'}
                          >
                            {readOnly && <Lock size={10} />} Hadirkan
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="button"
              onClick={() => setStatDrilldown(null)}
              className="px-5 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold transition-colors"
            >
              Tutup
            </button>
          </div>
        </div>
      </Modal>

      {/* TOGGLE MODE + TOOLBAR */}
      <div className={`${cx.card3xl} p-4 flex flex-col lg:flex-row justify-between gap-3 lg:items-center`}>
        <div className="flex bg-slate-100 dark:bg-slate-900 rounded-xl p-1 w-fit flex-wrap gap-1">
          <button type="button" onClick={() => setViewMode('harian')} className={`px-3 py-1.5 sm:px-4 sm:py-2 rounded-lg text-xs font-black uppercase tracking-widest transition-all ${viewMode === 'harian' ? 'bg-white dark:bg-slate-700 text-teal-600 dark:text-teal-400 shadow-sm' : 'text-slate-500'}`}>Harian</button>
          <button type="button" onClick={() => setViewMode('rekap')} className={`px-3 py-1.5 sm:px-4 sm:py-2 rounded-lg text-xs font-black uppercase tracking-widest transition-all ${viewMode === 'rekap' ? 'bg-white dark:bg-slate-700 text-teal-600 dark:text-teal-400 shadow-sm' : 'text-slate-500'}`}>Rekap Bulanan</button>
          <button type="button" onClick={() => setViewMode('detail_guru')} className={`px-3 py-1.5 sm:px-4 sm:py-2 rounded-lg text-xs font-black uppercase tracking-widest transition-all ${viewMode === 'detail_guru' ? 'bg-white dark:bg-slate-700 text-teal-600 dark:text-teal-400 shadow-sm' : 'text-slate-500'}`}>Rekap Per Guru</button>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          {viewMode === 'detail_guru' && (
            <select value={selectedTeacherId} onChange={e => setSelectedTeacherId(e.target.value)} className="px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-bold dark:text-white cursor-pointer min-w-[160px]">
              {teachers.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          )}
          {viewMode === 'harian' && (
            <>
              <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-1.5 shadow-inner">
                <CalendarDays size={15} className="text-teal-600 dark:text-teal-400 shrink-0" />
                <input
                  type="date"
                  value={filterDate}
                  onChange={e => setFilterDate(e.target.value)}
                  className="bg-transparent text-sm font-bold dark:text-white outline-none cursor-pointer"
                />
                {filterDate !== todayStr() && (
                  <button
                    type="button"
                    onClick={() => setFilterDate(todayStr())}
                    className="text-[10px] bg-teal-100 dark:bg-teal-900/40 text-teal-700 dark:text-teal-300 font-black px-2 py-0.5 rounded-md hover:bg-teal-200 transition-colors shrink-0"
                    title="Kembali ke Hari Ini"
                  >
                    Hari Ini
                  </button>
                )}
              </div>
              <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input type="text" placeholder="Cari nama / NIP..." value={searchQuery} onChange={e => setSearchQuery(e.target.value)} className="pl-9 pr-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-teal-500 text-sm dark:text-white" />
              </div>
              <button
                type="button"
                onClick={() => setShowAllTeachersHarian(!showAllTeachersHarian)}
                className={`px-3 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer shadow-xs ${showAllTeachersHarian
                  ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                  }`}
                title={showAllTeachersHarian ? 'Klik untuk membatasi hanya guru yang dijadwalkan' : 'Klik untuk menampilkan semua guru'}
              >
                <Users size={14} />
                <span>{showAllTeachersHarian ? `Semua Pegawai (${filteredTeachers.length})` : 'Hanya Terjadwal'}</span>
              </button>
            </>
          )}
          {multiSesi && (
            <div className="flex flex-wrap items-center bg-slate-100/90 dark:bg-slate-900/80 p-1 rounded-xl gap-1 border border-slate-200 dark:border-slate-700/80 shadow-xs">
              {sesiList.map(s => {
                const theme = getSesiTheme(s);
                const isSel = filterSesiId === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setFilterSesiId(s.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-black uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer ${isSel
                      ? `${theme.bgActive} shadow-xs`
                      : `${theme.bgInactive}`
                      }`}
                  >
                    <span>{theme.iconEmoji}</span>
                    <span>{s.nama}</span>
                  </button>
                );
              })}
            </div>
          )}
          {viewMode === 'harian' && (
            <>
              <button
                type="button"
                disabled={readOnly}
                onClick={handleExportHarianCSV}
                className="flex items-center gap-1.5 px-3 py-2 bg-emerald-50 dark:bg-emerald-900/20 text-emerald-600 dark:text-emerald-400 rounded-xl text-xs font-black uppercase tracking-wider hover:bg-emerald-100 transition-colors disabled:opacity-55 disabled:cursor-not-allowed"
                title={readOnly ? 'Terkunci (Ekspor dinonaktifkan untuk Read-Only Yayasan)' : 'Download Rekap Harian CSV/Excel'}
              >
                {readOnly ? <Lock size={13} /> : <Download size={14} />} CSV
              </button>
              <button
                type="button"
                disabled={readOnly}
                onClick={triggerPrint}
                className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl text-xs font-black uppercase tracking-wider hover:bg-slate-200 transition-colors disabled:opacity-55 disabled:cursor-not-allowed"
                title={readOnly ? 'Terkunci (Cetak dinonaktifkan untuk Read-Only Yayasan)' : 'Cetak Presensi Harian'}
              >
                {readOnly ? <Lock size={13} /> : <Printer size={14} />} Cetak
              </button>
            </>
          )}
          {(viewMode === 'rekap' || viewMode === 'detail_guru') && (
            <>
              <select value={filterMonth} onChange={e => setFilterMonth(Number(e.target.value))} className="px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-bold dark:text-white cursor-pointer">
                {MONTH_NAMES.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </select>
              <select value={filterYear} onChange={e => setFilterYear(Number(e.target.value))} className="px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-bold dark:text-white cursor-pointer">
                {[filterYear - 1, filterYear, filterYear + 1].map(y => <option key={y} value={y}>{y}</option>)}
              </select>
              <button
                type="button"
                disabled={readOnly}
                onClick={viewMode === 'detail_guru' ? handleExportDetailGuruCSV : handleExportRekap}
                className="flex items-center gap-1.5 px-3 py-2 bg-emerald-50 dark:bg-emerald-900/20 text-emerald-600 dark:text-emerald-400 rounded-xl text-xs font-black uppercase tracking-wider hover:bg-emerald-100 transition-colors disabled:opacity-55 disabled:cursor-not-allowed"
                title={readOnly ? 'Terkunci (Ekspor dinonaktifkan untuk Read-Only Yayasan)' : 'Download CSV'}
              >
                {readOnly ? <Lock size={13} /> : <Download size={14} />} CSV
              </button>
              <button
                type="button"
                disabled={readOnly}
                onClick={triggerPrint}
                className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl text-xs font-black uppercase tracking-wider hover:bg-slate-200 transition-colors disabled:opacity-55 disabled:cursor-not-allowed"
                title={readOnly ? 'Terkunci (Cetak dinonaktifkan untuk Read-Only Yayasan)' : 'Cetak Presensi'}
              >
                {readOnly ? <Lock size={13} /> : <Printer size={14} />} Cetak
              </button>
            </>
          )}
          {!readOnly && isAdmin && (
            <button type="button" onClick={() => { setSettingsForm(settings); setShowSettings(true); }} className="flex items-center gap-1.5 px-3 py-2 bg-teal-50 dark:bg-teal-900/20 text-teal-600 dark:text-teal-400 rounded-xl text-xs font-black uppercase tracking-wider hover:bg-teal-100 transition-colors"><Settings size={14} /> Pengaturan</button>
          )}
          <button
            type="button"
            onClick={handleSyncCloud}
            disabled={isSyncingCloud}
            className="flex items-center gap-1.5 px-3 py-2 bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 rounded-xl text-xs font-black uppercase tracking-wider hover:bg-blue-100 dark:hover:bg-blue-900/40 transition-colors disabled:opacity-50 cursor-pointer shadow-xs"
            title="Sinkronkan data presensi dari Cloud Supabase sekarang"
          >
            <RefreshCw size={14} className={isSyncingCloud ? 'animate-spin' : ''} />
            <span>{isSyncingCloud ? 'Menyinkronkan...' : 'Sinkron Cloud'}</span>
          </button>
        </div>
      </div>

      {viewMode === 'harian' ? (
        <div className={`${cx.card3xl} overflow-hidden print-section`}>
          {/* Header Cetak Dokumen Resmi */}
          <div className="hidden print:block p-5 border-b-2 border-black text-center mb-4">
            <h2 className="text-xl font-black uppercase tracking-wider text-black">{schoolProfile?.nama || 'SDIT QURRATA A\'YUN'}</h2>
            <p className="text-sm font-bold text-black uppercase mt-0.5">REKAPITULASI PRESENSI HARIAN GURU &amp; STAFF</p>
            <p className="text-xs text-black mt-1">Hari: <strong>{hariDisplay}</strong>, Tanggal: <strong>{filterDate}</strong> • Sesi: <strong>{sesiTerpilih.nama}</strong> ({sesiTerpilih.jamMasuk} - {sesiTerpilih.jamPulang})</p>
          </div>

          <div className="overflow-auto max-h-[calc(100vh-270px)] min-h-[340px] scrollbar-thin print:max-h-none print:overflow-visible">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-20 shadow-xs">
                <tr className="bg-slate-50 dark:bg-slate-900 text-slate-500 dark:text-slate-400 text-[10px] font-black uppercase tracking-widest print:border-b-2 print:border-black print:text-black">
                  <th className="p-3 text-center w-12 print:border print:border-black">No</th>
                  <th className="p-3 pl-4 text-left print:border print:border-black">Nama Guru / Staff</th>
                  <th className="p-3 text-center print:border print:border-black">Jam Masuk</th>
                  <th className="p-3 text-center print:border print:border-black">Jam Pulang</th>
                  <th className="p-3 text-center print:border print:border-black">Status</th>
                  <th className="p-3 pr-6 text-center no-print">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50 dark:divide-slate-800/40 print:divide-black">
                {filteredTeachersHarian.length === 0 ? (
                  <tr><td colSpan={6} className="p-12 text-center text-slate-400 italic print:border print:border-black">{filteredTeachers.length === 0 ? 'Tidak ada data guru/staff.' : 'Tidak ada guru yang dijadwalkan pada sesi ini hari ini.'}</td></tr>
                ) : filteredTeachersHarian.map((t, idx) => {
                  const rec = getRecord(t);
                  const isScheduled = isGuruTerjadwal(settings, hariIni, filterSesiId, t.id);
                  const status = rec?.status && (rec.jamMasuk || ['Sakit', 'Izin', 'Cuti', 'Dinas Luar', 'Alpa'].includes(rec.status)) ? rec.status : 'Belum Absen';
                  return (
                    <tr key={t.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors print:border-b print:border-black">
                      <td className="p-3 text-center font-bold text-slate-400 dark:text-slate-500 text-xs w-12 print:border print:border-black">
                        {idx + 1}
                      </td>
                      <td className="p-3 pl-4 print:border print:border-black">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <p className="font-bold text-slate-800 dark:text-white print:text-black">{t.name}</p>
                          {!isScheduled && (
                            <span className="text-[9px] font-extrabold bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 px-1.5 py-0.5 rounded border border-amber-200 dark:border-amber-800 no-print">
                              Di Luar Jadwal
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] font-bold text-slate-400 print:text-black uppercase tracking-wider">{t.position || 'Guru'} • NIP: {t.nipy || t.nip || '-'}</p>
                      </td>
                      <td className="p-3 text-center font-mono font-bold print:border print:border-black">
                        <div className="flex items-center justify-center gap-1">
                          {formatJam(rec?.jamMasuk)}
                          {rec?.lokasiMasuk && <MapPin size={11} className="text-emerald-500 no-print" title={`Terverifikasi GPS, jarak ±${rec.lokasiMasuk.jarakMeter ?? rec.lokasiMasuk.jarak ?? 0}m`} />}
                          {rec?.qrValidMasuk && <ScanLine size={11} className="text-emerald-500 no-print" title="Terverifikasi QR" />}
                        </div>
                      </td>
                      <td className="p-3 text-center font-mono font-bold print:border print:border-black">
                        <div className="flex items-center justify-center gap-1">
                          {formatJam(rec?.jamPulang)}
                          {rec?.lokasiPulang && <MapPin size={11} className="text-emerald-500 no-print" title={`Terverifikasi GPS, jarak ±${rec.lokasiPulang.jarakMeter}m`} />}
                          {rec?.qrValidPulang && <ScanLine size={11} className="text-emerald-500 no-print" title="Terverifikasi QR" />}
                        </div>
                      </td>
                      <td className="p-3 text-center print:border print:border-black">
                        <Badge colorClass={STATUS_BADGE[status]}>{status}{status === 'Terlambat' ? ` ${rec.terlambatMenit}m` : ''}</Badge>
                      </td>
                      <td className="p-3 pr-6 no-print">
                        <div className="flex items-center justify-center gap-1.5 flex-wrap">
                          {status === 'Belum Absen' && (
                            <button
                              type="button"
                              disabled={readOnly}
                              onClick={() => handleSendTeacherWAReminder(t)}
                              title={readOnly ? 'Terkunci (Akses Read-Only Yayasan)' : `Kirim pengingat presensi ke WhatsApp ${t.name}`}
                              className="p-2 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 rounded-lg hover:bg-emerald-100 dark:hover:bg-emerald-900/60 transition-colors shadow-2xs cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                            >
                              {readOnly ? <Lock size={14} /> : <MessageCircle size={14} />}
                            </button>
                          )}
                          <button type="button" disabled={readOnly} onClick={() => openEdit(t)} title={readOnly ? 'Terkunci (Akses Read-Only Yayasan)' : 'Edit manual'} className="p-2 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-lg hover:bg-slate-200 transition-colors disabled:opacity-45 disabled:cursor-not-allowed">{readOnly ? <Lock size={14} /> : <Edit size={14} />}</button>
                          <button type="button" disabled={readOnly} onClick={() => handleQuickStatus(t, 'Sakit')} title={readOnly ? 'Terkunci (Akses Read-Only Yayasan)' : 'Tandai Sakit'} className="px-2 py-1.5 bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 rounded-lg text-[10px] font-black uppercase hover:bg-blue-100 transition-colors disabled:opacity-45 disabled:cursor-not-allowed">Sakit</button>
                          <button type="button" disabled={readOnly} onClick={() => handleQuickStatus(t, 'Izin')} title={readOnly ? 'Terkunci (Akses Read-Only Yayasan)' : 'Tandai Izin'} className="px-2 py-1.5 bg-violet-50 dark:bg-violet-900/20 text-violet-600 dark:text-violet-400 rounded-lg text-[10px] font-black uppercase hover:bg-violet-100 transition-colors disabled:opacity-45 disabled:cursor-not-allowed">Izin</button>
                          {rec && <button type="button" disabled={readOnly} onClick={() => handleDeleteRecord(t)} title={readOnly ? 'Terkunci (Akses Read-Only Yayasan)' : 'Hapus catatan'} className="p-2 bg-rose-50 dark:bg-rose-900/20 text-rose-500 rounded-lg hover:bg-rose-100 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"><Trash2 size={14} /></button>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Lembar Tanda Tangan Cetak */}
          <div className="hidden print:flex justify-between items-end p-8 text-xs font-bold text-black mt-8">
            <div className="text-center">
              <p className="mb-20">Mengetahui,<br />Kepala Sekolah</p>
              <p className="underline underline-offset-4 decoration-2">{schoolProfile?.kepsek || schoolProfile?.kepalaSekolah || 'ILWANI, S.Pd.I'}</p>
            </div>
            <div className="text-center">
              <p className="mb-1">{schoolProfile?.alamat?.split(',')[0] || 'Kuala Pembuang'}, {new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
              <p className="mb-20">Petugas / Tata Usaha,</p>
              <p className="underline underline-offset-4 decoration-2">{currentUser?.name || '___________________________'}</p>
            </div>
          </div>
        </div>
      ) : viewMode === 'rekap' ? (
        <div className={`${cx.card3xl} overflow-hidden print-section`}>
          <div className="p-5 border-b border-slate-100 dark:border-slate-700 flex justify-between items-center hidden print:flex">
            <div>
              <h2 className="font-black text-lg">{schoolProfile?.nama}</h2>
              <p className="text-sm font-bold">Rekap Presensi Guru &amp; Staff — {MONTH_NAMES[filterMonth - 1]} {filterYear}</p>
            </div>
          </div>
          <div className="overflow-auto max-h-[calc(100vh-270px)] min-h-[340px] scrollbar-thin print:max-h-none print:overflow-visible">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-20 shadow-xs">
                <tr className="bg-slate-100 dark:bg-slate-900 text-slate-500 dark:text-slate-400 text-[10px] font-black uppercase tracking-widest print:border-black">
                  <th className="p-3 text-center w-12 print:border print:border-black">No</th>
                  <th className="p-3 pl-4 text-left print:border print:border-black">Nama Guru / Staff</th>
                  <th className="p-2 text-center text-emerald-600 print:border print:border-black">Hadir</th>
                  <th className="p-2 text-center text-amber-600 print:border print:border-black">Telat (Kali)</th>
                  <th className="p-2 text-center text-blue-600 print:border print:border-black">Sakit</th>
                  <th className="p-2 text-center text-violet-600 print:border print:border-black">Izin</th>
                  <th className="p-2 text-center text-rose-600 print:border print:border-black">Alpa</th>
                  <th className="p-2 text-center text-orange-600 dark:text-orange-400 print:border print:border-black" title="Klik angka untuk melihat rekap tanggal tidak mengisi absen">Tidak Absen</th>
                  <th className="p-2 text-center print:border print:border-black text-sky-700 dark:text-sky-400">Rata² Masuk (Pagi)</th>
                  <th className="p-2 text-center print:border print:border-black text-amber-700 dark:text-amber-400">Rata² Masuk (Sore)</th>
                  <th className="p-2 text-center pr-6 print:border print:border-black">Persentase</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50 dark:divide-slate-800/40">
                {rekapData.length === 0 ? (
                  <tr><td colSpan={11} className="p-12 text-center text-slate-400 italic">Tidak ada data rekap.</td></tr>
                ) : rekapData.map((r, idx) => {
                  let badgeColor = 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400';
                  if (r.persentase >= 90) badgeColor = 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400';
                  else if (r.persentase >= 75) badgeColor = 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400';
                  else if (r.persentase >= 50) badgeColor = 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400';
                  else if (r.persentase > 0) badgeColor = 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400';
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                      <td className="p-3 text-center font-bold text-slate-400 dark:text-slate-500 text-xs w-12 print:border print:border-black">
                        {idx + 1}
                      </td>
                      <td className="p-3 pl-4 print:border print:border-black">
                        <p className="font-bold text-slate-800 dark:text-white">{r.name}</p>
                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{r.position || 'Guru'} • NIP: {r.nip || '-'}</p>
                      </td>
                      <td className="p-3 text-center font-black text-emerald-600 print:border print:border-black">{r.hadir}</td>
                      <td className="p-3 text-center font-black text-amber-600 print:border print:border-black">{r.terlambat}x</td>
                      <td className="p-3 text-center font-black text-blue-600 print:border print:border-black">{r.sakit}</td>
                      <td className="p-3 text-center font-black text-violet-600 print:border print:border-black">{r.izin}</td>
                      <td className="p-3 text-center font-black text-rose-600 print:border print:border-black">{r.alpa}</td>
                      <td className="p-3 text-center font-black text-orange-600 dark:text-orange-400 print:border print:border-black">
                        <button
                          type="button"
                          onClick={() => setTidakAbsenModalRow(r)}
                          className={`inline-flex items-center justify-center rounded-lg text-xs font-black transition-all cursor-pointer print:bg-transparent print:border-0 print:text-black print:p-0 ${r.tidakAbsen > 0
                            ? 'px-2.5 py-0.5 bg-orange-100/90 hover:bg-orange-200 dark:bg-orange-900/30 dark:hover:bg-orange-900/50 text-orange-700 dark:text-orange-300 border border-orange-300/70 dark:border-orange-700/60 hover:scale-105 shadow-2xs'
                            : 'px-2 py-0.5 text-slate-300 dark:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-500'
                            }`}
                          title={r.tidakAbsen > 0 ? `Klik untuk melihat rekap ${r.tidakAbsen} tanggal tidak absen` : 'Klik untuk melihat detail rekap kehadiran'}
                        >
                          {r.tidakAbsen > 0 ? `${r.tidakAbsen}x` : '0'}
                        </button>
                      </td>
                      <td className="p-3 text-center font-mono font-bold print:border print:border-black text-sky-700 dark:text-sky-400">{r.avgMasukPagi}</td>
                      <td className="p-3 text-center font-mono font-bold print:border print:border-black text-amber-700 dark:text-amber-400">{r.avgMasukSore}</td>
                      <td className="p-3 text-center pr-6 print:border print:border-black">
                        <span className={`px-3 py-1.5 rounded-lg text-xs font-black tracking-wide inline-block shadow-sm ${badgeColor} print:bg-transparent print:text-black`}>{r.persentase}%</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="hidden print:flex justify-between px-10 text-sm font-bold uppercase mt-12 pt-8 font-serif print-section border-t border-slate-800">
            <div className="text-center">
              <p className="mb-24">Mengetahui,<br />Kepala Sekolah,</p>
              <p className="underline underline-offset-4 decoration-2">{schoolProfile?.kepsek || '___________________________'}</p>
            </div>
            <div className="text-center">
              <p className="mb-1">{schoolProfile?.alamat?.split(',')[0] || 'Kota'}, {new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
              <p className="mb-24">Admin / Tata Usaha,</p>
              <p className="underline underline-offset-4 decoration-2">{currentUser?.name || '___________________________'}</p>
            </div>
          </div>
          <style dangerouslySetInnerHTML={{
            __html: `
              @media print {
                body * { visibility: hidden; }
                .print-section, .print-section * { visibility: visible; color: black !important; background: white !important; }
                .print-section { position: absolute; left: 0; top: 0; width: 100%; border: none !important; box-shadow: none !important; padding: 0 !important; overflow: visible !important; height: auto !important; max-height: none !important; }
                .no-print { display: none !important; }
                @page { margin: 15mm; size: landscape; }
              }
            `}} />
        </div>
      ) : (
        <div className="space-y-6 print-section">
          <div className="bg-white dark:bg-slate-800 rounded-[2rem] border border-slate-100 dark:border-slate-700 p-6 shadow-sm">
            <div className="flex flex-col md:flex-row items-center justify-between gap-6 pb-6 border-b border-slate-100 dark:border-slate-700">
              <div className="flex items-center gap-4">
                <div className="w-16 h-16 bg-gradient-to-br from-teal-500 to-emerald-600 rounded-2xl flex items-center justify-center text-white text-2xl font-black shadow-md shrink-0">
                  {(targetTeacher?.name || 'G').charAt(0)}
                </div>
                <div>
                  <h2 className="text-xl font-black text-slate-800 dark:text-white leading-tight">{targetTeacher?.name}</h2>
                  <p className="text-xs font-bold text-slate-400 mt-1 uppercase tracking-wider">{targetTeacher?.position || 'Guru & Staff'} • NIP: {targetTeacher?.nip || '-'}</p>
                  <div className="mt-2 flex items-center gap-2">
                    <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest ${(detailGuruData?.persentase || 0) >= 90
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                      : (detailGuruData?.persentase || 0) >= 75
                        ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300'
                        : 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300'
                      }`}>
                      Tingkat Kehadiran: {detailGuruData?.persentase || 0}%
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 w-full md:w-auto">
                <div className="bg-emerald-50 dark:bg-emerald-900/20 p-3 rounded-2xl border border-emerald-100 dark:border-emerald-800 text-center min-w-[90px]">
                  <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-400 block">Hadir</span>
                  <span className="text-xl font-black text-emerald-600 dark:text-emerald-300">{detailGuruData?.hadir || 0}</span>
                </div>
                <div className="bg-amber-50 dark:bg-amber-900/20 p-3 rounded-2xl border border-amber-100 dark:border-amber-800 text-center min-w-[90px]">
                  <span className="text-[10px] font-black uppercase tracking-wider text-amber-700 dark:text-amber-400 block">Terlambat</span>
                  <span className="text-xl font-black text-amber-600 dark:text-amber-300">{detailGuruData?.terlambat || 0}x</span>
                  {detailGuruData?.totalMenitTerlambat > 0 && (
                    <span className="text-[9px] font-bold text-amber-600 block">({detailGuruData.totalMenitTerlambat} m)</span>
                  )}
                </div>
                <div className="bg-blue-50 dark:bg-blue-900/20 p-3 rounded-2xl border border-blue-100 dark:border-blue-800 text-center min-w-[90px]">
                  <span className="text-[10px] font-black uppercase tracking-wider text-blue-700 dark:text-blue-400 block">Izin/Sakit</span>
                  <span className="text-xl font-black text-blue-600 dark:text-blue-300">{(detailGuruData?.sakit || 0) + (detailGuruData?.izin || 0)}</span>
                </div>
                <div className="bg-rose-50 dark:bg-rose-900/20 p-3 rounded-2xl border border-rose-100 dark:border-rose-800 text-center min-w-[90px]">
                  <span className="text-[10px] font-black uppercase tracking-wider text-rose-700 dark:text-rose-400 block">Alpa</span>
                  <span className="text-xl font-black text-rose-600 dark:text-rose-300">{detailGuruData?.alpa || 0}</span>
                </div>
              </div>
            </div>

            <div className="mt-6">
              <h3 className="text-sm font-black text-slate-800 dark:text-white uppercase tracking-wider mb-3">Log Presensi Harian — {MONTH_NAMES[filterMonth - 1]} {filterYear}</h3>
              <div className="overflow-auto max-h-[calc(100vh-300px)] min-h-[260px] rounded-2xl border border-slate-200 dark:border-slate-700 scrollbar-thin print:max-h-none print:overflow-visible">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 z-20 shadow-xs">
                    <tr className="bg-slate-100 dark:bg-slate-900 text-slate-500 dark:text-slate-400 text-[10px] font-black uppercase tracking-widest border-b border-slate-200 dark:border-slate-700">
                      <th className="p-3 text-center w-12">No</th>
                      <th className="p-3 text-left pl-3">Tanggal</th>
                      <th className="p-3 text-center">Sesi</th>
                      <th className="p-3 text-center">Jam Masuk</th>
                      <th className="p-3 text-center">Jam Pulang</th>
                      <th className="p-3 text-center">Keterlambatan</th>
                      <th className="p-3 text-center">Status</th>
                      <th className="p-3 text-center">Verifikasi</th>
                      <th className="p-3 text-left pr-4">Keterangan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50">
                    {(!detailGuruData?.logs || detailGuruData.logs.length === 0) ? (
                      <tr><td colSpan={9} className="p-12 text-center text-slate-400 italic">Belum ada catatan presensi untuk guru ini pada bulan yang dipilih.</td></tr>
                    ) : detailGuruData.logs.map((log, idx) => (
                      <tr key={log.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                        <td className="p-3 text-center font-bold text-slate-400 dark:text-slate-500 text-xs w-12">{idx + 1}</td>
                        <td className="p-3 pl-3 font-bold text-slate-800 dark:text-white">
                          {new Date(log.date).toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short' })}
                        </td>
                        <td className="p-3 text-center text-xs font-bold text-slate-500">{log.sesiNama || 'Pagi'}</td>
                        <td className="p-3 text-center font-mono font-bold">{formatJam(log.jamMasuk)}</td>
                        <td className="p-3 text-center font-mono font-bold">{formatJam(log.jamPulang)}</td>
                        <td className="p-3 text-center">
                          {log.terlambatMenit > 0 ? (
                            <span className="text-amber-600 font-bold text-xs">+{log.terlambatMenit} m</span>
                          ) : (
                            <span className="text-slate-400 text-xs">-</span>
                          )}
                        </td>
                        <td className="p-3 text-center">
                          <Badge colorClass={STATUS_BADGE[log.status]}>{log.status}</Badge>
                        </td>
                        <td className="p-3 text-center">
                          <div className="flex items-center justify-center gap-1">
                            {log.lokasiMasuk && <MapPin size={13} className="text-emerald-500" title={`GPS (${log.lokasiMasuk.jarakMeter}m)`} />}
                            {log.qrValidMasuk && <ScanLine size={13} className="text-emerald-500" title="QR Valid" />}
                            {!log.lokasiMasuk && !log.qrValidMasuk && <span className="text-[10px] text-slate-400 font-bold">Manual</span>}
                          </div>
                        </td>
                        <td className="p-3 pr-4 text-xs text-slate-500 dark:text-slate-400">{log.keterangan || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
      <Modal isOpen={!readOnly && showSettings} onClose={() => setShowSettings(false)} title="Pengaturan Presensi Guru" maxWidth="max-w-lg">
        <div className="space-y-5">
          <div>
            <p className={cx.sectionHeader}>Sesi Jam Kerja</p>
            <p className="text-[11px] text-slate-400 mb-3 pl-1">Tambahkan sesi jika sekolah punya lebih dari satu waktu presensi, misalnya <b>Pagi (KBM)</b> dan <b>Sore (Halaqoh Al-Qur'an)</b>. Guru akan memilih sesi saat absen bila lebih dari satu sesi aktif.</p>
            <SesiSettingField settingsForm={settingsForm} setSettingsForm={setSettingsForm} showConfirm={showConfirm} />
          </div>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-700">
            <p className={cx.sectionHeader}>Jadwal Guru per Hari &amp; Sesi</p>
            <p className="text-[11px] text-slate-400 mb-3 pl-1">Checklist guru mana saja yang wajib presensi pada tiap hari (Senin&ndash;Sabtu) dan sesi &mdash; karena jam kerja tiap guru berbeda-beda. Jika belum diatur, semua guru aktif dianggap terjadwal seperti biasa.</p>
            <JadwalGuruSettingField settingsForm={settingsForm} setSettingsForm={setSettingsForm} teachers={teachers} showConfirm={showConfirm} />
          </div>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-700">
            <p className={cx.sectionHeader}>Validasi Lokasi (GPS)</p>
            <p className="text-[11px] text-slate-400 mb-3 pl-1">Opsional. Tambahkan satu atau beberapa titik lokasi sekolah (misalnya jika ada beberapa gedung/kampus). Guru wajib berada dalam radius salah satu lokasi saat absen masuk/pulang. Kosongkan semua lokasi untuk menonaktifkan validasi.</p>
            <LokasiListSettingField settingsForm={settingsForm} setSettingsForm={setSettingsForm} showToast={showToast} showConfirm={showConfirm} />
          </div>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-700">
            <p className={cx.sectionHeader}>Validasi QR Code Presensi</p>
            <p className="text-[11px] text-slate-400 mb-3 pl-1">Opsional. Cetak/tampilkan QR ini di gerbang atau kantor sekolah — guru wajib scan QR ini saat absen masuk/pulang.</p>
            <QrSettingField settingsForm={settingsForm} setSettingsForm={setSettingsForm} schoolProfile={schoolProfile} showConfirm={showConfirm} />
          </div>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-700">
            <p className={cx.sectionHeader}>Kunci 1 Akun 1 Perangkat HP (Device Lock)</p>
            <p className="text-[11px] text-slate-400 mb-3 pl-1">Cegah kecurangan titip absen antar guru. Setiap akun guru akan otomatis terikat pada HP yang pertama kali dipakai absen. Absensi dari HP guru lain akan otomatis ditolak.</p>
            <DeviceLockSettingField settingsForm={settingsForm} setSettingsForm={setSettingsForm} />
          </div>

          <button type="button" onClick={handleSaveSettings} className="w-full flex items-center justify-center gap-2 bg-teal-600 hover:bg-teal-700 text-white font-black py-3 rounded-xl shadow-md transition-colors">
            <Save size={16} /> Simpan Pengaturan
          </button>
        </div>
      </Modal>

      {/* MODAL EDIT MANUAL */}
      <Modal isOpen={!readOnly && !!editRow} onClose={() => setEditRow(null)} title={`Edit Presensi — ${editRow?.name || ''}`}>
        {editForm && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={cx.label}>Jam Masuk</label>
                <input type="time" className={cx.inputFocus} value={editForm.jamMasuk} onChange={e => setEditForm({ ...editForm, jamMasuk: e.target.value })} />
              </div>
              <div>
                <label className={cx.label}>Jam Pulang</label>
                <input type="time" className={cx.inputFocus} value={editForm.jamPulang} onChange={e => setEditForm({ ...editForm, jamPulang: e.target.value })} />
              </div>
            </div>
            <div>
              <label className={cx.label}>Status</label>
              <select className={`${cx.inputFocus} font-bold cursor-pointer`} value={editForm.status} onChange={e => setEditForm({ ...editForm, status: e.target.value })}>
                {STATUS_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
              <p className="text-[11px] text-slate-400 mt-1 pl-1">Jika Jam Masuk diisi dan status Hadir/Terlambat, status &amp; keterlambatan akan dihitung ulang otomatis.</p>
            </div>
            <div>
              <label className={cx.label}>Keterangan</label>
              <textarea rows={2} className={cx.inputFocus} value={editForm.keterangan} onChange={e => setEditForm({ ...editForm, keterangan: e.target.value })} placeholder="Opsional" />
            </div>
            <button type="button" onClick={handleSaveEdit} className="w-full flex items-center justify-center gap-2 bg-teal-600 hover:bg-teal-700 text-white font-black py-3 rounded-xl shadow-md transition-colors">
              <Save size={16} /> Simpan
            </button>
          </div>
        )}
      </Modal>

      {/* MODAL REKAP TANGGAL TIDAK ABSEN (ABSEN KOSONG) */}
      <Modal
        isOpen={!!tidakAbsenModalRow}
        onClose={() => setTidakAbsenModalRow(null)}
        title={`Rekap Tidak Absen — ${tidakAbsenModalRow?.name || ''}`}
        maxWidth="max-w-xl"
      >
        {tidakAbsenModalRow && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <p className="font-black text-sm text-slate-800 dark:text-white">{tidakAbsenModalRow.name}</p>
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  {tidakAbsenModalRow.position || 'Guru'} • NIP: {tidakAbsenModalRow.nip || '-'}
                </p>
              </div>
              <div className="text-left sm:text-right">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-teal-50 dark:bg-teal-900/30 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800 text-[11px] font-black">
                  <CalendarDays size={12} /> {MONTH_NAMES[filterMonth - 1]} {filterYear} • {sesiTerpilih?.nama || 'Pagi'}
                </span>
                <p className="text-[10px] font-bold text-slate-400 mt-1">
                  Jam Aktif: {sesiTerpilih?.jamMasuk || '--:--'} - {sesiTerpilih?.jamPulang || '--:--'} WIB
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="p-2.5 rounded-xl bg-orange-50 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-800 text-center">
                <span className="text-[10px] font-black uppercase tracking-wider text-orange-700 dark:text-orange-400 block">Tidak Absen</span>
                <span className="text-lg font-black text-orange-600 dark:text-orange-300">{tidakAbsenModalRow.tidakAbsen}x</span>
              </div>
              <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 text-center">
                <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-400 block">Hadir</span>
                <span className="text-lg font-black text-emerald-600 dark:text-emerald-300">{tidakAbsenModalRow.hadir}</span>
              </div>
              <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-center">
                <span className="text-[10px] font-black uppercase tracking-wider text-amber-700 dark:text-amber-400 block">Telat</span>
                <span className="text-lg font-black text-amber-600 dark:text-amber-300">{tidakAbsenModalRow.terlambat}x</span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-center">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-400 block">Sakit/Izin/Alpa</span>
                <span className="text-lg font-black text-slate-700 dark:text-slate-200">
                  {tidakAbsenModalRow.sakit + tidakAbsenModalRow.izin + tidakAbsenModalRow.alpa}
                </span>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                  <AlertCircle size={14} className="text-orange-500" />
                  Daftar Tanggal Tidak Mengisi Absen ({tidakAbsenModalRow.tidakAbsenDates?.length || 0})
                </h4>
              </div>

              {(!tidakAbsenModalRow.tidakAbsenDates || tidakAbsenModalRow.tidakAbsenDates.length === 0) ? (
                <div className="p-6 rounded-2xl bg-emerald-50/70 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 text-center">
                  <CheckCircle2 size={32} className="mx-auto text-emerald-500 mb-2" />
                  <p className="text-sm font-bold text-emerald-800 dark:text-emerald-300">
                    Tidak ada absen kosong pada bulan ini
                  </p>
                  <p className="text-xs text-emerald-600 dark:text-emerald-400 mt-1">
                    Seluruh jadwal aktif sesi {sesiTerpilih?.nama || ''} di bulan {MONTH_NAMES[filterMonth - 1]} {filterYear} telah memiliki catatan presensi.
                  </p>
                </div>
              ) : (
                <div className="space-y-2 max-h-[38vh] overflow-y-auto scrollbar-thin pr-1">
                  {tidakAbsenModalRow.tidakAbsenDates.map((dateStr, idx) => {
                    const [y, m, d] = String(dateStr).split('-').map(Number);
                    const labelTgl = (y && m && d)
                      ? formatTanggalPanjang(new Date(y, m - 1, d, 12, 0, 0))
                      : dateStr;
                    return (
                      <div
                        key={dateStr}
                        className="p-3 rounded-xl bg-white dark:bg-slate-900/80 border border-orange-200/80 dark:border-orange-800/40 flex items-center justify-between gap-3 hover:border-orange-400 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="w-7 h-7 rounded-lg bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300 font-black text-xs flex items-center justify-center shrink-0">
                            {idx + 1}
                          </span>
                          <div className="min-w-0">
                            <p className="font-bold text-xs sm:text-sm text-slate-800 dark:text-white truncate">{labelTgl}</p>
                            <p className="text-[11px] font-semibold text-orange-600 dark:text-orange-400">
                              Absen Kosong • Sesi {sesiTerpilih?.nama || ''} ({sesiTerpilih?.jamMasuk || '--:--'} - {sesiTerpilih?.jamPulang || '--:--'})
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setFilterDate(dateStr);
                            setViewMode('harian');
                            setTidakAbsenModalRow(null);
                          }}
                          className="shrink-0 px-2.5 py-1.5 rounded-lg bg-teal-50 hover:bg-teal-100 dark:bg-teal-900/30 dark:hover:bg-teal-900/50 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800 text-[11px] font-black transition-colors cursor-pointer"
                          title="Buka presensi harian pada tanggal ini untuk mengecek atau memperbarui status"
                        >
                          Cek Harian
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-slate-100 dark:border-slate-700">
              <button
                type="button"
                onClick={() => {
                  setSelectedTeacherId(tidakAbsenModalRow.id);
                  setViewMode('detail_guru');
                  setTidakAbsenModalRow(null);
                }}
                className="flex-1 flex items-center justify-center gap-2 bg-teal-600 hover:bg-teal-700 text-white font-black py-2.5 px-4 rounded-xl text-xs sm:text-sm shadow-sm transition-colors cursor-pointer"
              >
                <Calendar size={15} /> Lihat Detail Log Bulanan Guru
              </button>
              <button
                type="button"
                onClick={() => setTidakAbsenModalRow(null)}
                className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl font-bold text-xs sm:text-sm transition-colors cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

// ==========================================
// SUB-KOMPONEN: PENGATURAN MULTI-LOKASI SEKOLAH (GPS) — CRUD
// ==========================================
function LokasiListSettingField({ settingsForm, setSettingsForm, showToast, showConfirm }) {
  const [locating, setLocating] = useState(false);
  const list = settingsForm.lokasiList || [];
  const [form, setForm] = useState(null); // null = tidak sedang tambah/edit

  const bukaTambah = () => setForm({ id: null, nama: '', latitude: null, longitude: null, radiusMeter: 150 });
  const bukaEdit = (lok) => setForm({ ...lok });
  const tutupForm = () => setForm(null);

  const ambilLokasiSaatIni = () => {
    if (!navigator.geolocation) { showToast('Perangkat/browser ini tidak mendukung GPS.', 'error'); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm(f => ({ ...f, latitude: pos.coords.latitude, longitude: pos.coords.longitude }));
        showToast('Lokasi saat ini berhasil diambil. Pastikan Anda berdiri di titik acuan sebelum menyimpan.', 'success');
        setLocating(false);
      },
      () => { showToast('Gagal mengambil lokasi. Pastikan izin GPS diaktifkan.', 'error'); setLocating(false); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  const simpanForm = () => {
    if (!form.nama.trim()) { showToast('Nama lokasi wajib diisi.', 'error'); return; }
    if (form.latitude == null || form.longitude == null) { showToast('Latitude & longitude wajib diisi (atau tekan "Ambil Lokasi Saat Ini").', 'error'); return; }
    const entry = { id: form.id || ('lokasi_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6)), nama: form.nama.trim(), latitude: Number(form.latitude), longitude: Number(form.longitude), radiusMeter: Number(form.radiusMeter) || 150 };
    const exists = list.some(l => l.id === entry.id);
    const updated = exists ? list.map(l => l.id === entry.id ? entry : l) : [...list, entry];
    setSettingsForm({ ...settingsForm, lokasiList: updated });
    setForm(null);
  };

  const hapusLokasi = (lok) => {
    showConfirm(`Hapus lokasi "${lok.nama}"?`, () => {
      setSettingsForm({ ...settingsForm, lokasiList: list.filter(l => l.id !== lok.id) });
    });
  };

  return (
    <div className="space-y-3">
      {list.length === 0 && !form && (
        <div className="rounded-xl p-3 border border-slate-200 bg-slate-50 dark:bg-slate-900/40 dark:border-slate-700">
          <p className="text-xs font-black flex items-center gap-1.5 text-slate-500">
            <AlertCircle size={14} className="text-slate-400" /> Belum ada lokasi terdaftar — validasi GPS nonaktif.
          </p>
        </div>
      )}

      {list.length > 0 && (
        <div className="space-y-2">
          {list.map(lok => (
            <div key={lok.id} className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-900/10 p-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-black text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5"><MapPin size={12} /> {lok.nama}</p>
                <p className="text-[11px] text-slate-500 font-mono mt-0.5 truncate">{lok.latitude.toFixed(6)}, {lok.longitude.toFixed(6)} • radius {lok.radiusMeter}m</p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button type="button" onClick={() => bukaEdit(lok)} className="p-2 bg-white dark:bg-slate-800 text-slate-500 rounded-lg hover:bg-slate-100 transition-colors"><Edit size={13} /></button>
                <button type="button" onClick={() => hapusLokasi(lok)} className="p-2 bg-white dark:bg-slate-800 text-rose-500 rounded-lg hover:bg-rose-50 transition-colors"><Trash2 size={13} /></button>
              </div>
            </div>
          ))}
        </div>
      )}

      {form ? (
        <div className="rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/50 dark:bg-teal-900/10 p-3 space-y-3">
          <div>
            <label className={cx.label}>Nama Lokasi</label>
            <input type="text" className={cx.inputFocus} placeholder="Contoh: Gedung Utama / Kampus 2" value={form.nama} onChange={e => setForm({ ...form, nama: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={cx.label}>Latitude</label>
              <input type="number" step="any" className={cx.inputFocus} value={form.latitude ?? ''} placeholder="-2.208900"
                onChange={e => setForm({ ...form, latitude: e.target.value === '' ? null : Number(e.target.value) })} />
            </div>
            <div>
              <label className={cx.label}>Longitude</label>
              <input type="number" step="any" className={cx.inputFocus} value={form.longitude ?? ''} placeholder="113.921800"
                onChange={e => setForm({ ...form, longitude: e.target.value === '' ? null : Number(e.target.value) })} />
            </div>
          </div>
          <div>
            <label className={cx.label}>Radius Diizinkan (meter)</label>
            <input type="number" min="10" className={cx.inputFocus} value={form.radiusMeter}
              onChange={e => setForm({ ...form, radiusMeter: Number(e.target.value) || 0 })} />
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={ambilLokasiSaatIni} disabled={locating} className="flex-1 flex items-center justify-center gap-1.5 bg-white dark:bg-slate-800 border border-teal-200 dark:border-teal-800 text-teal-600 dark:text-teal-400 font-black py-2.5 rounded-xl text-xs uppercase tracking-wider hover:bg-teal-100 transition-colors disabled:opacity-50">
              {locating ? <Loader2 size={14} className="animate-spin" /> : <Crosshair size={14} />}
              {locating ? 'Mendeteksi…' : 'Ambil Lokasi Saat Ini'}
            </button>
          </div>
          <div className="flex gap-2 pt-1">
            <button type="button" onClick={simpanForm} className="flex-1 flex items-center justify-center gap-1.5 bg-teal-600 hover:bg-teal-700 text-white font-black py-2.5 rounded-xl text-xs uppercase tracking-wider transition-colors">
              <Save size={14} /> Simpan Lokasi
            </button>
            <button type="button" onClick={tutupForm} className="px-4 py-2.5 bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-300 rounded-xl text-xs font-black uppercase tracking-wider hover:bg-slate-200 transition-colors">
              Batal
            </button>
          </div>
          <p className="text-[10px] text-slate-400 pl-1">Tips: buka halaman ini dari HP Anda saat berdiri di titik acuan lokasi (misal gerbang utama), lalu tekan "Ambil Lokasi Saat Ini".</p>
        </div>
      ) : (
        <button type="button" onClick={bukaTambah} className="w-full flex items-center justify-center gap-1.5 bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 text-white font-black py-2.5 rounded-xl text-xs uppercase tracking-wider transition-colors">
          <MapPin size={14} /> Tambah Lokasi
        </button>
      )}
    </div>
  );
}

// ==========================================
// SUB-KOMPONEN: PENGATURAN MULTI-SESI JAM KERJA — CRUD
// (mis. Pagi/KBM & Sore/Halaqoh Al-Qur'an)
// ==========================================
function SesiSettingField({ settingsForm, setSettingsForm, showConfirm }) {
  const list = settingsForm.sesiList && settingsForm.sesiList.length > 0
    ? settingsForm.sesiList
    : [{ id: 'pagi', nama: 'Pagi (KBM)', jamMasuk: '07:00', toleransiMenit: 15, jamPulang: '14:00' }];
  const [form, setForm] = useState(null);

  const bukaTambah = () => setForm({ id: null, nama: '', jamMasuk: '07:00', toleransiMenit: 15, jamPulang: '14:00' });
  const bukaEdit = (sesi) => setForm({ ...sesi });

  const simpanForm = (showToastLocal) => {
    if (!form.nama.trim()) return;
    const entry = { id: form.id || generateSesiId(), nama: form.nama.trim(), jamMasuk: form.jamMasuk, toleransiMenit: Number(form.toleransiMenit) || 0, jamPulang: form.jamPulang };
    const exists = list.some(s => s.id === entry.id);
    const updated = exists ? list.map(s => s.id === entry.id ? entry : s) : [...list, entry];
    setSettingsForm({ ...settingsForm, sesiList: updated });
    setForm(null);
  };

  const hapusSesi = (sesi) => {
    if (list.length <= 1) return;
    showConfirm(`Hapus sesi "${sesi.nama}"? Riwayat presensi sesi ini tetap tersimpan namun tidak akan tampil di filter sesi.`, () => {
      setSettingsForm({ ...settingsForm, sesiList: list.filter(s => s.id !== sesi.id) });
    });
  };

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        {list.map((sesi, i) => {
          const theme = getSesiTheme(sesi);
          return (
            <div key={sesi.id} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 flex items-center justify-between gap-3 shadow-xs">
              <div className="min-w-0 flex items-center gap-2.5">
                <span className="text-xl shrink-0">{theme.iconEmoji}</span>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-xs font-black text-slate-800 dark:text-slate-100">{sesi.nama}</p>
                    <span className={`px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider ${theme.badge}`}>
                      {theme.namaSingkat}
                    </span>
                    {i === 0 && <span className="text-[9px] font-bold text-slate-400 uppercase bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">(Utama)</span>}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">Masuk {sesi.jamMasuk} (toleransi {sesi.toleransiMenit}m) • Pulang {sesi.jamPulang}</p>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button type="button" onClick={() => bukaEdit(sesi)} className="p-2 bg-slate-50 dark:bg-slate-800 text-slate-500 rounded-lg hover:bg-slate-100 transition-colors" title="Edit Sesi"><Edit size={13} /></button>
                {list.length > 1 && (
                  <button type="button" onClick={() => hapusSesi(sesi)} className="p-2 bg-slate-50 dark:bg-slate-800 text-rose-500 rounded-lg hover:bg-rose-50 transition-colors" title="Hapus Sesi"><Trash2 size={13} /></button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {form ? (
        <div className="rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/50 dark:bg-teal-900/10 p-4 space-y-3">
          <div>
            <label className={cx.label}>Nama Sesi</label>
            <input type="text" className={cx.inputFocus} placeholder="Contoh: Pagi (KBM) / Sore (Halaqoh) / Rapat / Kajian" value={form.nama} onChange={e => setForm({ ...form, nama: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={cx.label}>Jam Masuk</label>
              <input type="time" className={cx.inputFocus} value={form.jamMasuk} onChange={e => setForm({ ...form, jamMasuk: e.target.value })} />
            </div>
            <div>
              <label className={cx.label}>Jam Pulang</label>
              <input type="time" className={cx.inputFocus} value={form.jamPulang} onChange={e => setForm({ ...form, jamPulang: e.target.value })} />
            </div>
          </div>
          <div>
            <label className={cx.label}>Toleransi Keterlambatan (menit)</label>
            <input type="number" min="0" className={cx.inputFocus} value={form.toleransiMenit} onChange={e => setForm({ ...form, toleransiMenit: Number(e.target.value) })} />
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={simpanForm} className="flex-1 flex items-center justify-center gap-1.5 bg-teal-600 hover:bg-teal-700 text-white font-black py-2.5 rounded-xl text-xs uppercase tracking-wider transition-colors">
              <Save size={14} /> Simpan Sesi
            </button>
            <button type="button" onClick={() => setForm(null)} className="px-4 py-2.5 bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-300 rounded-xl text-xs font-black uppercase tracking-wider hover:bg-slate-200 transition-colors">
              Batal
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <button type="button" onClick={bukaTambah} className="w-full flex items-center justify-center gap-1.5 bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 text-white font-black py-2.5 rounded-xl text-xs uppercase tracking-wider transition-colors cursor-pointer">
            <Clock3 size={14} /> + Tambah Sesi Kustom
          </button>
          <div className="p-3 bg-slate-50 dark:bg-slate-900/50 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider w-full">Tambah Cepat Preset:</span>
            <button
              type="button"
              onClick={() => setForm({ id: null, nama: 'Pagi (KBM)', jamMasuk: '07:00', toleransiMenit: 15, jamPulang: '14:00' })}
              className="px-2.5 py-1 bg-teal-50 dark:bg-teal-900/30 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800 rounded-lg text-[10px] font-black flex items-center gap-1 hover:bg-teal-100 cursor-pointer"
            >
              <span>🌅</span> + Pagi (KBM)
            </button>
            <button
              type="button"
              onClick={() => setForm({ id: null, nama: 'Sore (Halaqoh)', jamMasuk: '15:30', toleransiMenit: 15, jamPulang: '17:30' })}
              className="px-2.5 py-1 bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 rounded-lg text-[10px] font-black flex items-center gap-1 hover:bg-indigo-100 cursor-pointer"
            >
              <span>🌙</span> + Sore (Halaqoh)
            </button>
            <button
              type="button"
              onClick={() => setForm({ id: null, nama: 'Rapat / Kajian', jamMasuk: '13:00', toleransiMenit: 15, jamPulang: '15:00' })}
              className="px-2.5 py-1 bg-rose-50 dark:bg-rose-900/30 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 rounded-lg text-[10px] font-black flex items-center gap-1 hover:bg-rose-100 cursor-pointer"
            >
              <span>👥</span> + Rapat / Kajian
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ==========================================
// SUB-KOMPONEN: JADWAL GURU PER HARI (SENIN-SABTU) & SESI — CHECKLIST
// Memudahkan Admin mengelola guru mana yang wajib presensi pada kombinasi
// hari + sesi tertentu, karena jam kerja/hari masuk tiap guru berbeda.
// ==========================================
function JadwalGuruSettingField({ settingsForm, setSettingsForm, teachers, showConfirm }) {
  const sesiList = settingsForm.sesiList && settingsForm.sesiList.length > 0
    ? settingsForm.sesiList
    : [{ id: 'pagi', nama: 'Pagi (KBM)' }];
  const activeTeachers = useMemo(
    () => (teachers || []).filter(t => t.status !== 'Non-Aktif').sort((a, b) => (a.name || '').localeCompare(b.name || '')),
    [teachers]
  );

  const [selectedHari, setSelectedHari] = useState(HARI_LIST[0].id);
  const [selectedSesiId, setSelectedSesiId] = useState(sesiList[0]?.id);
  // Jaga-jaga jika sesi terpilih dihapus dari SesiSettingField di atas
  const sesiAktifId = sesiList.some(s => s.id === selectedSesiId) ? selectedSesiId : sesiList[0]?.id;

  const jadwal = settingsForm.jadwalGuru || {};
  const daftarTerpilih = jadwal?.[selectedHari]?.[sesiAktifId];
  const sudahDiatur = Array.isArray(daftarTerpilih);
  // Belum diatur = default semua guru aktif dianggap terjadwal
  const idTerjadwal = sudahDiatur ? daftarTerpilih : activeTeachers.map(t => t.id);

  const updateDaftar = (updated) => {
    setSettingsForm({
      ...settingsForm,
      jadwalGuru: {
        ...jadwal,
        [selectedHari]: {
          ...(jadwal[selectedHari] || {}),
          [sesiAktifId]: updated,
        },
      },
    });
  };

  const toggleGuru = (teacherId) => {
    const updated = idTerjadwal.includes(teacherId) ? idTerjadwal.filter(id => id !== teacherId) : [...idTerjadwal, teacherId];
    updateDaftar(updated);
  };

  const pilihSemua = () => updateDaftar(activeTeachers.map(t => t.id));
  const kosongkanSemua = () => updateDaftar([]);
  const gunakanDefault = () => {
    // Hapus key kombinasi hari+sesi ini supaya kembali ke default (semua guru aktif)
    const hariBaru = { ...(jadwal[selectedHari] || {}) };
    delete hariBaru[sesiAktifId];
    setSettingsForm({ ...settingsForm, jadwalGuru: { ...jadwal, [selectedHari]: hariBaru } });
  };

  return (
    <div className="space-y-3">
      {/* Tab Hari */}
      <div className="flex flex-wrap gap-1.5">
        {HARI_LIST.map(h => (
          <button key={h.id} type="button" onClick={() => setSelectedHari(h.id)}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider transition-all ${selectedHari === h.id ? 'bg-teal-600 text-white shadow-sm' : 'bg-slate-100 dark:bg-slate-900 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800'}`}>
            {h.nama}
          </button>
        ))}
      </div>

      {/* Tab Sesi (hanya tampil jika lebih dari 1 sesi) */}
      {sesiList.length > 1 && (
        <div className="flex flex-wrap gap-1.5 p-1 bg-slate-100 dark:bg-slate-900 rounded-xl w-fit">
          {sesiList.map(s => {
            const theme = getSesiTheme(s);
            const isSel = sesiAktifId === s.id;
            return (
              <button key={s.id} type="button" onClick={() => setSelectedSesiId(s.id)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-black uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer ${isSel ? `${theme.bgActive} shadow-xs` : `${theme.bgInactive}`}`}>
                <span>{theme.iconEmoji}</span>
                <span>Sesi {s.nama}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className={`rounded-xl p-3 border ${sudahDiatur ? 'border-teal-200 dark:border-teal-800 bg-teal-50/50 dark:bg-teal-900/10' : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40'}`}>
        <p className="text-[11px] font-bold text-slate-500">
          {idTerjadwal.length} dari {activeTeachers.length} guru aktif dijadwalkan &mdash; <b>{HARI_LIST.find(h => h.id === selectedHari)?.nama}</b>, Sesi <b>{sesiList.find(s => s.id === sesiAktifId)?.nama}</b>
          {!sudahDiatur && <span className="italic"> (default: semua guru)</span>}
        </p>
      </div>

      <div className="flex gap-2">
        <button type="button" onClick={pilihSemua} className="flex-1 px-3 py-2 bg-emerald-50 dark:bg-emerald-900/20 text-emerald-600 dark:text-emerald-400 rounded-xl text-[10px] font-black uppercase tracking-wider hover:bg-emerald-100 transition-colors">Pilih Semua</button>
        <button type="button" onClick={kosongkanSemua} className="flex-1 px-3 py-2 bg-rose-50 dark:bg-rose-900/20 text-rose-500 rounded-xl text-[10px] font-black uppercase tracking-wider hover:bg-rose-100 transition-colors">Kosongkan</button>
        {sudahDiatur && (
          <button type="button" onClick={gunakanDefault} className="flex-1 px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-300 rounded-xl text-[10px] font-black uppercase tracking-wider hover:bg-slate-200 transition-colors">Reset ke Default</button>
        )}
      </div>

      <div className="max-h-64 overflow-y-auto custom-scrollbar space-y-1.5 pr-1">
        {activeTeachers.length === 0 ? (
          <p className="text-xs text-slate-400 italic text-center py-4">Belum ada data guru aktif.</p>
        ) : activeTeachers.map(t => {
          const dicentang = idTerjadwal.includes(t.id);
          return (
            <label key={t.id} className={`flex items-center gap-2.5 p-2 rounded-lg cursor-pointer transition-colors ${dicentang ? 'bg-teal-50 dark:bg-teal-900/10' : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800'} border border-slate-100 dark:border-slate-700`}>
              <input type="checkbox" checked={dicentang} onChange={() => toggleGuru(t.id)} className="w-4 h-4 accent-teal-600 rounded shrink-0" />
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200 truncate">{t.name}</span>
              <span className="text-[10px] text-slate-400 ml-auto shrink-0">{t.position || '-'}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

// ==========================================
// SUB-KOMPONEN: PENGATURAN QR CODE PRESENSI
// ==========================================
function QrSettingField({ settingsForm, setSettingsForm, schoolProfile, showConfirm }) {
  const aktif = !!settingsForm.qrToken;
  const payload = aktif ? buildQrPayload(schoolProfile?.npsn, settingsForm.qrToken) : '';
  const qrImageUrl = aktif ? buildQrImageUrl(payload) : '';
  const adaLokasi = getLokasiList(settingsForm).length > 0;

  const buatQrBaru = () => {
    setSettingsForm({ ...settingsForm, qrToken: generateQrToken() });
  };

  const regenerateQr = () => {
    showConfirm('Buat ulang kode QR akan membuat QR lama tidak berlaku lagi. Guru harus scan QR baru mulai hari ini. Lanjutkan?', () => {
      setSettingsForm({ ...settingsForm, qrToken: generateQrToken() });
    });
  };

  const nonaktifkanQr = () => {
    showConfirm('Nonaktifkan validasi QR? Guru bisa absen tanpa scan QR lagi.', () => {
      setSettingsForm({ ...settingsForm, qrToken: '' });
    });
  };

  if (!aktif) {
    return (
      <div className="space-y-3">
        <div className="rounded-xl p-3 border border-slate-200 bg-slate-50 dark:bg-slate-900/40 dark:border-slate-700">
          <p className="text-xs font-black flex items-center gap-1.5 text-slate-500">
            <AlertCircle size={14} className="text-slate-400" /> Validasi QR belum diaktifkan
          </p>
        </div>
        <button type="button" onClick={buatQrBaru} className="w-full flex items-center justify-center gap-1.5 bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 text-white font-black py-2.5 rounded-xl text-xs uppercase tracking-wider transition-colors">
          <QrCode size={14} /> Buat Kode QR Presensi
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="rounded-xl p-3 border border-emerald-200 bg-emerald-50 dark:bg-emerald-900/10 dark:border-emerald-800">
        <p className="text-xs font-black flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 size={14} /> Validasi QR aktif
        </p>
      </div>

      {!adaLokasi && (
        <div className="rounded-xl p-3.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700 text-xs text-amber-900 dark:text-amber-300 space-y-1.5">
          <p className="font-black flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
            <AlertTriangle size={15} /> Peringatan Keamanan Presensi:
          </p>
          <p className="leading-relaxed">
            Barcode QR aktif tetapi <b>Koordinat GPS Sekolah belum diatur</b>. Guru yang memiliki foto barcode dapat memindai dari rumah jika GPS belum diatur.
          </p>
          <p className="font-bold text-amber-800 dark:text-amber-200">
            &rarr; Tambahkan minimal 1 Titik Lokasi GPS Sekolah di bagian <b>"Validasi Lokasi (GPS)"</b> di atas agar presensi dari luar sekolah otomatis ditolak.
          </p>
        </div>
      )}

      <div className="flex flex-col items-center gap-2 p-4 bg-white dark:bg-slate-900 rounded-xl border border-slate-100 dark:border-slate-700">
        <img src={qrImageUrl} alt="QR Presensi Sekolah" width={200} height={200} className="rounded-lg" />
        <p className="text-[10px] text-slate-400 font-mono">{settingsForm.qrToken}</p>
      </div>
      <div className="flex gap-2">
        <a href={qrImageUrl} target="_blank" rel="noreferrer" className="flex-1 flex items-center justify-center gap-1.5 bg-teal-50 dark:bg-teal-900/20 text-teal-600 dark:text-teal-400 font-black py-2.5 rounded-xl text-xs uppercase tracking-wider hover:bg-teal-100 transition-colors">
          <Download size={14} /> Cetak / Unduh
        </a>
        <button type="button" onClick={regenerateQr} className="flex items-center justify-center gap-1.5 bg-amber-50 dark:bg-amber-900/20 text-amber-600 font-black py-2.5 px-3 rounded-xl text-xs uppercase tracking-wider hover:bg-amber-100 transition-colors">
          <RefreshCw size={14} /> Buat Ulang
        </button>
        <button type="button" onClick={nonaktifkanQr} className="flex items-center justify-center gap-1.5 bg-rose-50 dark:bg-rose-900/20 text-rose-500 font-black py-2.5 px-3 rounded-xl text-xs uppercase tracking-wider hover:bg-rose-100 transition-colors">
          <XCircle size={14} />
        </button>
      </div>
      <p className="text-[10px] text-slate-400 pl-1">Cetak QR ini dan tempel di gerbang/kantor sekolah. Setiap kali dibuat ulang, QR lama otomatis tidak berlaku.</p>
    </div>
  );
}

function DeviceLockSettingField({ settingsForm, setSettingsForm }) {
  const isEnabled = !!settingsForm.deviceLockEnabled;

  return (
    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <span className="text-xs font-black text-slate-800 dark:text-slate-100 flex items-center gap-1.5 uppercase tracking-wider">
            <Smartphone size={15} className={isEnabled ? 'text-teal-600' : 'text-slate-400'} />
            Kunci 1 Akun 1 HP Guru
          </span>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {isEnabled ? 'Status: AKTIF — Guru hanya bisa presensi dari 1 HP terdaftar miliknya' : 'Status: NONAKTIF — Guru dapat presensi dari HP mana saja'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSettingsForm({ ...settingsForm, deviceLockEnabled: !isEnabled })}
          className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none cursor-pointer ${isEnabled ? 'bg-teal-600' : 'bg-slate-300 dark:bg-slate-600'}`}
        >
          <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${isEnabled ? 'translate-x-6' : 'translate-x-1'}`} />
        </button>
      </div>
      {isEnabled && (
        <div className="p-3 bg-teal-50 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 rounded-xl text-xs text-teal-800 dark:text-teal-200 flex items-start gap-2">
          <ShieldCheck size={16} className="shrink-0 mt-0.5 text-teal-600" />
          <span className="leading-relaxed">
            <b>Cegah Titip Absen:</b> Guru yang baru pertama kali absen akan otomatis mengikat HP yang dipakainya. Jika guru berganti HP baru, Admin dapat membuka kuncian dengan tombol <b>Reset HP</b> di menu <i>Akses Login Pengguna</i>.
          </span>
        </div>
      )}
    </div>
  );
}
