import { Router } from 'express';
import { Leave, User } from '../models.js';
import { protect, allow, asyncHandler } from '../middleware.js';
import { HttpError, bad, isObjectId, str } from '../utils/validate.js';
import { isValidDateStr, normalizeWeekConfig, istParts } from '../utils/dates.js';
import { leaveWorkingDates } from '../utils/leave.js';
import { audit } from '../utils/audit.js';
import { getSettings } from '../services/settings.js';
import { getLeaveBalance } from '../services/leaveBalance.js';
import { canAccessEmployee, employeeScope } from '../services/scope.js';

const router = Router();
router.use(protect);

// Only Admin / HR decide leave (and whether it is paid or unpaid).
const REVIEWERS = ['SUPER_ADMIN', 'HR_ADMIN'];

/** A reviewer may not approve their own request (the Super Admin has nobody above them). */
function assertNotSelfReview(req, ownerId) {
  if (String(ownerId) === String(req.user._id) && req.user.role !== 'SUPER_ADMIN') {
    throw new HttpError(403, 'You cannot review your own request');
  }
}

// ============================================================== Leave
router.get(
  '/leaves',
  asyncHandler(async (req, res) => {
    const filter = await employeeScope(req.user);
    res.json(
      await Leave.find(filter).populate('employee', 'name employeeId').populate('reviewedBy', 'name').sort({ createdAt: -1 }).limit(500),
    );
  }),
);

/** Leave balance for the signed-in user, or (for reviewers) for ?employee=<id>. */
router.get(
  '/leave-balance',
  asyncHandler(async (req, res) => {
    let target = req.user;
    if (req.query.employee && String(req.query.employee) !== String(req.user._id)) {
      if (!isObjectId(req.query.employee) || !(await canAccessEmployee(req.user, req.query.employee))) {
        throw new HttpError(403, 'Not permitted');
      }
      target = await User.findById(req.query.employee);
      if (!target) throw new HttpError(404, 'Employee not found');
    }
    const year = Number(req.query.year) || istParts().year;
    res.json({ year, balance: await getLeaveBalance(target, year, await getSettings()) });
  }),
);

router.post(
  '/leaves',
  asyncHandler(async (req, res) => {
    const { from, to } = req.body;
    if (!isValidDateStr(from) || !isValidDateStr(to) || to < from) throw bad('Valid leave dates are required (to-date cannot be before from-date)');
    // The employee never picks a type: Admin/HR decide paid or unpaid when approving.
    const type = 'CASUAL';
    const reason = str(req.body.reason, { max: 500, label: 'Reason' });

    const settings = await getSettings();
    let workDates;
    try {
      workDates = leaveWorkingDates(from, to, undefined, normalizeWeekConfig(settings));
    } catch {
      throw bad('A single leave request can cover at most one year');
    }
    if (!workDates.length) throw bad('The selected dates are all weekly offs or holidays - no leave is needed');

    const overlap = await Leave.exists({
      employee: req.user._id,
      status: { $in: ['PENDING', 'APPROVED'] },
      from: { $lte: to },
      to: { $gte: from },
    });
    if (overlap) throw new HttpError(409, 'A pending or approved leave already overlaps these dates');

    const leave = await Leave.create({ employee: req.user._id, from, to, type, reason, days: workDates.length });
    await audit(req, 'CREATE', 'Leave', leave._id, { from, to, type });
    res.status(201).json(leave);
  }),
);

router.patch(
  '/leaves/:id/review',
  allow(...REVIEWERS),
  asyncHandler(async (req, res) => {
    const leave = await Leave.findById(req.params.id);
    if (!leave) throw new HttpError(404, 'Leave not found');
    if (!(await canAccessEmployee(req.user, leave.employee))) throw new HttpError(403, 'Not your team member');
    assertNotSelfReview(req, leave.employee);
    if (!['APPROVED', 'REJECTED'].includes(req.body.status)) throw bad('Invalid review status');
    if (leave.status !== 'PENDING') throw new HttpError(409, 'Leave request already reviewed');

    leave.status = req.body.status;
    if (leave.status === 'APPROVED') {
      if (typeof req.body.paid !== 'boolean') throw bad('Choose whether this leave is paid or unpaid');
      leave.type = req.body.paid ? (leave.type === 'UNPAID' ? 'CASUAL' : leave.type) : 'UNPAID';
    }
    leave.reviewedBy = req.user._id;
    await leave.save();
    await audit(req, 'REVIEW', 'Leave', leave._id, { status: leave.status, type: leave.type });
    res.json(leave);
  }),
);

router.delete(
  '/leaves/:id',
  asyncHandler(async (req, res) => {
    const leave = await Leave.findById(req.params.id);
    if (!leave) throw new HttpError(404, 'Leave not found');
    if (String(leave.employee) !== String(req.user._id)) throw new HttpError(403, 'You can only cancel your own leave');
    if (leave.status !== 'PENDING') throw new HttpError(409, 'Only pending requests can be cancelled');
    await leave.deleteOne();
    await audit(req, 'CANCEL', 'Leave', leave._id);
    res.json({ message: 'Leave request cancelled' });
  }),
);

export default router;
