import { Router } from 'express';
import { Lead, User, Activity, AuditLog } from '../models.js';
import { protect, allow, asyncHandler } from '../middleware.js';
import { HttpError, bad, isObjectId, num, oneOf, str } from '../utils/validate.js';
import { isValidDateStr } from '../utils/dates.js';
import { parseCsv } from '../utils/csv.js';
import { xlsxToRows } from '../utils/xlsxRows.js';
import { canAssignTo, emailKey, leadFromCsvRow, leadStatusPatch, phoneKey } from '../utils/crm.js';
import { toCsv } from '../utils/csv.js';
import { audit } from '../utils/audit.js';
import { isAdmin, teamMemberIds } from '../services/scope.js';

const router = Router();
router.use(protect);

const LEAD_USERS = ['SUPER_ADMIN', 'HR_ADMIN', 'MANAGER', 'EMPLOYEE']; // everyone can keep their own leads
const LEAD_STATUS = ['NEW', 'CONTACTED', 'INTERESTED', 'NOT_INTERESTED', 'CONVERTED', 'LOST'];

/** Ids whose leads this user may see. null = all leads. */
async function leadOwners(user) {
  if (isAdmin(user)) return null;
  if (user.role === 'MANAGER') return [user._id, ...(await teamMemberIds(user))];
  return [user._id];
}

async function loadLeadFor(user, id) {
  if (!isObjectId(id)) throw bad('Invalid lead id');
  const lead = await Lead.findById(id);
  if (!lead) throw new HttpError(404, 'Lead not found');
  const owners = await leadOwners(user);
  if (owners && !owners.some((o) => String(o) === String(lead.assignedTo))) throw new HttpError(403, 'Not permitted');
  return lead;
}

function optionalDate(value, label) {
  if (!value) return undefined;
  const day = String(value).slice(0, 10);
  if (!isValidDateStr(day)) throw bad(`${label} must be a valid date`);
  return new Date(`${day}T00:00:00Z`);
}

async function optionalUser(value, label) {
  if (!value) return undefined;
  if (!isObjectId(value)) throw bad(`${label} is invalid`);
  const user = await User.findOne({ _id: value, active: true }).select('_id');
  if (!user) throw bad(`${label} was not found`);
  return user._id;
}

/**
 * Works out who a lead is assigned to.
 * Employee: themselves, or any team leader / HR / Admin (blank = themselves). Manager: self or own team (blank = self, so the lead never disappears).
 * Super Admin / HR: anyone; blank = unassigned.
 */
/** Ids an employee/manager may hand leads to besides themselves (employee: every TL, HR and Admin; manager: own team). */
async function extraAssignees(user) {
  if (user.role === 'MANAGER') return teamMemberIds(user);
  if (user.role !== 'EMPLOYEE') return [];
  const rows = await User.find({ active: true, role: { $in: ['MANAGER', 'HR_ADMIN', 'SUPER_ADMIN'] }, approvalStatus: { $nin: ['PENDING'] } }).select('_id');
  return rows.map((r) => r._id);
}

async function resolveAssignee(user, value) {
  if (!value) return ['MANAGER', 'EMPLOYEE'].includes(user.role) ? user._id : undefined;
  const target = await optionalUser(value, 'Assigned person');
  if (!canAssignTo(user, target, await extraAssignees(user))) {
    throw new HttpError(403, user.role === 'EMPLOYEE' ? 'You can hand a lead only to yourself, a team leader, HR or Admin' : 'You can assign leads only to yourself or your own team');
  }
  return target;
}

function leadFields(body, partial = false) {
  const has = (k) => body[k] !== undefined;
  const f = {};
  if (!partial || has('name')) f.name = str(body.name, { max: 120, required: true, label: 'Lead name' });
  if (has('company')) f.company = str(body.company, { max: 120 });
  if (has('email')) f.email = str(body.email, { max: 150 });
  if (has('phone')) f.phone = str(body.phone, { max: 30 });
  if (has('source')) f.source = str(body.source, { max: 60 });
  if (has('notes')) f.notes = str(body.notes, { max: 2000 });
  if (has('value')) f.value = num(body.value, { min: 0, max: 100000000000, def: 0, label: 'Deal value' });
  if (has('email')) f.emailKey = emailKey(f.email);
  if (has('phone')) f.phoneKey = phoneKey(f.phone);
  return f;
}

async function findDuplicate(fields, excludeId) {
  const or = [];
  if (fields.phoneKey) or.push({ phoneKey: fields.phoneKey });
  if (fields.emailKey) or.push({ emailKey: fields.emailKey });
  if (!or.length) return null;
  const filter = { $or: or };
  if (excludeId) filter._id = { $ne: excludeId };
  return Lead.findOne(filter).select('name company phone email status');
}

// ================================================================ Leads
/** People the current user may hand leads to (Admin/HR: everyone active, Manager: self + team, Employee: self + own team leader). */
router.get(
  '/assignees',
  allow(...LEAD_USERS),
  asyncHandler(async (req, res) => {
    const filter = { active: true, approvalStatus: { $nin: ['PENDING'] } };
    if (req.user.role === 'MANAGER') filter.$or = [{ _id: req.user._id }, { manager: req.user._id }];
    if (req.user.role === 'EMPLOYEE') filter.$or = [{ _id: req.user._id }, { role: { $in: ['MANAGER', 'HR_ADMIN', 'SUPER_ADMIN'] } }];
    res.json(await User.find(filter).select('name role designation').sort({ name: 1 }));
  }),
);

router.get(
  '/leads',
  asyncHandler(async (req, res) => {
    const owners = await leadOwners(req.user);
    const filter = owners ? { assignedTo: { $in: owners } } : {};
    res.json(await Lead.find(filter).populate('assignedTo', 'name').sort({ createdAt: -1 }).limit(100000));
  }),
);

router.post(
  '/leads',
  allow(...LEAD_USERS),
  asyncHandler(async (req, res) => {
    const fields = leadFields(req.body);
    const dup = await findDuplicate(fields);
    if (dup && !req.body.force) {
      throw new HttpError(409, req.user.role === 'EMPLOYEE' ? 'A lead with this phone/email already exists. Save anyway to add it again.' : `Possible duplicate: ${dup.name}${dup.company ? ` (${dup.company})` : ''} already has this phone/email. Save anyway to add it again.`);
    }
    const lead = await Lead.create({
      ...fields,
      // Admin/HR may assign to anyone, a manager to own team, an employee's own leads always belong to them
      assignedTo: await resolveAssignee(req.user, req.body.assignedTo),
      nextFollowUp: optionalDate(req.body.nextFollowUp, 'Follow-up date'),
      createdBy: req.user._id,
    });
    await audit(req, 'CREATE', 'Lead', lead._id);
    res.status(201).json(lead);
  }),
);

router.patch(
  '/leads/:id',
  asyncHandler(async (req, res) => {
    const lead = await loadLeadFor(req.user, req.params.id);
    lead.set(leadFields(req.body, true));
    if (req.body.status !== undefined) {
      const status = oneOf(req.body.status, LEAD_STATUS, { label: 'Status' });
      try {
        lead.set(leadStatusPatch(lead, status, str(req.body.lostReason, { max: 300 })));
      } catch (e) {
        throw bad(e.message);
      }
    }
    const before = String(lead.assignedTo || '');
    if (req.body.assignedTo !== undefined) {
      lead.assignedTo = await resolveAssignee(req.user, req.body.assignedTo);
    }
    if (req.body.nextFollowUp !== undefined) {
      lead.nextFollowUp = optionalDate(req.body.nextFollowUp, 'Follow-up date');
    }
    await lead.save();
    await audit(req, 'UPDATE', 'Lead', lead._id, { status: lead.status, ...(before !== String(lead.assignedTo || '') ? { assignedTo: String(lead.assignedTo || 'none') } : {}) });
    res.json(lead);
  }),
);

router.delete(
  '/leads/:id',
  asyncHandler(async (req, res) => {
    const lead = await loadLeadFor(req.user, req.params.id);
    await Activity.deleteMany({ lead: lead._id });
    await lead.deleteOne();
    await audit(req, 'DELETE', 'Lead', lead._id, { name: lead.name });
    res.json({ message: 'Lead deleted permanently' });
  }),
);

router.get(
  '/leads/export.csv',
  allow(...LEAD_USERS),
  asyncHandler(async (req, res) => {
    const owners = await leadOwners(req.user);
    const leads = await Lead.find(owners ? { assignedTo: { $in: owners } } : {}).populate('assignedTo', 'name').sort({ createdAt: -1 }).limit(100000);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename=leads.csv');
    res.send(
      toCsv(
        ['Name', 'Company', 'Phone', 'Email', 'Source', 'Status', 'Value', 'Owner', 'Next follow-up', 'Lost reason', 'Created'],
        leads.map((l) => [l.name, l.company, l.phone, l.email, l.source, l.status, l.value || 0, l.assignedTo?.name, l.nextFollowUp ? l.nextFollowUp.toISOString().slice(0, 10) : '', l.lostReason, l.createdAt.toISOString().slice(0, 10)]),
      ),
    );
  }),
);

router.post(
  '/leads/import',
  allow(...LEAD_USERS),
  asyncHandler(async (req, res) => {
    let rows;
    if (req.body.xlsx) {
      try {
        rows = await xlsxToRows(req.body.xlsx);
      } catch {
        throw bad('This Excel file could not be read. Save it as .xlsx (or CSV) and try again');
      }
    } else {
      rows = parseCsv(req.body.csv);
    }
    if (!rows.length) throw bad('The file is empty');
    if (rows.length > 5000) throw bad('Import at most 5000 leads per file - split bigger files');
    const assignedTo = await resolveAssignee(req.user, req.body.assignedTo);
    // Optional "Assigned To" column (e-mail or name) lets one file be split between people.
    const people = await User.find({ active: true, approvalStatus: { $nin: ['PENDING'] } }).select('_id name email');
    const allowedIds = new Set([String(req.user._id), ...(await extraAssignees(req.user)).map(String)]);
    const findPerson = (text) => {
      const key = String(text).trim().toLowerCase();
      return people.find((p) => String(p.email).toLowerCase() === key) || people.find((p) => String(p.name).trim().toLowerCase() === key);
    };
    const result = { created: 0, skipped: [] };
    const seen = new Set();
    for (let i = 0; i < rows.length; i++) {
      const line = i + 2;
      const parsed = leadFromCsvRow(rows[i]);
      if (parsed.error) {
        result.skipped.push({ line, reason: parsed.error });
        continue;
      }
      let rowOwner = assignedTo;
      const ownerKey = Object.keys(rows[i]).find((k) => ['assigned to', 'assign to', 'owner', 'assignee'].includes(k.trim().toLowerCase()));
      if (ownerKey && String(rows[i][ownerKey]).trim()) {
        const person = findPerson(rows[i][ownerKey]);
        const ok = person && (isAdmin(req.user) || allowedIds.has(String(person._id)));
        if (!ok) {
          result.skipped.push({ line, reason: `Cannot assign to "${rows[i][ownerKey]}" (person not found or not allowed)` });
          continue;
        }
        rowOwner = person._id;
      }
      const fields = { ...parsed.fields, emailKey: emailKey(parsed.fields.email), phoneKey: phoneKey(parsed.fields.phone) };
      const keys = [fields.phoneKey && `p:${fields.phoneKey}`, fields.emailKey && `e:${fields.emailKey}`].filter(Boolean);
      if (keys.some((k) => seen.has(k)) || (await findDuplicate(fields))) {
        result.skipped.push({ line, reason: `Duplicate: ${fields.name}` });
        continue;
      }
      keys.forEach((k) => seen.add(k));
      await Lead.create({ ...fields, assignedTo: rowOwner, createdBy: req.user._id });
      result.created++;
    }
    await audit(req, 'IMPORT', 'Lead', undefined, { created: result.created, skipped: result.skipped.length });
    res.json(result);
  }),
);

router.get(
  '/leads/:id/timeline',
  asyncHandler(async (req, res) => {
    const lead = await loadLeadFor(req.user, req.params.id);
    const activities = await Activity.find({ lead: lead._id }).populate('createdBy', 'name').sort({ createdAt: -1 }).limit(200);
    res.json({ lead, activities });
  }),
);

// ========================================================== Activities
router.post(
  '/activities',
  allow(...LEAD_USERS),
  asyncHandler(async (req, res) => {
    const lead = await loadLeadFor(req.user, req.body.lead);
    const nextFollowUp = optionalDate(req.body.nextFollowUp, 'Next follow-up');
    const activity = await Activity.create({
      lead: lead._id,
      type: oneOf(req.body.type, ['CALL', 'EMAIL', 'MEETING', 'NOTE', 'WHATSAPP'], { label: 'Type', def: 'NOTE' }),
      note: str(req.body.note, { max: 1000, required: true, label: 'Note' }),
      nextFollowUp,
      createdBy: req.user._id,
    });
    lead.lastContactedAt = new Date();
    lead.lastRemark = activity.note;
    lead.lastRemarkAt = new Date();
    if (nextFollowUp) {
      lead.nextFollowUp = nextFollowUp;
    }
    await lead.save();
    await audit(req, 'CREATE', 'Activity', activity._id);
    res.status(201).json(activity);
  }),
);

// ============================================ Audit log
router.get('/audit', allow('SUPER_ADMIN', 'HR_ADMIN'), asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.entity) filter.entity = String(req.query.entity).slice(0, 40);
  const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 300));
  res.json(await AuditLog.find(filter).populate('actor', 'name email').sort({ createdAt: -1 }).limit(limit));
}));

export default router;
