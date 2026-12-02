import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  AlertCircle, Check, CheckCircle, Clock, Download, Edit,
  FileText, Fingerprint, Lock, RefreshCw, Save, Search, Sparkles, Trash2,
  Upload, UserCheck, X
} from 'lucide-react';

import {
  getFormattedPeriod, isTeacherActive, safeStorageSet, isReadOnlyUser,
  getCurrentCalendarPeriod, normalizePeriodKey, getTeacherPeriodData, updateTeacherPeriodData
} from '../../utils/payrollUtils';
import { exportTeachingHoursToExcel } from '../../services/excelExportService';
import { pushCloudData as pushToSupabase, fetchPresensiByPeriod } from '../../services/dbService';
import { showAlert } from '../../utils/dialogService';
import {
  extractTeachingHoursTableFromBuffer,
  applyTeachingHoursImportToTeachers
} from '../../utils/teachingHoursImport';
import { buildTeacherPresensiLateMap } from '../../utils/presensiSync';

export default function RekapAbsensiView({ teachers, setTeachers, externalFilter, setExternalFilter, settings, presensiGuru = [], onPullPresensiCloud, saveAuditLog, user, isReadOnly = false }) {
  const readOnly = isReadOnly || isReadOnlyUser(user);
  const [search, setSearch] = useState('');
  const fileInputRef = useRef(null);
  const mesinInputRef = useRef(null); // TAMBAHAN: Ref khusus untuk mesin absen

  const activePayrollPeriod = normalizePeriodKey(settings?.payrollPeriod) || getCurrentCalendarPeriod();
  const calendarPeriod = getCurrentCalendarPeriod();

  const availablePeriods = useMemo(() => {
    const set = new Set();
    if (activePayrollPeriod) set.add(activePayrollPeriod);
    if (calendarPeriod) set.add(calendarPeriod);
    (teachers || []).forEach(t => {
      Object.keys(t.payroll?.periodSnapshots || {}).forEach(k => {
        const nk = normalizePeriodKey(k);
        if (nk) set.add(nk);
      });
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [activePayrollPeriod, calendarPeriod, teachers]);

  const [selectedPeriod, setSelectedPeriod] = useState(activePayrollPeriod);
  const [prevPayrollPeriod, setPrevPayrollPeriod] = useState(activePayrollPeriod);
  if (prevPayrollPeriod !== activePayrollPeriod) {
    setPrevPayrollPeriod(activePayrollPeriod);
    setSelectedPeriod(activePayrollPeriod);
  }

  const isPayrollPeriod = selectedPeriod === activePayrollPeriod;
  const isPeriodLocked = isPayrollPeriod && settings?.payrollStatus === 'Approved';
  const isEditingDisabled = readOnly || isPeriodLocked;
  const bulan = getFormattedPeriod(selectedPeriod);

  // STATE BARU UNTUK FITUR EDIT MANUAL & FILTER
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingData, setEditingData] = useState(null);
  const [activeFilter, setActiveFilter] = useState('all');

  // FITUR BARU: State untuk Micro-Interaction Tombol Simpan
  const [isSaving, setIsSaving] = useState(false);

  // TAMBAHAN: Modal Konfirmasi Reset (Pengganti window.confirm)
  const [confirmReset, setConfirmReset] = useState(false);

  // 🪄 FITUR BARU: Sinkronisasi Keterlambatan dari Presensi Guru & Staff
  const [isSyncModalOpen, setIsSyncModalOpen] = useState(false);
  const [syncMethod, setSyncMethod] = useState('sesi'); // 'sesi' = per sesi keterlambatan | 'hari' = per hari unik
  const [syncFilterTab, setSyncFilterTab] = useState('all'); // 'all' | 'diff' | 'late'
  const [syncModalSearch, setSyncModalSearch] = useState('');
  const [selectedSyncIds, setSelectedSyncIds] = useState([]);
  const [syncToast, setSyncToast] = useState(null);
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);
  const [cloudSyncNote, setCloudSyncNote] = useState('');
  const fetchedPeriodsRef = useRef(new Set());
  const presensiRef = useRef(presensiGuru);
  useEffect(() => {
    presensiRef.current = presensiGuru;
  }, [presensiGuru]);

  // Periode bulan terpilih format 'YYYY-MM'
  const currentPeriod = selectedPeriod;

  const activeTeachers = useMemo(() => (teachers || []).filter(isTeacherActive), [teachers]);

  // Mapping data keterlambatan dari presensiGuru untuk setiap guru pada periode terpilih
  // (deduplikasi per tanggal+sesi, status Hadir/Izin/Sakit tidak dihitung telat meski ada sisa terlambatMenit)
  const teacherPresensiMap = useMemo(() => {
    return buildTeacherPresensiLateMap(activeTeachers, presensiGuru, currentPeriod);
  }, [presensiGuru, activeTeachers, currentPeriod]);

  // Tarik kelengkapan data presensi langsung dari Supabase untuk periode terpilih
  const handleRefreshPeriodPresensi = useCallback(async ({ silent = false, autoSelectNewDiffs = false } = {}) => {
    if (!currentPeriod) return;
    if (!silent) setIsSyncingCloud(true);
    try {
      const res = await fetchPresensiByPeriod(currentPeriod, presensiRef.current);
      if (res.status === 'success' && Array.isArray(res.data)) {
        if (typeof onPullPresensiCloud === 'function') {
          onPullPresensiCloud(res.data);
        }
        if (res.source === 'cloud_period') {
          setCloudSyncNote(`Data Cloud periode ${bulan} termutakhir (${res.fetchedCount} log presensi)`);
        } else {
          setCloudSyncNote(`Mode lokal — menggunakan cache presensi tersimpan`);
        }

        if (autoSelectNewDiffs) {
          const freshMap = buildTeacherPresensiLateMap(activeTeachers, res.data, currentPeriod);
          const freshDiffIds = activeTeachers
            .filter(t => {
              const pInfo = freshMap[t.id] || { totalSessionsLate: 0, uniqueDaysLate: 0 };
              const presensiLate = syncMethod === 'hari' ? pInfo.uniqueDaysLate : pInfo.totalSessionsLate;
              const periodDisiplin = getTeacherPeriodData(t, selectedPeriod, settings).disiplin;
              const tableLate = periodDisiplin?.telat !== undefined ? Number(periodDisiplin.telat) : 0;
              return presensiLate !== tableLate;
            })
            .map(t => t.id);
          if (freshDiffIds.length > 0) {
            setSelectedSyncIds(prev => Array.from(new Set([...prev, ...freshDiffIds])));
          }
        }
      } else if (!silent) {
        setCloudSyncNote('Gagal menarik dari Cloud — menggunakan data lokal.');
      }
    } catch (err) {
      console.warn('[RekapAbsensi] Gagal sync presensi periode:', err);
      if (!silent) setCloudSyncNote('Gagal terhubung ke Cloud — menggunakan data lokal.');
    } finally {
      if (!silent) setIsSyncingCloud(false);
    }
  }, [currentPeriod, bulan, onPullPresensiCloud, activeTeachers, syncMethod, selectedPeriod, settings]);

  // Pastikan setiap pergantian periode selalu menarik kelengkapan presensi periode tersebut dari Cloud
  useEffect(() => {
    if (!currentPeriod || fetchedPeriodsRef.current.has(currentPeriod)) return;
    fetchedPeriodsRef.current.add(currentPeriod);
    handleRefreshPeriodPresensi({ silent: true });
  }, [currentPeriod, handleRefreshPeriodPresensi]);

  // Total guru yang terlambat di Presensi Guru pada periode terpilih
  const totalGuruTelatPresensi = useMemo(() => {
    return Object.values(teacherPresensiMap).filter(v => v.totalSessionsLate > 0).length;
  }, [teacherPresensiMap]);

  // Daftar komparasi antara Rekap Tabel vs Presensi Guru
  const syncComparisonList = useMemo(() => {
    return activeTeachers.map(t => {
      const pInfo = teacherPresensiMap[t.id] || { totalSessionsLate: 0, uniqueDaysLate: 0, totalMinutesLate: 0, sessionCounts: {}, details: [] };
      const presensiLate = syncMethod === 'hari' ? pInfo.uniqueDaysLate : pInfo.totalSessionsLate;
      const periodDisiplin = getTeacherPeriodData(t, selectedPeriod, settings).disiplin;
      const tableLate = periodDisiplin?.telat !== undefined ? Number(periodDisiplin.telat) : 0;
      const isDiff = presensiLate !== tableLate;
      return {
        id: t.id,
        name: t.name,
        nipy: t.nipy || t.nip || '-',
        position: t.position || 'Guru',
        tableLate,
        presensiLate,
        isDiff,
        details: pInfo.details,
        sessionCounts: pInfo.sessionCounts || {},
        totalMinutesLate: pInfo.totalMinutesLate
      };
    });
  }, [activeTeachers, teacherPresensiMap, syncMethod, selectedPeriod, settings]);

  // Filter list per pencarian dan tab di dalam modal
  const filteredSyncList = useMemo(() => {
    return syncComparisonList.filter(item => {
      const matchSearch = item.name.toLowerCase().includes(syncModalSearch.toLowerCase()) || item.nipy.toLowerCase().includes(syncModalSearch.toLowerCase());
      if (!matchSearch) return false;
      if (syncFilterTab === 'diff') return item.isDiff;
      if (syncFilterTab === 'late') return item.presensiLate > 0;
      return true;
    });
  }, [syncComparisonList, syncModalSearch, syncFilterTab]);

  // Buka modal sinkronisasi, pre-select guru yang berbeda nilainya, & refresh data periode dari Cloud
  const handleOpenSyncModal = () => {
    if (isEditingDisabled) return;
    const diffIds = syncComparisonList
      .filter(item => item.isDiff)
      .map(item => item.id);
    setSelectedSyncIds(diffIds);
    setIsSyncModalOpen(true);
    handleRefreshPeriodPresensi({ autoSelectNewDiffs: true });
  };

  // Terapkan sinkronisasi massal dari Presensi Guru ke tabel Rekap Jam Mengajar
  const handleApplySync = () => {
    if (isEditingDisabled) return;
    if (selectedSyncIds.length === 0) {
      showAlert("Silakan pilih minimal 1 pegawai untuk disinkronkan.");
      return;
    }

    setIsSaving(true);
    const selectedSet = new Set(selectedSyncIds);

    const updatedTeachers = teachers.map(t => {
      if (selectedSet.has(t.id)) {
        const pInfo = teacherPresensiMap[t.id];
        const newLate = pInfo ? (syncMethod === 'hari' ? pInfo.uniqueDaysLate : pInfo.totalSessionsLate) : 0;
        return updateTeacherPeriodData(t, selectedPeriod, settings, (pd) => ({
          ...pd,
          disiplin: {
            ...(pd.disiplin || {}),
            telat: newLate
          }
        }));
      }
      return t;
    });

    setTeachers(updatedTeachers);
    safeStorageSet('payedu_teachers', updatedTeachers);
    pushToSupabase('SAVE_TEACHERS', updatedTeachers).catch(err => {
      console.warn("Gagal simpan sync telat ke cloud:", err);
    });

    saveAuditLog?.(
      user?.name || 'Administrator',
      'Tarik Telat dari Presensi',
      `${selectedSyncIds.length} Pegawai`,
      `Sinkronisasi otomatis kolom Telat dari menu Presensi Guru & Staff periode ${bulan} (${syncMethod === 'hari' ? 'Metode Hari Unik' : 'Metode Sesi'})`,
      'finansial'
    );

    setIsSaving(false);
    setIsSyncModalOpen(false);
    setSyncToast(`Berhasil! Data keterlambatan untuk ${selectedSyncIds.length} pegawai telah disinkronkan langsung ke tabel.`);
    setTimeout(() => setSyncToast(null), 4000);
  };

  useEffect(() => {
    if (externalFilter && externalFilter !== 'all') {
      setActiveFilter(externalFilter);
      if (setExternalFilter) setExternalFilter('all'); // Reset agar tidak tersangkut
    }
  }, [externalFilter, setExternalFilter]);

  const filtered = activeTeachers.filter(t => {
    const matchSearch = t.name.toLowerCase().includes(search.toLowerCase()) || t.nipy.includes(search);
    const periodData = getTeacherPeriodData(t, selectedPeriod, settings);

    let matchFilter = true;
    if (activeFilter === 'kurang_jam') {
      const wajib = periodData.jamMengajar?.wajib !== undefined && periodData.jamMengajar?.wajib !== '' ? Number(periodData.jamMengajar.wajib) : (t.status === 'Tetap' ? 60 : 0);
      const real = periodData.jamMengajar?.realisasi || 0;
      if (real >= wajib) matchFilter = false;
    } else if (activeFilter === 'sering_telat') {
      const telat = periodData.disiplin?.telat || 0;
      if (telat < 3) matchFilter = false;
    }

    return matchSearch && matchFilter;
  });

  // TAMBAHAN: Kalkulasi Statistik Ringkasan Absensi
  const stats = useMemo(() => {
    let totalJam = 0;
    let kurangJam = 0;
    let seringTelat = 0;

    activeTeachers.forEach(t => {
      const periodData = getTeacherPeriodData(t, selectedPeriod, settings);
      const real = periodData.jamMengajar?.realisasi || 0;
      const wajib = periodData.jamMengajar?.wajib !== undefined && periodData.jamMengajar?.wajib !== '' ? Number(periodData.jamMengajar.wajib) : (t.status === 'Tetap' ? 60 : 0);
      const telat = periodData.disiplin?.telat || 0;

      totalJam += real;
      if (real < wajib) kurangJam++;
      if (telat >= 10) seringTelat++; // Standar 'sering telat' = 3 kali atau lebih
    });

    return { totalJam, kurangJam, seringTelat };
  }, [activeTeachers, selectedPeriod, settings]);

  // Fungsi Helper untuk mensimulasikan sebaran jam mengajar 1-31 hari (Preview)
  // Ini akan memecah "Total Realisasi" ke beberapa tanggal agar tabel tidak kosong
  const getDailyHours = (total, teacherId) => {
    const days = Array(31).fill('');
    if (total > 0) {
      let remaining = total;
      let dayIdx = teacherId.charCodeAt(teacherId.length - 1) % 7; // Mulai di hari acak
      while (remaining > 0 && dayIdx < 31) {
        const hoursToday = Math.min(4, remaining); // Maksimal 4 JPL per hari
        days[dayIdx] = hoursToday;
        remaining -= hoursToday;
        dayIdx += 2; // Lompat 1 hari
        if (dayIdx >= 31 && remaining > 0) dayIdx = 1; // Ulang ke awal jika masih ada sisa
      }
    }
    return days;
  };

  // TAMBAHAN: Fungsi Reset Data Bulan Baru dengan Custom Modal
  const handleResetBulan = () => {
    if (isEditingDisabled) return;
    setConfirmReset(true);
  };

  const executeResetBulan = () => {
    if (isEditingDisabled) return;
    setTeachers(prev => prev.map(t => updateTeacherPeriodData(t, selectedPeriod, settings, (pd) => ({
      ...pd,
      jamMengajar: {
        ...(pd.jamMengajar || {}),
        harian: Array(31).fill(''),
        realisasi: 0,
        jamPlus: 0
      },
      disiplin: {
        ...(pd.disiplin || {}),
        telat: 0
      }
    }))));
    setConfirmReset(false);
    setTimeout(() => showAlert(`Sukses! Data absensi periode ${bulan} telah dibersihkan.`), 200);
  };

  const handleExportExcel = () => {
    if (readOnly) return;
    try {
      exportTeachingHoursToExcel({
        teachers: filtered,
        settings,
        presensiGuru,
        bulan,
        periodKey: selectedPeriod
      });
      return;
    } catch (err) {
      console.warn("Ekspor xlsx gagal, fallback ke CSV:", err);
    }
    const daysHeaders = Array.from({ length: 31 }, (_, i) => `Tgl ${i + 1}`);
    const headers = ['Nama Guru', ...daysHeaders, 'Jam +', 'Total', 'Wajib', 'JSJM', 'Selisih', 'Telat', 'Tepat Waktu'];

    // Menggunakan pemisah titik koma (;) agar lebih rapi saat dibuka di Microsoft Excel region Indonesia
    const csvRows = [headers.join(';')];

    filtered.forEach(t => {
      const periodData = getTeacherPeriodData(t, selectedPeriod, settings);
      const wajib = periodData.jamMengajar?.wajib !== undefined && periodData.jamMengajar?.wajib !== '' ? Number(periodData.jamMengajar.wajib) : (t.status === 'Tetap' ? 60 : 0);
      const real = periodData.jamMengajar?.realisasi || 0;
      const jsjm = periodData.jamMengajar?.jsjm || 0;
      const jamPlus = periodData.jamMengajar?.jamPlus || 0;
      const selisih = (real + jsjm) - wajib + jamPlus;
      const telat = periodData.disiplin?.telat || 0;
      const tepatWaktu = Math.max(0, real - telat);

      const dailyData = periodData.jamMengajar?.harian || getDailyHours(real, t.id);
      const dailyString = dailyData.map(d => d || '').join(';');

      const row = [`"${t.name}"`, dailyString, jamPlus, real, wajib, jsjm, selisih, telat, tepatWaktu];
      csvRows.push(row.join(';'));
    });

    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Rekap_Absen_Mengajar_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Mendukung impor langsung file Excel (.xlsx/.xls) hasil Ekspor maupun CSV (pemisah , / ; / Tab)
  const handleImportExcel = (e) => {
    if (isEditingDisabled) {
      e.target.value = '';
      return;
    }
    const file = e.target.files?.[0];
    e.target.value = ''; // Reset input agar file yang sama bisa dipilih ulang setelah diperbaiki
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const buffer = evt.target?.result;
        if (!buffer) {
          showAlert('File kosong atau gagal dibaca.');
          return;
        }

        const { rows, mapping } = extractTeachingHoursTableFromBuffer(buffer, file.name);
        if (!rows || rows.length < 2) {
          showAlert('Format file tidak valid atau kosong.');
          return;
        }

        if (!mapping) {
          showAlert('Format kolom tidak dikenali. Pastikan ada judul kolom "Nama Guru" dan "Total" (atau "Total Realisasi").');
          return;
        }

        const { updatedTeachers, updatedCount } = applyTeachingHoursImportToTeachers({
          rows,
          mapping,
          teachers,
          selectedPeriod,
          settings,
          updateTeacherPeriodData
        });

        if (updatedCount > 0) {
          setTeachers(updatedTeachers);
          safeStorageSet('payedu_teachers', updatedTeachers);
          if (saveAuditLog) {
            saveAuditLog(
              user?.name || 'Administrator',
              'Impor Rekap Jam Mengajar',
              bulan,
              `Mengimpor rekap jam mengajar periode ${bulan} (${updatedCount} guru diperbarui)`,
              'finansial'
            );
          }
          showAlert(`Berhasil! Total jam${mapping.hasDailyColumns ? ' dan rincian harian (Tgl 1-31)' : ''} untuk ${updatedCount} guru pada periode ${bulan} telah diperbarui.`);
        } else {
          showAlert('Tidak ada data guru yang cocok untuk diperbarui. Pastikan nama guru atau NIPY sesuai dengan data master.');
        }
      } catch (err) {
        console.error('Gagal mengimpor file rekap absen:', err);
        showAlert('Gagal membaca file Excel/CSV. Pastikan file tidak rusak atau terproteksi password.');
      }
    };
    reader.onerror = () => {
      showAlert('Terjadi kesalahan saat membaca file dari perangkat.');
    };
    reader.readAsArrayBuffer(file);
  };

  // FITUR BARU 1: Integrasi Mesin Absensi (Fingerprint/FaceID seperti Solution)
  const handleImportMesinAbsen = (e) => {
    if (isEditingDisabled) return;
    const file = e.target.files[0];
    if (!file) return;

    setIsSaving(true);
    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = evt.target.result;
      const lines = text.split('\n');
      if (lines.length < 2) {
        setIsSaving(false);
        showAlert('Format file mesin tidak valid atau kosong.');
        return;
      }

      // Deteksi pemisah cerdas (Tab, Titik Koma, atau Koma)
      const separator = lines[0].includes('\t') ? '\t' : (lines[0].includes(';') ? ';' : ',');
      const headers = lines[0].split(separator).map(h => h.replace(/^"|"$/g, '').trim().toLowerCase());

      // Deteksi Kolom Pintar untuk format mesin
      const nameIdx = headers.findIndex(h => h.includes('nama') || h === 'name');
      const hadirIdx = headers.findIndex(h => h.includes('hadir') || h.includes('normal') || h.includes('hk') || h.includes('kehadiran'));
      const telatIdx = headers.findIndex(h => h.includes('telat') || h.includes('terlambat') || h.includes('late'));

      if (nameIdx === -1 || hadirIdx === -1) {
        setIsSaving(false);
        showAlert('Gagal mendeteksi kolom. Pastikan file export dari mesin memiliki kolom "Nama" dan "Hadir/Normal".');
        return;
      }

      let updatedCount = 0;
      const updatedTeachers = [...teachers];

      for (let i = 1; i < lines.length; i++) {
        if (!lines[i].trim()) continue;

        const values = lines[i].split(separator).map(v => v.replace(/^"|"$/g, '').trim());
        const teacherName = values[nameIdx];
        const hadirVal = parseInt(values[hadirIdx], 10);
        const telatVal = telatIdx !== -1 ? parseInt(values[telatIdx], 10) : 0;

        if (teacherName && !isNaN(hadirVal)) {
          // Pencocokan cerdas berdasarkan nama guru
          const teacherIndex = updatedTeachers.findIndex(t => t.name.toLowerCase() === teacherName.toLowerCase());
          if (teacherIndex !== -1) {
            updatedTeachers[teacherIndex] = updateTeacherPeriodData(updatedTeachers[teacherIndex], selectedPeriod, settings, (pd) => ({
              ...pd,
              jamMengajar: {
                ...(pd.jamMengajar || {}),
                realisasi: hadirVal
              },
              disiplin: {
                ...(pd.disiplin || {}),
                telat: isNaN(telatVal) ? 0 : telatVal
              }
            }));
            updatedCount++;
          }
        }
      }

      setIsSaving(false);
      if (updatedCount > 0) {
        setTeachers(updatedTeachers);
        showAlert(`Integrasi Mesin Berhasil! Data kehadiran dan keterlambatan untuk ${updatedCount} pegawai telah terisi otomatis.`);
      } else {
        showAlert('Tidak ada nama guru dari mesin yang cocok dengan data di sistem aplikasi.');
      }
      e.target.value = null;
    };
    reader.readAsText(file);
  };

  // FUNGSI HANDLER UNTUK EDIT MANUAL
  const handleOpenEdit = (t) => {
    if (isEditingDisabled) return;
    const periodData = getTeacherPeriodData(t, selectedPeriod, settings);
    const real = periodData.jamMengajar?.realisasi || 0;
    // Ambil data harian yang ada, atau buat simulasi jika belum ada
    const dailyData = periodData.jamMengajar?.harian || getDailyHours(real, t.id);

    // Pastikan array selalu berisi 31 elemen untuk tanggal 1-31
    const safeData = Array.from({ length: 31 }, (_, i) => dailyData[i] !== undefined ? dailyData[i] : '');

    setEditingData({
      id: t.id,
      name: t.name,
      harian: safeData,
      telat: periodData.disiplin?.telat !== undefined ? periodData.disiplin.telat : 0
    });
    setIsEditModalOpen(true);
  };

  // 🪄 TAMBALAN CERDAS: Fungsi ini yang sebelumnya hilang untuk menangani ketikan Bapak
  const handleHarianChange = (index, value) => {
    // Ubah input menjadi huruf besar otomatis dan batasi 2 karakter (cth: 4, S, I, A)
    let cleanVal = value.toUpperCase().slice(0, 2);

    setEditingData(prev => {
      const newHarian = [...prev.harian];
      newHarian[index] = cleanVal;
      return { ...prev, harian: newHarian };
    });
  };

  const handleSaveEdit = () => {
    if (isEditingDisabled) return;
    setIsSaving(true); // Aktifkan animasi loading

    // Hitung ulang total realisasi berdasarkan input 31 hari (Hanya menjumlahkan angka)
    const totalRealisasi = editingData.harian.reduce((sum, val) => sum + (Number(val) || 0), 0);

    // 🪄 TAMBALAN CERDAS: Hitung otomatis Hari Hadir untuk disimpan
    let autoHadir = 0;
    editingData.harian.forEach(val => {
      if (!isNaN(val) && Number(val) > 0) autoHadir++;
    });

    const newTelat = editingData.telat !== '' && editingData.telat !== undefined ? Math.max(0, Number(editingData.telat)) : 0;

    // Memberikan jeda (delay) visual cerdas
    setTimeout(() => {
      const updated = teachers.map(t => {
        if (t.id === editingData.id) {
          return updateTeacherPeriodData(t, selectedPeriod, settings, (pd) => ({
            ...pd,
            jamMengajar: {
              ...(pd.jamMengajar || {}),
              harian: editingData.harian,
              realisasi: totalRealisasi
            },
            disiplin: {
              ...(pd.disiplin || {}),
              hadir: autoHadir,
              telat: newTelat
            }
          }));
        }
        return t;
      });

      setTeachers(updated);
      safeStorageSet('payedu_teachers', updated);
      pushToSupabase('SAVE_TEACHERS', updated).catch(e => console.warn(e));

      setIsSaving(false); // Matikan loading
      setIsEditModalOpen(false);
      setEditingData(null);
    }, 400);
  };

  // FUNGSI BARU: Untuk mengubah jam wajib langsung di tabel
  const handleInlineWajibChange = (teacherId, newValue) => {
    if (isEditingDisabled) return;
    const wajibVal = newValue === '' ? '' : Math.max(0, Number(newValue));
    setTeachers(prev => prev.map(t => {
      if (t.id === teacherId) {
        return updateTeacherPeriodData(t, selectedPeriod, settings, (pd) => ({
          ...pd,
          jamMengajar: {
            ...(pd.jamMengajar || {}),
            wajib: wajibVal
          }
        }));
      }
      return t;
    }));
  };

  // FUNGSI BARU: Untuk mengubah JSJM (Jabatan Setara Jam Mengajar)
  const handleInlineJsjmChange = (teacherId, newValue) => {
    if (isEditingDisabled) return;
    const jsjmVal = newValue === '' ? '' : Math.max(0, Number(newValue));
    setTeachers(prev => prev.map(t => {
      if (t.id === teacherId) {
        return updateTeacherPeriodData(t, selectedPeriod, settings, (pd) => ({
          ...pd,
          jamMengajar: {
            ...(pd.jamMengajar || {}),
            jsjm: jsjmVal
          }
        }));
      }
      return t;
    }));
  };

  // FUNGSI BARU: Untuk mengubah Jam Plus (Tambahan Jam) langsung di tabel
  const handleInlineJamPlusChange = (teacherId, newValue) => {
    if (isEditingDisabled) return;
    const jamPlusVal = newValue === '' ? '' : Math.max(0, Number(newValue));
    setTeachers(prev => prev.map(t => {
      if (t.id === teacherId) {
        return updateTeacherPeriodData(t, selectedPeriod, settings, (pd) => ({
          ...pd,
          jamMengajar: {
            ...(pd.jamMengajar || {}),
            jamPlus: jamPlusVal
          }
        }));
      }
      return t;
    }));
  };

  // 🪄 TAMBALAN CERDAS: Fungsi untuk mengubah jumlah telat langsung di tabel (Manual/Quick-Sync)
  const handleInlineTelatChange = (teacherId, newValue) => {
    if (isEditingDisabled) return;
    const telatVal = newValue === '' ? '' : Math.max(0, Number(newValue));
    const target = teachers.find(t => t.id === teacherId);
    const oldVal = target ? (getTeacherPeriodData(target, selectedPeriod, settings).disiplin?.telat || 0) : 0;

    const updated = teachers.map(t => {
      if (t.id === teacherId) {
        return updateTeacherPeriodData(t, selectedPeriod, settings, (pd) => ({
          ...pd,
          disiplin: {
            ...(pd.disiplin || {}),
            telat: telatVal
          }
        }));
      }
      return t;
    });

    setTeachers(updated);
    safeStorageSet('payedu_teachers', updated);

    if (saveAuditLog && target && Number(oldVal) !== Number(telatVal)) {
      saveAuditLog(
        user?.name || 'Administrator',
        'Ubah Keterlambatan',
        target.name,
        `Mengubah keterlambatan ${target.name} (${bulan}) dari ${oldVal} menjadi ${telatVal} kali`,
        'finansial'
      );
    }
  };

  // 🪄 FUNGSI BARU: Mengubah TMT langsung di tabel Gaji dan mereset override nominal
  const handleInlineTmtChange = (teacherId, newYear) => {
    if (readOnly) return;
    const targetTeacher = teachers.find(t => t.id === teacherId);
    if (!targetTeacher) return;

    const oldDate = new Date(targetTeacher.tmt || new Date());
    const oldYear = oldDate.getFullYear();
    oldDate.setFullYear(newYear);
    const newTmt = oldDate.toISOString().split('T')[0];

    if (saveAuditLog) {
      saveAuditLog(targetTeacher, 'Tahun Masuk (TMT)', oldYear, newYear);
    }

    setTeachers(prev => prev.map(t => {
      if (t.id === teacherId) {
        return {
          ...t,
          tmt: newTmt,
          payroll: {
            ...(t.payroll || {}),
            tunjanganMasaKerjaManual: '' // Kunci: Reset nominal agar merujuk otomatis ke Master Tarif
          }
        };
      }
      return t;
    }));
  };

  return (
    <div className="flex flex-col gap-4 animate-in fade-in relative pb-6">

      {/* MODAL KONFIRMASI RESET ABSEN */}
      {!readOnly && confirmReset && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden flex flex-col animate-in zoom-in-95 duration-200">
            <div className="p-6 text-center">
              <div className="w-20 h-20 rounded-full bg-red-100 dark:bg-red-900/30 text-red-600 flex items-center justify-center mx-auto mb-4">
                <AlertCircle size={40} />
              </div>
              <h3 className="text-xl font-bold dark:text-white mb-2">Peringatan Zona Merah!</h3>
              <p className="text-slate-500 dark:text-slate-400 max-w-sm mx-auto text-sm">
                Apakah Anda yakin ingin <strong>MENGOSONGKAN</strong> seluruh data absen harian (Tgl 1-31), total realisasi, dan angka telat untuk <strong>SEMUA PEGAWAI</strong>?
              </p>
              <p className="text-red-500 dark:text-red-400 text-xs mt-3 font-semibold bg-red-50 dark:bg-red-900/20 p-2 rounded border border-red-100 dark:border-red-800">
                Lakukan tindakan ini HANYA JIKA Anda ingin memulai rekapitulasi di awal bulan baru.
              </p>
            </div>
            <div className="p-4 border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 flex justify-center gap-3 shrink-0">
              <button onClick={() => setConfirmReset(false)} className="px-5 py-2.5 bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-300 rounded-lg font-medium transition-colors w-full">Batal</button>
              <button onClick={executeResetBulan} className="px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-lg font-bold shadow-sm transition-colors w-full flex justify-center items-center gap-2">
                <Trash2 size={16} /> Ya, Kosongkan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL EDIT MANUAL REKAP ABSEN */}
      {!readOnly && isEditModalOpen && editingData && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-3xl overflow-hidden flex flex-col animate-in zoom-in-95 duration-200">
            <div className="p-4 border-b border-slate-200 dark:border-slate-700 flex justify-between items-center bg-slate-50 dark:bg-slate-900 shrink-0">
              <h3 className="font-bold text-lg dark:text-white flex items-center gap-2">
                <Edit className="text-emerald-500" /> Edit Rekap Manual - {editingData.name}
              </h3>
              <button onClick={() => setIsEditModalOpen(false)} className="p-2 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-full text-slate-500 transition-colors"><X size={20} /></button>
            </div>

            <div className="p-6 overflow-y-auto max-h-[70vh]">

              {/* Input Jam Mengajar 1-31 */}
              <div>
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-end mb-3 gap-2">
                  <label className="block text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Rincian Jam Mengajar (Tanggal 1 - 31)</label>

                  {/* 🪄 TAMBALAN CERDAS: Hitungan Live S/I/A/Hadir untuk memudahkan Admin */}
                  <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 sm:gap-4 w-full sm:w-auto">
                    <div className="flex gap-2 text-[11px] font-bold px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700">
                      <span className="text-emerald-600 dark:text-emerald-400">Hadir: {editingData.harian.filter(v => !isNaN(v) && Number(v) > 0).length}</span>
                      <span className="text-amber-500 border-l border-slate-300 dark:border-slate-600 pl-2">S: {editingData.harian.filter(v => String(v).toUpperCase() === 'S').length}</span>
                      <span className="text-blue-500 border-l border-slate-300 dark:border-slate-600 pl-2">I: {editingData.harian.filter(v => String(v).toUpperCase() === 'I').length}</span>
                      <span className="text-red-500 border-l border-slate-300 dark:border-slate-600 pl-2">A: {editingData.harian.filter(v => String(v).toUpperCase() === 'A').length}</span>
                    </div>

                    <div className="text-sm font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/30 border border-emerald-200 dark:border-emerald-800/50 px-3 py-1.5 rounded-lg shadow-sm whitespace-nowrap">
                      Total: {editingData.harian.reduce((sum, val) => sum + (Number(val) || 0), 0)} JPL
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-2">
                  {editingData.harian.map((val, idx) => (
                    <div key={idx} className="flex flex-col">
                      <span className="text-[10px] font-semibold text-slate-500 text-center mb-1 bg-slate-100 dark:bg-slate-700 rounded py-0.5 border border-slate-200 dark:border-slate-600">Tgl {idx + 1}</span>
                      <input
                        type="text"
                        value={val}
                        onChange={(e) => handleHarianChange(idx, e.target.value)}
                        className="w-full p-2 border border-slate-300 dark:border-slate-600 rounded bg-white dark:bg-slate-800 text-center text-sm font-bold focus:ring-2 focus:ring-emerald-500 outline-none dark:text-white transition-all uppercase"
                        maxLength={2}
                      />
                    </div>
                  ))}
                </div>
                {/* 🪄 INPUT TAMBAHAN: Keterlambatan (Disiplin) dengan tombol Tarik dari Presensi */}
                <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-700">
                  <div className="bg-red-50/50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/40 rounded-xl p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    <div>
                      <h4 className="text-xs font-bold text-slate-800 dark:text-white flex items-center gap-1.5 uppercase tracking-wider">
                        <Clock className="text-red-500" size={15} /> Keterlambatan Kehadiran (Disiplin)
                      </h4>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Jumlah keterlambatan masuk kelas untuk perhitungan potongan disiplin periode {bulan}.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min="0"
                          value={editingData.telat !== undefined ? editingData.telat : 0}
                          onChange={(e) => setEditingData(prev => ({ ...prev, telat: e.target.value === '' ? '' : Math.max(0, parseInt(e.target.value) || 0) }))}
                          className="w-16 p-1.5 text-center border border-red-300 dark:border-red-600 rounded-lg bg-white dark:bg-slate-800 text-red-600 dark:text-red-400 font-black text-sm focus:ring-2 focus:ring-red-500 outline-none shadow-xs"
                          placeholder="0"
                        />
                        <span className="text-xs font-bold text-slate-600 dark:text-slate-300">Kali</span>
                      </div>
                      {(() => {
                        const info = teacherPresensiMap[editingData.id];
                        const count = info ? (syncMethod === 'hari' ? info.uniqueDaysLate : info.totalSessionsLate) : 0;
                        if (count <= 0) return null;
                        return (
                          <button
                            type="button"
                            onClick={() => setEditingData(prev => ({ ...prev, telat: count }))}
                            className="px-2.5 py-1.5 bg-amber-100 hover:bg-amber-200 text-amber-800 dark:bg-amber-900/40 dark:hover:bg-amber-900/60 dark:text-amber-300 text-xs font-bold rounded-lg transition-colors flex items-center gap-1 cursor-pointer shadow-xs whitespace-nowrap"
                            title={`Presensi mencatat ${count} kali terlambat bulan ini (${syncMethod === 'hari' ? 'Metode Hari Unik' : 'Metode Sesi'})`}
                          >
                            <Sparkles size={13} className="text-amber-500" />
                            Tarik Presensi ({count}x)
                          </button>
                        );
                      })()}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 flex justify-end gap-3 shrink-0">
              <button onClick={() => setIsEditModalOpen(false)} className="px-5 py-2.5 bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-lg font-medium transition-colors text-sm">
                Batal
              </button>
              <button
                onClick={handleSaveEdit}
                disabled={isSaving}
                className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold shadow-sm transition-colors text-sm flex items-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed"
              >
                {isSaving ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div> : <Save size={16} />}
                {isSaving ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 🪄 MODAL BARU: SINKRONISASI KETERLAMBATAN DARI PRESENSI GURU & STAFF */}
      {!readOnly && isSyncModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden border border-slate-200 dark:border-slate-700 animate-in zoom-in-95 duration-200">
            {/* Header Modal */}
            <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-700 bg-gradient-to-r from-teal-600 via-teal-700 to-emerald-700 text-white flex justify-between items-center shrink-0">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-white/10 backdrop-blur-md rounded-xl shadow-inner border border-white/20">
                  <UserCheck size={22} className="text-emerald-300" />
                </div>
                <div>
                  <h3 className="font-bold text-base sm:text-lg flex items-center gap-2">
                    Tarik Keterlambatan dari Presensi Guru
                    <span className="text-xs px-2.5 py-0.5 rounded-full bg-white/20 font-medium">Periode {bulan}</span>
                  </h3>
                  <p className="text-xs text-teal-100 mt-0.5">
                    Sinkronkan jumlah keterlambatan dari modul Presensi Guru & Staff langsung ke kolom Telat tabel Rekap Jam Mengajar.
                  </p>
                  {cloudSyncNote && (
                    <p className="text-[11px] text-emerald-200 mt-1 font-medium">{cloudSyncNote}</p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isSyncingCloud}
                  onClick={() => handleRefreshPeriodPresensi({ autoSelectNewDiffs: true })}
                  className="px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                  title="Tarik ulang log presensi periode ini dari Cloud"
                >
                  <RefreshCw size={13} className={isSyncingCloud ? 'animate-spin' : ''} />
                  <span className="hidden sm:inline">{isSyncingCloud ? 'Menarik Cloud...' : 'Segarkan Cloud'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsSyncModalOpen(false)}
                  className="p-1.5 hover:bg-white/20 rounded-full text-white/80 hover:text-white transition-colors cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            {/* Pilihan Metode Perhitungan & Summary */}
            <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 space-y-4 shrink-0">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Clock size={16} className="text-teal-600 dark:text-teal-400" />
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                    Metode Perhitungan Keterlambatan:
                  </span>
                </div>
                <div className="flex items-center gap-2 bg-slate-200 dark:bg-slate-800 p-1 rounded-xl w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => setSyncMethod('sesi')}
                    className={`flex-1 sm:flex-none px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${syncMethod === 'sesi' ? 'bg-teal-600 text-white shadow-sm' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'}`}
                  >
                    <span>Jumlah Sesi Terlambat</span>
                    <span className="text-[10px] opacity-75 font-normal">(Standar)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSyncMethod('hari')}
                    className={`flex-1 sm:flex-none px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${syncMethod === 'hari' ? 'bg-teal-600 text-white shadow-sm' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'}`}
                  >
                    <span>Jumlah Hari Unik</span>
                    <span className="text-[10px] opacity-75 font-normal">(1x/hari)</span>
                  </button>
                </div>
              </div>

              {/* Ringkasan Indikator */}
              <div className="grid grid-cols-3 gap-2 sm:gap-4 text-center">
                <div className="bg-white dark:bg-slate-800 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700">
                  <span className="text-[10px] font-bold text-slate-400 uppercase">Total Pegawai</span>
                  <div className="text-lg font-black text-slate-800 dark:text-slate-200">{activeTeachers.length}</div>
                </div>
                <div className="bg-white dark:bg-slate-800 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700">
                  <span className="text-[10px] font-bold text-amber-500 uppercase">Terlambat di Presensi</span>
                  <div className="text-lg font-black text-amber-600 dark:text-amber-400">{totalGuruTelatPresensi}</div>
                </div>
                <div className="bg-white dark:bg-slate-800 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700">
                  <span className="text-[10px] font-bold text-blue-500 uppercase">Perlu Update (Beda)</span>
                  <div className="text-lg font-black text-blue-600 dark:text-blue-400">
                    {syncComparisonList.filter(item => item.isDiff).length}
                  </div>
                </div>
              </div>
            </div>

            {/* Filter Tabs & Search */}
            <div className="p-3 sm:px-5 sm:py-3 border-b border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white dark:bg-slate-800 shrink-0">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
                <button
                  type="button"
                  onClick={() => setSyncFilterTab('all')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${syncFilterTab === 'all' ? 'bg-slate-800 dark:bg-slate-100 text-white dark:text-slate-900' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700'}`}
                >
                  Semua ({syncComparisonList.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSyncFilterTab('diff')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-colors flex items-center gap-1 ${syncFilterTab === 'diff' ? 'bg-amber-500 text-white' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700'}`}
                >
                  <span>Perlu Update</span>
                  <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 font-black">
                    {syncComparisonList.filter(item => item.isDiff).length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setSyncFilterTab('late')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-colors flex items-center gap-1 ${syncFilterTab === 'late' ? 'bg-red-500 text-white' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700'}`}
                >
                  <span>Ada Telat</span>
                  <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200 font-black">
                    {syncComparisonList.filter(item => item.presensiLate > 0).length}
                  </span>
                </button>
              </div>

              <div className="relative w-full sm:w-64">
                <Search size={15} className="absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Cari guru / NIPY..."
                  value={syncModalSearch}
                  onChange={(e) => setSyncModalSearch(e.target.value)}
                  className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-white outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
            </div>

            {/* List Tabel Perbandingan */}
            <div className="overflow-y-auto overflow-x-auto flex-1 p-0">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-400 font-bold sticky top-0 z-10 border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="p-3 w-10 text-center">
                      <input
                        type="checkbox"
                        checked={filteredSyncList.length > 0 && filteredSyncList.every(item => selectedSyncIds.includes(item.id))}
                        onChange={(e) => {
                          if (e.target.checked) {
                            const addIds = filteredSyncList.map(item => item.id);
                            setSelectedSyncIds(prev => Array.from(new Set([...prev, ...addIds])));
                          } else {
                            const removeIds = new Set(filteredSyncList.map(item => item.id));
                            setSelectedSyncIds(prev => prev.filter(id => !removeIds.has(id)));
                          }
                        }}
                        className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 cursor-pointer w-4 h-4"
                      />
                    </th>
                    <th className="p-3">Nama Pegawai</th>
                    <th className="p-3 text-center">Di Tabel Saat Ini</th>
                    <th className="p-3">Hasil Rekap Presensi Guru</th>
                    <th className="p-3 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                  {filteredSyncList.map(item => {
                    const isChecked = selectedSyncIds.includes(item.id);
                    return (
                      <tr
                        key={item.id}
                        className={`transition-colors cursor-pointer ${isChecked ? 'bg-teal-50/40 dark:bg-teal-900/10' : 'hover:bg-slate-50 dark:hover:bg-slate-700/40'}`}
                        onClick={() => {
                          setSelectedSyncIds(prev => prev.includes(item.id) ? prev.filter(id => id !== item.id) : [...prev, item.id]);
                        }}
                      >
                        <td className="p-3 text-center" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => {
                              setSelectedSyncIds(prev => prev.includes(item.id) ? prev.filter(id => id !== item.id) : [...prev, item.id]);
                            }}
                            className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 cursor-pointer w-4 h-4"
                          />
                        </td>
                        <td className="p-3">
                          <div className="font-bold text-slate-800 dark:text-slate-200">{item.name}</div>
                          <div className="text-[10px] text-slate-500">{item.nipy} • {item.position}</div>
                        </td>
                        <td className="p-3 text-center">
                          <span className={`inline-block px-2.5 py-1 rounded-lg font-black text-xs ${item.tableLate > 0 ? 'bg-red-50 text-red-600 dark:bg-red-900/30 dark:text-red-400 border border-red-200 dark:border-red-800/50' : 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'}`}>
                            {item.tableLate} Kali
                          </span>
                        </td>
                        <td className="p-3">
                          <div className="flex flex-col gap-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className={`font-black text-xs ${item.presensiLate > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500'}`}>
                                {item.presensiLate} Kali Keterlambatan
                              </span>
                              {item.totalMinutesLate > 0 && (
                                <span className="text-[10px] text-slate-400">({item.totalMinutesLate} menit total)</span>
                              )}
                              {Object.keys(item.sessionCounts || {}).length > 1 && (
                                <span className="text-[10px] text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-900/30 px-1.5 py-0.5 rounded font-semibold">
                                  {Object.entries(item.sessionCounts).map(([sName, cnt]) => `${sName}: ${cnt}x`).join(' • ')}
                                </span>
                              )}
                            </div>
                            {item.details && item.details.length > 0 ? (
                              <div className="flex flex-wrap gap-1 mt-0.5">
                                {item.details.slice(0, 4).map((d, dIdx) => (
                                  <span key={dIdx} className="text-[10px] px-1.5 py-0.5 bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/40 rounded">
                                    {d}
                                  </span>
                                ))}
                                {item.details.length > 4 && (
                                  <span className="text-[10px] text-slate-400 self-center">+{item.details.length - 4} sesi lagi</span>
                                )}
                              </div>
                            ) : (
                              <span className="text-[10px] text-emerald-600 dark:text-emerald-400 italic">Disiplin / Tidak ada telat</span>
                            )}
                          </div>
                        </td>
                        <td className="p-3 text-center">
                          {item.isDiff ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/30 px-2 py-0.5 rounded-full border border-amber-200 dark:border-amber-800/50">
                              <AlertCircle size={11} /> Beda ({item.tableLate} → {item.presensiLate})
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/30 px-2 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800/50">
                              <CheckCircle size={11} /> Sesuai
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredSyncList.length === 0 && (
                    <tr>
                      <td colSpan="5" className="p-8 text-center text-slate-400 text-xs">
                        Tidak ada data pegawai yang sesuai dengan filter pencarian.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Footer Modal */}
            <div className="p-4 border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2 w-full sm:w-auto justify-between sm:justify-start">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                  <strong className="text-teal-600 dark:text-teal-400">{selectedSyncIds.length}</strong> dari {filteredSyncList.length} pegawai dipilih
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const diffIds = syncComparisonList.filter(item => item.isDiff).map(item => item.id);
                    setSelectedSyncIds(diffIds);
                  }}
                  className="text-xs text-teal-600 hover:text-teal-700 dark:text-teal-400 font-bold underline cursor-pointer"
                >
                  Pilih yang Berbeda Saja
                </button>
              </div>

              <div className="flex items-center gap-2.5 w-full sm:w-auto justify-end">
                <button
                  type="button"
                  onClick={() => setIsSyncModalOpen(false)}
                  className="px-4 py-2 bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-bold transition-colors cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isSaving || selectedSyncIds.length === 0}
                  onClick={handleApplySync}
                  className="px-5 py-2 bg-gradient-to-r from-teal-600 to-emerald-600 hover:from-teal-700 hover:to-emerald-700 text-white rounded-lg text-xs font-bold transition-all shadow-sm flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isSaving ? (
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                  ) : (
                    <Check size={14} />
                  )}
                  <span>Terapkan ke Kolom Telat ({selectedSyncIds.length})</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 🪄 TOAST NOTIFIKASI SINKRONISASI SUKSES */}
      {syncToast && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900/95 dark:bg-slate-100/95 text-white dark:text-slate-900 px-4 py-3 rounded-xl shadow-2xl backdrop-blur-md flex items-center gap-3 border border-slate-700 dark:border-slate-300 animate-in slide-in-from-bottom-5 duration-300">
          <CheckCircle className="text-emerald-400 dark:text-emerald-600 shrink-0" size={20} />
          <span className="text-xs sm:text-sm font-bold">{syncToast}</span>
          <button type="button" onClick={() => setSyncToast(null)} className="ml-2 text-slate-400 hover:text-white dark:hover:text-black">
            <X size={16} />
          </button>
        </div>
      )}

      <div className="bg-gradient-to-r from-orange-600 to-amber-500 rounded-xl sm:rounded-2xl p-3.5 sm:p-4 md:p-5 text-white shadow-lg flex items-center justify-between shrink-0 relative overflow-hidden">
        <div className="relative z-10">
          <h1 className="text-lg sm:text-xl md:text-[22px] font-bold mb-0.5 flex items-center gap-2 sm:gap-2.5"><FileText className="text-orange-100" size={20} /> Rekapitulasi Jam Mengajar</h1>
          <p className="text-orange-50 text-xs sm:text-[13px]">Rincian jurnal harian (Tgl 1 - 31) dan evaluasi target wajib periode {bulan}.</p>
        </div>
        <FileText size={84} className="absolute -right-4 -top-4 text-white/10 transform rotate-12 pointer-events-none hidden sm:block" />
      </div>

      {/* PEMISAHAN PERIODE: PERIODE PENGGAJIAN (MENUNGGU TUTUP BUKU) vs BULAN KALENDER BERJALAN */}
      {(availablePeriods.length > 1 || isPeriodLocked) && (
        <div className="bg-white dark:bg-slate-800 rounded-xl sm:rounded-2xl border border-slate-200 dark:border-slate-700 p-2.5 sm:p-3 shadow-xs flex flex-col gap-2 shrink-0 no-print">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {availablePeriods.map(pk => {
                const isSel = selectedPeriod === pk;
                const isPay = pk === activePayrollPeriod;
                const isCal = pk === calendarPeriod;
                const badgeText = isPay
                  ? (settings?.payrollStatus === 'Approved' ? 'Disahkan / Terkunci' : settings?.payrollStatus === 'Pending' ? 'Menunggu Approval' : 'Periode Gaji Aktif')
                  : (isCal ? 'Bulan Berjalan' : 'Arsip Sementara');
                return (
                  <button
                    key={pk}
                    type="button"
                    onClick={() => setSelectedPeriod(pk)}
                    className={`px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-2 border ${isSel
                      ? (isPay ? 'bg-orange-600 text-white border-orange-700 shadow-sm' : 'bg-emerald-600 text-white border-emerald-700 shadow-sm')
                      : 'bg-slate-50 dark:bg-slate-900/60 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-orange-300'
                      }`}
                  >
                    <span>{getFormattedPeriod(pk)}</span>
                    <span className={`text-[10px] px-2 py-0.5 rounded-full font-extrabold inline-flex items-center gap-1 ${isSel
                      ? 'bg-white/20 text-white'
                      : (isPay && settings?.payrollStatus === 'Approved'
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                        : 'bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300')
                      }`}>
                      {isPay && settings?.payrollStatus === 'Approved' && <Lock size={10} />}
                      {badgeText}
                    </span>
                  </button>
                );
              })}
            </div>
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              {isPayrollPeriod
                ? 'Terhubung langsung ke perhitungan slip gaji periode berjalan.'
                : 'Terisolasi: jurnal & absen bulan berjalan tidak mengubah gaji periode yang belum ditutup buku.'}
            </span>
          </div>

          {isPeriodLocked && (
            <div className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-300 text-xs font-semibold flex items-center gap-2">
              <Lock size={14} className="shrink-0" />
              <span>
                Periode <b>{bulan}</b> sudah berstatus <b>Disetujui (Approved)</b>. Data periode ini dikunci agar nominal gaji tetap stabil; catatan jurnal baru di bulan berjalan otomatis masuk ke tab <b>{getFormattedPeriod(calendarPeriod)}</b>.
              </span>
            </div>
          )}
        </div>
      )}

      {/* TAMBAHAN: Kartu Statistik Ringkasan Absensi (INTERAKTIF) */}
      <div className="grid grid-cols-3 gap-1.5 sm:gap-3.5 md:gap-4">
        <div onClick={() => setActiveFilter('all')} className={`cursor-pointer transition-all duration-300 hover:-translate-y-0.5 bg-white dark:bg-slate-800 p-2 sm:p-3.5 md:p-4 rounded-xl sm:rounded-2xl shadow-sm border ${activeFilter === 'all' ? 'border-blue-500 ring-2 sm:ring-4 ring-blue-500/10' : 'border-slate-200 dark:border-slate-700 hover:border-blue-300'} flex flex-col justify-center relative overflow-hidden group`}>
          <p className="text-[9px] sm:text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-0.5 sm:mb-1 relative z-10 truncate">Total Realisasi</p>
          <div className="flex items-baseline gap-1 sm:gap-1.5 relative z-10">
            <h4 className="text-base sm:text-xl md:text-2xl font-extrabold text-blue-600 dark:text-blue-400">{stats.totalJam}</h4>
            <span className="text-[10px] sm:text-xs font-bold text-blue-500">JPL</span>
          </div>
          <div className="absolute -right-4 -bottom-4 bg-blue-50 dark:bg-blue-900/30 w-16 h-16 sm:w-20 sm:h-20 rounded-full blur-xl group-hover:bg-blue-100 dark:group-hover:bg-blue-900/50 transition-colors"></div>
          {activeFilter === 'all' && <div className="absolute top-2 right-2 sm:top-3 sm:right-3"><CheckCircle size={14} className="text-blue-500" /></div>}
        </div>

        <div onClick={() => setActiveFilter(activeFilter === 'kurang_jam' ? 'all' : 'kurang_jam')} className={`cursor-pointer transition-all duration-300 hover:-translate-y-0.5 bg-white dark:bg-slate-800 p-2 sm:p-3.5 md:p-4 rounded-xl sm:rounded-2xl shadow-sm border ${activeFilter === 'kurang_jam' ? 'border-amber-500 ring-2 sm:ring-4 ring-amber-500/10' : 'border-slate-200 dark:border-slate-700 hover:border-amber-300'} flex flex-col justify-center relative group`}>
          <div className="flex items-start justify-between relative z-10">
            <div>
              <p className="text-[9px] sm:text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-0.5 sm:mb-1 truncate">Kurang Jam</p>
              <div className="flex items-baseline gap-1 sm:gap-1.5">
                <h4 className="text-base sm:text-xl md:text-2xl font-extrabold text-amber-600 dark:text-amber-400">{stats.kurangJam}</h4>
                <span className="text-[10px] sm:text-xs font-bold text-slate-500">Org</span>
              </div>
            </div>
            <div className={`p-1.5 sm:p-2 rounded-full transition-colors ${activeFilter === 'kurang_jam' ? 'bg-amber-500 text-white' : 'bg-amber-50 dark:bg-amber-900/30 text-amber-600 group-hover:bg-amber-100'} ${stats.kurangJam === 0 ? 'opacity-30' : ''}`}><AlertCircle size={15} className="sm:hidden" /><AlertCircle size={18} className="hidden sm:block" /></div>
          </div>
          {activeFilter === 'kurang_jam' && <div className="absolute top-0 right-0 w-7 h-7 sm:w-9 sm:h-9 bg-amber-500/10 rounded-bl-full border-b border-l border-amber-500/20"></div>}
        </div>

        <div onClick={() => setActiveFilter(activeFilter === 'sering_telat' ? 'all' : 'sering_telat')} className={`cursor-pointer transition-all duration-300 hover:-translate-y-0.5 bg-white dark:bg-slate-800 p-2 sm:p-3.5 md:p-4 rounded-xl sm:rounded-2xl shadow-sm border ${activeFilter === 'sering_telat' ? 'border-red-500 ring-2 sm:ring-4 ring-red-500/10' : 'border-slate-200 dark:border-slate-700 hover:border-red-300'} flex flex-col justify-center relative group`}>
          <div className="flex items-start justify-between relative z-10">
            <div>
              <p className="text-[9px] sm:text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-0.5 sm:mb-1 truncate">Disiplin (&gt;10x)</p>
              <div className="flex items-baseline gap-1 sm:gap-1.5">
                <h4 className="text-base sm:text-xl md:text-2xl font-extrabold text-red-600 dark:text-red-400">{stats.seringTelat}</h4>
                <span className="text-[10px] sm:text-xs font-bold text-slate-500">Org</span>
              </div>
            </div>
            <div className={`p-1.5 sm:p-2 rounded-full transition-colors ${activeFilter === 'sering_telat' ? 'bg-red-500 text-white' : 'bg-red-50 dark:bg-red-900/30 text-red-600 group-hover:bg-red-100'} ${stats.seringTelat === 0 ? 'opacity-30' : ''}`}><Clock size={15} className="sm:hidden" /><Clock size={18} className="hidden sm:block" /></div>
          </div>
          {activeFilter === 'sering_telat' && <div className="absolute top-0 right-0 w-7 h-7 sm:w-9 sm:h-9 bg-red-500/10 rounded-bl-full border-b border-l border-red-500/20"></div>}
        </div>
      </div>

      <div className="bg-white dark:bg-slate-800 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden flex flex-col">
        <div className="p-2.5 sm:p-3.5 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2.5 sm:gap-3 shrink-0">
          <div className="relative w-full max-w-md flex flex-wrap items-center gap-2 sm:gap-3">
            <div className="relative flex-1 min-w-[160px]">
              <Search className="absolute left-2.5 top-2 text-slate-400" size={15} />
              <input
                type="text" placeholder="Cari Nama Guru..."
                value={search} onChange={e => setSearch(e.target.value)}
                className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs sm:text-sm focus:ring-2 focus:ring-orange-500 outline-none dark:text-white"
              />
            </div>
            {/* Indikator Filter Aktif */}
            {activeFilter !== 'all' && (
              <span className={`px-2 py-1 rounded-lg text-[10px] sm:text-xs font-bold whitespace-nowrap flex items-center gap-1 ${activeFilter === 'kurang_jam' ? 'bg-amber-100 text-amber-700 border border-amber-200 dark:bg-amber-900/30 dark:border-amber-800 dark:text-amber-400' : 'bg-red-100 text-red-700 border border-red-200 dark:bg-red-900/30 dark:border-red-800 dark:text-red-400'}`}>
                Filter: {activeFilter === 'kurang_jam' ? 'Kurang Jam' : 'Sering Telat'}
                <button onClick={() => setActiveFilter('all')} className="ml-0.5 hover:text-black dark:hover:text-white"><X size={11} /></button>
              </span>
            )}
          </div>

          {/* Action Buttons: 5 Tombol Grid Presisi di Mobile */}
          <div className="grid grid-cols-5 gap-1 w-full xl:w-auto sm:flex sm:flex-wrap justify-end">
            {/* 🪄 FITUR BARU: Tombol Tarik Telat dari Presensi Guru & Staff */}
            <button
              type="button"
              onClick={handleOpenSyncModal}
              disabled={isEditingDisabled}
              className="bg-gradient-to-r from-teal-500 to-emerald-600 hover:from-teal-600 hover:to-emerald-700 text-white px-2 py-1.5 rounded-lg transition-all shadow-sm flex items-center justify-center gap-1 font-bold text-[11px] sm:text-xs cursor-pointer hover:shadow-md disabled:opacity-55 disabled:cursor-not-allowed"
              title={isPeriodLocked ? 'Periode sudah disahkan (Approved) — terkunci' : readOnly ? 'Terkunci (Akses Read-Only Yayasan)' : 'Tarik dan sinkronkan data keterlambatan langsung dari menu Presensi Guru & Staff'}
            >
              {isEditingDisabled ? <Lock size={13} /> : <UserCheck size={14} />}
              <span className="hidden sm:inline">Presensi</span>
              <span className="sm:hidden">Absen</span>
              {totalGuruTelatPresensi > 0 && (
                <span className="ml-0.5 px-1 bg-white/25 text-white text-[9px] rounded-full font-black">
                  {totalGuruTelatPresensi}
                </span>
              )}
            </button>

            {/* TAMBAHAN: Tombol Reset Bulan */}
            <button
              onClick={handleResetBulan}
              disabled={isEditingDisabled}
              className="bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800/50 hover:bg-red-100 dark:hover:bg-red-900/40 px-2 py-1.5 rounded-lg transition-colors shadow-sm flex items-center justify-center gap-1 font-bold text-[11px] sm:text-xs disabled:opacity-55 disabled:cursor-not-allowed"
              title={isPeriodLocked ? 'Periode sudah disahkan (Approved) — terkunci' : readOnly ? 'Terkunci (Akses Read-Only Yayasan)' : 'Reset data absensi periode terpilih'}
            >
              {isEditingDisabled ? <Lock size={13} /> : <Trash2 size={14} />} <span>Reset</span>
            </button>

            {/* TAMBAHAN: Tombol Import Mesin Absen */}
            <input type="file" accept=".csv, .txt, .xls, .xlsx" ref={mesinInputRef} onChange={handleImportMesinAbsen} className="hidden" />
            <button
              onClick={() => !isEditingDisabled && mesinInputRef.current?.click()}
              disabled={isEditingDisabled}
              className="bg-blue-50 dark:bg-blue-900/20 border border-blue-300 dark:border-blue-600 px-2 py-1.5 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-900/40 transition-colors shadow-sm flex items-center justify-center gap-1 font-bold text-blue-700 dark:text-blue-400 text-[11px] sm:text-xs disabled:opacity-55 disabled:cursor-not-allowed"
              title={isPeriodLocked ? 'Periode sudah disahkan (Approved) — terkunci' : readOnly ? 'Terkunci (Akses Read-Only Yayasan)' : 'Impor file mesin absensi'}
            >
              {isEditingDisabled ? <Lock size={13} /> : <Fingerprint size={14} />} <span>Mesin</span>
            </button>

            <input type="file" accept=".csv, .xlsx, .xls" ref={fileInputRef} onChange={handleImportExcel} className="hidden" />
            <button
              onClick={() => !isEditingDisabled && fileInputRef.current?.click()}
              disabled={isEditingDisabled}
              className="bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 px-2 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-600 transition-colors shadow-sm flex items-center justify-center gap-1 font-bold text-slate-700 dark:text-slate-300 text-[11px] sm:text-xs disabled:opacity-55 disabled:cursor-not-allowed"
              title={isPeriodLocked ? 'Periode sudah disahkan (Approved) — terkunci' : readOnly ? 'Terkunci (Akses Read-Only Yayasan)' : 'Impor Excel/CSV'}
            >
              {isEditingDisabled ? <Lock size={13} /> : <Upload size={14} />} <span>Impor</span>
            </button>
            <button
              onClick={handleExportExcel}
              disabled={readOnly}
              className="bg-emerald-600 hover:bg-emerald-700 text-white px-2 py-1.5 rounded-lg transition-colors shadow-sm flex items-center justify-center gap-1 font-bold text-[11px] sm:text-xs disabled:opacity-55 disabled:cursor-not-allowed"
              title={readOnly ? 'Terkunci (Ekspor dinonaktifkan untuk Read-Only Yayasan)' : 'Ekspor Excel (.xlsx)'}
            >
              {readOnly ? <Lock size={13} /> : <Download size={14} />} <span>Ekspor</span>
            </button>
          </div>
        </div>

        {/* FITUR BARU: Tampilan Kartu Mobile Rekap Absensi (< md) */}
        <div className="md:hidden space-y-2.5 p-2.5 sm:p-4 no-print">
          {filtered.map((t, idx) => {
            const periodData = getTeacherPeriodData(t, selectedPeriod, settings);
            const wajib = periodData.jamMengajar?.wajib !== undefined && periodData.jamMengajar?.wajib !== '' ? Number(periodData.jamMengajar.wajib) : (t.status === 'Tetap' ? 60 : 0);
            const real = periodData.jamMengajar?.realisasi || 0;
            const jsjm = periodData.jamMengajar?.jsjm || 0;
            const jamPlus = periodData.jamMengajar?.jamPlus || 0;
            const tInsidentalJam = (periodData.kegiatanInsidental || []).reduce((sum, item) => sum + (Number(item.jam) || 0), 0);
            const selisih = (real + jsjm) - wajib + jamPlus + tInsidentalJam;
            const telat = periodData.disiplin?.telat || 0;
            const tepatWaktu = Math.max(0, real - telat);

            const isUnderperforming = selisih < 0;
            const isLateOften = telat >= 3;

            return (
              <div key={t.id} className="bg-white dark:bg-slate-800 p-3 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm flex flex-col gap-2.5">
                <div className="flex justify-between items-start">
                  <div>
                    <h4 className="font-bold text-sm text-slate-800 dark:text-white flex items-center gap-1.5">
                      <span className="text-[11px] font-mono font-bold text-slate-400 dark:text-slate-500">#{idx + 1}</span>
                      {isLateOften && <Clock size={14} className="text-red-500 shrink-0" title="Sering Telat" />}
                      {isUnderperforming && !isLateOften && <AlertCircle size={14} className="text-amber-500 shrink-0" title="Kurang Jam" />}
                      <span>{t.name}</span>
                    </h4>
                    <div className="text-xs text-slate-500 mt-0.5">{t.nipy} • {t.position || t.status}</div>
                  </div>
                  <button
                    onClick={() => handleOpenEdit(t)}
                    disabled={isEditingDisabled}
                    className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-600 dark:bg-blue-900/30 dark:hover:bg-blue-900/50 dark:text-blue-400 rounded-lg text-xs font-bold transition-colors flex items-center gap-1 shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                    title={isPeriodLocked ? 'Periode sudah disahkan (Approved) — terkunci' : readOnly ? 'Terkunci (Akses Read-Only Yayasan)' : 'Edit Jam'}
                  >
                    {isEditingDisabled ? <Lock size={13} /> : <Edit size={14} />} Edit Jam
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5 text-[11px] bg-slate-50 dark:bg-slate-900/50 p-2 rounded-lg border border-slate-100 dark:border-slate-700/50">
                  <div><span className="text-slate-400">Total Realisasi:</span> <span className="font-black text-blue-600 dark:text-blue-400 block text-sm">{real} JPL</span></div>
                  <div><span className="text-slate-400">Tepat Waktu:</span> <span className="font-black text-emerald-600 dark:text-emerald-400 block text-sm">{tepatWaktu} JPL</span></div>
                  <div><span className="text-slate-400">Jam Wajib Target:</span> <span className="font-bold block dark:text-slate-200">{wajib} JPL</span></div>
                  <div><span className="text-slate-400">Jam Plus & Insidental:</span> <span className="font-bold text-emerald-600 block">+{jamPlus + tInsidentalJam} JPL</span></div>
                  <div>
                    <span className="text-slate-400">Jumlah Telat:</span>
                    <span className={`font-bold block ${isLateOften ? 'text-red-600' : 'text-slate-700 dark:text-slate-300'}`}>{telat} Kali</span>
                    {(() => {
                      const pInfo = teacherPresensiMap[t.id];
                      const pLate = pInfo ? (syncMethod === 'hari' ? pInfo.uniqueDaysLate : pInfo.totalSessionsLate) : 0;
                      if (pLate > 0 && pLate !== telat) {
                        return (
                          <button
                            type="button"
                            disabled={isEditingDisabled}
                            onClick={() => handleInlineTelatChange(t.id, pLate)}
                            className="mt-1 text-[10px] font-bold text-amber-800 dark:text-amber-300 bg-amber-100 hover:bg-amber-200 dark:bg-amber-900/40 px-2 py-0.5 rounded flex items-center gap-1 cursor-pointer shadow-xs disabled:opacity-55 disabled:cursor-not-allowed"
                            title={isEditingDisabled ? 'Terkunci pada periode ini' : 'Terapkan jumlah terlambat dari Presensi'}
                          >
                            ⚡ Tarik Presensi ({pLate}x)
                          </button>
                        );
                      }
                      return null;
                    })()}
                  </div>
                  <div><span className="text-slate-400">Selisih Target:</span> <span className={`font-bold block ${selisih < 0 ? 'text-amber-600' : 'text-emerald-600'}`}>{selisih > 0 ? `+${selisih}` : selisih} JPL</span></div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="hidden md:block overflow-auto max-h-[calc(100vh-270px)] min-h-[380px] print-area print:max-h-none print:overflow-visible relative p-2 pb-3 scrollbar-thin">
          <table className="w-full text-left text-xs whitespace-nowrap min-w-max border-collapse border border-slate-300 dark:border-slate-600">
            <thead className="bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 sticky top-0 z-20 shadow-sm">
              <tr>
                <th className="px-2 py-2 font-bold border border-slate-300 dark:border-slate-600 text-center w-10 md:sticky md:left-0 bg-slate-200 dark:bg-slate-800 z-30 text-[11px]">
                  No
                </th>
                <th className="px-2.5 py-2 font-bold border border-slate-300 dark:border-slate-600 md:sticky md:left-10 bg-slate-200 dark:bg-slate-800 z-30 shadow-[1px_0_0_rgba(0,0,0,0.08)] text-[11px] min-w-[165px]">
                  Nama Guru
                </th>
                {/* Render Header Tanggal 1-31 */}
                {Array.from({ length: 31 }, (_, i) => (
                  <th key={i} className="px-1 py-1.5 font-bold border border-slate-300 dark:border-slate-600 text-center text-[10px] min-w-[26px] bg-slate-100 dark:bg-slate-700/80">
                    {i + 1}
                  </th>
                ))}
                <th className="px-1.5 py-1.5 font-bold border border-slate-300 dark:border-slate-600 text-center text-[11px] bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-400" title="Tambahan Jam Mengajar">Jam +</th>
                <th className="px-1.5 py-1.5 font-bold border border-slate-300 dark:border-slate-600 text-center text-[11px] bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-400" title="Kegiatan Insidental Terjadwal">Insidental</th>
                <th className="px-2 py-2 font-bold border border-slate-300 dark:border-slate-600 text-center text-[11px] bg-slate-200 dark:bg-slate-800 text-blue-700 dark:text-blue-400">Total</th>
                <th className="px-2 py-2 font-bold border border-slate-300 dark:border-slate-600 text-center text-[11px] bg-slate-200 dark:bg-slate-800">Wajib</th>
                <th className="px-2 py-2 font-bold border border-slate-300 dark:border-slate-600 text-center text-[11px] bg-slate-200 dark:bg-slate-800 text-purple-700 dark:text-purple-500" title="Jabatan Setara Jam Mengajar">JSJM</th>
                <th className="px-2 py-2 font-bold border border-slate-300 dark:border-slate-600 text-center text-[11px] bg-slate-200 dark:bg-slate-800">Selisih</th>
                <th className="px-2 py-2 font-bold border border-slate-300 dark:border-slate-600 text-center text-[11px] bg-slate-200 dark:bg-slate-800 text-red-600 dark:text-red-400">Telat</th>
                <th className="px-2 py-2 font-bold border border-slate-300 dark:border-slate-600 text-center text-[11px] bg-slate-200 dark:bg-slate-800 text-emerald-700 dark:text-emerald-400">Tepat Waktu</th>
                <th className="px-2 py-2 font-bold border border-slate-300 dark:border-slate-600 text-center text-[11px] md:sticky md:right-0 bg-slate-200 dark:bg-slate-800 z-30 shadow-[-1px_0_0_rgba(0,0,0,0.08)] no-print">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
              {filtered.map((t, idx) => {
                const periodData = getTeacherPeriodData(t, selectedPeriod, settings);
                const wajib = periodData.jamMengajar?.wajib !== undefined && periodData.jamMengajar?.wajib !== '' ? Number(periodData.jamMengajar.wajib) : (t.status === 'Tetap' ? 60 : 0);
                const real = periodData.jamMengajar?.realisasi || 0;
                const jsjm = periodData.jamMengajar?.jsjm || 0;
                const jamPlus = periodData.jamMengajar?.jamPlus || 0;

                // 🪄 TAMBALAN: Mengambil total jam insidental untuk dikalkulasikan
                const tInsidentalJam = (periodData.kegiatanInsidental || []).reduce((sum, item) => sum + (Number(item.jam) || 0), 0);

                const selisih = (real + jsjm) - wajib + jamPlus + tInsidentalJam;
                const telat = periodData.disiplin?.telat || 0;
                const tepatWaktu = Math.max(0, real - telat); // Total jam dikurangi telat

                // Ambil data array 31 hari dari periode terpilih, atau simulasi jika belum ada
                const dailyData = periodData.jamMengajar?.harian || getDailyHours(real, t.id);

                // TAMBAHAN: Logika Penanda Visual (Row Highlight)
                const isUnderperforming = selisih < 0;
                const isLateOften = telat >= 3;

                let rowBgClass = "bg-white dark:bg-slate-800 hover:bg-blue-50/50 dark:hover:bg-slate-700/60";
                let stickyBgClass = "bg-white dark:bg-slate-800 group-hover:bg-blue-50/50 dark:group-hover:bg-slate-700/60";

                if (isLateOften) {
                  rowBgClass = "bg-red-50/40 dark:bg-red-900/10 hover:bg-red-100/50 dark:hover:bg-red-900/20";
                  stickyBgClass = "bg-red-50 dark:bg-red-900/20 group-hover:bg-red-100/50 dark:group-hover:bg-red-900/30";
                } else if (isUnderperforming) {
                  rowBgClass = "bg-amber-50/40 dark:bg-amber-900/10 hover:bg-amber-100/50 dark:hover:bg-amber-900/20";
                  stickyBgClass = "bg-amber-50 dark:bg-amber-900/20 group-hover:bg-amber-100/50 dark:group-hover:bg-amber-900/30";
                }

                return (
                  <tr key={t.id} className={`${rowBgClass} transition-colors group`}>
                    <td className={`px-2 py-1.5 text-center font-bold text-slate-500 dark:text-slate-400 text-[11px] w-10 md:sticky md:left-0 z-10 border border-slate-300 dark:border-slate-600 ${stickyBgClass}`}>
                      {idx + 1}
                    </td>
                    <td className={`px-2.5 py-1.5 md:sticky md:left-10 z-10 border border-slate-300 dark:border-slate-600 shadow-[1px_0_0_rgba(0,0,0,0.05)] ${stickyBgClass}`}>
                      <div className="font-bold text-xs text-slate-800 dark:text-slate-200 whitespace-nowrap flex items-center gap-1.5">
                        {isLateOften && <Clock size={11} className="text-red-500 flex-shrink-0" title="Sering Telat" />}
                        {isUnderperforming && !isLateOften && <AlertCircle size={11} className="text-amber-500 flex-shrink-0" title="Kurang Jam" />}
                        {t.name}
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5">{t.nipy}</div>
                    </td>

                    {/* Render Kolom Harian 1-31 */}
                    {dailyData.map((jam, i) => (
                      <td key={i} className={`px-0.5 py-1 text-center font-bold border border-slate-300 dark:border-slate-600 text-[10px] ${jam === 'S' ? 'text-amber-600 bg-amber-50/50 dark:bg-amber-900/20' : jam === 'I' ? 'text-blue-600 bg-blue-50/50 dark:bg-blue-900/20' : jam === 'A' ? 'text-red-600 bg-red-50/50 dark:bg-red-900/20' : 'text-slate-700 dark:text-slate-300'}`}>
                        {jam}
                      </td>
                    ))}

                    <td className="p-1 text-center border border-slate-300 dark:border-slate-600 bg-emerald-50/30 dark:bg-emerald-900/10 align-middle">
                      <input
                        type="number"
                        min="0"
                        disabled={isEditingDisabled}
                        readOnly={isEditingDisabled}
                        value={periodData.jamMengajar?.jamPlus !== undefined ? periodData.jamMengajar?.jamPlus : ''}
                        onChange={(e) => handleInlineJamPlusChange(t.id, e.target.value)}
                        className="w-11 px-1 py-1 text-xs text-center border border-emerald-300 dark:border-emerald-600 rounded-md bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-400 font-bold focus:ring-2 focus:ring-emerald-500 outline-none m-auto block shadow-2xs transition-all disabled:opacity-75 disabled:cursor-not-allowed"
                        title={isEditingDisabled ? 'Terkunci pada periode ini' : 'Tambahan Jam Mengajar'}
                        placeholder="0"
                      />
                    </td>

                    <td className="px-2 py-1.5 text-center font-bold text-xs sm:text-[13px] border border-slate-300 dark:border-slate-600 text-blue-700 dark:text-blue-400 bg-blue-50/30 dark:bg-blue-900/10" title="Total Jam dari Kegiatan Insidental">
                      {tInsidentalJam}
                    </td>

                    <td className="px-2 py-1.5 text-center font-black text-xs sm:text-[13px] border border-slate-300 dark:border-slate-600 text-blue-700 dark:text-blue-400 bg-blue-50/50 dark:bg-blue-900/20">
                      {real}
                    </td>
                    <td className="p-1 text-center border border-slate-300 dark:border-slate-600 bg-white/50 dark:bg-slate-800/50 align-middle">
                      <input
                        type="number"
                        min="0"
                        disabled={isEditingDisabled}
                        readOnly={isEditingDisabled}
                        value={periodData.jamMengajar?.wajib !== undefined ? periodData.jamMengajar?.wajib : (t.status === 'Tetap' ? 60 : 0)}
                        onChange={(e) => handleInlineWajibChange(t.id, e.target.value)}
                        className="w-12 px-1 py-1 text-xs text-center border border-slate-300 dark:border-slate-600 rounded-md bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold focus:ring-2 focus:ring-blue-500 outline-none m-auto block shadow-2xs transition-all disabled:opacity-75 disabled:cursor-not-allowed"
                        title={isEditingDisabled ? 'Terkunci pada periode ini' : 'Edit jumlah target wajib secara langsung'}
                        placeholder="0"
                      />
                    </td>
                    <td className="p-1 text-center border border-slate-300 dark:border-slate-600 bg-purple-50/30 dark:bg-purple-900/10 align-middle">
                      <input
                        type="number"
                        min="0"
                        disabled={isEditingDisabled}
                        readOnly={isEditingDisabled}
                        value={periodData.jamMengajar?.jsjm !== undefined ? periodData.jamMengajar?.jsjm : ''}
                        onChange={(e) => handleInlineJsjmChange(t.id, e.target.value)}
                        className="w-12 px-1 py-1 text-xs text-center border border-slate-300 dark:border-slate-600 rounded-md bg-white dark:bg-slate-800 text-purple-700 dark:text-purple-400 font-bold focus:ring-2 focus:ring-purple-500 outline-none m-auto block shadow-2xs transition-all disabled:opacity-75 disabled:cursor-not-allowed"
                        title={isEditingDisabled ? 'Terkunci pada periode ini' : 'Jabatan Setara Jam Mengajar'}
                        placeholder="0"
                      />
                    </td>
                    <td className={`px-2 py-1.5 text-center font-bold text-xs sm:text-[13px] border border-slate-300 dark:border-slate-600 ${selisih < 0 ? 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/10' : 'text-emerald-600 dark:text-emerald-400'}`}>
                      {selisih > 0 ? `+${selisih}` : selisih}
                    </td>
                    <td className={`p-1 text-center border border-slate-300 dark:border-slate-600 align-middle ${isLateOften ? 'bg-red-100/50 dark:bg-red-900/30' : 'bg-red-50/30 dark:bg-red-900/10'}`}>
                      <div className="flex flex-col items-center justify-center gap-0.5 py-0.5">
                        <input
                          type="number"
                          min="0"
                          disabled={isEditingDisabled}
                          readOnly={isEditingDisabled}
                          value={periodData.disiplin?.telat !== undefined ? periodData.disiplin?.telat : 0}
                          onChange={(e) => handleInlineTelatChange(t.id, e.target.value)}
                          className={`w-12 px-1 py-1 text-xs text-center border rounded-md bg-white dark:bg-slate-800 font-bold focus:ring-2 focus:ring-red-500 outline-none m-auto block shadow-2xs transition-all disabled:opacity-75 disabled:cursor-not-allowed ${isLateOften ? 'border-red-500 text-red-600 dark:text-red-400' : 'border-red-300 dark:border-red-700 text-red-600 dark:text-red-400'}`}
                          title={isEditingDisabled ? 'Terkunci pada periode ini' : 'Edit manual jumlah keterlambatan (dapat diubah bebas oleh Admin)'}
                          placeholder="0"
                        />
                        {(() => {
                          const pInfo = teacherPresensiMap[t.id];
                          const pLate = pInfo ? (syncMethod === 'hari' ? pInfo.uniqueDaysLate : pInfo.totalSessionsLate) : 0;
                          const curLate = Number(periodData.disiplin?.telat) || 0;

                          if (pLate > 0) {
                            if (pLate !== curLate) {
                              return (
                                <button
                                  type="button"
                                  disabled={isEditingDisabled}
                                  onClick={() => handleInlineTelatChange(t.id, pLate)}
                                  className="text-[9px] text-amber-800 dark:text-amber-300 bg-amber-100 hover:bg-amber-200 dark:bg-amber-900/40 dark:hover:bg-amber-900/60 px-1.5 py-0.5 rounded font-bold transition-colors cursor-pointer flex items-center gap-0.5 shadow-2xs whitespace-nowrap disabled:opacity-55 disabled:cursor-not-allowed"
                                  title={isEditingDisabled ? 'Terkunci pada periode ini' : `Presensi Guru mencatat ${pLate}x keterlambatan. Klik untuk langsung menerapkan nilai ini.`}
                                >
                                  ⚡ {pLate}x
                                </button>
                              );
                            } else {
                              return (
                                <span className="text-[9px] text-emerald-600 dark:text-emerald-400 font-bold whitespace-nowrap" title="Nilai sudah sinkron dengan Presensi Guru">
                                  ✓ ({pLate}x)
                                </span>
                              );
                            }
                          } else if (curLate > 0) {
                            return (
                              <span className="text-[9px] text-slate-400 italic" title="Diinput manual oleh Admin (Catatan Presensi: 0)">
                                Manual
                              </span>
                            );
                          }
                          return null;
                        })()}
                      </div>
                    </td>
                    <td className="px-2 py-1.5 text-center font-extrabold text-emerald-700 dark:text-emerald-400 border border-slate-300 dark:border-slate-600 bg-emerald-50/50 dark:bg-emerald-900/20 text-xs sm:text-sm">
                      {tepatWaktu}
                    </td>
                    <td className={`px-1.5 py-1.5 text-center border border-slate-300 dark:border-slate-600 md:sticky md:right-0 z-10 shadow-[-1px_0_0_rgba(0,0,0,0.05)] no-print ${stickyBgClass}`}>
                      <button
                        onClick={() => handleOpenEdit(t)}
                        disabled={isEditingDisabled}
                        className="p-1.5 bg-white hover:bg-blue-50 text-blue-600 dark:bg-slate-800 dark:hover:bg-blue-900/30 dark:text-blue-400 rounded-md transition-colors shadow-2xs border border-slate-300 dark:border-slate-600 flex items-center justify-center mx-auto disabled:opacity-45 disabled:cursor-not-allowed"
                        title={isPeriodLocked ? 'Periode sudah disahkan (Approved) — terkunci' : readOnly ? 'Terkunci (Akses Read-Only Yayasan)' : 'Edit Manual Jam & Telat'}
                      >
                        {isEditingDisabled ? <Lock size={14} /> : <Edit size={14} />}
                      </button>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr><td colSpan="39" className="p-8 text-center text-slate-500 border border-slate-300 dark:border-slate-600">Tidak ada data pegawai ditemukan.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// 🪄 FITUR BARU: VIEW JADWAL MENGAJAR & KEGIATAN MASSAL 🪄
export { RekapAbsensiView };
