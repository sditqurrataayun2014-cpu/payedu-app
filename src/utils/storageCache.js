import { saveAppCache } from '../services/offlineSyncService.js';

const QUOTA_MB_ESTIMATE = 5 * 1024 * 1024;
const ALERT_COOLDOWN_MS = 60000;
let _lastQuotaAlertAt = 0;

// Keys containing historical/cloud-backed caches that may safely be compacted in localStorage
const COMPACTABLE_CACHE_KEYS = new Set([
  'payedu_presensi_guru',
  'payedu_archives',
  'payedu_loginHistory',
  'payedu_audit_logs',
  'payedu_feedbacks',
  'payedu_presensi_pending_queue'
]);

const CRITICAL_LOCAL_KEYS = new Set([
  'payedu_teachers',
  'payedu_settings',
  'payedu_session',
  'payedu_accounts',
  'payedu_presensi_pending_singles',
  'payedu_pending_login_logs'
]);

export const isQuotaExceededError = (err) => {
  if (!err) return false;
  const name = String(err.name || '');
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err.code === 22 ||
    err.code === 1014
  );
};

const getCutoffIsoDate = (daysAgo) => {
  const d = new Date(Date.now() - daysAgo * 86400000);
  try {
    return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
  } catch {
    return d.toISOString().slice(0, 10);
  }
};

/**
 * Compact attendance cache for localStorage while keeping newest records (and recent window),
 * leaving the complete multi-month dataset in memory, IndexedDB, and Supabase Cloud.
 */
export const compactPresensiForLocalStorage = (list, { maxDays = 45, maxRecords = 900, maxChars = 850000 } = {}) => {
  if (!Array.isArray(list)) return [];
  const raw = JSON.stringify(list);
  if (raw.length <= maxChars && list.length <= maxRecords * 1.5) {
    return list;
  }

  const cutoffDate = getCutoffIsoDate(maxDays);
  const recent = list.filter((r) => r && String(r.date || '') >= cutoffDate);
  const source = recent.length > 0 ? recent : list;

  const sorted = [...source].sort((a, b) => {
    const dCmp = String(b?.date || '').localeCompare(String(a?.date || ''));
    if (dCmp !== 0) return dCmp;
    return String(b?.updatedAt || '').localeCompare(String(a?.updatedAt || ''));
  });

  const sliced = sorted.slice(0, maxRecords);
  // Strip null/empty fields on localStorage copy only if still large
  if (JSON.stringify(sliced).length <= maxChars) {
    return sliced;
  }

  return sliced.map((r) => {
    const compact = {
      id: r.id,
      date: r.date,
      teacherId: r.teacherId,
      teacherName: r.teacherName,
      sesiId: r.sesiId,
      sesiNama: r.sesiNama,
      jamMasuk: r.jamMasuk,
      jamPulang: r.jamPulang,
      status: r.status,
      terlambatMenit: r.terlambatMenit || 0,
      updatedAt: r.updatedAt
    };
    if (r.keterangan) compact.keterangan = r.keterangan;
    return compact;
  });
};

export const compactArchivesForLocalStorage = (list, { maxArchives = 3, maxChars = 750000 } = {}) => {
  if (!Array.isArray(list)) return [];
  if (JSON.stringify(list).length <= maxChars) return list;
  return list.slice(0, maxArchives);
};

export const prepareBoundedLocalValue = (key, value) => {
  if (key === 'payedu_presensi_guru' && Array.isArray(value)) {
    const compacted = compactPresensiForLocalStorage(value);
    const trimmed = compacted !== value;
    return { bounded: compacted, mirrorToIdb: value.length > 200 || trimmed };
  }

  if (key === 'payedu_archives' && Array.isArray(value)) {
    const compacted = compactArchivesForLocalStorage(value);
    return { bounded: compacted, mirrorToIdb: value.length > 0 };
  }

  if (key === 'payedu_loginHistory' && Array.isArray(value) && value.length > 180) {
    return { bounded: value.slice(0, 180), mirrorToIdb: false };
  }

  if (key === 'payedu_audit_logs' && Array.isArray(value) && value.length > 200) {
    return { bounded: value.slice(0, 200), mirrorToIdb: false };
  }

  if (key === 'payedu_feedbacks' && Array.isArray(value) && value.length > 50) {
    return { bounded: value.slice(0, 50), mirrorToIdb: false };
  }

  if (key === 'payedu_presensi_pending_queue' && value && Array.isArray(value.data)) {
    // Only need last 14 days / 250 records for bulk offline retry
    const compactedQueue = compactPresensiForLocalStorage(value.data, { maxDays: 14, maxRecords: 250, maxChars: 350000 });
    return { bounded: { ...value, data: compactedQueue }, mirrorToIdb: false };
  }

  return { bounded: value, mirrorToIdb: false };
};

const safeParseJson = (raw, fallback) => {
  try {
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (typeof parsed === 'string') {
      try { return JSON.parse(parsed); } catch { return fallback; }
    }
    return parsed;
  } catch {
    return fallback;
  }
};

/**
 * Safely free space inside localStorage by compacting or evicting non-critical caches
 * whose authoritative source lives in Supabase Cloud and/or IndexedDB.
 */
export const evictSafeCachesFromLocalStorage = (protectedKey = '', aggressive = false, storage = null) => {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store) return 0;

  let freedChars = 0;

  const tryShrinkKey = (k, shrinkFn) => {
    if (k === protectedKey) return;
    try {
      const raw = store.getItem(k);
      if (!raw) return;
      const parsed = safeParseJson(raw, null);
      if (parsed === null) {
        store.removeItem(k);
        freedChars += raw.length;
        return;
      }
      const next = shrinkFn(parsed);
      if (next === null) {
        store.removeItem(k);
        freedChars += raw.length;
      } else {
        const nextStr = JSON.stringify(next);
        if (nextStr.length < raw.length) {
          store.setItem(k, nextStr);
          freedChars += raw.length - nextStr.length;
        }
      }
    } catch {
      try {
        const raw = store.getItem(k);
        store.removeItem(k);
        if (raw) freedChars += raw.length;
      } catch {
        // Ignore storage failure during cleanup
      }
    }
  };

  // Pass 1: Trim redundant queues & historical caches while keeping recent entries
  tryShrinkKey('payedu_presensi_pending_queue', (v) =>
    v && Array.isArray(v.data) ? { ...v, data: compactPresensiForLocalStorage(v.data, { maxDays: 7, maxRecords: 100, maxChars: 120000 }) } : null
  );
  tryShrinkKey('payedu_loginHistory', (v) => (Array.isArray(v) ? v.slice(0, aggressive ? 0 : 60) : null));
  tryShrinkKey('payedu_audit_logs', (v) => (Array.isArray(v) ? v.slice(0, aggressive ? 0 : 80) : null));
  tryShrinkKey('payedu_feedbacks', (v) => (Array.isArray(v) ? v.slice(0, aggressive ? 0 : 20) : null));
  tryShrinkKey('payedu_presensi_guru', (v) => {
    if (Array.isArray(v) && v.length > 0 && typeof saveAppCache === 'function') {
      saveAppCache('payedu_presensi_guru', v).catch(() => {});
    }
    if (aggressive) return null;
    return Array.isArray(v) ? compactPresensiForLocalStorage(v, { maxDays: 21, maxRecords: 350, maxChars: 300000 }) : null;
  });

  // Pass 2: Archive cache (lives permanently in Supabase & IndexedDB) + duplicate snapshots
  if (aggressive || freedChars < 100000) {
    tryShrinkKey('payedu_archives', (v) => {
      if (Array.isArray(v) && v.length > 0 && typeof saveAppCache === 'function') {
        saveAppCache('payedu_archives', v).catch(() => {});
      }
      if (aggressive) {
        try {
          store.removeItem('payedu_archives_last_sync');
        } catch {
          // Ignore removeItem failure
        }
        return null;
      }
      return Array.isArray(v) ? v.slice(0, 1) : null;
    });
  }

  return freedChars;
};

/**
 * Write to localStorage safely with automatic bounded compaction, IndexedDB mirror for large caches,
 * and automatic QuotaExceededError recovery.
 */
export const safeStorageSetWithRecovery = (key, value, { onQuotaError, silent = false } = {}) => {
  if (typeof localStorage === 'undefined') return false;

  const { bounded, mirrorToIdb } = prepareBoundedLocalValue(key, value);
  if (mirrorToIdb) {
    saveAppCache(key, value).catch(() => {});
  }

  const primaryStr = typeof bounded === 'string' ? bounded : JSON.stringify(bounded);

  try {
    localStorage.setItem(key, primaryStr);
    return true;
  } catch (err) {
    if (!isQuotaExceededError(err)) {
      console.error(`Gagal menyimpan ${key} ke LocalStorage:`, err);
      return false;
    }

    // Attempt Pass 1 & Pass 2 non-destructive cache compaction
    evictSafeCachesFromLocalStorage(key, false);

    try {
      // If saving presensi/archives cache while tight on space, try tighter bound first
      let retryStr = primaryStr;
      if (key === 'payedu_presensi_guru' && Array.isArray(value)) {
        retryStr = JSON.stringify(compactPresensiForLocalStorage(value, { maxDays: 21, maxRecords: 350, maxChars: 300000 }));
      } else if (key === 'payedu_archives' && Array.isArray(value)) {
        retryStr = JSON.stringify(value.slice(0, 1));
      }
      localStorage.setItem(key, retryStr);
      return true;
    } catch {
      // Pass 3: Aggressive eviction of non-critical cloud caches so CRITICAL local keys can save
      evictSafeCachesFromLocalStorage(key, true);
      try {
        if (COMPACTABLE_CACHE_KEYS.has(key) && mirrorToIdb) {
          // For secondary historical caches, IndexedDB + Supabase already retain complete copy; drop localStorage mirror cleanly
          try {
            localStorage.removeItem(key);
          } catch {
            // Ignore removeItem failure
          }
          return true;
        }
        localStorage.setItem(key, primaryStr);
        return true;
      } catch (finalErr) {
        console.error(`Penyimpanan penuh saat mencoba menyimpan ${key}:`, finalErr);
        const isCritical = CRITICAL_LOCAL_KEYS.has(key) || !COMPACTABLE_CACHE_KEYS.has(key);
        if (!silent && isCritical && typeof onQuotaError === 'function') {
          const now = Date.now();
          if (now - _lastQuotaAlertAt > ALERT_COOLDOWN_MS) {
            _lastQuotaAlertAt = now;
            onQuotaError(key, finalErr);
          }
        }
        return false;
      }
    }
  }
};

/**
 * Inspect exact localStorage footprint across PayEdu keys (for Settings diagnostics).
 */
export const getLocalStorageUsageReport = () => {
  if (typeof localStorage === 'undefined') {
    return { totalBytes: 0, quotaBytes: QUOTA_MB_ESTIMATE, percent: 0, breakdown: [] };
  }
  const items = [];
  let totalBytes = 0;

  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      const v = localStorage.getItem(k) || '';
      const bytes = (k.length + v.length) * 2; // UTF-16 estimate in browser storage
      totalBytes += bytes;
      items.push({ key: k, bytes });
    }
  } catch {
    // Ignore storage enumeration failure
  }

  items.sort((a, b) => b.bytes - a.bytes);
  const percent = Math.min(100, Math.round((totalBytes / QUOTA_MB_ESTIMATE) * 100));
  return { totalBytes, quotaBytes: QUOTA_MB_ESTIMATE, percent, breakdown: items.slice(0, 8) };
};

/**
 * User-triggered safe browser cache cleanup in Pengaturan > Sistem.
 * Preserves payedu_teachers, payedu_settings, payedu_session, and offline pending attendance singles.
 */
export const clearSafeBrowserCaches = () => {
  const before = getLocalStorageUsageReport().totalBytes;
  evictSafeCachesFromLocalStorage('', true);
  try {
    // Remove duplicate cache mirrors if settings master exists
    if (localStorage.getItem('payedu_settings')) {
      localStorage.removeItem('payedu_presensi_guru_settings');
      localStorage.removeItem('payedu_admin_accounts');
    }
    localStorage.removeItem('payedu_presensi_pending_queue');
  } catch {
    // Ignore
  }
  const after = getLocalStorageUsageReport().totalBytes;
  return { freedBytes: Math.max(0, before - after), beforeBytes: before, afterBytes: after };
};
