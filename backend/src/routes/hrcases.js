import { Router } from 'express';
import { HrCase, User } from '../models.js';
import { protect, allow, asyncHandler } from '../middleware.js';
import { HttpError, bad, isObjectId, str } from '../utils/validate.js';
import { isValidDateStr, localDate } from '../utils/dates.js';
import { audit } from '../utils/audit.js';
import { canAccessEmployee, employeeScope } from '../services/scope.js';

const router = Router();
router.use(protect);

const DECIDERS = ['SUPER_ADMIN', 'HR_ADMIN']; // decide resignations, terminate, decide ZTP, close PIPs
const RAISERS = ['SUPER_ADMIN', 'HR_ADMIN', 'MANAGER']; // start a ZTP case / PIP (a manager only for their own team)
const SEVERITY = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const POPULATE = [
    { path: 'employee', select: 'name email employeeId department designation role active exitDate exitType' },
    { path: 'raisedBy', select: 'name role' },
    { path: 'decidedBy', select: 'name role' },
    { path: 'notes.by', select: 'name role' },
];

const dateOrBad = (value, label) => {
    if (!isValidDateStr(String(value || ''))) throw bad(`${label} must be a date (YYYY-MM-DD)`);
    return String(value);
};

async function loadCase(id, type) {
    if (!isObjectId(id)) throw bad('Invalid id');
    const c = await HrCase.findById(id);
    if (!c || (type && c.type !== type)) throw new HttpError(404, 'Case not found');
    return c;
}

/** The person being acted on: must exist, must not be an owner or yourself, and HR cannot act on another HR. */
async function loadTarget(req, employeeId) {
    if (!isObjectId(employeeId)) throw bad('Choose an employee');
    const target = await User.findById(employeeId);
    if (!target) throw new HttpError(404, 'Employee not found');
    if (String(target._id) === String(req.user._id)) throw bad('You cannot do this for yourself');
    if (target.role === 'SUPER_ADMIN') throw new HttpError(403, 'The CEO and Co-Founder accounts cannot be used here');
    if (req.user.role === 'HR_ADMIN' && target.role === 'HR_ADMIN') throw new HttpError(403, 'Only the CEO / Co-Founder can do this for an HR account');
    if (!(await canAccessEmployee(req.user, target._id))) throw new HttpError(403, 'You can only do this for your own team');
    return target;
}

/** Records that the person leaves on `date`; the login stops after that day (immediately when the date is today or earlier). */
async function applyExit(target, type, date, reason) {
    target.exitDate = date;
    target.exitType = type;
    target.exitReason = reason;
    if (date <= localDate()) target.active = false;
    await target.save();
}

const decided = (c, req, note) => {
    c.decidedBy = req.user._id;
    c.decidedAt = new Date();
    c.decisionNote = note || undefined;
};

// ---------------------------------------------------------------- list
router.get(
    '/',
    asyncHandler(async (req, res) => {
        const filter = await employeeScope(req.user, 'employee');
        if (['RESIGNATION', 'TERMINATION', 'ZTP', 'PIP'].includes(req.query.type)) filter.type = req.query.type;
        if (req.query.employee && isObjectId(req.query.employee)) filter.employee = req.query.employee;
        const rows = await HrCase.find(filter).populate(POPULATE).sort({ createdAt: -1 }).limit(500);
        res.json(rows);
    }),
);

// ---------------------------------------------------------------- resignation
router.post(
    '/resignation',
    asyncHandler(async (req, res) => {
        if (req.user.role === 'SUPER_ADMIN') throw new HttpError(403, 'The CEO and Co-Founder accounts cannot resign here');
        const lastWorkingDay = dateOrBad(req.body.lastWorkingDay, 'Last working day');
        if (lastWorkingDay < localDate()) throw bad('Last working day cannot be in the past');
        const reason = str(req.body.reason, { label: 'Reason', max: 1000, required: true });
        if (await HrCase.exists({ type: 'RESIGNATION', employee: req.user._id, status: { $in: ['PENDING', 'APPROVED'] } })) {
            throw new HttpError(409, 'You already have a resignation in progress');
        }
        const c = await HrCase.create({ type: 'RESIGNATION', employee: req.user._id, raisedBy: req.user._id, status: 'PENDING', reason, lastWorkingDay });
        await audit(req, 'RESIGN', 'HrCase', c._id, { lastWorkingDay });
        res.status(201).json(c);
    }),
);

router.patch(
    '/:id/withdraw',
    asyncHandler(async (req, res) => {
        const c = await loadCase(req.params.id, 'RESIGNATION');
        if (String(c.employee) !== String(req.user._id)) throw new HttpError(403, 'This is not your resignation');
        if (c.status !== 'PENDING') throw new HttpError(409, 'Only a pending resignation can be withdrawn');
        c.status = 'WITHDRAWN';
        await c.save();
        await audit(req, 'RESIGN_WITHDRAW', 'HrCase', c._id);
        res.json(c);
    }),
);

router.patch(
    '/:id/resignation-decision',
    allow(...DECIDERS),
    asyncHandler(async (req, res) => {
        const c = await loadCase(req.params.id, 'RESIGNATION');
        if (c.status !== 'PENDING') throw new HttpError(409, 'This resignation was already decided');
        const decision = req.body.decision;
        if (!['APPROVED', 'REJECTED'].includes(decision)) throw bad('Decision must be APPROVED or REJECTED');
        const target = await User.findById(c.employee);
        if (!target) throw new HttpError(404, 'Employee not found');
        if (String(target._id) === String(req.user._id)) throw new HttpError(403, 'Someone else must decide your resignation');
        if (req.user.role === 'HR_ADMIN' && target.role === 'HR_ADMIN') throw new HttpError(403, 'Only the CEO / Co-Founder can decide an HR resignation');
        if (decision === 'APPROVED') {
            if (req.body.lastWorkingDay) c.lastWorkingDay = dateOrBad(req.body.lastWorkingDay, 'Last working day');
            await applyExit(target, 'RESIGNED', c.lastWorkingDay, c.reason);
        }
        c.status = decision;
        decided(c, req, str(req.body.note, { label: 'Note', max: 1000 }));
        await c.save();
        await audit(req, `RESIGN_${decision}`, 'HrCase', c._id, { employee: String(c.employee), lastWorkingDay: c.lastWorkingDay });
        res.json(c);
    }),
);

// ---------------------------------------------------------------- termination
router.post(
    '/terminate',
    allow(...DECIDERS),
    asyncHandler(async (req, res) => {
        const target = await loadTarget(req, req.body.employee);
        const reason = str(req.body.reason, { label: 'Reason', max: 1000, required: true });
        const effective = req.body.effectiveDate ? dateOrBad(req.body.effectiveDate, 'Effective date') : localDate();
        await applyExit(target, 'TERMINATED', effective, reason);
        const c = await HrCase.create({ type: 'TERMINATION', employee: target._id, raisedBy: req.user._id, status: 'COMPLETED', reason, lastWorkingDay: effective, decidedBy: req.user._id, decidedAt: new Date() });
        await audit(req, 'TERMINATE', 'HrCase', c._id, { employee: String(target._id), effective });
        res.status(201).json(c);
    }),
);

// ---------------------------------------------------------------- ZTP (zero tolerance policy)
router.post(
    '/ztp',
    allow(...RAISERS),
    asyncHandler(async (req, res) => {
        const target = await loadTarget(req, req.body.employee);
        const severity = SEVERITY.includes(req.body.severity) ? req.body.severity : 'MEDIUM';
        const c = await HrCase.create({
            type: 'ZTP',
            employee: target._id,
            raisedBy: req.user._id,
            status: 'OPEN',
            category: str(req.body.category, { label: 'Category', max: 100, required: true }),
            severity,
            incidentDate: req.body.incidentDate ? dateOrBad(req.body.incidentDate, 'Incident date') : localDate(),
            reason: str(req.body.reason, { label: 'Description', max: 2000, required: true }),
        });
        await audit(req, 'ZTP_RAISE', 'HrCase', c._id, { employee: String(target._id), severity });
        res.status(201).json(c);
    }),
);

router.patch(
    '/:id/ztp-decision',
    allow(...DECIDERS),
    asyncHandler(async (req, res) => {
        const c = await loadCase(req.params.id, 'ZTP');
        if (c.status !== 'OPEN') throw new HttpError(409, 'This ZTP case was already decided');
        const action = req.body.action;
        if (!['WARNING', 'TERMINATE', 'NO_ACTION'].includes(action)) throw bad('Action must be WARNING, TERMINATE or NO_ACTION');
        const note = str(req.body.note, { label: 'Note', max: 1000 });
        if (action === 'TERMINATE') {
            const target = await loadTarget(req, c.employee);
            const effective = req.body.effectiveDate ? dateOrBad(req.body.effectiveDate, 'Effective date') : localDate();
            await applyExit(target, 'TERMINATED', effective, `ZTP: ${c.category}`);
            c.lastWorkingDay = effective;
            c.status = 'TERMINATED';
        } else {
            c.status = action === 'WARNING' ? 'WARNED' : 'CLOSED';
        }
        decided(c, req, note);
        await c.save();
        await audit(req, `ZTP_${action}`, 'HrCase', c._id, { employee: String(c.employee) });
        res.json(c);
    }),
);

// ---------------------------------------------------------------- PIP (performance improvement plan)
router.post(
    '/pip',
    allow(...RAISERS),
    asyncHandler(async (req, res) => {
        const target = await loadTarget(req, req.body.employee);
        const startDate = req.body.startDate ? dateOrBad(req.body.startDate, 'Start date') : localDate();
        const endDate = dateOrBad(req.body.endDate, 'End date');
        if (endDate < startDate) throw bad('End date must be after the start date');
        if (await HrCase.exists({ type: 'PIP', employee: target._id, status: 'ACTIVE' })) throw new HttpError(409, 'This person already has an active PIP');
        const c = await HrCase.create({
            type: 'PIP',
            employee: target._id,
            raisedBy: req.user._id,
            status: 'ACTIVE',
            reason: str(req.body.reason, { label: 'Reason', max: 2000, required: true }),
            goals: str(req.body.goals, { label: 'Goals', max: 3000, required: true }),
            startDate,
            endDate,
        });
        await audit(req, 'PIP_START', 'HrCase', c._id, { employee: String(target._id), endDate });
        res.status(201).json(c);
    }),
);

router.patch(
    '/:id/pip-outcome',
    allow(...DECIDERS),
    asyncHandler(async (req, res) => {
        const c = await loadCase(req.params.id, 'PIP');
        if (c.status !== 'ACTIVE') throw new HttpError(409, 'This PIP is already closed');
        const outcome = req.body.outcome;
        if (!['PASSED', 'EXTENDED', 'FAILED'].includes(outcome)) throw bad('Outcome must be PASSED, EXTENDED or FAILED');
        const note = str(req.body.note, { label: 'Note', max: 1000 });
        if (outcome === 'EXTENDED') {
            const endDate = dateOrBad(req.body.endDate, 'New end date');
            if (endDate <= c.endDate) throw bad('The new end date must be after the current one');
            c.endDate = endDate;
            c.notes.push({ by: req.user._id, at: new Date(), text: `PIP extended to ${endDate}${note ? `: ${note}` : ''}` });
        } else {
            if (outcome === 'FAILED' && req.body.terminate) {
                const target = await loadTarget(req, c.employee);
                const effective = req.body.effectiveDate ? dateOrBad(req.body.effectiveDate, 'Effective date') : localDate();
                await applyExit(target, 'TERMINATED', effective, 'PIP failed');
                c.lastWorkingDay = effective;
            }
            c.status = outcome;
            decided(c, req, note);
        }
        await c.save();
        await audit(req, `PIP_${outcome}`, 'HrCase', c._id, { employee: String(c.employee) });
        res.json(c);
    }),
);

// ---------------------------------------------------------------- review notes (ZTP / PIP)
router.post(
    '/:id/notes',
    allow(...RAISERS),
    asyncHandler(async (req, res) => {
        const c = await loadCase(req.params.id);
        if (!['ZTP', 'PIP'].includes(c.type)) throw bad('Notes are only for ZTP and PIP cases');
        if (!(await canAccessEmployee(req.user, c.employee))) throw new HttpError(403, 'Not allowed');
        c.notes.push({ by: req.user._id, at: new Date(), text: str(req.body.text, { label: 'Note', max: 1000, required: true }) });
        await c.save();
        res.status(201).json(c);
    }),
);

// ---------------------------------------------------------------- delete a record (CEO / Co-Founder only)
router.delete(
    '/:id',
    allow('SUPER_ADMIN'),
    asyncHandler(async (req, res) => {
        const c = await loadCase(req.params.id);
        await c.deleteOne();
        await audit(req, 'DELETE', 'HrCase', c._id, { type: c.type, employee: String(c.employee) });
        res.json({ message: 'Record deleted' });
    }),
);

export default router;