import { Leave } from '../models.js';
import { computeBalance } from '../utils/leave.js';
import { normalizeWeekConfig } from '../utils/dates.js';

/** Yearly leave balance for one user (company quota, overridden by user.leaveQuota). */
export async function getLeaveBalance(user, year, settings) {
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const leaves = await Leave.find({
    employee: user._id,
    status: { $in: ['APPROVED', 'PENDING'] },
    from: { $lte: to },
    to: { $gte: from },
  }).lean();
  return computeBalance({
    quota: { ...settings.leaveQuota, ...(user.leaveQuota || {}) },
    leaves,
    year,
    weekConfig: normalizeWeekConfig(settings),
  });
}
