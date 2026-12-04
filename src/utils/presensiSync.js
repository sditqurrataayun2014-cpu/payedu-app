/**
 * Pure helper utilities for synchronizing Presensi Guru attendance data
 * cleanly and accurately into Rekapitulasi Jam Mengajar.
 */

const EXPLICIT_NON_LATE_STATUSES = new Set([
  'hadir',
  'izin',
  'ijin',
  'sakit',
  'cuti',
  'dinas luar',
  'alpa',
  'alpha',
  'belum absen'
]);

const normalizeStr = (val) => String(val ?? '').trim().toLowerCase();
const cleanAlphaNum = (val) => normalizeStr(val).replace(/[^a-z0-9]/g, '');

const normalizeSesiKey = (record) => {
  const s = normalizeStr(record?.sesiId || record?.sesiNama || 'pagi');
  if (!s || s === 'default' || s === 'null' || s === 'undefined') return 'pagi';
  return s;
};

/**
 * Normalize a date field into 'YYYY-MM-DD' when possible, and check if it belongs to periodKey ('YYYY-MM').
 */
export const extractNormalizedRecordDate = (record) => {
  const raw = String(record?.date || record?.tanggal || '').trim();
  if (!raw) return '';
  const match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!match) return raw;
  const [, y, m, d] = match;
  return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
};

/**
 * Match an attendance record to a teacher using the exact multi-key rules of PresensiGuruView
 * (teacherId, exact/normalized teacherName, NIPY/NIP, or linkedUsername).
 */
export const doesPresensiMatchTeacher = (record, teacher) => {
  if (!record || !teacher) return false;

  const tIdStr = teacher.id != null ? String(teacher.id).trim() : '';
  const rIdStr = record.teacherId != null ? String(record.teacherId).trim() : '';
  if (rIdStr && tIdStr && rIdStr === tIdStr) return true;

  const tNameClean = normalizeStr(teacher.name);
  const rNameClean = normalizeStr(record.teacherName);
  if (tNameClean && rNameClean) {
    if (rNameClean === tNameClean) return true;
    const tAlpha = cleanAlphaNum(tNameClean);
    const rAlpha = cleanAlphaNum(rNameClean);
    if (tAlpha && rAlpha && tAlpha === rAlpha) return true;
  }

  const tNipy = normalizeStr(teacher.nipy || teacher.nip);
  const tLinked = normalizeStr(teacher.linkedUsername);
  const rIdLower = rIdStr.toLowerCase();
  if (rIdLower && ((tNipy && tNipy !== '-' && rIdLower === tNipy) || (tLinked && rIdLower === tLinked))) {
    return true;
  }

  return false;
};

/**
 * Consistent late status determination matching PresensiGuruView:
 * Explicit non-late statuses ('Hadir', 'Izin', 'Sakit', 'Cuti', 'Dinas Luar', 'Alpa')
 * are never treated as late even if stale terlambatMenit remains from an earlier sync.
 */
export const isPresensiRecordLate = (record) => {
  if (!record) return false;
  const statusLower = normalizeStr(record.status);
  if (statusLower === 'terlambat') return true;
  if (statusLower && EXPLICIT_NON_LATE_STATUSES.has(statusLower)) return false;
  return (Number(record.terlambatMenit) || 0) > 0;
};

const getRecordTimestamp = (rec) => {
  if (!rec) return 0;
  const ts = rec.updatedAt || rec.updated_at || rec.createdAt || rec.created_at;
  if (ts) {
    const parsed = new Date(ts).getTime();
    if (!Number.isNaN(parsed)) return parsed;
  }
  return 0;
};

/**
 * Build per-teacher late metrics for a given period ('YYYY-MM'),
 * deduplicating duplicate (date + session) entries and sorting details chronologically.
 */
export const buildTeacherPresensiLateMap = (activeTeachers, presensiGuru, periodKey) => {
  const map = {};
  if (!Array.isArray(activeTeachers) || !Array.isArray(presensiGuru) || presensiGuru.length === 0 || !periodKey) {
    return map;
  }

  const periodPrefix = `${String(periodKey).trim()}-`;

  // Pre-filter period records once rather than scanning full history per teacher
  const periodRecords = [];
  for (const r of presensiGuru) {
    if (!r) continue;
    const normDate = extractNormalizedRecordDate(r);
    if (!normDate.startsWith(periodPrefix)) continue;
    periodRecords.push({ record: r, normDate });
  }

  activeTeachers.forEach((t) => {
    // Deduplicate by date + session key for this teacher (latest updatedAt wins)
    const dedupMap = new Map();

    for (const { record, normDate } of periodRecords) {
      if (!doesPresensiMatchTeacher(record, t)) continue;
      const dedupKey = `${normDate}_${normalizeSesiKey(record)}`;
      const existing = dedupMap.get(dedupKey);
      if (!existing || getRecordTimestamp(record) >= getRecordTimestamp(existing.record)) {
        dedupMap.set(dedupKey, { record, normDate });
      }
    }

    const dedupEntries = Array.from(dedupMap.values());
    const lateEntries = dedupEntries
      .filter(({ record }) => isPresensiRecordLate(record))
      .sort((a, b) => {
        if (a.normDate !== b.normDate) return a.normDate.localeCompare(b.normDate);
        return String(a.record.jamMasuk || '').localeCompare(String(b.record.jamMasuk || ''));
      });

    const lateRecords = lateEntries.map((e) => e.record);
    const totalSessionsLate = lateEntries.length;
    const uniqueDaysLate = new Set(lateEntries.map((e) => e.normDate)).size;
    const totalMinutesLate = lateEntries.reduce(
      (sum, { record }) => sum + (Number(record.terlambatMenit) || 0),
      0
    );

    const sessionCounts = {};
    const details = lateEntries.map(({ record, normDate }) => {
      const tglNum = normDate.split('-')[2] || normDate;
      const sesiLabel = record.sesiNama || (record.sesiId === 'sore' ? 'Sesi Sore' : 'Sesi Pagi');
      sessionCounts[sesiLabel] = (sessionCounts[sesiLabel] || 0) + 1;
      const jam = record.jamMasuk ? String(record.jamMasuk).slice(0, 5) : '-';
      const menit = (Number(record.terlambatMenit) || 0) > 0 ? `${record.terlambatMenit}m` : '';
      return `Tgl ${tglNum} (${sesiLabel}, ${jam}${menit ? `, +${menit}` : ''})`;
    });

    map[t.id] = {
      matchedCount: dedupEntries.length,
      totalSessionsLate,
      uniqueDaysLate,
      totalMinutesLate,
      sessionCounts,
      details,
      lateRecords
    };
  });

  return map;
};

/**
 * Merge dua array presensi: rekonsiliasi cerdas berbasis timestamp.
 * Memastikan edit manual Admin tidak tertimpa oleh data lama di HP guru,
 * serta status koreksi ('Hadir', 'Izin', 'Sakit', dll.) tidak mengembalikan terlambatMenit lama.
 */
export function mergePresensiArrays(serverArr, localArr) {
  const cleanServer = Array.isArray(serverArr) ? serverArr.filter(Boolean) : [];
  const cleanLocal = Array.isArray(localArr) ? localArr.filter(Boolean) : [];

  const normStr = (v) => String(v || '').trim().toLowerCase();
  const cleanStr = (v) => normStr(v).replace(/[^a-z0-9]/g, '');
  // 🛡️ Normalisasi Sesi ID: perlakukan null/empty/'default' sebagai 'pagi' agar data lama & baru selaras
  const normSesi = (s) => {
    const str = normStr(s);
    if (!str || str === 'default' || str === 'null' || str === 'undefined') return 'pagi';
    return str;
  };

  const getRecordTime = (rec) => {
    if (!rec) return 0;
    if (rec.updatedAt) {
      const t = new Date(rec.updatedAt).getTime();
      if (!isNaN(t) && t > 0) return t;
    }
    if (rec.date) {
      const d = new Date(rec.date).getTime();
      if (!isNaN(d) && d > 0) return d;
    }
    return 0;
  };

  const isMatchingRecord = (a, b) => {
    if (!a || !b) return false;
    // Tanggal wajib sama
    if (normStr(a.date) !== normStr(b.date)) return false;

    // Sesi wajib sama (default sesiId adalah 'pagi')
    const sesiA = normSesi(a.sesiId);
    const sesiB = normSesi(b.sesiId);
    if (sesiA !== sesiB) {
      const namaA = normStr(a.sesiNama);
      const namaB = normStr(b.sesiNama);
      if (!namaA || !namaB || namaA !== namaB) return false;
    }

    // 1. Cocokkan ID (string vs number safe)
    const idA = a.teacherId != null ? normStr(a.teacherId) : '';
    const idB = b.teacherId != null ? normStr(b.teacherId) : '';
    if (idA && idB && idA === idB) return true;

    // 2. Cocokkan Nama Lengkap / Bersih
    const nameA = cleanStr(a.teacherName);
    const nameB = cleanStr(b.teacherName);
    if (nameA && nameB && nameA === nameB) return true;

    // 3. Cocokkan jika salah satu ID cocok dengan nama lengkap atau sebaliknya
    if (idA && nameB && idA === nameB) return true;
    if (idB && nameA && idB === nameA) return true;

    return false;
  };

  const mergeTwo = (existing, r) => {
    const existingTime = getRecordTime(existing);
    const newTime = getRecordTime(r);
    // Data yang memiliki timestamp updatedAt lebih baru menang
    const isRNewer = newTime >= existingTime;

    const newer = isRNewer ? r : existing;
    const older = isRNewer ? existing : r;

    // Rekonsiliasi Status
    const isMeaningfulStatus = (s) => s && !['Alpa', 'Belum Absen'].includes(s);

    // 🛡️ ATURAN ANTI-WIPEOUT 1: Jam Masuk
    let finalJamMasuk = (newer.jamMasuk != null && newer.jamMasuk !== '') ? newer.jamMasuk
                      : (older.jamMasuk != null && older.jamMasuk !== '') ? older.jamMasuk
                      : null;

    // 🛡️ ATURAN ANTI-WIPEOUT 2: Jam Pulang
    let finalJamPulang = (newer.jamPulang != null && newer.jamPulang !== '') ? newer.jamPulang
                       : (older.jamPulang != null && older.jamPulang !== '') ? older.jamPulang
                       : null;

    // 🛡️ ATURAN ANTI-WIPEOUT 3: Status Kehadiran
    let finalStatus = newer.status;
    if (isMeaningfulStatus(older.status) && !isMeaningfulStatus(newer.status)) {
      finalStatus = older.status;
    } else if (!isMeaningfulStatus(newer.status) && finalJamMasuk) {
      finalStatus = ((newer.terlambatMenit ?? 0) > 0 || (older.terlambatMenit ?? 0) > 0) ? 'Terlambat' : 'Hadir';
    } else if (!finalStatus) {
      finalStatus = older.status || (finalJamMasuk ? 'Hadir' : 'Alpa');
    }

    // Jika status pengajuan izin resmi yang sah tanpa jam masuk
    if (['Sakit', 'Izin', 'Cuti', 'Dinas Luar'].includes(finalStatus) && !newer.jamMasuk && !older.jamMasuk) {
      finalJamMasuk = null;
      finalJamPulang = null;
    }

    // Terlambat Menit:
    // - Bila status final bukan 'Terlambat' (mis. dikoreksi menjadi 'Hadir', 'Izin', 'Sakit', dll.), reset menit telat ke 0.
    // - Bila status final 'Terlambat' dan record baru tidak menyertakan menit telat (mis. patch absen pulang), pertahankan nilai lama.
    let finalTerlambat = Number(newer.terlambatMenit);
    if (finalStatus && finalStatus !== 'Terlambat') {
      finalTerlambat = 0;
    } else if (
      newer.terlambatMenit === undefined ||
      newer.terlambatMenit === null ||
      Number.isNaN(finalTerlambat) ||
      (finalTerlambat === 0 && (older.terlambatMenit ?? 0) > 0 && newer.status !== 'Hadir')
    ) {
      finalTerlambat = Number(older.terlambatMenit ?? 0) || 0;
    }

    // Keterangan
    const finalKeterangan = (newer.keterangan !== undefined && newer.keterangan !== '')
      ? newer.keterangan
      : (older.keterangan || '');

    return {
      ...older,
      ...newer,
      id: newer.id || older.id,
      teacherId: newer.teacherId != null ? newer.teacherId : older.teacherId,
      teacherName: newer.teacherName || older.teacherName,
      date: newer.date || older.date,
      sesiId: newer.sesiId || older.sesiId || 'pagi',
      sesiNama: newer.sesiNama || older.sesiNama,
      jamMasuk: finalJamMasuk,
      jamPulang: finalJamPulang,
      status: finalStatus,
      terlambatMenit: finalTerlambat,
      keterangan: finalKeterangan,
      lokasiMasuk: newer.lokasiMasuk || older.lokasiMasuk || null,
      lokasiPulang: newer.lokasiPulang || older.lokasiPulang || null,
      qrValidMasuk: newer.qrValidMasuk !== undefined ? newer.qrValidMasuk : (older.qrValidMasuk ?? null),
      qrValidPulang: newer.qrValidPulang !== undefined ? newer.qrValidPulang : (older.qrValidPulang ?? null),
      updatedAt: new Date(Math.max(existingTime, newTime, Date.now() - 365 * 86400000)).toISOString(),
      updatedBy: newer.updatedBy || older.updatedBy || 'Sistem'
    };
  };

  // Gunakan bucket Map berdasarkan tanggal & sesi untuk efisiensi O(N)
  const bucketMap = new Map();
  const allRecords = [...cleanServer, ...cleanLocal];

  for (const r of allRecords) {
    if (!r) continue;
    const bucketKey = `${normStr(r.date)}_${normSesi(r.sesiId)}`;
    let bucket = bucketMap.get(bucketKey);
    if (!bucket) {
      bucket = [];
      bucketMap.set(bucketKey, bucket);
    }

    const matchIdx = bucket.findIndex(existing => isMatchingRecord(existing, r));
    if (matchIdx >= 0) {
      bucket[matchIdx] = mergeTwo(bucket[matchIdx], r);
    } else {
      bucket.push(r);
    }
  }

  const result = [];
  for (const b of bucketMap.values()) {
    result.push(...b);
  }
  return result;
}

const JS_WEEKDAY_KEYS = { 1: 'senin', 2: 'selasa', 3: 'rabu', 4: 'kamis', 5: 'jumat', 6: 'sabtu' };

const defaultGetHariKey = (dateStr) => {
  const [y, m, d] = String(dateStr || '').split('-').map(Number);
  if (!y || !m || !d) return null;
  const noon = new Date(y, m - 1, d, 12, 0, 0);
  try {
    const short = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'Asia/Jakarta' }).format(noon);
    const map = { Mon: 'senin', Tue: 'selasa', Wed: 'rabu', Thu: 'kamis', Fri: 'jumat', Sat: 'sabtu' };
    return map[short] || null;
  } catch {
    return JS_WEEKDAY_KEYS[noon.getDay()] || null;
  }
};

/**
 * Bangun daftar riwayat presensi guru dengan menyisipkan tanggal-tanggal jadwal aktif
 * yang tidak memiliki catatan presensi ("Tidak Absen" / "Belum Absen") agar guru langsung mengetahuinya.
 */
export const buildTeacherHistoryTimeline = ({
  teacher,
  allTeacherRecords = [],
  allPresensiRecords = [],
  sesiId = 'pagi',
  sesiUtamaId = 'pagi',
  historyMonthFilter = 'all',
  availableMonths = [],
  todayDateStr = '',
  isScheduledFn = () => true,
  getHariKeyFn = defaultGetHariKey
}) => {
  if (!teacher) return [];

  const targetSesi = sesiId || sesiUtamaId || 'pagi';
  const targetMonths = (!historyMonthFilter || historyMonthFilter === 'all')
    ? availableMonths.filter((m) => /^\d{4}-\d{2}$/.test(m))
    : (/^\d{4}-\d{2}$/.test(historyMonthFilter) ? [historyMonthFilter] : []);

  // Tanggal aktif sekolah pada sesi terpilih (tanggal di mana ada minimal 1 guru tercatat)
  // Digunakan untuk mengecualikan hari libur nasional/sekolah yang tidak ada aktivitas absen sama sekali.
  const activeSessionDatesByMonth = new Map();
  for (const r of (allPresensiRecords || [])) {
    if (!r || !r.date) continue;
    const rSesi = r.sesiId || sesiUtamaId || 'pagi';
    if (rSesi !== targetSesi) continue;
    const hasActivity = Boolean(
      r.jamMasuk ||
      ['Hadir', 'Terlambat', 'Sakit', 'Izin', 'Cuti', 'Dinas Luar', 'Alpa'].includes(r.status)
    );
    if (!hasActivity) continue;
    const mKey = String(r.date).slice(0, 7);
    let set = activeSessionDatesByMonth.get(mKey);
    if (!set) {
      set = new Set();
      activeSessionDatesByMonth.set(mKey, set);
    }
    set.add(r.date);
  }

  // Indeks record guru per tanggal agar pencarian O(1) dan menjaga seluruh record nyata
  const recordsByDate = new Map();
  for (const r of (allTeacherRecords || [])) {
    if (!r || !r.date) continue;
    if (historyMonthFilter && historyMonthFilter !== 'all' && !String(r.date).startsWith(historyMonthFilter)) {
      continue;
    }
    const existing = recordsByDate.get(r.date);
    if (!existing) {
      recordsByDate.set(r.date, [r]);
    } else {
      existing.push(r);
    }
  }

  const timeline = [];
  for (const recs of recordsByDate.values()) {
    timeline.push(...recs);
  }

  const effectiveToday = todayDateStr || new Date().toISOString().slice(0, 10);

  for (const mKey of targetMonths) {
    const [yrStr, moStr] = mKey.split('-');
    const yr = Number(yrStr);
    const mo = Number(moStr);
    if (!yr || !mo) continue;

    const daysInMonth = new Date(yr, mo, 0).getDate();
    const activeDates = activeSessionDatesByMonth.get(mKey);
    const hasSchoolDataInMonth = Boolean(activeDates && activeDates.size > 0);

    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${mKey}-${String(day).padStart(2, '0')}`;
      if (dateStr > effectiveToday) continue;
      if (recordsByDate.has(dateStr)) continue;

      const hariKey = getHariKeyFn(dateStr);
      if (!hariKey) continue; // Minggu / non-hari kerja

      if (!isScheduledFn(hariKey, targetSesi, teacher.id)) continue;

      // Jika sekolah punya data presensi pada bulan ini, pastikan tanggal lampau memang hari masuk aktif (bukan libur nasional)
      if (hasSchoolDataInMonth && dateStr < effectiveToday && !activeDates.has(dateStr)) {
        continue;
      }

      const isToday = dateStr === effectiveToday;
      timeline.push({
        id: `missing_${targetSesi}_${dateStr}`,
        date: dateStr,
        teacherId: teacher.id,
        teacherName: teacher.name,
        sesiId: targetSesi,
        jamMasuk: null,
        jamPulang: null,
        status: isToday ? 'Belum Absen' : 'Tidak Absen',
        terlambatMenit: 0,
        keterangan: isToday
          ? 'Belum melakukan presensi pada sesi ini'
          : 'Kosong — tidak ada catatan presensi',
        isMissing: true
      });
    }
  }

  return timeline.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
};
