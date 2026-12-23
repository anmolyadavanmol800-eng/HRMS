import { hhmmToMinutes, istParts } from './dates.js';

/** Minutes late after the grace period, using India time. */
export function computeLateMinutes(checkIn, shiftStart, graceMinutes = 0) {
  const late = istParts(new Date(checkIn)).minutes - hhmmToMinutes(shiftStart) - Number(graceMinutes || 0);
  return Math.max(0, late);
}

export const minutesBetween = (from, to) => Math.max(0, Math.round((new Date(to) - new Date(from)) / 60000));

/** A day shorter than the half-day threshold is a HALF_DAY, otherwise PRESENT. */
export const statusForWork = (workMinutes, halfDayHours = 4) =>
  workMinutes < Number(halfDayHours) * 60 ? 'HALF_DAY' : 'PRESENT';
