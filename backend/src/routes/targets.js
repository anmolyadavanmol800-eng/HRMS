import { Router } from 'express';
import { Target, User } from '../models.js';
import { protect, allow, asyncHandler } from '../middleware.js';
import { HttpError, bad, isObjectId } from '../utils/validate.js';
import { localDate } from '../utils/dates.js';
import { audit } from '../utils/audit.js';

const router = Router();
router.use(protect);

const MANAGERS = ['SUPER_ADMIN', 'HR_ADMIN']; // set targets, numbers and photos for others
const MAX_PHOTO_CHARS = 200 * 1024; // the browser shrinks photos to ~160px, so real ones are about 10 KB
const PERSON = 'name photo designation role active';

const monthOf = (value) => {
    const m = String(value || localDate().slice(0, 7));
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw bad('Month must look like 2026-12');
    return m;
};
const amount = (value, label) => {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || n > 1e11) throw bad(`${label} must be a number, 0 or more`);
    return Math.round(n * 100) / 100;
};
const pct = (achieved, target) => (target > 0 ? Math.min(999, Math.round((achieved / target) * 100)) : 0);
const photoOf = (value) => {
    const v = String(value || '');
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) throw bad('Choose a JPG, PNG or WEBP photo');
    if (v.length > MAX_PHOTO_CHARS) throw bad('Photo is too large - choose a smaller one');
    return v;
};
const shape = (u) => ({ _id: u._id, name: u.name, photo: u.photo || '', designation: u.designation || '', role: u.role });

/** Company target, my target and the ranking - visible to every logged-in person. */
router.get(
    '/overview',
    asyncHandler(async (req, res) => {
        const month = monthOf(req.query.month);
        const rows = await Target.find({ month }).populate('employee', PERSON);
        const company = rows.find((r) => !r.employee);
        const people = rows.filter((r) => r.employee && r.employee.active !== false);
        const board = people
            .map((r) => ({ employee: shape(r.employee), target: r.target, achieved: r.achieved, percent: pct(r.achieved, r.target) }))
            .sort((a, b) => b.achieved - a.achieved || a.employee.name.localeCompare(b.employee.name))
            .map((r, i) => ({ ...r, rank: i + 1 }));
        const achieved = board.reduce((s, r) => s + r.achieved, 0);
        const companyTarget = company?.target || 0;
        const mine = board.find((r) => String(r.employee._id) === String(req.user._id)) || null;
        res.json({
            month,
            company: { target: companyTarget, achieved, percent: pct(achieved, companyTarget), set: Boolean(company) },
            me: mine,
            board,
            canManage: MANAGERS.includes(req.user.role),
        });
    }),
);

/** Everyone with their target for the month, for the "Set targets" page. */
router.get(
    '/manage',
    allow(...MANAGERS),
    asyncHandler(async (req, res) => {
        const month = monthOf(req.query.month);
        const [rows, users] = await Promise.all([
            Target.find({ month }),
            User.find({ active: true }).select(`${PERSON} employeeId`).sort({ name: 1 }),
        ]);
        const byUser = new Map(rows.filter((r) => r.employee).map((r) => [String(r.employee._id || r.employee), r]));
        const company = rows.find((r) => !r.employee);
        res.json({
            month,
            company: { target: company?.target || 0 },
            people: users.map((u) => {
                const r = byUser.get(String(u._id));
                return { ...shape(u), employeeId: u.employeeId || '', target: r?.target || 0, achieved: r?.achieved || 0, hasRecord: Boolean(r) };
            }),
        });
    }),
);

router.put(
    '/company',
    allow(...MANAGERS),
    asyncHandler(async (req, res) => {
        const month = monthOf(req.body.month);
        const target = amount(req.body.target, 'Company target');
        await Target.findOneAndUpdate({ month, employee: null }, { $set: { target, updatedBy: req.user._id } }, { upsert: true, new: true });
        await audit(req, 'UPDATE', 'Target', month, { company: target });
        res.json({ month, target });
    }),
);

router.put(
    '/person/:id',
    allow(...MANAGERS),
    asyncHandler(async (req, res) => {
        if (!isObjectId(req.params.id)) throw bad('Invalid employee id');
        const user = await User.findById(req.params.id);
        if (!user || user.active === false) throw new HttpError(404, 'Employee not found');
        const month = monthOf(req.body.month);
        const set = { updatedBy: req.user._id };
        if (req.body.target !== undefined) set.target = amount(req.body.target, 'Target');
        if (req.body.achieved !== undefined) set.achieved = amount(req.body.achieved, 'Achieved');
        if (Object.keys(set).length === 1) throw bad('Nothing to save');
        const row = await Target.findOneAndUpdate({ month, employee: user._id }, { $set: set }, { upsert: true, new: true });
        await audit(req, 'UPDATE', 'Target', String(user._id), { month, target: row.target, achieved: row.achieved });
        res.json({ month, employee: String(user._id), target: row.target, achieved: row.achieved });
    }),
);

// ----------------------------------------------------------------- profile photo
router.get(
    '/photo',
    asyncHandler(async (req, res) => {
        const u = await User.findById(req.user._id).select('+photo');
        res.json({ photo: u?.photo || '' });
    }),
);

async function savePhoto(req, res, userId, photo) {
    const user = await User.findById(userId).select('+photo');
    if (!user) throw new HttpError(404, 'Employee not found');
    user.photo = photo;
    await user.save();
    await audit(req, 'UPDATE', 'User', String(user._id), { profilePhoto: photo ? 'set' : 'removed' });
    res.json({ photo });
}

router.put('/photo', asyncHandler(async (req, res) => savePhoto(req, res, req.user._id, photoOf(req.body.photo))));
router.delete('/photo', asyncHandler(async (req, res) => savePhoto(req, res, req.user._id, '')));
router.put(
    '/photo/:id',
    allow(...MANAGERS),
    asyncHandler(async (req, res) => {
        if (!isObjectId(req.params.id)) throw bad('Invalid employee id');
        return savePhoto(req, res, req.params.id, photoOf(req.body.photo));
    }),
);
router.delete(
    '/photo/:id',
    allow(...MANAGERS),
    asyncHandler(async (req, res) => {
        if (!isObjectId(req.params.id)) throw bad('Invalid employee id');
        return savePhoto(req, res, req.params.id, '');
    }),
);

export default router;