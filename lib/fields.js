/**
 * Candidate field definitions, header mapping for Naukri export files,
 * normalisation and duplicate-key logic.
 *
 * Pure functions only (no DOM, no chrome.* APIs) so they can be unit-tested
 * in Node and shared between the dashboard and the service worker.
 */

/** All 18 candidate fields, in display order. */
export const FIELDS = [
  { key: 'name', label: 'Candidate Name' },
  { key: 'mobile', label: 'Mobile Number' },
  { key: 'email', label: 'Email Address' },
  { key: 'designation', label: 'Current Designation' },
  { key: 'company', label: 'Current Company' },
  { key: 'totalExperience', label: 'Total Experience' },
  { key: 'relevantExperience', label: 'Relevant Experience' },
  { key: 'currentLocation', label: 'Current Location' },
  { key: 'preferredLocation', label: 'Preferred Location' },
  { key: 'skills', label: 'Key Skills' },
  { key: 'education', label: 'Highest Qualification' },
  { key: 'currentCtc', label: 'Current CTC' },
  { key: 'expectedCtc', label: 'Expected CTC' },
  { key: 'noticePeriod', label: 'Notice Period' },
  { key: 'summary', label: 'Profile Summary' },
  { key: 'profileUrl', label: 'Resume/Profile URL' },
  { key: 'profileId', label: 'Profile ID' },
  { key: 'collectedAt', label: 'Data Collection Date' },
];

/** Fields that hold candidate data (everything except the system date). */
export const DATA_KEYS = FIELDS.map((f) => f.key).filter((k) => k !== 'collectedAt');

/**
 * Header aliases for import. Matching is done on a normalised form
 * (lowercase, letters/digits only), so "Email ID", "email-id" and "EmailId"
 * all match. Order matters: earlier aliases win when a file has several
 * matching columns (e.g. "Current Location" beats "Location").
 * Keys starting with "_" are helper columns combined in post-processing.
 */
export const HEADER_ALIASES = {
  name: ['candidate name', 'name', 'full name', 'name of candidate', 'candidate'],
  mobile: ['mobile number', 'mobile no', 'mobile', 'phone number', 'phone no', 'phone', 'contact number', 'contact no', 'cell number', 'telephone'],
  email: ['email address', 'email id', 'email', 'e mail', 'mail id'],
  designation: ['current designation', 'designation', 'job title', 'current role'],
  company: ['current company', 'current company name', 'current employer', 'company name', 'company', 'employer', 'organization', 'organisation'],
  totalExperience: ['total experience', 'total exp', 'total work experience', 'work experience', 'experience'],
  _expYears: ['experience years', 'experience in years', 'total experience years', 'exp years', 'experience yrs'],
  _expMonths: ['experience months', 'experience in months', 'total experience months', 'exp months', 'experience mths'],
  relevantExperience: ['relevant experience', 'relevant exp'],
  currentLocation: ['current location', 'current city', 'location', 'city'],
  preferredLocation: ['preferred location', 'preferred locations', 'preferred location s', 'preferred city', 'preferred cities'],
  skills: ['key skills', 'keyskills', 'skills', 'it skills', 'skill set', 'primary skills'],
  education: ['highest qualification', 'highest education', 'highest degree', 'education', 'qualification'],
  _phd: ['doctorate', 'phd', 'doctorate degree', 'phd degree'],
  _pg: ['pg degree', 'pg course', 'post graduation', 'pg', 'post graduation degree'],
  _ug: ['ug degree', 'ug course', 'graduation', 'ug', 'graduation degree'],
  currentCtc: ['current ctc', 'ctc', 'annual salary', 'current annual salary', 'current salary', 'salary'],
  expectedCtc: ['expected ctc', 'expected salary', 'expected annual salary'],
  noticePeriod: ['notice period', 'notice period days', 'notice', 'availability to join'],
  summary: ['profile summary', 'summary', 'resume headline', 'headline', 'about'],
  profileUrl: ['profile url', 'resume url', 'profile link', 'naukri profile url', 'resume link', 'url', 'link'],
  profileId: ['profile id', 'candidate id', 'resume id', 'resid', 'uniq id', 'uniqid', 'naukri id', 'id'],
};

/** Columns written to the main Excel sheet and the CSV, exactly as specified. */
export const EXPORT_COLUMNS = [
  ['Candidate Name', (r) => r.name],
  ['Mobile', (r) => r.mobile],
  ['Email', (r) => r.email],
  ['Designation', (r) => r.designation],
  ['Company', (r) => r.company],
  ['Experience', (r) => r.totalExperience],
  ['Location', (r) => r.currentLocation],
  ['Skills', (r) => r.skills],
  ['Education', (r) => r.education],
  ['Current CTC', (r) => r.currentCtc],
  ['Expected CTC', (r) => r.expectedCtc],
  ['Notice Period', (r) => r.noticePeriod],
  ['Profile URL', (r) => r.profileUrl],
  ['Added Date', (r) => formatDateTime(r.collectedAt)],
];

/** Columns for the secondary "All Fields" sheet (all 18 fields). */
export const ALL_FIELD_COLUMNS = FIELDS.map((f) => [
  f.label,
  (r) => (f.key === 'collectedAt' ? formatDateTime(r.collectedAt) : r[f.key]),
]);

const PLACEHOLDERS = new Set(['-', '--', '---', 'na', 'n/a', 'n.a.', 'null', 'undefined', 'nil', 'not mentioned', 'not available', 'not specified']);
const MAX_LEN = { summary: 10000, skills: 4000, profileUrl: 2000 };
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

export const normHeader = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const squash = (s) => s.replace(/\s/g, '');

export function formatDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Convert any spreadsheet cell value into clean text. Never invents a value. */
export function cellToText(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return String(v);
}

function cleanText(key, value) {
  let s = cellToText(value).replace(/ /g, ' ');
  s = key === 'summary' ? s.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() : s.replace(/\s+/g, ' ').trim();
  if (PLACEHOLDERS.has(s.toLowerCase())) return '';
  const max = MAX_LEN[key] ?? 1000;
  return s.length > max ? s.slice(0, max) : s;
}

/** Digits of a phone value, or '' if it is masked (e.g. 98XXXXXX10) or too short. */
export function mobileDigits(value) {
  const s = String(value ?? '');
  const first = s.split(/[,;/|]/)[0];
  if (/[x*•]/i.test(first)) return '';
  const digits = first.replace(/\D/g, '');
  return digits.length >= 10 ? digits : '';
}

/** Normalise a raw record into the 17 data fields (all strings, blanks allowed). */
export function normalizeRecord(raw = {}) {
  const out = {};
  for (const key of DATA_KEYS) out[key] = cleanText(key, raw[key]);
  // Masked or too-short numbers are not real data: keep blank instead of guessing.
  if (out.mobile && !mobileDigits(out.mobile)) out.mobile = '';
  if (out.email) {
    const m = out.email.match(EMAIL_RE);
    out.email = m ? out.email.toLowerCase() : '';
  }
  if (out.profileUrl && !/^https?:\/\//i.test(out.profileUrl)) out.profileUrl = '';
  return out;
}

/** Keys used for duplicate detection. Only set when the value exists. */
export function dedupeKeys(rec) {
  const keys = {};
  if (rec.profileId) keys.keyProfileId = rec.profileId.trim().toLowerCase();
  const em = rec.email && rec.email.match(EMAIL_RE);
  if (em) keys.keyEmail = em[0].toLowerCase();
  const digits = mobileDigits(rec.mobile);
  if (digits) keys.keyMobile = digits.slice(-10);
  // Weak key for profiles with no ID/email/mobile (e.g. search-list cards,
  // masked contacts): name + company + designation, or, when both are
  // missing, name + location + experience.
  const k = (v) => (v || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (rec.name && (rec.company || rec.designation)) {
    keys.keyFallback = [rec.name, rec.company, rec.designation].map(k).join('|');
  } else if (rec.name && (rec.currentLocation || rec.totalExperience)) {
    keys.keyFallback = ['~', rec.name, rec.currentLocation, rec.totalExperience].map(k).join('|');
  }
  return keys;
}

/** A record is usable if it has a name or at least one identifier. */
export function isValidRecord(rec) {
  return Boolean(rec.name || rec.profileId || rec.email || mobileDigits(rec.mobile));
}

/** Fill blanks in `existing` from `incoming`. Never overwrites existing data. Returns true if changed. */
export function mergeInto(existing, incoming) {
  let changed = false;
  for (const key of DATA_KEYS) {
    if (!existing[key] && incoming[key]) {
      existing[key] = incoming[key];
      changed = true;
    }
  }
  return changed;
}

/**
 * Build a column mapping from a header row.
 * Returns { map: {fieldKey: columnIndex}, matched: [{field, header}], ignored: [header] }.
 */
export function mapHeaders(headerRow) {
  const headers = headerRow.map((h) => normHeader(h));
  const squashed = headers.map(squash);
  const used = new Set();
  const map = {};

  // Pass 1: exact matches, in alias priority order.
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    for (const alias of aliases) {
      const a = squash(alias);
      const idx = squashed.findIndex((h, i) => h && h === a && !used.has(i));
      if (idx !== -1) {
        map[field] = idx;
        used.add(idx);
        break;
      }
    }
  }
  // Pass 2: prefix matches for still-unmapped fields, e.g. "Current CTC (INR Lacs)".
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    if (field in map) continue;
    for (const alias of aliases) {
      const a = squash(alias);
      if (a.length < 5) continue;
      const idx = squashed.findIndex((h, i) => h && h.startsWith(a) && !used.has(i));
      if (idx !== -1) {
        map[field] = idx;
        used.add(idx);
        break;
      }
    }
  }

  const matched = Object.entries(map).map(([field, i]) => ({ field, header: String(headerRow[i] ?? '').trim() }));
  const ignored = headerRow.filter((h, i) => !used.has(i) && String(h ?? '').trim()).map((h) => String(h).trim());
  return { map, matched, ignored };
}

/** Score a mapping: how many real fields it recognised. */
function mappingScore(map) {
  return Object.keys(map).length;
}

/**
 * Find the header row in the first rows of a sheet (Naukri exports sometimes
 * have title rows above the header). Requires a name or contact column plus
 * at least one more recognised column.
 */
export function detectHeader(rows, scanRows = 20) {
  let best = null;
  const limit = Math.min(rows.length, scanRows);
  for (let r = 0; r < limit; r++) {
    const row = rows[r];
    if (!Array.isArray(row) || row.every((c) => !String(c ?? '').trim())) continue;
    const m = mapHeaders(row);
    const hasKey = ['name', 'email', 'mobile', 'profileId'].some((k) => k in m.map);
    const score = mappingScore(m.map);
    if (hasKey && score >= 2 && (!best || score > best.score)) best = { headerRow: r, score, ...m };
  }
  return best;
}

/** Turn one data row into a raw record using a header mapping. */
export function rowToRecord(row, map) {
  const get = (k) => (k in map ? cellToText(row[map[k]]).trim() : '');
  const rec = {};
  for (const key of Object.keys(map)) if (!key.startsWith('_')) rec[key] = get(key);

  if (!rec.totalExperience) {
    const y = get('_expYears');
    const m = get('_expMonths');
    const parts = [];
    if (y !== '') parts.push(`${y} Year${y === '1' ? '' : 's'}`);
    if (m !== '' && m !== '0') parts.push(`${m} Month${m === '1' ? '' : 's'}`);
    if (parts.length) rec.totalExperience = parts.join(' ');
  }
  if (!rec.education) rec.education = get('_phd') || get('_pg') || get('_ug');
  return rec;
}

export const isEmptyRow = (row) => !Array.isArray(row) || row.every((c) => !cellToText(c).trim());
