import { Router } from 'express';
import { Target, User } from '../models.js';
import { protect, allow, asyncHandler } from '../middleware.js';
import { HttpError, bad, isObjectId } from '../utils/validate.js';
import { localDate } from '../utils/dates.js';
import { audit } from '../utils/audit.js';

const router = Router();
router.use(protect);

const MANAGERS = ['SUPER_ADMIN', 'HR_ADMIN']; // set targets, numbers and photos for others; see the full ranking
const OWNERS = ['SUPER_ADMIN']; // only the CEO / Co-Founder see and set the company target
const RANKED = ['EMPLOYEE', 'MANAGER']; // employees and TLs / Managers have targets. CEO, Co-Founder and HR are not part of it.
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
const line = (u, r) => ({ ...shape(u), target: r?.target || 0, achieved: r?.achieved || 0, percent: pct(r?.achieved || 0, r?.target || 0) });
const sumOf = (list) => {
    const target = list.reduce((s, x) => s + x.target, 0);
    const achieved = list.reduce((s, x) => s + x.achieved, 0);
    return { target, achieved, percent: pct(achieved, target) };
};

/**
 * What the dashboard shows.
 * Everyone: own target and the PHOTOS of the top 3 (no names, no amounts of other people).
 * CEO / Co-Founder only: the company target.
 * CEO / HR: top-3 names too (the full ranking is on the Targets page).
 * TL / Manager: also their own team (members' numbers + personal + team total).
 */
router.get(
    '/overview',
    asyncHandler(async (req, res) => {
        const month = monthOf(req.query.month);
        const isAdmin = MANAGERS.includes(req.user.role);
        const rows = await Target.find({ month }).populate('employee', PERSON);
        const company = rows.find((r) => !r.employee);
        const ranked = rows.filter((r) => r.employee && r.employee.active !== false && RANKED.includes(r.employee.role));
        const board = ranked
            .map((r) => ({ employee: shape(r.employee), target: r.target, achieved: r.achieved, teamTarget: r.teamTarget || 0, percent: pct(r.achieved, r.target) }))
            .sort((a, b) => b.achieved - a.achieved || a.employee.name.localeCompare(b.employee.name))
            .map((r, i) => ({ ...r, rank: i + 1 }));
        const achieved = board.reduce((s, r) => s + r.achieved, 0);
        const companyTarget = company?.target || 0;
        const mineRow = board.find((r) => String(r.employee._id) === String(req.user._id)) || null;

        const podium = board.filter((r) => r.achieved > 0).slice(0, 3).map((r) => ({
            rank: r.rank,
            photo: r.employee.photo,
            initial: (r.employee.name.trim()[0] || '?').toUpperCase(),
            isMe: String(r.employee._id) === String(req.user._id),
            ...(isAdmin ? { name: r.employee.name } : {}),
        }));

        let team = null;
        if (req.user.role === 'MANAGER') {
            const members = (await User.find({ manager: req.user._id, active: true }).select(PERSON)).filter((u) => RANKED.includes(u.role));
            const lines = members
                .map((u) => line(u, ranked.find((r) => String(r.employee._id) === String(u._id))))
                .sort((a, b) => b.achieved - a.achieved || a.name.localeCompare(b.name));
            const personal = { target: mineRow?.target || 0, achieved: mineRow?.achieved || 0 };
            const total = sumOf([personal, ...lines]);
            const teamTarget = mineRow?.teamTarget || total.target; // set by CEO / HR; falls back to the sum of everyone's targets
            team = {
                members: lines,
                personal: { ...personal, percent: pct(personal.achieved, personal.target) },
                total: { target: teamTarget, achieved: total.achieved, percent: pct(total.achieved, teamTarget), explicit: Boolean(mineRow?.teamTarget) },
            };
        }

        res.json({
            month,
            company: OWNERS.includes(req.user.role) ? { target: companyTarget, achieved, percent: pct(achieved, companyTarget), set: Boolean(company) } : null,
            me: mineRow && { target: mineRow.target, achieved: mineRow.achieved, percent: mineRow.percent, rank: mineRow.rank, of: board.length },
            podium,
            team,
            board: isAdmin ? board : undefined,
            canManage: isAdmin,
        });
    }),
);

/** Everyone who has targets, with their numbers, for the "Set targets" page. TLs also get their team total. */
router.get(
    '/manage',
    allow(...MANAGERS),
    asyncHandler(async (req, res) => {
        const month = monthOf(req.query.month);
        const [rows, users] = await Promise.all([
            Target.find({ month }),
            User.find({ active: true }).select(`${PERSON} employeeId manager`).sort({ name: 1 }),
        ]);
        const byUser = new Map(rows.filter((r) => r.employee).map((r) => [String(r.employee._id || r.employee), r]));
        const company = rows.find((r) => !r.employee);
        const ranked = users.filter((u) => RANKED.includes(u.role));
        const people = ranked.map((u) => {
            const r = byUser.get(String(u._id));
            const out = { ...shape(u), employeeId: u.employeeId || '', target: r?.target || 0, achieved: r?.achieved || 0, teamTarget: r?.teamTarget || 0, hasRecord: Boolean(r) };
            if (u.role === 'MANAGER') {
                const members = ranked.filter((m) => m.manager && String(m.manager._id || m.manager) === String(u._id));
                const all = [u, ...members].map((m) => byUser.get(String(m._id)) || { target: 0, achieved: 0 });
                const total = sumOf(all);
                const teamTarget = r?.teamTarget || total.target;
                out.team = { members: members.length, target: teamTarget, achieved: total.achieved, percent: pct(total.achieved, teamTarget) };
            }
            return out;
        });
        res.json({ month, company: OWNERS.includes(req.user.role) ? { target: company?.target || 0 } : null, people });
    }),
);

router.put(
    '/company',
    allow(...OWNERS),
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
        if (!RANKED.includes(user.role)) throw bad('Targets are only for employees and TLs / Managers (not CEO, Co-Founder or HR)');
        const month = monthOf(req.body.month);
        const set = { updatedBy: req.user._id };
        if (req.body.target !== undefined) set.target = amount(req.body.target, 'Target');
        if (req.body.achieved !== undefined) set.achieved = amount(req.body.achieved, 'Achieved');
        if (req.body.teamTarget !== undefined) {
            if (user.role !== 'MANAGER') throw bad('A team target is only for a TL / Manager');
            set.teamTarget = amount(req.body.teamTarget, 'Team target');
        }
        if (Object.keys(set).length === 1) throw bad('Nothing to save');
        const row = await Target.findOneAndUpdate({ month, employee: user._id }, { $set: set }, { upsert: true, new: true });
        await audit(req, 'UPDATE', 'Target', String(user._id), { month, target: row.target, achieved: row.achieved, teamTarget: row.teamTarget });
        res.json({ month, employee: String(user._id), target: row.target, achieved: row.achieved, teamTarget: row.teamTarget || 0 });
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