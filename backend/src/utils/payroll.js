import { eachDate, isWorkingDay, monthRange } from './dates.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const pad = (n) => String(n).padStart(2, '0');

/**
 * The date a month's salary is paid ("YYYY-MM-DD").
 *  - Normally the 10th of the NEXT month.
 *  - A new joiner's FIRST salary (the month they joined):
 *      joined on the 1st-15th  -> 10th of next month        (e.g. joined 1-15 Dec -> 10 Jan)
 *      joined on the 16th-end  -> 10th of the month after   (e.g. joined 16-31 Dec -> 10 Feb)
 *  - CEO / Co-Founder (Super Admin) are not part of the joining rule.
 */
export function salaryDueDate({ month, year, joiningDate = null, exempt = false }) {
  let offset = 1;
  if (!exempt && joiningDate) {
    const [jy, jm, jd] = String(joiningDate).slice(0, 10).split('-').map(Number);
    if (jy === year && jm === month && jd > 15) offset = 2;
  }
  const idx = year * 12 + (month - 1) + offset;
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}-10`;
}

/**
 * Pure payroll calculation for one person and one month (no database access).
 *
 * today        "YYYY-MM-DD" in India; today and future days are never counted as absent.
 * holidaySet   Set of paid-holiday date strings.
 * weekConfig   { weeklyOff: [0], offSaturdays: [] }
 * leaves       approved leaves overlapping the month: [{ from, to, type }]
 * attendance   attendance rows for the month: [{ date, status, lateMinutes }]
 * joiningDate  "YYYY-MM-DD" or null; days before joining are not payable and not absent.
 * attendanceExempt  true = no punching required (e.g. owner); every elapsed working day counts as present.
 * A past day with a check-in but no check-out (status PENDING) is paid as PRESENT and counted in missedCheckouts.
 */
export function computePayroll({
  user,
  month,
  year,
  today,
  holidaySet = new Set(),
  weekConfig,
  leaves = [],
  attendance = [],
  settings = {},
  joiningDate = null,
  attendanceExempt = false,
  exitDate = null,
}) {
  const { start, days } = monthRange(year, month);
  const prefix = start.slice(0, 8);

  const workingDates = [];
  for (let d = 1; d <= days; d++) {
    const key = `${prefix}${pad(d)}`;
    if (isWorkingDay(key, holidaySet, weekConfig)) workingDates.push(key);
  }
  const workingSet = new Set(workingDates);

  const leaveByDate = new Map();
  for (const leave of leaves) {
    for (const day of eachDate(leave.from, leave.to)) {
      if (workingSet.has(day)) leaveByDate.set(day, leave.type === 'UNPAID' ? 'UNPAID' : 'PAID');
    }
  }
  const byDate = new Map(attendance.map((a) => [a.date, a]));

  let presentDays = 0;
  let halfDays = 0;
  let paidLeaveDays = 0;
  let unpaidLeaveDays = 0;
  let absentDays = 0;
  let lateOccurrences = 0;
  let missedCheckouts = 0;

  for (const day of workingDates) {
    if (day >= today) continue; // never charge today or future days
    if (joiningDate && day < joiningDate) continue; // not employed yet
    if (exitDate && day > exitDate) continue; // already left: nothing is counted after the last working day
    const leave = leaveByDate.get(day);
    if (leave === 'PAID') {
      paidLeaveDays++;
      continue;
    }
    if (leave === 'UNPAID') {
      unpaidLeaveDays++;
      continue;
    }
    const a = byDate.get(day);
    if (attendanceExempt) {
      presentDays++;
    } else if (a?.status === 'PRESENT') {
      presentDays++;
      if (a.lateMinutes > 0) lateOccurrences++;
    } else if (a?.status === 'HALF_DAY') {
      halfDays++;
      if (a.lateMinutes > 0) lateOccurrences++;
    } else if (a?.status === 'PENDING' && a.checkIn) {
      presentDays++;
      missedCheckouts++;
      if (a.lateMinutes > 0) lateOccurrences++;
    } else {
      absentDays++;
    }
  }

  const elapsedWorkingDays = presentDays + halfDays + paidLeaveDays + unpaidLeaveDays + absentDays;
  const monthlySalary = Math.max(0, Number(user.monthlySalary || 0));
  const totalWorkingDays = Math.max(1, workingDates.length);
  const payableDays = presentDays + halfDays * 0.5 + paidLeaveDays;
  const earningFactor = payableDays / totalWorkingDays;

  // Salary = the monthly salary that was set, paid in proportion to attendance. No component split, no incentive.
  const basicEarned = monthlySalary * earningFactor;
  const hraEarned = 0;
  const allowancesEarned = 0;
  const incentives = 0;
  const grossPay = basicEarned;

  // Salary is purely attendance based: no PF, ESI, TDS, bonus or late deductions. Net pay = gross pay.
  const netSalary = grossPay;

  return {
    payDueDate: salaryDueDate({ month, year, joiningDate, exempt: attendanceExempt }),
    monthlySalary,
    workingDays: workingDates.length,
    elapsedWorkingDays,
    presentDays,
    halfDays,
    paidLeaveDays,
    unpaidLeaveDays,
    absentDays,
    unpaidDays: absentDays + unpaidLeaveDays,
    lateOccurrences,
    missedCheckouts,
    basicEarned: round2(basicEarned),
    hraEarned: round2(hraEarned),
    allowancesEarned: round2(allowancesEarned),
    incentives: round2(incentives),
    grossPay: round2(grossPay),
    netSalary: round2(netSalary),
  };
}
