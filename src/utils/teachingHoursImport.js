import * as XLSX from 'xlsx';

/**
 * Normalize whitespace & case for header or name comparisons.
 */
const normalizeText = (value) =>
  String(value ?? '')
    .replace(/\uFEFF/g, '')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const normalizeTeacherKey = (value) => normalizeText(value).toLowerCase();

/**
 * Parse a cell value into a finite number (supports Indonesian decimal commas
 * when unambiguously formatted like "155,86"), or return NaN if empty/non-numeric.
 */
export const parseNumericCell = (value) => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : NaN;
  }
  const raw = normalizeText(value);
  if (!raw || raw === '-' || raw === '—' || raw === '–') return NaN;

  let cleaned = raw.replace(/\s+/g, '');
  // Handle single comma decimal separator when no dot is present (e.g. "9,85" -> "9.85")
  if (cleaned.includes(',') && !cleaned.includes('.')) {
    const parts = cleaned.split(',');
    if (parts.length === 2 && /^\d+$/.test(parts[0].replace(/^-/, '')) && /^\d+$/.test(parts[1])) {
      cleaned = `${parts[0]}.${parts[1]}`;
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (cleaned.includes(',') && cleaned.includes('.')) {
    // Disambiguate Indonesian "1.234,56" vs US "1,234.56"
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  }

  const num = Number(cleaned);
  return Number.isFinite(num) ? num : NaN;
};

/**
 * Normalize daily cell content from Excel/CSV into app format:
 * - Empty / '-' -> ''
 * - Sakit/Izin/Alpa/Cuti -> 'S'/'I'/'A'/'C'
 * - Numeric -> finite number (preserving exact float/int hours)
 */
export const normalizeDailyCellValue = (value) => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : '';
  }
  const raw = normalizeText(value);
  if (!raw || raw === '-' || raw === '—' || raw === '–') return '';

  const upper = raw.toUpperCase();
  if (upper === 'S' || upper === 'SAKIT') return 'S';
  if (upper === 'I' || upper === 'IZIN' || upper === 'IJIN') return 'I';
  if (upper === 'A' || upper === 'ALPA' || upper === 'ALPHA') return 'A';
  if (upper === 'C' || upper === 'CUTI') return 'C';

  const num = parseNumericCell(raw);
  if (!Number.isNaN(num)) return num;

  return upper.slice(0, 2);
};

/**
 * Count occurrences of a delimiter outside quotes on a single line sample.
 */
const countDelimiterOutsideQuotes = (line, delimiter) => {
  let count = 0;
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && ch === delimiter) {
      count++;
    }
  }
  return count;
};

/**
 * RFC-4180 compliant CSV parser supporting multi-line quoted fields,
 * escaped quotes (""), UTF-8 BOM, and auto-detected delimiters (;, ,, \t).
 */
export const parseCsvTextToRows = (csvText) => {
  const cleanText = String(csvText ?? '').replace(/^\uFEFF/, '');
  if (!cleanText.trim()) return [];

  // Detect delimiter from lines that actually contain delimiters (prioritizing header-like lines)
  const sampleLines = cleanText.split(/\r?\n/).filter((l) => l.trim()).slice(0, 15);
  const candidates = [';', ',', '\t'];
  let bestDelimiter = ',';
  let bestScore = -1;

  for (const delim of candidates) {
    let score = 0;
    for (const line of sampleLines) {
      const c = countDelimiterOutsideQuotes(line, delim);
      if (line.toLowerCase().includes('nama') && c > 0) {
        score += c * 5;
      } else {
        score += c;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestDelimiter = delim;
    }
  }

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];

    if (inQuotes) {
      if (ch === '"') {
        if (cleanText[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === bestDelimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (cleanText[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
};

/**
 * Inspect top rows to locate the teaching hours table header row and column indices.
 */
export const findTeachingHoursHeaderMapping = (rows, maxScanRows = 35) => {
  const limit = Math.min(rows.length, maxScanRows);

  for (let r = 0; r < limit; r++) {
    const row = rows[r];
    if (!Array.isArray(row) || row.length === 0) continue;

    const headers = row.map((cell) => normalizeText(cell).toLowerCase());

    let nameIdx = headers.findIndex((h) => h === 'nama guru' || h === 'nama pegawai' || h === 'nama lengkap');
    if (nameIdx === -1) {
      nameIdx = headers.findIndex((h) => h === 'nama' || h.includes('nama guru'));
    }
    if (nameIdx === -1) {
      nameIdx = headers.findIndex((h) => h.includes('nama') && !h.includes('sekolah'));
    }
    if (nameIdx === -1) continue;

    // Identify Tgl 1 .. Tgl 31 columns strictly
    const dailyIndices = Array(31).fill(-1);
    headers.forEach((h, idx) => {
      const match = h.match(/^(?:tgl|tanggal|h)\s*0*(\d{1,2})$/i);
      if (match) {
        const day = parseInt(match[1], 10);
        if (day >= 1 && day <= 31 && dailyIndices[day - 1] === -1) {
          dailyIndices[day - 1] = idx;
        }
      }
    });
    const hasDailyColumns = dailyIndices.some((idx) => idx !== -1);

    // Identify total/realisasi column safely (avoid false matches like "total 79 guru")
    let totalIdx = headers.findIndex((h) => h === 'total realisasi' || h === 'total' || h === 'realisasi' || h === 'total jam');
    if (totalIdx === -1) {
      totalIdx = headers.findIndex((h) => h.includes('total realisasi') || h === 'jml jam' || h.includes('realisasi'));
    }
    if (totalIdx === -1) {
      totalIdx = headers.findIndex((h) => h.includes('total') && !/\d+\s*guru/.test(h));
    }

    if (totalIdx === -1 && !hasDailyColumns) continue;

    const nipyIdx = headers.findIndex((h) => h === 'nipy' || h === 'nip' || h === 'id guru');
    const noIdx = headers.findIndex((h) => h === 'no' || h === 'no.');

    return {
      headerRowIndex: r,
      nameIdx,
      totalIdx,
      nipyIdx,
      noIdx,
      dailyIndices,
      hasDailyColumns
    };
  }

  return null;
};

const isExcelBinarySignature = (bytes, fileName = '') => {
  const lower = String(fileName || '').toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) return true;
  if (!bytes || bytes.length < 4) return false;
  // ZIP magic ("PK..") or OLE2 BIFF (D0 CF 11 E0)
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isOle = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
  return isZip || isOle;
};

/**
 * Extract 2D table rows and header mapping from either an uploaded .xlsx/.xls buffer or CSV buffer.
 */
export const extractTeachingHoursTableFromBuffer = (arrayBuffer, fileName = '') => {
  const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);

  if (isExcelBinarySignature(bytes, fileName)) {
    const workbook = XLSX.read(bytes, { type: 'array' });
    if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
      return { rows: [], mapping: null, sheetName: '' };
    }

    // Prefer sheet matching "Jam Mengajar", otherwise scan all sheets for valid headers
    const prioritizedNames = [
      ...workbook.SheetNames.filter((n) => /jam\s*mengajar/i.test(n)),
      ...workbook.SheetNames.filter((n) => !/jam\s*mengajar/i.test(n))
    ];

    for (const sheetName of prioritizedNames) {
      const sheet = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
      const mapping = findTeachingHoursHeaderMapping(rows);
      if (mapping) {
        return { rows, mapping, sheetName };
      }
    }

    const fallbackSheet = workbook.Sheets[workbook.SheetNames[0]];
    const fallbackRows = XLSX.utils.sheet_to_json(fallbackSheet, { header: 1, defval: '' });
    return { rows: fallbackRows, mapping: null, sheetName: workbook.SheetNames[0] };
  }

  const text = new TextDecoder('utf-8').decode(bytes);
  const rows = parseCsvTextToRows(text);
  const mapping = findTeachingHoursHeaderMapping(rows);
  return { rows, mapping, sheetName: 'CSV' };
};

/**
 * Detect trailing summary rows ("TOTAL") or appended log sections ("LOG PRESENSI").
 */
const isSummaryOrTrailingSectionRow = (row, mapping) => {
  const firstCellsText = row
    .slice(0, 6)
    .map((c) => normalizeText(c).toUpperCase())
    .filter(Boolean);

  if (firstCellsText.length === 0) return { stop: false, skip: true };

  if (firstCellsText.some((c) => c.includes('LOG PRESENSI') || c.includes('REKAPITULASI'))) {
    return { stop: true, skip: true };
  }

  const noVal = mapping.noIdx !== -1 ? normalizeText(row[mapping.noIdx]).toUpperCase() : firstCellsText[0];
  const nameVal = normalizeText(row[mapping.nameIdx]).toUpperCase();

  if (noVal === 'TOTAL' || noVal === 'JUMLAH' || nameVal === 'TOTAL' || /^TOTAL\s+\d+\s+GURU$/i.test(nameVal)) {
    return { stop: false, skip: true };
  }

  return { stop: false, skip: false };
};

/**
 * Parse extracted workbook/CSV rows into normalized teacher attendance import entries
 * and apply them cleanly onto the teachers list for the selected period.
 */
export const applyTeachingHoursImportToTeachers = ({
  rows,
  mapping,
  teachers,
  selectedPeriod,
  settings,
  updateTeacherPeriodData
}) => {
  const updatedTeachers = [...teachers];
  let updatedCount = 0;
  let skippedRows = 0;

  for (let i = mapping.headerRowIndex + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!Array.isArray(row)) continue;

    const rowState = isSummaryOrTrailingSectionRow(row, mapping);
    if (rowState.stop) break;
    if (rowState.skip) continue;

    const rawName = normalizeText(row[mapping.nameIdx]);
    if (!rawName || rawName === '-' || rawName.toLowerCase() === 'nama guru') continue;

    const rawNipy = mapping.nipyIdx !== -1 ? normalizeText(row[mapping.nipyIdx]) : '';
    const hasValidNipy = Boolean(rawNipy && rawNipy !== '-' && rawNipy !== '0');

    // Parse daily array (Tgl 1 .. Tgl 31) if daily columns exist
    const harianData = Array(31).fill('');
    let hasAnyDailyValue = false;
    let sumDailyHours = 0;

    if (mapping.hasDailyColumns) {
      for (let d = 0; d < 31; d++) {
        const colIdx = mapping.dailyIndices[d];
        if (colIdx !== -1 && colIdx < row.length) {
          const normalized = normalizeDailyCellValue(row[colIdx]);
          harianData[d] = normalized;
          if (normalized !== '') {
            hasAnyDailyValue = true;
            if (typeof normalized === 'number' && Number.isFinite(normalized)) {
              sumDailyHours += normalized;
            }
          }
        }
      }
    }

    let jamVal = mapping.totalIdx !== -1 ? parseNumericCell(row[mapping.totalIdx]) : NaN;
    if (Number.isNaN(jamVal) && mapping.hasDailyColumns && hasAnyDailyValue) {
      jamVal = sumDailyHours;
    }

    // Skip rows with no numeric total AND no daily attendance entries at all
    if (Number.isNaN(jamVal) && !hasAnyDailyValue) {
      skippedRows++;
      continue;
    }

    const targetNameKey = normalizeTeacherKey(rawName);
    const targetNipyKey = hasValidNipy ? rawNipy.toLowerCase() : '';

    // Smart matching: (Name + NIPY) -> Normalized Name -> Unique NIPY
    let teacherIndex = -1;
    if (targetNipyKey) {
      teacherIndex = updatedTeachers.findIndex(
        (t) => normalizeTeacherKey(t.name) === targetNameKey && String(t.nipy || '').trim().toLowerCase() === targetNipyKey
      );
    }
    if (teacherIndex === -1) {
      teacherIndex = updatedTeachers.findIndex((t) => normalizeTeacherKey(t.name) === targetNameKey);
    }
    if (teacherIndex === -1 && targetNipyKey) {
      teacherIndex = updatedTeachers.findIndex((t) => String(t.nipy || '').trim().toLowerCase() === targetNipyKey);
    }

    if (teacherIndex === -1) {
      skippedRows++;
      continue;
    }

    const finalRealisasi = Number.isNaN(jamVal) ? 0 : jamVal;
    const autoHadir = harianData.reduce(
      (acc, val) => (val !== '' && !Number.isNaN(Number(val)) && Number(val) > 0 ? acc + 1 : acc),
      0
    );

    updatedTeachers[teacherIndex] = updateTeacherPeriodData(
      updatedTeachers[teacherIndex],
      selectedPeriod,
      settings,
      (pd) => ({
        ...pd,
        jamMengajar: {
          ...(pd.jamMengajar || {}),
          realisasi: finalRealisasi,
          ...(mapping.hasDailyColumns ? { harian: harianData } : {})
        },
        disiplin: {
          ...(pd.disiplin || {}),
          ...(mapping.hasDailyColumns ? { hadir: autoHadir } : {})
        }
      })
    );
    updatedCount++;
  }

  return { updatedTeachers, updatedCount, skippedRows };
};
