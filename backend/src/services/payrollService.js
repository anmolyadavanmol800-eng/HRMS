import { Attendance, Leave, Payroll, User } from '../models.js';
import { computePayroll } from '../utils/payroll.js';
import { eachDate, isWorkingDay, localDate, monthRange, normalizeWeekConfig } from '../utils/dates.js';
import { getSettings } from './settings.js';

const groupBy = (rows, key) => {
  const map = new Map();
  for (const row of rows) {
    const k = String(row[key]);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(row);
  }
  return map;
};

/** Approved or paid payrolls are final; everything else can be recalculated. */
export const isPayrollLocked = (p) => p.superAdminStatus === 'APPROVED' || p.paymentStatus !== 'UNPAID';

/**
 * Loads attendance and leave for the given users and returns `compute(user, opts)`,
 * which runs the payroll maths for one of them. Nothing is written to the database.
 */
async function monthContext(users, month, year) {
  const { start, end } = monthRange(year, month);
  const settings = await getSettings();
  const weekConfig = normalizeWeekConfig(settings);
  const today = localDate();
  const ids = users.map((u) => u._id);

  const [attendanceRows, leaveRows] = await Promise.all([
    Attendance.find({ employee: { $in: ids }, date: { $gte: start, $lt: end } }).lean(),
    Leave.find({ employee: { $in: ids }, status: 'APPROVED', from: { $lt: end }, to: { $gte: start } }).lean(),
  ]);
  const attendanceBy = groupBy(attendanceRows, 'employee');
  const leavesBy = groupBy(leaveRows, 'employee');

  const compute = (user, { todayOverride, extraAttendance = [] } = {}) =>
    computePayroll({
      user,
      month,
      year,
      today: todayOverride || today,
      weekConfig,
      leaves: leavesBy.get(String(user._id)) || [],
      attendance: [...(attendanceBy.get(String(user._id)) || []), ...extraAttendance],
      settings,
      joiningDate: user.joiningDate ? user.joiningDate.toISOString().slice(0, 10) : null,
      attendanceExempt: user.role === 'SUPER_ADMIN',
      exitDate: user.exitDate || null,
    });
  return { start, end, today, weekConfig, compute };
}

/**
 * Live salary view for one person: what they have earned so far this month (from real attendance, paid
 * leave not deducted) and what they will get if they are present on every remaining working day.
 */
export async function previewPayroll(user, month, year) {
  if (!(Number(user.monthlySalary) > 0)) return { salaryNotSet: true, month, year };
  const ctx = await monthContext([user], month, year);
  const sofar = ctx.compute(user);

  // Pretend the person is present on every remaining working day to get the full-month figure.
  const remaining = eachDate(ctx.start, lastDayBefore(ctx.end))
    .filter((d) => d >= ctx.today && isWorkingDay(d, undefined, ctx.weekConfig));
  const projected = remaining.length
    ? ctx.compute(user, { todayOverride: ctx.end, extraAttendance: remaining.map((date) => ({ date, status: 'PRESENT', lateMinutes: 0 })) })
    : sofar;
  return { month, year, monthlySalary: user.monthlySalary, sofar, projected, remainingWorkingDays: remaining.length, asOf: ctx.today };
}

function lastDayBefore(dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Creates or recalculates payroll for everyone with a salary. It can be run as many times as needed, even for
 * a payroll that was already approved or paid: that payroll is recalculated and goes back to a draft
 * (approval, slip release and payment status are reset; earlier payment history stays on record).
 */
export async function generatePayroll(month, year) {
  const { start: monthStart } = monthRange(year, month);
  const users = await User.find({ monthlySalary: { $gt: 0 }, $or: [{ active: true }, { exitDate: { $gte: monthStart } }] });
  const ctx = await monthContext(users, month, year);
  const existingRows = await Payroll.find({ employee: { $in: users.map((u) => u._id) }, month, year });
  const existingBy = new Map(existingRows.map((p) => [String(p.employee), p]));

  const generated = [];
  const skipped = []; // kept for the API shape: nothing is skipped any more

  for (const user of users) {
    const existing = existingBy.get(String(user._id));
    const data = ctx.compute(user);
    const workflow = {
      managerStatus: user.manager ? 'PENDING' : 'NOT_REQUIRED',
      superAdminStatus: 'PENDING',
      managerReviewedBy: undefined,
      approvedBy: undefined,
      publishedAt: undefined,
      slipReleased: false,
      slipReleasedBy: undefined,
      paymentStatus: 'UNPAID',
      paymentDate: undefined,
      paymentReference: undefined,
    };

    if (existing) {
      existing.set({ ...data, ...workflow });
      await existing.save();
      generated.push(existing);
    } else {
      generated.push(await Payroll.create({ employee: user._id, month, year, ...data, ...workflow }));
    }
  }
  return { generated, skipped };
}
