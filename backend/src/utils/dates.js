// Date helpers. All business dates are plain "YYYY-MM-DD" strings in Asia/Kolkata,
// so results never depend on the timezone of the server the app is hosted on.
export const TZ = 'Asia/Kolkata';

const pad = (n) => String(n).padStart(2, '0');
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 400;

export function isValidDateStr(value) {
  if (!DATE_RE.test(String(value || ''))) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Calendar parts of an instant, as seen in India. */
export function istParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const hour = get('hour');
  const minute = get('minute');
  return {
    year,
    month,
    day,
    hour,
    minute,
    date: `${year}-${pad(month)}-${pad(day)}`,
    minutes: hour * 60 + minute,
  };
}

export const localDate = (date = new Date()) => istParts(date).date;

export function hhmmToMinutes(value) {
  const [h, m] = String(value || '00:00').split(':').map(Number);
  return h * 60 + m;
}

/** 0 = Sunday ... 6 = Saturday, independent of server timezone. */
export const dowOf = (dateStr) => new Date(`${dateStr}T00:00:00Z`).getUTCDay();

export function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** start is inclusive, end is the first day of the next month (exclusive). */
export function monthRange(year, month) {
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return {
    start: `${year}-${pad(month)}-01`,
    end: `${nextYear}-${pad(nextMonth)}-01`,
    days: daysInMonth(year, month),
  };
}

export function eachDate(from, to) {
  const out = [];
  let cursor = from;
  while (cursor <= to) {
    out.push(cursor);
    if (out.length > MAX_RANGE_DAYS) throw new RangeError('Date range is too long');
    cursor = addDays(cursor, 1);
  }
  return out;
}

export function normalizeWeekConfig(cfg = {}) {
  const weeklyOff = Array.isArray(cfg.weeklyOff)
    ? cfg.weeklyOff.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
    : [0];
  const offSaturdays = Array.isArray(cfg.offSaturdays)
    ? cfg.offSaturdays.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 5)
    : [];
  return { weeklyOff, offSaturdays };
}

/** Weekly off days (e.g. Sunday) plus optional "2nd and 4th Saturday" style rules. */
export function isWeeklyOff(dateStr, cfg) {
  const { weeklyOff, offSaturdays } = normalizeWeekConfig(cfg);
  const dow = dowOf(dateStr);
  if (weeklyOff.includes(dow)) return true;
  if (dow === 6 && offSaturdays.length) {
    const nth = Math.ceil(Number(dateStr.slice(8, 10)) / 7);
    return offSaturdays.includes(nth);
  }
  return false;
}

export const isWorkingDay = (dateStr, holidaySet, cfg) =>
  !isWeeklyOff(dateStr, cfg) && !(holidaySet && holidaySet.has(dateStr));
