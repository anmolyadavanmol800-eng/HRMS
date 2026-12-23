import { Attendance, Leave, User } from '../models.js';
import { isWorkingDay, normalizeWeekConfig } from '../utils/dates.js';

/**
 * Creates ABSENT records for everyone who has no attendance row on `date`.
 * Skips weekly offs, people on approved leave and people who had not joined yet.
 * Safe to run more than once for the same day.
 */
export async function markAbsentees(date, settings) {
  if (!isWorkingDay(date, undefined, normalizeWeekConfig(settings))) {
    return { count: 0, reason: 'Non-working day' };
  }

  const people = await User.find({ active: true, role: { $ne: 'SUPER_ADMIN' } }).select('_id joiningDate');
  const joined = people.filter((p) => !p.joiningDate || p.joiningDate.toISOString().slice(0, 10) <= date);
  const ids = joined.map((p) => p._id);

  const [hasRecord, onLeave] = await Promise.all([
    Attendance.find({ date, employee: { $in: ids } }).distinct('employee'),
    Leave.find({ status: 'APPROVED', from: { $lte: date }, to: { $gte: date }, employee: { $in: ids } }).distinct('employee'),
  ]);
  const skip = new Set([...hasRecord, ...onLeave].map(String));
  const docs = ids.filter((id) => !skip.has(String(id))).map((employee) => ({ employee, date, status: 'ABSENT' }));
  if (!docs.length) return { count: 0 };

  try {
    await Attendance.insertMany(docs, { ordered: false });
    return { count: docs.length };
  } catch (err) {
    if (err.code === 11000 || err.writeErrors) return { count: docs.length - (err.writeErrors?.length || 0) };
    throw err;
  }
}
