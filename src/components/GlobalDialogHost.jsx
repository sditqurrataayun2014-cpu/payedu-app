import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  AlertTriangle, Award, Calendar, CheckCircle2, Clock, Cloud,
  HelpCircle, Home, Info, MapPin, QrCode, ShieldAlert, Smartphone,
  Sparkles, Trash2, X, XCircle
} from 'lucide-react';
import { registerDialogListener } from '../utils/dialogService';
import { registerBackModal } from '../services/navigationService';

const formatDurationText = (startHHMM, endHHMM) => {
  if (!startHHMM || !endHHMM) return '';
  const [sh, sm] = String(startHHMM).slice(0, 5).split(':').map(Number);
  const [eh, em] = String(endHHMM).slice(0, 5).split(':').map(Number);
  if ([sh, sm, eh, em].some(Number.isNaN)) return '';
  const diff = (eh * 60 + em) - (sh * 60 + sm);
  if (diff <= 0) return '';
  const h = Math.floor(diff / 60);
  const m = diff % 60;
  if (h === 0) return `${m} menit`;
  if (m === 0) return `${h} jam`;
  return `${h} jam ${m} menit`;
};

const VARIANT_STYLES = {
  danger: {
    bar: 'from-rose-500 via-red-500 to-rose-600',
    iconBg: 'from-rose-500 to-red-600 shadow-rose-500/30',
    tagColor: 'text-rose-600 dark:text-rose-400',
    tagLabel: 'TINDAKAN PERMANEN',
    btnBg: 'from-rose-600 via-red-600 to-rose-700 hover:from-rose-700 hover:to-red-700 shadow-rose-600/30',
    Icon: Trash2,
  },
  error: {
    bar: 'from-rose-500 via-red-500 to-rose-600',
    iconBg: 'from-rose-500 to-red-600 shadow-rose-500/30',
    tagColor: 'text-rose-600 dark:text-rose-400',
    tagLabel: 'PEMBERITAHUAN PENTING',
    btnBg: 'from-rose-600 via-red-600 to-rose-700 hover:from-rose-700 hover:to-red-700 shadow-rose-600/30',
    Icon: XCircle,
  },
  warning: {
    bar: 'from-amber-400 via-orange-500 to-amber-500',
    iconBg: 'from-amber-400 to-orange-500 shadow-amber-500/30',
    tagColor: 'text-amber-600 dark:text-amber-400',
    tagLabel: 'PERHATIAN SISTEM',
    btnBg: 'from-amber-500 via-orange-500 to-amber-600 hover:from-amber-600 hover:to-orange-600 shadow-amber-500/30',
    Icon: AlertTriangle,
  },
  success: {
    bar: 'from-emerald-400 via-teal-500 to-emerald-600',
    iconBg: 'from-emerald-500 to-teal-600 shadow-emerald-500/30',
    tagColor: 'text-emerald-600 dark:text-emerald-400',
    tagLabel: 'KONFIRMASI BERHASIL',
    btnBg: 'from-emerald-600 via-teal-600 to-emerald-700 hover:from-emerald-700 hover:to-teal-700 shadow-emerald-600/30',
    Icon: CheckCircle2,
  },
  primary: {
    bar: 'from-blue-500 via-indigo-500 to-blue-600',
    iconBg: 'from-blue-500 to-indigo-600 shadow-blue-500/30',
    tagColor: 'text-blue-600 dark:text-blue-400',
    tagLabel: 'KONFIRMASI SISTEM',
    btnBg: 'from-blue-600 via-indigo-600 to-blue-700 hover:from-blue-700 hover:to-indigo-700 shadow-blue-600/30',
    Icon: HelpCircle,
  },
  info: {
    bar: 'from-sky-500 via-blue-500 to-indigo-600',
    iconBg: 'from-sky-500 to-blue-600 shadow-sky-500/30',
    tagColor: 'text-sky-600 dark:text-sky-400',
    tagLabel: 'INFORMASI SISTEM',
    btnBg: 'from-blue-600 via-indigo-600 to-blue-700 hover:from-blue-700 hover:to-indigo-700 shadow-blue-600/30',
    Icon: Info,
  },
};

export default function GlobalDialogHost({ appName }) {
  const [queue, setQueue] = useState([]);
  const primaryBtnRef = useRef(null);

  useEffect(() => {
    return registerDialogListener((dialogItem) => {
      setQueue((prev) => [...prev, dialogItem]);
    });
  }, []);

  const current = queue[0] || null;

  const closeCurrent = useCallback((result) => {
    setQueue((prev) => {
      if (prev.length === 0) return prev;
      const [active, ...rest] = prev;
      if (typeof active.resolve === 'function') {
        active.resolve(active.kind === 'confirm' ? Boolean(result) : undefined);
      }
      return rest;
    });
  }, []);

  // Android hardware back button & Escape key
  useEffect(() => {
    if (!current) return;
    const unregisterBack = registerBackModal(() => closeCurrent(false));
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeCurrent(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    // Fokus halus ke tombol utama agar aksesibilitas keyboard nyaman
    const t = setTimeout(() => {
      primaryBtnRef.current?.focus();
    }, 60);

    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', onKeyDown);
      unregisterBack();
    };
  }, [current, closeCurrent]);

  if (!current) return null;

  if (current.kind === 'attendance' && current.attendance) {
    const att = current.attendance;
    const isPulang = att.mode === 'pulang';
    const isLate = !isPulang && (att.status === 'Terlambat' || att.terlambatMenit > 0);
    const durasiLabel = isPulang ? formatDurationText(att.jamMasukLabel, att.timeLabel) : '';

    const theme = isPulang
      ? {
          gradient: 'from-indigo-600 via-violet-600 to-purple-700',
          btnBg: 'from-indigo-600 via-violet-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 shadow-indigo-600/30',
          badgeBg: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200 border-indigo-200 dark:border-indigo-800',
          headline: 'Alhamdulillah, Tugas Hari Ini Tuntas!',
          subTag: 'PRESENSI PULANG TERCATAT',
          statusText: durasiLabel ? `Durasi Hadir ${durasiLabel}` : 'Selesai Bekerja',
          quote: 'Terima kasih atas dedikasi dan keikhlasan hari ini. Hati-hati di jalan, semoga lelah menjadi berkah.',
          cta: 'Alhamdulillah, Selamat Istirahat!',
          MainIcon: Home,
        }
      : isLate
        ? {
            gradient: 'from-amber-500 via-orange-500 to-amber-600',
            btnBg: 'from-amber-500 via-orange-500 to-amber-600 hover:from-amber-600 hover:to-orange-600 shadow-amber-500/30',
            badgeBg: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200 border-amber-200 dark:border-amber-800',
            headline: 'Absen Masuk Berhasil Tercatat',
            subTag: 'PRESENSI MASUK TERCATAT',
            statusText: `Terlambat +${att.terlambatMenit} menit`,
            quote: 'Bismillah, tetap jaga semangat mengajar dan berikan yang terbaik untuk ananda hari ini!',
            cta: 'Siap, Lanjut Mengajar!',
            MainIcon: Clock,
          }
        : {
            gradient: 'from-emerald-500 via-teal-500 to-emerald-600',
            btnBg: 'from-emerald-600 via-teal-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 shadow-emerald-600/30',
            badgeBg: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800',
            headline: 'Alhamdulillah, Hadir Tepat Waktu!',
            subTag: 'PRESENSI MASUK TERCATAT',
            statusText: 'Tepat Waktu • Disiplin Luar Biasa',
            quote: 'Bismillah, semoga setiap langkah dan ilmu yang diajarkan hari ini penuh keberkahan.',
            cta: 'Mantap, Semangat Mengajar!',
            MainIcon: Award,
          };

    const HeroIcon = theme.MainIcon;

    return (
      <div
        className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md animate-in fade-in duration-200"
        role="dialog"
        aria-modal="true"
        aria-labelledby="attendance-success-title"
        onClick={(e) => {
          if (e.target === e.currentTarget) closeCurrent(true);
        }}
      >
        <div className="relative w-full max-w-md bg-white dark:bg-slate-900 rounded-[2rem] shadow-[0_25px_70px_-15px_rgba(0,0,0,0.55)] border border-slate-200/80 dark:border-slate-700/80 overflow-hidden animate-in zoom-in-95 duration-200">
          {/* Header Banner Gradien + Dekorasi Glow */}
          <div className={`relative bg-gradient-to-br ${theme.gradient} px-5 pt-6 pb-7 text-white text-center overflow-hidden`}>
            <div className="absolute -top-10 -right-10 w-36 h-36 rounded-full bg-white/10 pointer-events-none" />
            <div className="absolute -bottom-12 -left-8 w-32 h-32 rounded-full bg-white/10 pointer-events-none" />

            <button
              type="button"
              onClick={() => closeCurrent(true)}
              aria-label="Tutup notifikasi presensi"
              className="absolute top-3.5 right-3.5 p-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer"
            >
              <X size={16} />
            </button>

            <div className="relative inline-flex items-center justify-center mb-3">
              <span className="absolute inset-0 rounded-2xl bg-white/30 animate-ping opacity-50" />
              <div className="relative w-16 h-16 rounded-2xl bg-white/20 backdrop-blur-md border border-white/35 shadow-xl flex items-center justify-center">
                <HeroIcon size={32} strokeWidth={2.4} className="text-white drop-shadow-sm" />
              </div>
              <span className="absolute -bottom-1.5 -right-1.5 w-6 h-6 rounded-full bg-white text-emerald-600 shadow-md flex items-center justify-center">
                <CheckCircle2 size={16} strokeWidth={2.8} />
              </span>
            </div>

            <div className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/15 backdrop-blur-xs text-[10px] font-black uppercase tracking-widest mb-1.5">
              <Sparkles size={11} />
              <span>{theme.subTag}</span>
            </div>
            <h3
              id="attendance-success-title"
              className="text-lg sm:text-xl font-black tracking-tight leading-snug drop-shadow-xs"
            >
              {theme.headline}
            </h3>
            <p className="text-xs sm:text-sm font-bold text-white/90 mt-1 truncate px-4">
              {att.teacherName}
            </p>
          </div>

          {/* Kartu Struk Presensi Digital */}
          <div className="p-5 sm:p-6 space-y-3.5">
            <div className="bg-slate-50 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-dashed border-slate-300 dark:border-slate-600">
                <div>
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">
                    {isPulang ? 'Jam Pulang Tercatat' : 'Jam Masuk Tercatat'}
                  </span>
                  <div className="text-2xl sm:text-3xl font-black text-slate-900 dark:text-white tracking-tight font-mono mt-0.5">
                    {att.timeLabel} <span className="text-xs font-extrabold text-slate-400">WIB</span>
                  </div>
                  {isPulang && att.jamMasukLabel && (
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5 block">
                      Masuk pukul {att.jamMasukLabel} WIB
                    </span>
                  )}
                </div>
                <span className={`px-3 py-1.5 rounded-xl text-[11px] font-black border text-right ${theme.badgeBg}`}>
                  {theme.statusText}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <Clock size={14} className="text-slate-400 shrink-0" />
                  <div className="min-w-0">
                    <span className="text-[10px] text-slate-400 block leading-none">Sesi</span>
                    <span className="font-bold text-slate-700 dark:text-slate-200 truncate block mt-0.5">
                      {att.sesiNama}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 min-w-0">
                  <Calendar size={14} className="text-slate-400 shrink-0" />
                  <div className="min-w-0">
                    <span className="text-[10px] text-slate-400 block leading-none">Tanggal</span>
                    <span className="font-bold text-slate-700 dark:text-slate-200 truncate block mt-0.5">
                      {att.dateLabel || 'Hari Ini'}
                    </span>
                  </div>
                </div>
              </div>

              {(att.lokasiNama || att.qrValid) && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {att.lokasiNama && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-50 dark:bg-teal-900/30 text-teal-700 dark:text-teal-300 border border-teal-200/80 dark:border-teal-800/50 text-[10px] font-bold">
                      <MapPin size={11} />
                      <span>
                        {att.lokasiNama}{att.jarakMeter != null ? ` (±${att.jarakMeter}m)` : ''}
                      </span>
                    </span>
                  )}
                  {att.qrValid && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-800/50 text-[10px] font-bold">
                      <QrCode size={11} />
                      <span>QR Tervalidasi</span>
                    </span>
                  )}
                </div>
              )}

              <div className={`flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-xl text-[11px] font-bold ${
                att.cloudSaved
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/40'
                  : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/40'
              }`}>
                {att.cloudSaved ? <Cloud size={13} /> : <Smartphone size={13} />}
                <span>
                  {att.cloudSaved
                    ? 'Tersimpan permanen di Cloud Server'
                    : 'Tersimpan aman di HP (sinkron otomatis ke Cloud)'}
                </span>
              </div>
            </div>

            <p className="text-[11.5px] sm:text-xs text-center text-slate-500 dark:text-slate-400 italic leading-relaxed px-2">
              "{theme.quote}"
            </p>

            <button
              ref={primaryBtnRef}
              type="button"
              onClick={() => closeCurrent(true)}
              className={`w-full py-3 rounded-2xl font-black text-xs sm:text-sm text-white bg-gradient-to-r ${theme.btnBg} shadow-lg active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2`}
            >
              <CheckCircle2 size={16} strokeWidth={2.5} />
              <span>{theme.cta}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isConfirm = current.kind === 'confirm';
  const style = VARIANT_STYLES[current.variant] || (isConfirm ? VARIANT_STYLES.primary : VARIANT_STYLES.info);
  const IconComp = style.Icon;
  const isDangerConfirm = isConfirm && current.variant === 'danger';

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-sm animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-labelledby="global-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          closeCurrent(false);
        }
      }}
    >
      <div className="relative w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl shadow-[0_25px_70px_-15px_rgba(0,0,0,0.5)] border border-slate-200/80 dark:border-slate-700/80 overflow-hidden animate-in zoom-in-95 duration-200">
        {/* Garis Aksen Atas */}
        <div className={`h-1.5 w-full bg-gradient-to-r ${style.bar}`} />

        {/* Konten Utama */}
        <div className="p-5 sm:p-6">
          <div className="flex items-start gap-3.5">
            <div className={`w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-gradient-to-br ${style.iconBg} shadow-lg flex items-center justify-center shrink-0 text-white`}>
              <IconComp size={22} strokeWidth={2.4} />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className={`text-[10px] font-black uppercase tracking-widest ${style.tagColor}`}>
                  {style.tagLabel}
                </span>
                {appName && (
                  <span className="text-[10px] font-semibold text-slate-400 dark:text-slate-500 truncate">
                    • {appName}
                  </span>
                )}
              </div>
              <h3
                id="global-dialog-title"
                className="text-base sm:text-lg font-black text-slate-900 dark:text-white tracking-tight leading-snug mt-0.5"
              >
                {current.title}
              </h3>
            </div>

            <button
              type="button"
              onClick={() => closeCurrent(false)}
              aria-label="Tutup dialog"
              className="p-1.5 -mt-1 -mr-1 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            >
              <X size={18} />
            </button>
          </div>

          {/* Kotak Pesan */}
          <div className="mt-4 bg-slate-50/90 dark:bg-slate-800/70 border border-slate-200/75 dark:border-slate-700/75 rounded-2xl p-3.5 sm:p-4 max-h-[45vh] overflow-y-auto custom-scrollbar">
            <p className="text-xs sm:text-[13.5px] text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line font-medium">
              {current.message}
            </p>
          </div>

          {isDangerConfirm && (
            <div className="mt-3 px-3 py-2 rounded-xl bg-rose-50/80 dark:bg-rose-950/30 border border-rose-200/70 dark:border-rose-800/50 flex items-center gap-2 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
              <ShieldAlert size={14} className="shrink-0" />
              <span>Tindakan ini bersifat permanen. Pastikan Anda benar-benar yakin sebelum melanjutkan.</span>
            </div>
          )}
        </div>

        {/* Tombol Aksi */}
        <div className="px-5 py-3.5 sm:px-6 sm:py-4 bg-slate-50/80 dark:bg-slate-950/50 border-t border-slate-100 dark:border-slate-800 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 sm:gap-2.5">
          {isConfirm ? (
            <>
              <button
                type="button"
                onClick={() => closeCurrent(false)}
                className="px-4 py-2.5 rounded-xl font-bold text-xs sm:text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 active:scale-[0.98] transition-all cursor-pointer text-center"
              >
                {current.cancelText || 'Batal'}
              </button>
              <button
                ref={primaryBtnRef}
                type="button"
                onClick={() => closeCurrent(true)}
                className={`px-5 py-2.5 rounded-xl font-black text-xs sm:text-sm text-white bg-gradient-to-r ${style.btnBg} shadow-lg active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-1.5`}
              >
                <IconComp size={15} strokeWidth={2.5} />
                <span>{current.confirmText || 'Ya, Lanjutkan'}</span>
              </button>
            </>
          ) : (
            <button
              ref={primaryBtnRef}
              type="button"
              onClick={() => closeCurrent(true)}
              className={`w-full sm:w-auto px-6 py-2.5 rounded-xl font-black text-xs sm:text-sm text-white bg-gradient-to-r ${style.btnBg} shadow-lg active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-1.5`}
            >
              <span>{current.buttonText || 'Mengerti'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
