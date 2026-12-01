import * as XLSX from 'xlsx';
import {
  calculatePayroll,
  isTeacherActive,
  getFormattedPeriod,
  normalizePeriodKey,
  getJurnalEntriesForPeriod,
  calculateJurnalSummary,
  getTeacherPeriodData
} from '../utils/payrollUtils';

/**
 * Trigger pengunduhan file dari binary buffer di browser
 */
const downloadExcelFile = (workbook, filename) => {
  const excelBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([excelBuffer], { 
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;charset=UTF-8' 
  });
  
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
};

/**
 * 📊 EKSPOR REKAP GAJI BULANAN KE EXCEL (.XLSX)
 * Dilengkapi rincian komprehensif, header resmi sekolah, format angka, dan baris total.
 */
export const exportPayrollToExcel = ({ teachers = [], settings = {}, periode = '', filename = '' }) => {
  const activeTeachers = (teachers || []).filter(isTeacherActive);
  const formattedPeriode = getFormattedPeriod(periode || settings?.payrollPeriod);
  const schoolName = settings?.schoolName || 'SD IT Qurrata A\'yun Kandis';
  
  const finalFilename = filename || `Rekap_Gaji_${schoolName.replace(/[^a-zA-Z0-9]/g, '_')}_${formattedPeriode.replace(/\s+/g, '_')}.xlsx`;

  // 1. Susun Baris Judul & Metadata Resmi Sekolah
  const rows = [
    [schoolName.toUpperCase()],
    ['LAPORAN REKAPITULASI PENGGAJIAN GURU & PEGAWAI'],
    [`Periode: ${formattedPeriode} | Status Payroll: ${settings?.payrollStatus || 'Sah'}`],
    [`Dicetak pada: ${new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })} WIB`],
    [], // Baris kosong pemisah
    // Header Kolom Tabel (Baris index 5 -> Excel Row 6)
    [
      'No',
      'NIPY',
      'Nama Guru / Pegawai',
      'Status',
      'Pendidikan',
      'TMT',
      'Tunjangan Masa Kerja',
      'Tunjangan Jabatan',
      'Tunjangan Pendidikan',
      'Tunjangan Kompetensi',
      'Jam Wajib',
      'Jam Realisasi',
      'Jam Tambahan (+)',
      'Jam Insidental',
      'Total Jam Diperhitungkan',
      'Tarif JPL',
      'Nominal Jam Mengajar',
      'Tepat Waktu (Jam)',
      'Bonus Hadir',
      'Tunjangan Istri/Suami',
      'Tunjangan Anak',
      'Total Tunjangan Keluarga',
      'Insentif Tambahan',
      'TOTAL PENERIMAAN KOTOR',
      'Keterlambatan (Kali)',
      'Potongan Keterlambatan',
      'Potongan Lainnya / Kasbon',
      'TOTAL POTONGAN',
      'GAJI BERSIH (TAKE HOME PAY)'
    ]
  ];

  // 2. Baris Data Guru
  let totalKotorSum = 0;
  let totalPotonganSum = 0;
  let totalBersihSum = 0;
  let totalMengajarSum = 0;
  let totalBonusHadirSum = 0;
  let totalMasaKerjaSum = 0;
  let totalJabatanSum = 0;
  let totalPendidikanSum = 0;
  let totalKompetensiSum = 0;
  let totalKeluargaSum = 0;
  let totalTambahanSum = 0;
  let totalPotongTelatSum = 0;
  let totalPotonganLainnyaSum = 0;

  activeTeachers.forEach((teacher, idx) => {
    const slip = calculatePayroll(teacher, settings);
    const p = teacher.payroll || {};

    const tMasaKerja = slip.tMasaKerja || 0;
    const tJabatan = slip.tJabatan || 0;
    const tPendidikan = slip.tPendidikan || 0;
    const tKompetensi = slip.tKompetensi || 0;
    const tMengajar = slip.tMengajar || 0;
    const bonusHadir = slip.bonusHadir || 0;
    const tKeluargaWife = slip.tKeluargaWife || 0;
    const tKeluargaAnak = slip.tKeluargaAnak || 0;
    const tKeluarga = slip.tKeluarga || 0;
    const tTambahan = slip.tTambahan || 0;
    const totalKotor = slip.totalKotor || 0;

    const potongTelat = slip.potongTelat || 0;
    const tPotonganLainnya = slip.tPotonganLainnya || 0;
    const totalPotongan = slip.totalPotongan || 0;
    const totalBersih = slip.totalBersih || 0;

    // Akumulasi total
    totalMasaKerjaSum += tMasaKerja;
    totalJabatanSum += tJabatan;
    totalPendidikanSum += tPendidikan;
    totalKompetensiSum += tKompetensi;
    totalMengajarSum += tMengajar;
    totalBonusHadirSum += bonusHadir;
    totalKeluargaSum += tKeluarga;
    totalTambahanSum += tTambahan;
    totalKotorSum += totalKotor;
    totalPotongTelatSum += potongTelat;
    totalPotonganLainnyaSum += tPotonganLainnya;
    totalPotonganSum += totalPotongan;
    totalBersihSum += totalBersih;

    const realJam = Number(p.jamMengajar?.realisasi) || 0;
    const telat = Number(p.disiplin?.telat) || 0;
    const tepatWaktu = Math.max(0, realJam - telat);
    const tInsidentalJam = (p.kegiatanInsidental || []).reduce((sum, item) => sum + (Number(item.jam) || 0), 0);

    rows.push([
      idx + 1,
      teacher.nipy || teacher.id || '-',
      teacher.name || '-',
      teacher.status || 'Tetap',
      teacher.education || '-',
      teacher.tmt || '-',
      tMasaKerja,
      tJabatan,
      tPendidikan,
      tKompetensi,
      Number(p.jamMengajar?.wajib) || (teacher.status === 'Tetap' ? 60 : 0),
      realJam,
      Number(p.jamMengajar?.jamPlus) || 0,
      tInsidentalJam,
      slip.jamDihitung || 0,
      Number(p.jamMengajar?.tarifJPL) || 0,
      tMengajar,
      tepatWaktu,
      bonusHadir,
      tKeluargaWife,
      tKeluargaAnak,
      tKeluarga,
      tTambahan,
      totalKotor,
      telat,
      potongTelat,
      tPotonganLainnya,
      totalPotongan,
      totalBersih
    ]);
  });

  // 3. Baris Total Keseluruhan
  rows.push([]); // Pemisah
  rows.push([
    'TOTAL',
    '',
    `Total ${activeTeachers.length} Guru / Pegawai`,
    '',
    '',
    '',
    totalMasaKerjaSum,
    totalJabatanSum,
    totalPendidikanSum,
    totalKompetensiSum,
    '',
    '',
    '',
    '',
    '',
    '',
    totalMengajarSum,
    '',
    totalBonusHadirSum,
    '',
    '',
    totalKeluargaSum,
    totalTambahanSum,
    totalKotorSum,
    '',
    totalPotongTelatSum,
    totalPotonganLainnyaSum,
    totalPotonganSum,
    totalBersihSum
  ]);

  // Buat Worksheet & Workbook
  const ws = XLSX.utils.aoa_to_sheet(rows);

  // Atur Lebar Kolom Otomatis (Auto Width)
  const colWidths = [
    { wch: 5 },   // No
    { wch: 14 },  // NIPY
    { wch: 30 },  // Nama
    { wch: 14 },  // Status
    { wch: 12 },  // Pendidikan
    { wch: 12 },  // TMT
    { wch: 18 },  // Masa Kerja
    { wch: 18 },  // Jabatan
    { wch: 18 },  // Pendidikan
    { wch: 18 },  // Kompetensi
    { wch: 12 },  // Wajib
    { wch: 12 },  // Realisasi
    { wch: 12 },  // Jam Plus
    { wch: 14 },  // Insidental
    { wch: 16 },  // Total Jam
    { wch: 14 },  // Tarif JPL
    { wch: 20 },  // Nominal Mengajar
    { wch: 16 },  // Tepat Waktu
    { wch: 16 },  // Bonus Hadir
    { wch: 18 },  // Suami/Istri
    { wch: 16 },  // Anak
    { wch: 20 },  // Total Keluarga
    { wch: 18 },  // Insentif Tambahan
    { wch: 22 },  // TOTAL KOTOR
    { wch: 14 },  // Telat (Kali)
    { wch: 18 },  // Potong Telat
    { wch: 20 },  // Potongan Lainnya
    { wch: 20 },  // TOTAL POTONGAN
    { wch: 24 }   // GAJI BERSIH (THP)
  ];
  ws['!cols'] = colWidths;

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Rekap Gaji');

  // Trigger unduh
  downloadExcelFile(wb, finalFilename);
  return finalFilename;
};

/**
 * 📑 EKSPOR DATA DARI ARSIP BULANAN KE EXCEL (.XLSX)
 */
export const exportArchiveToExcel = ({ archive, settings = {}, filename = '' }) => {
  if (!archive) throw new Error('Data arsip tidak ditemukan.');

  const teachers = archive.teachers || archive.dataGuru || [];
  const periode = archive.periode || archive.period || 'Periode Arsip';
  const customFilename = filename || `Arsip_Gaji_${String(periode).replace(/\s+/g, '_')}.xlsx`;

  return exportPayrollToExcel({
    teachers,
    settings: { ...settings, payrollPeriod: periode },
    periode,
    filename: customFilename
  });
};

/**
 * 📅 EKSPOR REKAP PRESENSI GURU KE EXCEL (.XLSX)
 * Menghasilkan 2 sheet: "Rincian Log Harian" & "Ringkasan Per Guru"
 */
export const exportAttendanceToExcel = ({ 
  presensiRecords = [], 
  teachers = [], 
  settings = {}, 
  filterMonth = '', 
  filename = '' 
}) => {
  const schoolName = settings?.schoolName || 'SD IT Qurrata A\'yun Kandis';
  const formattedPeriode = filterMonth || getFormattedPeriod(settings?.payrollPeriod);
  const finalFilename = filename || `Rekap_Presensi_${schoolName.replace(/[^a-zA-Z0-9]/g, '_')}_${String(formattedPeriode).replace(/\s+/g, '_')}.xlsx`;

  // Buat Map Nama Guru dari ID untuk lookup cepat
  const teacherMap = new Map();
  (teachers || []).forEach(t => {
    teacherMap.set(String(t.id), t);
    if (t.nipy) teacherMap.set(String(t.nipy), t);
  });

  // Filter record sesuai filter bulan jika ada
  let filtered = [...presensiRecords];
  if (filterMonth && filterMonth !== 'Semua') {
    filtered = filtered.filter(r => {
      const d = r.tanggal || r.date || '';
      return d.startsWith(filterMonth) || getFormattedPeriod(d) === filterMonth;
    });
  }

  // Urutkan presensi: Tanggal terbaru di atas
  filtered.sort((a, b) => new Date(b.tanggal || b.date || 0) - new Date(a.tanggal || a.date || 0));

  // --- SHEET 1: RINCIAN LOG HARIAN ---
  const sheet1Rows = [
    [schoolName.toUpperCase()],
    ['LOG PRESENSI & KEHADIRAN HARIAN GURU'],
    [`Periode: ${formattedPeriode} | Total Log: ${filtered.length} Catatan`],
    [`Dicetak pada: ${new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })} WIB`],
    [],
    [
      'No',
      'Tanggal',
      'Hari',
      'Sesi Presensi',
      'NIPY',
      'Nama Guru / Pegawai',
      'Status Kehadiran',
      'Jam Masuk',
      'Jam Pulang',
      'Keterlambatan (Menit)',
      'Lokasi GPS',
      'Metode Absen',
      'Perangkat HP / Browser',
      'Catatan / Alasan'
    ]
  ];

  filtered.forEach((rec, idx) => {
    const teacher = teacherMap.get(String(rec.teacherId || rec.guruId || rec.nipy)) || {};
    const tanggalObj = rec.tanggal ? new Date(rec.tanggal) : null;
    const hari = tanggalObj && !isNaN(tanggalObj.getTime())
      ? tanggalObj.toLocaleDateString('id-ID', { weekday: 'long' })
      : '-';

    sheet1Rows.push([
      idx + 1,
      rec.tanggal || rec.date || '-',
      hari,
      rec.sesiNama || rec.sesi || 'Pagi (KBM)',
      teacher.nipy || rec.nipy || '-',
      rec.namaGuru || teacher.name || rec.teacherName || '-',
      rec.status || 'Hadir',
      rec.jamMasuk || rec.timeIn || '-',
      rec.jamPulang || rec.timeOut || '-',
      Number(rec.telatMenit) || 0,
      rec.lokasiNama || (rec.latitude ? `${rec.latitude}, ${rec.longitude}` : 'Sekolah'),
      rec.metode || (rec.qrScanned ? 'QR Code' : 'GPS / Tombol'),
      rec.deviceName || '-',
      rec.keterangan || rec.catatan || '-'
    ]);
  });

  const ws1 = XLSX.utils.aoa_to_sheet(sheet1Rows);
  ws1['!cols'] = [
    { wch: 5 },  // No
    { wch: 14 }, // Tanggal
    { wch: 12 }, // Hari
    { wch: 16 }, // Sesi
    { wch: 14 }, // NIPY
    { wch: 28 }, // Nama
    { wch: 16 }, // Status
    { wch: 12 }, // Masuk
    { wch: 12 }, // Pulang
    { wch: 18 }, // Telat Menit
    { wch: 22 }, // Lokasi
    { wch: 16 }, // Metode
    { wch: 20 }, // Perangkat
    { wch: 28 }  // Catatan
  ];

  // --- SHEET 2: REKAPITULASI TOTAL PER GURU ---
  const activeTeachers = (teachers || []).filter(isTeacherActive);
  const teacherStats = new Map();

  activeTeachers.forEach(t => {
    teacherStats.set(String(t.id), {
      nipy: t.nipy || '-',
      name: t.name || '-',
      status: t.status || 'Tetap',
      hadir: 0,
      terlambat: 0,
      sakit: 0,
      izin: 0,
      alpa: 0,
      cuti: 0,
      dinasLuar: 0,
      totalMenitTelat: 0
    });
  });

  filtered.forEach(rec => {
    const tId = String(rec.teacherId || rec.guruId || '');
    let stat = teacherStats.get(tId);
    if (!stat && rec.nipy) {
      stat = Array.from(teacherStats.values()).find(s => s.nipy === rec.nipy);
    }

    if (stat) {
      const st = String(rec.status || '').toLowerCase();
      if (st.includes('hadir') || st === 'h') stat.hadir++;
      else if (st.includes('terlambat') || st === 't') {
        stat.hadir++; // Terlambat tetap dihitung hadir
        stat.terlambat++;
      }
      else if (st.includes('sakit') || st === 's') stat.sakit++;
      else if (st.includes('izin') || st === 'i') stat.izin++;
      else if (st.includes('alpa') || st === 'a') stat.alpa++;
      else if (st.includes('cuti') || st === 'c') stat.cuti++;
      else if (st.includes('dinas') || st === 'dl') stat.dinasLuar++;

      if (rec.telatMenit) {
        stat.totalMenitTelat += Number(rec.telatMenit) || 0;
      }
    }
  });

  const sheet2Rows = [
    [schoolName.toUpperCase()],
    ['REKAPITULASI KEHADIRAN GURU / PEGAWAI'],
    [`Periode: ${formattedPeriode}`],
    [],
    [
      'No',
      'NIPY',
      'Nama Guru / Pegawai',
      'Status Kepegawaian',
      'Total Hadir',
      'Terlambat (Kali)',
      'Total Menit Keterlambatan',
      'Sakit (Hari)',
      'Izin (Hari)',
      'Alpa (Hari)',
      'Cuti (Hari)',
      'Dinas Luar (Hari)'
    ]
  ];

  let no = 1;
  teacherStats.forEach((stat) => {
    sheet2Rows.push([
      no++,
      stat.nipy,
      stat.name,
      stat.status,
      stat.hadir,
      stat.terlambat,
      stat.totalMenitTelat,
      stat.sakit,
      stat.izin,
      stat.alpa,
      stat.cuti,
      stat.dinasLuar
    ]);
  });

  const ws2 = XLSX.utils.aoa_to_sheet(sheet2Rows);
  ws2['!cols'] = [
    { wch: 5 },  // No
    { wch: 14 }, // NIPY
    { wch: 30 }, // Nama
    { wch: 16 }, // Status
    { wch: 14 }, // Hadir
    { wch: 16 }, // Terlambat
    { wch: 22 }, // Menit Telat
    { wch: 14 }, // Sakit
    { wch: 14 }, // Izin
    { wch: 14 }, // Alpa
    { wch: 14 }, // Cuti
    { wch: 16 }  // Dinas Luar
  ];

  // Buat Workbook & Sisipkan 2 Sheet
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws1, 'Log Harian');
  XLSX.utils.book_append_sheet(wb, ws2, 'Ringkasan Per Guru');

  downloadExcelFile(wb, finalFilename);
  return finalFilename;
};

/**
 * 📚 EKSPOR REKAP ABSENSI JAM MENGAJAR HARIAN KE EXCEL (.XLSX)
 * Memuat matriks 31 hari, jam plus, realisasi, wajib, selisih, dan telat.
 */
export const exportTeachingHoursToExcel = ({ 
  teachers = [], 
  settings = {}, 
  presensiGuru = [],
  bulan = '',
  periodKey = '',
  filename = '' 
}) => {
  const schoolName = settings?.schoolName || 'SD IT Qurrata A\'yun Kandis';
  const resolvedPeriodKey = normalizePeriodKey(periodKey) || normalizePeriodKey(settings?.payrollPeriod);
  const formattedPeriode = bulan || getFormattedPeriod(resolvedPeriodKey || settings?.payrollPeriod);
  const finalFilename = filename || `Rekap_Absen_Mengajar_${schoolName.replace(/[^a-zA-Z0-9]/g, '_')}_${String(formattedPeriode).replace(/\s+/g, '_')}.xlsx`;

  const daysHeaders = Array.from({ length: 31 }, (_, i) => `Tgl ${i + 1}`);
  
  // SHEET 1: REKAP JAM MENGAJAR 31 HARI
  const sheet1Rows = [
    [schoolName.toUpperCase()],
    ['REKAPITULASI JAM MENGAJAR GURU & PEGAWAI'],
    [`Periode: ${formattedPeriode}`],
    [`Dicetak pada: ${new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })} WIB`],
    [],
    [
      'No',
      'NIPY',
      'Nama Guru',
      'Status',
      ...daysHeaders,
      'Jam Plus (+)',
      'Total Realisasi',
      'Jam Wajib',
      'JSJM',
      'Selisih Jam',
      'Keterlambatan (Kali)',
      'Tepat Waktu (Jam)'
    ]
  ];

  let sumRealisasi = 0;
  let sumWajib = 0;
  let sumPlus = 0;
  let sumSelisih = 0;
  let sumTelat = 0;
  let sumTepatWaktu = 0;

  teachers.forEach((t, idx) => {
    const periodData = resolvedPeriodKey
      ? getTeacherPeriodData(t, resolvedPeriodKey, settings)
      : { jamMengajar: t.payroll?.jamMengajar || {}, disiplin: t.payroll?.disiplin || {} };
    const jamObj = periodData.jamMengajar || {};
    const dispObj = periodData.disiplin || {};
    const wajib = jamObj.wajib !== undefined && jamObj.wajib !== '' ? Number(jamObj.wajib) : (t.status === 'Tetap' ? 60 : 0);
    const real = Number(jamObj.realisasi) || 0;
    const jsjm = Number(jamObj.jsjm) || 0;
    const jamPlus = Number(jamObj.jamPlus) || 0;
    const selisih = (real + jsjm) - wajib + jamPlus;
    const telat = Number(dispObj.telat) || 0;
    const tepatWaktu = Math.max(0, real - telat);

    sumRealisasi += real;
    sumWajib += wajib;
    sumPlus += jamPlus;
    sumSelisih += selisih;
    sumTelat += telat;
    sumTepatWaktu += tepatWaktu;

    const dailyData = jamObj.harian || Array(31).fill('');
    const dailyCells = Array.from({ length: 31 }, (_, i) => dailyData[i] || '-');

    sheet1Rows.push([
      idx + 1,
      t.nipy || t.id || '-',
      t.name || '-',
      t.status || 'Tetap',
      ...dailyCells,
      jamPlus,
      real,
      wajib,
      jsjm,
      selisih,
      telat,
      tepatWaktu
    ]);
  });

  // Baris Total
  sheet1Rows.push([]);
  const emptyDays = Array(31).fill('');
  sheet1Rows.push([
    'TOTAL',
    '',
    `Total ${teachers.length} Guru`,
    '',
    ...emptyDays,
    sumPlus,
    sumRealisasi,
    sumWajib,
    '',
    sumSelisih,
    sumTelat,
    sumTepatWaktu
  ]);

  const ws1 = XLSX.utils.aoa_to_sheet(sheet1Rows);

  // Auto width
  const cols = [
    { wch: 5 },  // No
    { wch: 14 }, // NIPY
    { wch: 28 }, // Nama
    { wch: 14 }, // Status
    ...Array(31).fill({ wch: 5 }), // 31 hari
    { wch: 12 }, // Jam Plus
    { wch: 14 }, // Realisasi
    { wch: 12 }, // Wajib
    { wch: 10 }, // JSJM
    { wch: 12 }, // Selisih
    { wch: 14 }, // Telat
    { wch: 16 }  // Tepat Waktu
  ];
  ws1['!cols'] = cols;

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws1, 'Jam Mengajar 31 Hari');

  // Jika ada log presensi guru pada periode ini, sertakan Sheet 2
  const filteredPresensi = Array.isArray(presensiGuru)
    ? (resolvedPeriodKey
        ? presensiGuru.filter(rec => String(rec?.date || rec?.tanggal || '').startsWith(resolvedPeriodKey))
        : presensiGuru)
    : [];

  if (filteredPresensi.length > 0) {
    const sheet2Rows = [
      [schoolName.toUpperCase()],
      ['LOG PRESENSI FINGERPRINT / GPS GURU'],
      [`Periode: ${formattedPeriode}`],
      [],
      ['No', 'Tanggal', 'Sesi', 'NIPY', 'Nama Guru', 'Status', 'Jam Masuk', 'Jam Pulang', 'Keterlambatan (Menit)', 'Lokasi', 'Catatan']
    ];

    filteredPresensi.slice(0, 1000).forEach((rec, idx) => {
      sheet2Rows.push([
        idx + 1,
        rec.tanggal || rec.date || '-',
        rec.sesiNama || rec.sesi || 'Pagi',
        rec.nipy || '-',
        rec.namaGuru || rec.teacherName || '-',
        rec.status || 'Hadir',
        rec.jamMasuk || rec.timeIn || '-',
        rec.jamPulang || rec.timeOut || '-',
        Number(rec.terlambatMenit ?? rec.telatMenit) || 0,
        rec.lokasiNama || 'Sekolah',
        rec.keterangan || '-'
      ]);
    });

    const ws2 = XLSX.utils.aoa_to_sheet(sheet2Rows);
    ws2['!cols'] = [
      { wch: 5 }, { wch: 14 }, { wch: 14 }, { wch: 14 },
      { wch: 28 }, { wch: 14 }, { wch: 12 }, { wch: 12 },
      { wch: 16 }, { wch: 20 }, { wch: 24 }
    ];
    XLSX.utils.book_append_sheet(wb, ws2, 'Log Presensi');
  }

  downloadExcelFile(wb, finalFilename);
  return finalFilename;
};

/**
 * 📈 EKSPOR MATRIKS REKAPITULASI GAJI LINTAS BULAN KE EXCEL (.XLSX)
 * Menampilkan baris guru dan kolom riwayat per bulan (misal Juni, Juli, Agustus...) beserta total akumulasi & rata-rata
 */
export const exportMultiMonthPayrollMatrixToExcel = ({
  columns = [],
  matrixRows = [],
  metricType = 'totalBersih',
  settings = {},
  filename = ''
}) => {
  const schoolName = settings?.schoolName || 'Sekolah Dasar Islam Terpadu';
  const foundationName = settings?.foundationName || 'Yayasan Pendidikan';
  
  const metricLabel = metricType === 'totalKotor' 
    ? 'Gaji Kotor (Bruto)' 
    : metricType === 'totalPotongan' 
      ? 'Total Potongan' 
      : 'Gaji Bersih (Take Home Pay)';

  const defaultFilename = filename || `Matriks_Riwayat_Gaji_${metricLabel.replace(/\s+/g, '_')}_${new Date().getFullYear()}.xlsx`;

  // 1. Header Metadata
  const aoa = [
    [schoolName.toUpperCase()],
    [foundationName.toUpperCase()],
    [`MATRIKS REKAPITULASI RIWAYAT GAJI LINTAS BULAN (${metricLabel.toUpperCase()})`],
    [`Tanggal Cetak: ${new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}`],
    [] // Baris Kosong
  ];

  // 2. Baris Header Tabel
  const tableHeader = ['No', 'NIPY', 'Nama Pegawai', 'Status', 'Jabatan'];
  columns.forEach(col => {
    tableHeader.push(col.label);
  });
  tableHeader.push('Total Akumulasi', 'Rata-Rata Bulanan');
  aoa.push(tableHeader);

  // 3. Baris Data Guru
  const colTotals = {};
  columns.forEach(col => { colTotals[col.key] = 0; });
  let grandTotalSum = 0;

  matrixRows.forEach((row, idx) => {
    const t = row.teacher;
    const rowData = [
      idx + 1,
      t.nipy || t.id || '-',
      t.name || '-',
      t.status || 'Tetap',
      t.position || t.payroll?.jabatans?.[0]?.detail || 'Guru'
    ];

    columns.forEach(col => {
      const val = row.values[col.key] || 0;
      rowData.push(val);
      colTotals[col.key] = (colTotals[col.key] || 0) + val;
    });

    rowData.push(row.total || 0);
    rowData.push(row.avg || 0);
    grandTotalSum += (row.total || 0);

    aoa.push(rowData);
  });

  // 4. Baris Total Pengeluaran
  const totalRow = ['TOTAL', '', '', '', ''];
  columns.forEach(col => {
    totalRow.push(colTotals[col.key] || 0);
  });
  totalRow.push(grandTotalSum);
  const activeMonthCount = columns.length;
  totalRow.push(activeMonthCount > 0 ? Math.round(grandTotalSum / activeMonthCount) : 0);
  aoa.push(totalRow);

  // 5. Buat Sheet
  const worksheet = XLSX.utils.aoa_to_sheet(aoa);

  // Atur Lebar Kolom
  const colWidths = [
    { wch: 5 },  // No
    { wch: 14 }, // NIPY
    { wch: 30 }, // Nama
    { wch: 14 }, // Status
    { wch: 22 }, // Jabatan
  ];
  columns.forEach(() => {
    colWidths.push({ wch: 18 });
  });
  colWidths.push({ wch: 20 }, { wch: 18 });
  worksheet['!cols'] = colWidths;

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Matriks Riwayat Gaji');

  downloadExcelFile(workbook, defaultFilename);
  return defaultFilename;
};

/**
 * 💳 EKSPOR REKAP PINJAMAN & KASBON KE EXCEL (.XLSX)
 * Dilengkapi kolom tenor, status angsuran, sisa pokok, dan baris total.
 */
export const exportLoansToExcel = ({ loanRecords = [], settings = {}, filename = '' }) => {
  const schoolName = settings?.schoolName || 'SD IT Qurrata A\'yun Kandis';
  const defaultFilename = filename || `Rekap_Pinjaman_Kasbon_${schoolName.replace(/[^a-zA-Z0-9]/g, '_')}_${new Date().toISOString().split('T')[0]}.xlsx`;

  const aoa = [
    [schoolName.toUpperCase()],
    ['DAFTAR REKAPITULASI PINJAMAN & KASBON GURU / PEGAWAI'],
    [`Tanggal Unduh: ${new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} | Total Catatan: ${loanRecords.length}`],
    [], // Baris kosong
    [
      'No',
      'NIPY',
      'Nama Guru / Pegawai',
      'Status Kepegawaian',
      'Keterangan Pinjaman',
      'Plafon Pinjaman (Rp)',
      'Angsuran / Bulan (Rp)',
      'Total Tenor (Bln)',
      'Angsuran Ke-',
      'Sisa Tenor (Bln)',
      'Sisa Pokok Pinjaman (Rp)',
      'Status'
    ]
  ];

  let totalPlafon = 0;
  let totalAngsuran = 0;
  let totalSisa = 0;

  loanRecords.forEach((item, index) => {
    totalPlafon += (item.totalPinjaman || 0);
    totalAngsuran += (!item.isLunas ? (item.nominal || 0) : 0);
    totalSisa += (item.sisaHutang || 0);

    aoa.push([
      index + 1,
      item.nipy || '-',
      item.name || '-',
      item.status || '-',
      item.ket || 'Kasbon Sekolah',
      item.totalPinjaman || 0,
      item.nominal || 0,
      item.tenorTotal || 1,
      item.cicilanKe || 1,
      item.sisaBulan || 0,
      item.sisaHutang || 0,
      item.isLunas ? 'LUNAS' : 'AKTIF'
    ]);
  });

  // Baris Total
  aoa.push([
    'TOTAL',
    '',
    '',
    '',
    '',
    totalPlafon,
    totalAngsuran,
    '',
    '',
    '',
    totalSisa,
    ''
  ]);

  const worksheet = XLSX.utils.aoa_to_sheet(aoa);

  worksheet['!cols'] = [
    { wch: 5 },  // No
    { wch: 14 }, // NIPY
    { wch: 30 }, // Nama
    { wch: 16 }, // Status
    { wch: 25 }, // Keterangan
    { wch: 20 }, // Plafon
    { wch: 18 }, // Angsuran
    { wch: 14 }, // Tenor
    { wch: 14 }, // Angsuran Ke
    { wch: 14 }, // Sisa Tenor
    { wch: 22 }, // Sisa Pokok
    { wch: 12 }, // Status
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Rekap Pinjaman');

  downloadExcelFile(workbook, defaultFilename);
  return defaultFilename;
};

/**
 * ⚖️ EKSPOR AUDIT KOMPARASI DUA PERIODE KE EXCEL (.XLSX)
 * Membandingkan secara berdampingan gaji dua bulan berbeda beserta selisih dan persentase.
 */
export const exportArchiveComparisonToExcel = ({ 
  periodA = '', 
  periodB = '', 
  comparisonRows = [], 
  summaryMetrics = {}, 
  settings = {}, 
  filename = '' 
}) => {
  const schoolName = settings?.schoolName || 'SD IT Qurrata A\'yun Kandis';
  const defaultFilename = filename || `Audit_Komparasi_${periodA.replace(/\s+/g, '_')}_vs_${periodB.replace(/\s+/g, '_')}.xlsx`;

  const aoa = [
    [schoolName.toUpperCase()],
    ['LAPORAN AUDIT KOMPARASI PENGGAJIAN LINTAS PERIODE (SIDE-BY-SIDE)'],
    [`Komparasi: Periode A (${periodA}) vs Periode B (${periodB})`],
    [`Dicetak pada: ${new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} WIB`],
    [],
    [
      'RINGKASAN AUDIT',
      `Beban Periode A: Rp ${(summaryMetrics.totalBebanA || 0).toLocaleString('id-ID')}`,
      `Beban Periode B: Rp ${(summaryMetrics.totalBebanB || 0).toLocaleString('id-ID')}`,
      `Selisih Bersih: Rp ${(summaryMetrics.selisihTotal || 0).toLocaleString('id-ID')} (${summaryMetrics.persentaseTotal || 0}%)`
    ],
    [],
    [
      'No',
      'NIPY',
      'Nama Guru / Pegawai',
      'Status',
      'Jabatan',
      `THP ${periodA} (Rp)`,
      `THP ${periodB} (Rp)`,
      'Selisih (Rp)',
      'Perubahan (%)',
      'Status Tren'
    ]
  ];

  comparisonRows.forEach((row, idx) => {
    aoa.push([
      idx + 1,
      row.nipy || '-',
      row.name || '-',
      row.status || '-',
      row.position || '-',
      row.thpA || 0,
      row.thpB || 0,
      row.diff || 0,
      `${row.pct > 0 ? '+' : ''}${row.pct}%`,
      row.trend
    ]);
  });

  // Baris Total
  aoa.push([
    'TOTAL KESELURUHAN',
    '',
    '',
    '',
    '',
    summaryMetrics.totalBebanA || 0,
    summaryMetrics.totalBebanB || 0,
    summaryMetrics.selisihTotal || 0,
    `${summaryMetrics.persentaseTotal || 0}%`,
    summaryMetrics.selisihTotal > 0 ? 'Meningkat' : summaryMetrics.selisihTotal < 0 ? 'Menurun' : 'Stabil'
  ]);

  const worksheet = XLSX.utils.aoa_to_sheet(aoa);

  worksheet['!cols'] = [
    { wch: 5 },  // No
    { wch: 14 }, // NIPY
    { wch: 32 }, // Nama
    { wch: 14 }, // Status
    { wch: 22 }, // Jabatan
    { wch: 20 }, // THP A
    { wch: 20 }, // THP B
    { wch: 20 }, // Selisih
    { wch: 15 }, // Perubahan %
    { wch: 14 }, // Status Tren
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Komparasi Gaji');

  downloadExcelFile(workbook, defaultFilename);
  return defaultFilename;
};

/**
 * 📊 EKSPOR REKAP JURNAL KBM & MONITORING BEBAN KERJA GURU KE EXCEL (.XLSX)
 * Memuat rekapitulasi jam KBM, jam piket, jam rapat, saldo awal transisi, total akumulasi, dan status kepatuhan.
 */
export const exportJurnalKbmToExcel = ({
  teachers = [],
  settings = {},
  bulan = '',
  periodKey = '',
  activePayrollPeriod = '',
  archives = [],
  filename = ''
}) => {
  const schoolName = settings?.schoolName || 'SD IT Qurrata A\'yun Kandis';
  const activeKey = normalizePeriodKey(activePayrollPeriod) || normalizePeriodKey(settings?.payrollPeriod);
  const resolvedPeriodKey = normalizePeriodKey(periodKey) || activeKey;
  const formattedPeriode = bulan || getFormattedPeriod(resolvedPeriodKey || settings?.payrollPeriod);
  const matchedArchive = (resolvedPeriodKey && resolvedPeriodKey !== activeKey)
    ? (archives || []).find(a => normalizePeriodKey(a?.periode || a?.period) === resolvedPeriodKey) || null
    : null;
  const defaultFilename = filename || `Rekap_Jurnal_KBM_${schoolName.replace(/[^a-zA-Z0-9]/g, '_')}_${String(formattedPeriode).replace(/\s+/g, '_')}.xlsx`;

  const aoa = [
    [schoolName.toUpperCase()],
    ['REKAPITULASI JURNAL BEBAN KERJA & MONITORING KBM DEWAN GURU'],
    [`Periode: ${formattedPeriode}`],
    [`Dicetak pada: ${new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })} WIB`],
    [],
    [
      'No',
      'NIPY',
      'Nama Lengkap Guru',
      'Status Kepegawaian',
      'Jam Masuk Kelas (JPL)',
      'Jam Halaqoh (JPL)',
      'Muhadatsah Pagi (Sesi / JPL)',
      'Total KBM & Bahasa (JPL)',
      'Piket Kantor (JPL)',
      'Piket Sholat (JPL)',
      'Total Piket (JPL)',
      'Jam Rapat & Kajian Guru (JPL)',
      'Jam Ekskul & Kegiatan Khusus (JPL)',
      'Saldo Awal Transisi Google Form (JPL)',
      'Total Akumulasi Realisasi (JPL)',
      'Target Wajib (JPL)',
      'Selisih Jam (+/-)',
      'Status Kepatuhan Bulan Ini'
    ]
  ];

  let totalMasukKelasAll = 0;
  let totalHalaqohAll = 0;
  let totalMuhadatsahCountAll = 0;
  let totalMuhadatsahJamAll = 0;
  let totalKbmAll = 0;
  let totalPiketKantorAll = 0;
  let totalPiketSholatAll = 0;
  let totalPiketAll = 0;
  let totalRapatAll = 0;
  let totalEskulAll = 0;
  let totalSaldoAll = 0;
  let grandTotalAll = 0;

  const activeTeachers = teachers.filter(isTeacherActive);

  activeTeachers.forEach((t, idx) => {
    const periodEntries = getJurnalEntriesForPeriod(t, resolvedPeriodKey, activeKey);
    const hasSnapshot = Boolean(resolvedPeriodKey && t.payroll?.periodSnapshots?.[resolvedPeriodKey]);

    let summary = null;
    let isArchiveOnly = false;
    let archTeacher = null;

    if (periodEntries.length === 0 && matchedArchive && !hasSnapshot) {
      archTeacher = (matchedArchive.dataGuru || []).find(g =>
        String(g.id) === String(t.id) ||
        (g.name && t.name && g.name.trim().toLowerCase() === t.name.trim().toLowerCase())
      ) || null;
      if (archTeacher?.payroll?.jurnalSummary) {
        summary = archTeacher.payroll.jurnalSummary;
        isArchiveOnly = true;
      } else if (archTeacher) {
        const archReal = Number(archTeacher.payroll?.jamMengajar?.realisasi) || 0;
        const archSaldo = Number(archTeacher.payroll?.jamMengajar?.saldoAwalJam) || 0;
        summary = {
          entriesCount: 0,
          jamMasukKelas: archReal,
          jamHalaqoh: 0,
          muhadatsahCount: 0,
          jamMuhadatsah: 0,
          jamKbm: archReal,
          jamPiketKantor: 0,
          jamPiketSholat: 0,
          jamPiket: 0,
          jamRapat: 0,
          jamEskul: 0,
          saldoAwal: archSaldo,
          totalAkumulasi: archReal
        };
        isArchiveOnly = true;
      }
    }

    if (!summary) {
      summary = calculateJurnalSummary(t, {
        periodKey: resolvedPeriodKey,
        fallbackPeriod: activeKey,
        activePayrollPeriod: activeKey
      });
    }

    const periodData = getTeacherPeriodData(t, resolvedPeriodKey, settings);
    const jamObj = (isArchiveOnly && archTeacher?.payroll?.jamMengajar)
      ? archTeacher.payroll.jamMengajar
      : (periodData.jamMengajar || {});

    const masukKelas = Number(summary.jamMasukKelas) || 0;
    const halaqoh = Number(summary.jamHalaqoh) || 0;
    const muhadatsahCount = Number(summary.muhadatsahCount) || 0;
    const jamMuhadatsah = Number(summary.jamMuhadatsah) || 0;
    const kbm = Number(summary.jamKbm) || 0;
    const piketKantor = Number(summary.jamPiketKantor) || 0;
    const piketSholat = Number(summary.jamPiketSholat) || 0;
    const piket = Number(summary.jamPiket) || 0;
    const rapat = Number(summary.jamRapat) || 0;
    const eskul = Number(summary.jamEskul) || 0;
    const saldo = Number(summary.saldoAwal) || Number(jamObj.saldoAwalJam) || 0;
    const totalRealisasi = isArchiveOnly
      ? (Number(summary.totalAkumulasi) || Number(jamObj.realisasi) || (kbm + piket + rapat + eskul + saldo))
      : (Number(jamObj.realisasi) || Number(summary.totalAkumulasi) || (kbm + piket + rapat + eskul + saldo));
    const wajib = jamObj.wajib !== undefined && jamObj.wajib !== ''
      ? Number(jamObj.wajib)
      : (t.status === 'Tetap' ? 60 : 0);
    const selisih = totalRealisasi - wajib;

    totalMasukKelasAll += masukKelas;
    totalHalaqohAll += halaqoh;
    totalMuhadatsahCountAll += muhadatsahCount;
    totalMuhadatsahJamAll += jamMuhadatsah;
    totalKbmAll += kbm;
    totalPiketKantorAll += piketKantor;
    totalPiketSholatAll += piketSholat;
    totalPiketAll += piket;
    totalRapatAll += rapat;
    totalEskulAll += eskul;
    totalSaldoAll += saldo;
    grandTotalAll += totalRealisasi;

    const entriesTotal = periodEntries.length || Number(summary.entriesCount) || 0;
    const statusKepatuhan = entriesTotal > 0
      ? `${entriesTotal} entri tercatat`
      : (isArchiveOnly && totalRealisasi > 0
          ? 'Terekam di Arsip Periode'
          : (saldo > 0 ? 'Saldo Awal Tersedia' : 'Belum Ada Jurnal'));

    aoa.push([
      idx + 1,
      t.nipy || t.id || '-',
      t.name || '-',
      t.status || 'Tetap',
      masukKelas,
      halaqoh,
      muhadatsahCount > 0 ? `${muhadatsahCount}x (${jamMuhadatsah} JPL)` : '-',
      kbm,
      piketKantor,
      piketSholat,
      piket,
      rapat,
      eskul,
      saldo,
      totalRealisasi,
      wajib,
      selisih,
      statusKepatuhan
    ]);
  });

  // Baris Total (18 kolom selaras dengan header)
  aoa.push([
    'TOTAL KESELURUHAN',
    '',
    '',
    '',
    totalMasukKelasAll,
    totalHalaqohAll,
    totalMuhadatsahCountAll > 0 ? `${totalMuhadatsahCountAll}x (${totalMuhadatsahJamAll} JPL)` : '-',
    totalKbmAll,
    totalPiketKantorAll,
    totalPiketSholatAll,
    totalPiketAll,
    totalRapatAll,
    totalEskulAll,
    totalSaldoAll,
    grandTotalAll,
    '',
    '',
    ''
  ]);

  aoa.push([]);
  aoa.push([
    '',
    '',
    `Mengetahui, Kepala Sekolah`,
    '',
    '',
    '',
    '',
    `Kuala Pembuang, ${new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}`,
    '',
    'Bendahara Sekolah',
    '',
    ''
  ]);
  aoa.push([]);
  aoa.push([]);
  aoa.push([
    '',
    '',
    settings?.principalName || 'Kepala Sekolah',
    '',
    '',
    '',
    '',
    '',
    '',
    'Bendahara',
    '',
    ''
  ]);

  const worksheet = XLSX.utils.aoa_to_sheet(aoa);

  worksheet['!cols'] = [
    { wch: 5 },  // No
    { wch: 16 }, // NIPY
    { wch: 32 }, // Nama
    { wch: 16 }, // Status
    { wch: 22 }, // KBM
    { wch: 22 }, // Piket
    { wch: 22 }, // Rapat
    { wch: 18 }, // Saldo Awal
    { wch: 22 }, // Total Akumulasi
    { wch: 15 }, // Wajib
    { wch: 15 }, // Selisih
    { wch: 25 }, // Status Kepatuhan
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Rekap Jurnal KBM');

  downloadExcelFile(workbook, defaultFilename);
  return defaultFilename;
};



