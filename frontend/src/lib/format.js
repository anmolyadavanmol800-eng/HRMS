export const IST = 'Asia/Kolkata';
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const money = (n) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n || 0);

export const fmtDate = (d) =>
  d ? new Date(d).toLocaleDateString('en-IN', { timeZone: IST, day: '2-digit', month: 'short', year: 'numeric' }) : '—';

export const fmtTime = (d) =>
  d ? new Date(d).toLocaleTimeString('en-IN', { timeZone: IST, hour: '2-digit', minute: '2-digit' }) : '—';

export const fmtDateTime = (d) => (d ? `${fmtDate(d)}, ${fmtTime(d)}` : '—');

/** Today's date in India as YYYY-MM-DD. */
export const todayStr = () => new Intl.DateTimeFormat('en-CA', { timeZone: IST }).format(new Date());

export const currentMonthYear = () => {
  const [year, month] = todayStr().split('-').map(Number);
  return { month, year };
};

export const hoursMinutes = (mins) => `${Math.floor((mins || 0) / 60)}h ${(mins || 0) % 60}m`;

export const titleCase = (s) => String(s || '').replace(/_/g, ' ').toLowerCase().replace(/^\w|\s\w/g, (c) => c.toUpperCase());

export function statusTone(status) {
  if (['PRESENT', 'APPROVED', 'PAID', 'DONE', 'CONVERTED', 'RECOMMENDED', 'NOT_REQUIRED', 'PASSED'].includes(status)) return 'good';
  if (['ABSENT', 'REJECTED', 'LOST', 'ON_HOLD', 'OVERDUE', 'FAILED', 'TERMINATED', 'COMPLETED'].includes(status)) return 'bad';
  if (['HALF_DAY', 'PENDING', 'UNPAID', 'IN_PROGRESS', 'PARTIAL', 'OPEN', 'ACTIVE', 'WARNED'].includes(status)) return 'warn';
  return 'info';
}

export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const saveText = (text, filename, type = 'text/csv') => saveBlob(new Blob([text], { type }), filename);

export const csvEscape = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;

// ---- phone links (call / WhatsApp) -------------------------------------------------------------
const DEFAULT_COUNTRY_CODE = '91'; // India; numbers typed with their own +code keep it

/** Digits only, with the country code added when the number looks local. Returns '' if unusable. */
export function dialNumber(phone) {
  const raw = String(phone || '').trim();
  let digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (raw.startsWith('+')) return digits.length >= 8 ? digits : '';
  if (digits.startsWith('00')) digits = digits.slice(2); // 0091...
  else if (digits.length === 11 && digits.startsWith('0')) digits = DEFAULT_COUNTRY_CODE + digits.slice(1); // 098765...
  else if (digits.length === 10) digits = DEFAULT_COUNTRY_CODE + digits; // 98765 43210
  return digits.length >= 8 && digits.length <= 15 ? digits : '';
}

export const telHref = (phone) => { const n = dialNumber(phone); return n ? `tel:+${n}` : ''; };
export const whatsappHref = (phone, text = '') => {
  const n = dialNumber(phone);
  return n ? `https://wa.me/${n}${text ? `?text=${encodeURIComponent(text)}` : ''}` : '';
};
