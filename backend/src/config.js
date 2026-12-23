import { hhmmToMinutes } from './utils/dates.js';
import { bad, num, str } from './utils/validate.js';

/** Defaults for every setting; values saved by an admin override them. */
export function defaultSettings(env = process.env) {
  return {
    companyName: env.COMPANY_NAME || 'Good Credit Finance',
    tagline: 'Good Advisor · Good Trust · Good Service',
    companyAddress: 'F2, Sector 3, Noida (near Sector 15 Metro) - 201301',
    brandColor: '#e5a700',
    officeName: env.OFFICE_NAME || 'Good Credit Finance - Sector 3 Noida',
    lat: Number(env.OFFICE_LAT || 28.580358),
    lng: Number(env.OFFICE_LNG || 77.318106),
    radius: Number(env.OFFICE_RADIUS_METERS || 200),
    shiftStart: env.SHIFT_START || '09:00',
    shiftEnd: env.SHIFT_END || '18:00',
    weeklyOff: [0],
    offSaturdays: [],
    lateGraceMinutes: 10,
    halfDayHours: 4,
    autoAbsentAfterMinutes: 5,
    leaveQuota: { CASUAL: 12, SICK: 12, EARNED: 15 },
  };
}

const NUMERIC_RULES = {
  lat: { min: -90, max: 90, label: 'Office latitude' },
  lng: { min: -180, max: 180, label: 'Office longitude' },
  radius: { min: 25, max: 2000, label: 'Office radius (metres)' },
  lateGraceMinutes: { min: 0, max: 240, label: 'Late grace minutes' },
  halfDayHours: { min: 1, max: 12, label: 'Half-day threshold' },
  autoAbsentAfterMinutes: { min: 0, max: 600, label: 'Auto-absent delay' },
};

const TEXT_RULES = {
  companyName: { max: 100, required: true, label: 'Company name' },
  tagline: { max: 150, label: 'Tagline' },
  companyAddress: { max: 300, label: 'Company address' },
  officeName: { max: 100, label: 'Office name' },
};

const HHMM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/**
 * Validates a partial settings update and returns only the known, cleaned keys.
 * Unknown keys are ignored so nothing arbitrary is stored in the database.
 */
export function validateSettingsPatch(body = {}, current = defaultSettings()) {
  const patch = {};

  for (const [key, rule] of Object.entries(NUMERIC_RULES)) {
    if (body[key] !== undefined) patch[key] = num(body[key], rule);
  }
  for (const [key, rule] of Object.entries(TEXT_RULES)) {
    if (body[key] !== undefined) patch[key] = str(body[key], rule);
  }

  if (body.brandColor !== undefined) {
    if (!/^#[0-9a-f]{6}$/i.test(String(body.brandColor))) throw bad('Brand colour must look like #4f46e5');
    patch.brandColor = String(body.brandColor).toLowerCase();
  }

  if (body.shiftStart !== undefined || body.shiftEnd !== undefined) {
    const start = String(body.shiftStart ?? current.shiftStart);
    const end = String(body.shiftEnd ?? current.shiftEnd);
    if (!HHMM.test(start) || !HHMM.test(end)) throw bad('Shift time must use HH:MM format');
    if (hhmmToMinutes(start) < 360 || hhmmToMinutes(end) > 1260 || hhmmToMinutes(end) <= hhmmToMinutes(start)) {
      throw bad('Only one day shift is supported (06:00-21:00); overnight or rotating shifts are disabled');
    }
    patch.shiftStart = start;
    patch.shiftEnd = end;
  }

  if (body.weeklyOff !== undefined) {
    if (!Array.isArray(body.weeklyOff)) throw bad('Weekly off must be a list of weekdays');
    const days = [...new Set(body.weeklyOff.map(Number))];
    if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw bad('Weekly off days must be between 0 (Sunday) and 6 (Saturday)');
    if (days.length > 5) throw bad('At least two working days per week are required');
    patch.weeklyOff = days.sort();
  }

  if (body.offSaturdays !== undefined) {
    if (!Array.isArray(body.offSaturdays)) throw bad('Off Saturdays must be a list such as [2, 4]');
    const nth = [...new Set(body.offSaturdays.map(Number))];
    if (nth.some((n) => !Number.isInteger(n) || n < 1 || n > 5)) throw bad('Off Saturdays must be between 1 and 5');
    patch.offSaturdays = nth.sort();
  }

  if (body.leaveQuota !== undefined) {
    const q = body.leaveQuota || {};
    patch.leaveQuota = {
      CASUAL: num(q.CASUAL, { min: 0, max: 365, def: current.leaveQuota?.CASUAL ?? 12, label: 'Casual leave quota' }),
      SICK: num(q.SICK, { min: 0, max: 365, def: current.leaveQuota?.SICK ?? 12, label: 'Sick leave quota' }),
      EARNED: num(q.EARNED, { min: 0, max: 365, def: current.leaveQuota?.EARNED ?? 15, label: 'Earned leave quota' }),
    };
  }

  return patch;
}
