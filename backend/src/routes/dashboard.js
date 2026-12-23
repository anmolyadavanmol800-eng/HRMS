import { Router } from 'express';
import { Attendance, Lead, Leave, Payroll, User } from '../models.js';
import { protect, asyncHandler } from '../middleware.js';
import { addDays, localDate } from '../utils/dates.js';
import { getSettings } from '../services/settings.js';
import { isAdmin, teamMemberIds, visibleEmployeeIds } from '../services/scope.js';

const router = Router();
router.use(protect);

/** Everything the home screen needs in one request. */
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const user = req.user;
    const settings = await getSettings();
    const today = localDate();
    const year = Number(today.slice(0, 4));
    const monthStart = `${today.slice(0, 8)}01`;

    // ---- personal block (every role)
    const [todayRecord, monthRecords] = await Promise.all([
      Attendance.findOne({ employee: user._id, date: today }),
      Attendance.find({ employee: user._id, date: { $gte: monthStart, $lte: today } }).select('status lateMinutes workMinutes'),
    ]);

    const me = {
      today: todayRecord
        ? { status: todayRecord.status, checkIn: todayRecord.checkIn, checkOut: todayRecord.checkOut, lateMinutes: todayRecord.lateMinutes }
        : null,
      presentDaysThisMonth: monthRecords.filter((r) => r.status === 'PRESENT').length,
      halfDaysThisMonth: monthRecords.filter((r) => r.status === 'HALF_DAY').length,
      lateDaysThisMonth: monthRecords.filter((r) => r.lateMinutes > 0).length,
    };

    const base = {
      role: user.role,
      shift: { start: settings.shiftStart, end: settings.shiftEnd },
      me,
    };
    if (user.role === 'EMPLOYEE') return res.json(base);

    // ---- team / company block (managers and admins)
    const ids = isAdmin(user) ? await User.find({ active: true }).distinct('_id') : await teamMemberIds(user);
    const trendFrom = addDays(today, -13);

    const [checkedInToday, lateToday, onLeaveToday, pendingLeaves, pendingCorrections, trendRows, leadStages] =
      await Promise.all([
        Attendance.countDocuments({ date: today, employee: { $in: ids }, checkIn: { $exists: true } }),
        Attendance.countDocuments({ date: today, employee: { $in: ids }, checkIn: { $exists: true }, lateMinutes: { $gt: 0 } }),
        Leave.countDocuments({ status: 'APPROVED', from: { $lte: today }, to: { $gte: today }, employee: { $in: ids } }),
        (user.role === 'MANAGER' ? Promise.resolve(0) : Leave.countDocuments({ status: 'PENDING', employee: { $in: ids, $ne: user._id } })),
        Attendance.countDocuments({ 'correctionRequest.status': 'PENDING', employee: { $in: ids, $ne: user._id } }),
        Attendance.aggregate([
          { $match: { date: { $gte: trendFrom, $lte: today }, employee: { $in: ids }, checkIn: { $exists: true } } },
          { $group: { _id: '$date', present: { $sum: 1 }, late: { $sum: { $cond: [{ $gt: ['$lateMinutes', 0] }, 1, 0] } } } },
        ]),
        Lead.aggregate([
          ...(isAdmin(user) ? [] : [{ $match: { assignedTo: { $in: [user._id, ...ids] } } }]), // managers only see their team's leads
          { $group: { _id: '$status', count: { $sum: 1 }, value: { $sum: '$value' } } },
        ]),
      ]);

    const byDate = new Map(trendRows.map((r) => [r._id, r]));
    const trend = [];
    for (let i = 13; i >= 0; i--) {
      const date = addDays(today, -i);
      const row = byDate.get(date);
      trend.push({ date, present: row?.present || 0, late: row?.late || 0 });
    }

    let pendingPayroll = 0;
    if (user.role === 'SUPER_ADMIN') pendingPayroll = await Payroll.countDocuments({ superAdminStatus: 'PENDING' });

    const visible = await visibleEmployeeIds(user);
    res.json({
      ...base,
      team: {
        scope: visible === null ? 'company' : 'team',
        checkedInToday,
        lateToday,
        onLeaveToday,
      },
      approvals: { leaves: pendingLeaves, corrections: pendingCorrections, payroll: pendingPayroll },
      trend,
      leadStages,
    });
  }),
);

export default router;
