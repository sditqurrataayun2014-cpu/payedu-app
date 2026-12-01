import { Component, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { registerSW } from 'virtual:pwa-register'

const PRELOAD_RECOVERY_KEY = 'payedu_asset_recovery_ts';

const clearStaleServiceWorkersAndCaches = async () => {
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((reg) => reg.unregister()));
    }
  } catch {
    // Abaikan kegagalan unregister SW
  }
  try {
    if ('caches' in window) {
      const names = await caches.keys();
      await Promise.all(names.map((name) => caches.delete(name)));
    }
  } catch {
    // Abaikan kegagalan hapus CacheStorage
  }
};

// Tangani kegagalan lazy-chunk setelah deploy versi baru di Vercel
window.addEventListener('vite:preloadError', (event) => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  try {
    const last = Number(sessionStorage.getItem(PRELOAD_RECOVERY_KEY) || 0);
    if (Date.now() - last < 15000) return;
    sessionStorage.setItem(PRELOAD_RECOVERY_KEY, String(Date.now()));
  } catch {
    // Abaikan kendala sessionStorage (mode privat/terbatas)
  }
  event.preventDefault();
  clearStaleServiceWorkersAndCaches().finally(() => {
    window.location.reload();
  });
});

// Pemulihan aman bila terjadi layar putih akibat cache Chrome korup / data sesi usang
class AppErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: String(error?.message || error || 'Terjadi kendala saat memuat aplikasi')
    };
  }

  componentDidCatch(error) {
    console.error('[AppErrorBoundary]', error);
  }

  handleSoftRecovery = async () => {
    await clearStaleServiceWorkersAndCaches();
    // Bersihkan hanya cache pembacaan/sesi non-kritis agar antrean presensi offline tidak hilang
    const nonCriticalKeys = ['payedu_teachers', 'payedu_settings', 'payedu_archives', 'payedu_feedbacks', 'payedu_loginHistory', 'payedu_audit_logs', 'payedu_session'];
    try {
      nonCriticalKeys.forEach((k) => localStorage.removeItem(k));
    } catch {
      // Abaikan bila localStorage terbatas
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4 font-sans text-slate-800">
          <div className="max-w-md w-full bg-white rounded-3xl shadow-xl border border-slate-200 p-6 sm:p-8 text-center space-y-4">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-100 text-amber-600 flex items-center justify-center font-black text-2xl">
              !
            </div>
            <h1 className="text-xl font-extrabold text-slate-900">Halaman Perlu Disegarkan</h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Terdeteksi cache browser lama atau data sesi yang tidak sinkron. Klik tombol di bawah untuk membersihkan cache aplikasi tanpa menghapus antrean presensi offline Anda.
            </p>
            <button
              type="button"
              onClick={this.handleSoftRecovery}
              className="w-full py-3 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-sm shadow-md transition-colors cursor-pointer"
            >
              Bersihkan Cache &amp; Muat Ulang
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// Segera aktifkan Service Worker versi terbaru saat ada pembaruan di Vercel
registerSW({
  immediate: true,
  onRegistered(registration) {
    if (!registration) return;

    // Bersihkan cache HTML versi lama bila masih tersisa
    if ('caches' in window) {
      caches.delete('html-navigation-cache').catch(() => {});
    }

    const checkUpdate = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      registration.update().catch(() => {});
    };

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        checkUpdate();
      }
    });
    setInterval(checkUpdate, 15 * 60 * 1000);
  }
})

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
)
