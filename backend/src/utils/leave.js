import { eachDate, isWorkingDay } from './dates.js';

export const QUOTA_TYPES = ['CASUAL', 'SICK', 'EARNED'];
export const LEAVE_TYPES = ['CASUAL', 'SICK', 'EARNED', 'UNPAID', 'OTHER'];

/** Working days inside a leave request (weekly offs and paid holidays do not count). */
export const leaveWorkingDates = (from, to, holidaySet, weekConfig) =>
  eachDate(from, to).filter((d) => isWorkingDay(d, holidaySet, weekConfig));

/** Yearly quota / used / pending / remaining for each leave type that has a quota. */
export function computeBalance({ quota = {}, leaves = [], year, holidaySet, weekConfig }) {
  const out = {};
  for (const type of QUOTA_TYPES) {
    out[type] = { quota: Number(quota[type] ?? 0), used: 0, pending: 0, remaining: 0 };
  }
  for (const leave of leaves) {
    if (!QUOTA_TYPES.includes(leave.type)) continue;
    if (!['APPROVED', 'PENDING'].includes(leave.status)) continue;
    const days = leaveWorkingDates(leave.from, leave.to, holidaySet, weekConfig).filter((d) =>
      d.startsWith(`${year}-`),
    ).length;
    out[leave.type][leave.status === 'APPROVED' ? 'used' : 'pending'] += days;
  }
  for (const type of QUOTA_TYPES) {
    const b = out[type];
    b.remaining = Math.max(0, b.quota - b.used - b.pending);
  }
  return out;
}
