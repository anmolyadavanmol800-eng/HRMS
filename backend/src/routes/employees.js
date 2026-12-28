import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { User, Attendance, Payroll, PaymentHistory, Leave, Lead, PasswordReset, nextSequence } from '../models.js';
import { deleteStored } from '../storage.js';
import { protect, allow, asyncHandler } from '../middleware.js';
import { HttpError, bad, escapeRegex, isEmail, isObjectId, num, passwordProblem, str } from '../utils/validate.js';
import { isValidDateStr } from '../utils/dates.js';
import ExcelJS from 'exceljs';
import { parseCsv, toCsv } from '../utils/csv.js';
import { audit } from '../utils/audit.js';

const router = Router();
router.use(protect);

const SALARY_FIELDS = ['monthlySalary', 'basicSalary', 'hra', 'allowances', 'monthlyIncentives'];

// Salary is visible to the CEO / Co-Founder (Super Admin) only: strip it from everything this router returns to HR / TL.
router.use((req, res, next) => {
  if (req.user.role === 'SUPER_ADMIN') return next();
  const json = res.json.bind(res);
  const clean = (v) => {
    if (Array.isArray(v)) return v.map(clean);
    if (v && typeof v === 'object') {
      const o = typeof v.toJSON === 'function' ? v.toJSON() : { ...v };
      for (const k of SALARY_FIELDS) delete o[k];
      return o;
    }
    return v;
  };
  res.json = (body) => json(clean(body));
  next();
});

// SUPER_ADMIN (CEO / Co-Founder, full access) can be given only by a CEO / Co-Founder.
const CREATABLE_ROLES = ['EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN'];
const assertCanGrant = (actor, role) => {
  if (role === 'SUPER_ADMIN' && actor.role !== 'SUPER_ADMIN') throw new HttpError(403, 'Only the CEO / Co-Founder can give CEO / Co-Founder access');
};
const BCRYPT_ROUNDS = Number(process.env.BCRYPT_ROUNDS || 12);
const MAX_IMPORT_ROWS = 200;

const generatePassword = () => `${crypto.randomBytes(6).toString('base64url')}Aa1!`;

async function nextEmployeeId() {
  for (let attempt = 0; attempt < 20; attempt++) {
    const id = `EMP-${String(await nextSequence('employee')).padStart(4, '0')}`;
    if (!(await User.exists({ employeeId: id }))) return id;
  }
  throw new HttpError(500, 'Could not generate an employee ID');
}

const bool = (v) => v === true || v === 'true' || v === '1' || v === 1 || String(v).toLowerCase() === 'yes';

/** Validates the editable profile fields. With partial=true only the supplied fields are returned. */
async function buildFields(body, { partial = false, allowSalary = false } = {}) {
  const has = (key) => body[key] !== undefined;
  const fields = {};

  if (!partial || has('name')) fields.name = str(body.name, { max: 100, required: true, label: 'Name' });
  for (const key of ['department', 'designation']) {
    if (has(key)) fields[key] = str(body[key], { max: 100, label: key });
  }
  if (has('employeeId')) {
    const id = str(body.employeeId, { max: 30, label: 'Employee ID' });
    if (id) fields.employeeId = id;
  }

  const money = ['monthlySalary', 'basicSalary', 'hra', 'allowances', 'monthlyIncentives'];
  for (const key of money) {
    if (has(key) && !allowSalary) continue; // only the Super Admin may set salary
    if (has(key)) fields[key] = num(body[key], { min: 0, max: 100000000, def: 0, label: key });
  }
  if (has('active')) fields.active = bool(body.active);

  if (has('joiningDate')) {
    if (body.joiningDate) {
      const day = String(body.joiningDate).slice(0, 10);
      if (!isValidDateStr(day)) throw bad('Joining date must be a valid date');
      fields.joiningDate = new Date(`${day}T00:00:00Z`);
    } else {
      fields.joiningDate = undefined;
    }
  }

  if (has('manager')) {
    if (!body.manager) {
      fields.manager = undefined;
    } else {
      if (!isObjectId(body.manager)) throw bad('Manager is invalid');
      const manager = await User.findOne({ _id: body.manager, role: 'MANAGER', active: true }).select('_id');
      if (!manager) throw bad('Selected manager was not found or is not an active manager');
      fields.manager = manager._id;
    }
  }

  return fields;
}

const ROLE_ALIASES = { TL: 'MANAGER', 'TEAM LEADER': 'MANAGER', 'TEAM LEAD': 'MANAGER', HR: 'HR_ADMIN', ADMIN: 'HR_ADMIN', 'HR ADMIN': 'HR_ADMIN' };
const normalizeRole = (v) => {
  const key = String(v || '').trim().toUpperCase().replace(/_/g, ' ');
  return ROLE_ALIASES[key] || String(v || 'EMPLOYEE').trim().toUpperCase().replace(/ /g, '_');
};

/** Validates a role change and returns the new role (or null when nothing changes). Super Admin and HR may change roles. */
function checkRoleChange(actor, target, requested) {
  const role = normalizeRole(requested);
  if (role === target.role) return null;
  if (!['SUPER_ADMIN', 'HR_ADMIN'].includes(actor.role)) throw new HttpError(403, 'Only the CEO / Co-Founder or HR can change roles');
  if (target.role === 'SUPER_ADMIN') throw bad('The CEO / Co-Founder role cannot be changed');
  if (String(target._id) === String(actor._id)) throw bad('You cannot change your own role');
  if (!CREATABLE_ROLES.includes(role)) throw bad('Invalid role');
  assertCanGrant(actor, role);
  return role;
}

/** A person who stops being a manager/TL: their former team members are left without a manager. */
async function afterRoleChange(target, oldRole) {
  if (oldRole === 'MANAGER' && target.role !== 'MANAGER') {
    await User.updateMany({ manager: target._id }, { $unset: { manager: 1 } });
  }
}

async function createUser(actor, input, { rounds = BCRYPT_ROUNDS } = {}) {
  const role = input.role || 'EMPLOYEE';
  if (!CREATABLE_ROLES.includes(role)) throw bad('Invalid role');
  assertCanGrant(actor, role);

  const email = str(input.email, { max: 150, required: true, label: 'Email' }).toLowerCase();
  if (!isEmail(email)) throw bad('Enter a valid email address');
  if (await User.exists({ email })) throw new HttpError(409, 'An employee with this email already exists');

  const password = String(input.password || '');
  const problem = passwordProblem(password);
  if (problem) throw bad(problem);

  const fields = await buildFields(input, { allowSalary: actor.role === 'SUPER_ADMIN' });
  if (fields.employeeId && (await User.exists({ employeeId: fields.employeeId }))) {
    throw new HttpError(409, 'This employee ID is already in use');
  }

  return User.create({
    ...fields,
    employeeId: fields.employeeId || (await nextEmployeeId()),
    email,
    role,
    password: await bcrypt.hash(password, rounds),
    mustChangePassword: true,
  });
}

// ------------------------------------------------------------------ list
router.get(
  '/',
  allow('SUPER_ADMIN', 'HR_ADMIN', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const filter = req.user.role === 'MANAGER' ? { manager: req.user._id } : {};
    filter.approvalStatus = { $nin: ['PENDING'] }; // waiting registrations are shown in their own list
    if (['EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN'].includes(req.query.role)) filter.role = req.query.role;
    if (req.query.active === 'true' || req.query.active === 'false') filter.active = req.query.active === 'true';

    const q = String(req.query.q || '').trim().slice(0, 60);
    if (q) {
      const rx = new RegExp(escapeRegex(q), 'i');
      filter.$or = [{ name: rx }, { email: rx }, { employeeId: rx }, { department: rx }];
    }

    const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 500));
    const skip = Math.max(0, Number(req.query.skip) || 0);
    const [rows, total] = await Promise.all([
      User.find(filter).select('-password').populate('manager', 'name email').sort({ createdAt: -1 }).skip(skip).limit(limit),
      User.countDocuments(filter),
    ]);
    res.set('X-Total-Count', String(total));
    res.json(rows);
  }),
);

router.get(
  '/managers',
  allow('SUPER_ADMIN', 'HR_ADMIN'),
  asyncHandler(async (req, res) => {
    res.json(await User.find({ role: 'MANAGER', active: true }).select('name email department').sort({ name: 1 }));
  }),
);

// ---------------------------------------------------------------- approvals
const APPROVERS = ['SUPER_ADMIN', 'HR_ADMIN', 'MANAGER'];

router.get(
  '/pending',
  allow(...APPROVERS),
  asyncHandler(async (req, res) => {
    res.json(await User.find({ approvalStatus: 'PENDING' }).select('name email createdAt').sort({ createdAt: 1 }).limit(200));
  }),
);

router.post(
  '/:id/approve',
  allow(...APPROVERS),
  asyncHandler(async (req, res) => {
    if (!isObjectId(req.params.id)) throw bad('Invalid employee id');
    const target = await User.findById(req.params.id);
    if (!target || target.approvalStatus !== 'PENDING') throw new HttpError(404, 'No pending registration found for this person');

    const set = { active: true, approvalStatus: 'APPROVED', approvedBy: req.user._id, approvedAt: new Date() };
    const department = str(req.body.department, { max: 100 });
    const designation = str(req.body.designation, { max: 100 });
    if (department) set.department = department;
    if (designation) set.designation = designation;
    set.joiningDate = new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })}T00:00:00Z`);

    if (req.user.role === 'MANAGER') {
      set.manager = req.user._id; // a manager can only bring people into their own team
    } else if (req.body.manager) {
      if (!isObjectId(req.body.manager)) throw bad('Manager is invalid');
      const manager = await User.findOne({ _id: req.body.manager, role: 'MANAGER', active: true }).select('_id');
      if (!manager) throw bad('Selected manager was not found or is not an active manager');
      set.manager = manager._id;
    }
    if (!target.employeeId) set.employeeId = await nextEmployeeId();

    const done = await User.findOneAndUpdate({ _id: target._id, approvalStatus: 'PENDING' }, { $set: set }, { new: true }).select('-password');
    if (!done) throw new HttpError(409, 'This registration was already handled');
    await audit(req, 'APPROVE_REGISTRATION', 'User', target._id, { email: target.email });
    res.json(done);
  }),
);

router.post(
  '/:id/reject',
  allow(...APPROVERS),
  asyncHandler(async (req, res) => {
    if (!isObjectId(req.params.id)) throw bad('Invalid employee id');
    const done = await User.findOneAndUpdate(
      { _id: req.params.id, approvalStatus: 'PENDING' },
      { $set: { approvalStatus: 'REJECTED', active: false, approvedBy: req.user._id, approvedAt: new Date() } },
      { new: true },
    ).select('-password');
    if (!done) throw new HttpError(404, 'No pending registration found for this person');
    await audit(req, 'REJECT_REGISTRATION', 'User', done._id, { email: done.email });
    res.json({ message: 'Registration rejected' });
  }),
);

// ---------------------------------------------------------------- create
router.post(
  '/',
  allow('SUPER_ADMIN', 'HR_ADMIN'),
  asyncHandler(async (req, res) => {
    const user = await createUser(req.user, req.body);
    await audit(req, 'CREATE', 'User', user._id, { email: user.email, role: user.role });
    res.status(201).json(await User.findById(user._id).select('-password'));
  }),
);

// ---------------------------------------------------------------- export
const EXPORT_COLUMNS = ['name', 'email', 'employeeId', 'department', 'designation', 'role', 'managerEmail', 'joiningDate', 'status'];

async function employeeExportRows(req) {
  const filter = req.user.role === 'MANAGER' ? { manager: req.user._id } : {};
  filter.approvalStatus = { $nin: ['PENDING'] };
  const people = await User.find(filter).select('-password').populate('manager', 'email').sort({ name: 1 }).limit(5000);
  const withSalary = req.user.role === 'SUPER_ADMIN';
  const header = withSalary ? [...EXPORT_COLUMNS, 'monthlySalary'] : EXPORT_COLUMNS;
  const rows = people.map((p) => {
    const joined = p.joiningDate ? new Date(p.joiningDate).toISOString().slice(0, 10) : '';
    const base = [p.name, p.email, p.employeeId, p.department, p.designation, p.role, p.manager?.email || '', joined, p.active === false ? 'INACTIVE' : 'ACTIVE'];
    return withSalary ? [...base, p.monthlySalary || 0] : base;
  });
  return { header, rows };
}

router.get(
  '/export.csv',
  allow('SUPER_ADMIN', 'HR_ADMIN', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const { header, rows } = await employeeExportRows(req);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="employees.csv"');
    res.send(toCsv(header, rows));
  }),
);

router.get(
  '/export.xlsx',
  allow('SUPER_ADMIN', 'HR_ADMIN', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const { header, rows } = await employeeExportRows(req);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Employees');
    ws.addRow(header);
    rows.forEach((r) => ws.addRow(r));
    ws.getRow(1).font = { bold: true };
    ws.columns.forEach((c) => (c.width = 20));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="employees.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  }),
);

router.post(
  '/bulk-import',
  allow('SUPER_ADMIN', 'HR_ADMIN'),
  asyncHandler(async (req, res) => {
    let rows;
    if (req.body.xlsx) {
      try {
        const { xlsxToRows } = await import('../utils/xlsxRows.js'); // loaded only when an Excel file is uploaded
        rows = await xlsxToRows(req.body.xlsx);
      } catch {
        throw bad('This Excel file could not be read. Save it as .xlsx (or CSV) and try again');
      }
    } else {
      rows = Array.isArray(req.body.rows) ? req.body.rows : parseCsv(req.body.csv);
    }
    if (!rows.length) throw bad('No rows found. The first line must be the column headers.');
    if (rows.length > MAX_IMPORT_ROWS) throw bad(`Import up to ${MAX_IMPORT_ROWS} people at a time`);

    const created = [];
    const updated = [];
    const skipped = [];
    const managerByEmail = new Map();

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] || {};
      const line = i + 2; // spreadsheet line, header is line 1
      try {
        let manager = row.manager;
        const managerEmail = String(row.managerEmail || '').trim().toLowerCase();
        if (managerEmail) {
          if (!managerByEmail.has(managerEmail)) {
            managerByEmail.set(managerEmail, await User.findOne({ email: managerEmail, role: 'MANAGER', active: true }).select('_id'));
          }
          const found = managerByEmail.get(managerEmail);
          if (!found) throw bad(`Manager ${managerEmail} was not found`);
          manager = found._id;
        }

        // An e-mail that already exists UPDATES that person (role, department, manager ...) instead of being skipped.
        const email = String(row.email || '').trim().toLowerCase();
        const existing = email ? await User.findOne({ email }) : null;
        if (existing) {
          if (req.user.role === 'MANAGER') throw new HttpError(403, 'Only CEO / Co-Founder or HR can update existing people');
          if (existing.role === 'SUPER_ADMIN') throw new HttpError(403, 'The CEO / Co-Founder account cannot be changed by import');
          const patch = {};
          for (const key of ['name', 'department', 'designation', 'employeeId', 'joiningDate']) {
            if (row[key] !== undefined && String(row[key]).trim() !== '') patch[key] = row[key];
          }
          if (manager) patch.manager = manager;
          if (row.monthlySalary !== undefined && String(row.monthlySalary).trim() !== '') patch.monthlySalary = row.monthlySalary;
          const fields = await buildFields(patch, { partial: true, allowSalary: req.user.role === 'SUPER_ADMIN' });
          if (fields.employeeId && fields.employeeId !== existing.employeeId && (await User.exists({ employeeId: fields.employeeId }))) {
            throw new HttpError(409, 'This employee ID is already in use');
          }
          const oldRole = existing.role;
          if (row.role !== undefined && String(row.role).trim() !== '') {
            const newRole = checkRoleChange(req.user, existing, row.role);
            if (newRole) fields.role = newRole;
          }
          existing.set(fields);
          await existing.save();
          await afterRoleChange(existing, oldRole);
          updated.push({ row: line, name: existing.name, email: existing.email, role: existing.role });
          continue;
        }

        const password = String(row.password || '').trim() || generatePassword();
        const user = await createUser(
          req.user,
          { ...row, role: normalizeRole(row.role), manager, password },
          { rounds: 10 },
        );
        created.push({ row: line, name: user.name, email: user.email, employeeId: user.employeeId, temporaryPassword: password });
      } catch (err) {
        const duplicate = err.code === 11000 ? 'Duplicate email or employee ID' : null;
        skipped.push({ row: line, email: row.email || '', reason: duplicate || err.message });
      }
    }

    await audit(req, 'BULK_IMPORT', 'User', '', { created: created.length, updated: updated.length, skipped: skipped.length });
    res.status(created.length ? 201 : 200).json({ created, updated, skipped });
  }),
);

// ---------------------------------------------------------------- update
router.patch(
  '/:id',
  allow('SUPER_ADMIN', 'HR_ADMIN'),
  asyncHandler(async (req, res) => {
    if (!isObjectId(req.params.id)) throw bad('Invalid employee id');
    const target = await User.findById(req.params.id);
    if (!target) throw new HttpError(404, 'Employee not found');
    if (req.user.role === 'HR_ADMIN' && target.role === 'SUPER_ADMIN') {
      throw new HttpError(403, 'HR cannot edit the CEO / Co-Founder account');
    }

    const fields = await buildFields(req.body, { partial: true, allowSalary: req.user.role === 'SUPER_ADMIN' });
    const isSelf = String(target._id) === String(req.user._id);

    if (fields.active === false && isSelf) throw bad('You cannot deactivate your own account');
    if (fields.manager && String(fields.manager) === String(target._id)) throw bad('A person cannot be their own manager');
    if (fields.employeeId && fields.employeeId !== target.employeeId && (await User.exists({ employeeId: fields.employeeId }))) {
      throw new HttpError(409, 'This employee ID is already in use');
    }

    if (req.body.email !== undefined) {
      const email = str(req.body.email, { max: 150, required: true, label: 'Email' }).toLowerCase();
      if (!isEmail(email)) throw bad('Enter a valid email address');
      if (email !== target.email) {
        if (await User.exists({ email, _id: { $ne: target._id } })) throw new HttpError(409, 'Another account already uses this email');
        fields.email = email;
      }
    }

    const oldRole = target.role;
    if (req.body.role !== undefined) {
      const newRole = checkRoleChange(req.user, target, req.body.role);
      if (newRole) fields.role = newRole;
    }

    target.set(fields);
    await target.save();
    await afterRoleChange(target, oldRole);
    await audit(req, 'UPDATE', 'User', target._id, { fields: Object.keys(fields), ...(fields.email ? { emailChangedTo: fields.email } : {}) });
    res.json(await User.findById(target._id).select('-password').populate('manager', 'name email'));
  }),
);

const SALARY_KEYS = ['monthlySalary', 'basicSalary', 'hra', 'allowances', 'monthlyIncentives'];

/**
 * Sets an employee's salary. Super Admin: anyone. HR Admin: employees. Manager: only their own team's employees.
 * Salary is paid by attendance: each working day present counts, paid leave and holidays are not deducted.
 */
router.patch(
  '/:id/salary',
  allow('SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    if (!isObjectId(req.params.id)) throw bad('Invalid employee id');
    const target = await User.findById(req.params.id);
    if (!target) throw new HttpError(404, 'Employee not found');
    const role = req.user.role;
    if (role !== 'SUPER_ADMIN') {
      if (String(target._id) === String(req.user._id)) throw new HttpError(403, 'You cannot change your own salary');
      if (target.role !== 'EMPLOYEE') throw new HttpError(403, 'Only the Super Admin can change this salary');
      if (role === 'MANAGER' && String(target.manager) !== String(req.user._id)) throw new HttpError(403, 'You can only set salary for your own team');
    }
    if (req.body.monthlySalary === undefined) throw bad('Monthly salary is required');
    const picked = Object.fromEntries(SALARY_KEYS.filter((k) => req.body[k] !== undefined).map((k) => [k, req.body[k]]));
    const fields = await buildFields(picked, { partial: true, allowSalary: true });
    const monthly = fields.monthlySalary ?? target.monthlySalary;
    const basic = fields.basicSalary ?? target.basicSalary;
    if (monthly > 0 && basic > monthly) throw bad('Basic salary cannot be higher than the monthly salary');

    const before = target.monthlySalary;
    target.set(fields);
    await target.save();
    await audit(req, 'SET_SALARY', 'User', target._id, { from: before, to: target.monthlySalary });
    res.json(await User.findById(target._id).select('-password').populate('manager', 'name email'));
  }),
);

/** Removes the file behind a `storage://provider/key` reference. Never throws. */
async function dropSelfie(ref) {
  const m = /^storage:\/\/(local|s3|db)\/(.+)$/.exec(ref || '');
  if (!m) return;
  try {
    await deleteStored(m[2], m[1]);
  } catch {
    /* a missing file must not block the delete */
  }
}

/**
 * Permanently deletes a person and everything that belongs to them: attendance (with selfie files), leave,
 * payroll and payment history, and password-reset tokens. Their leads stay in the company's CRM as unassigned
 * so customer data is not lost; people who reported to them are left without a manager.
 * Super Admin can delete anyone except themselves and other Super Admins; HR Admin only employee accounts.
 */
router.delete(
  '/:id',
  allow('SUPER_ADMIN', 'HR_ADMIN'),
  asyncHandler(async (req, res) => {
    if (!isObjectId(req.params.id)) throw bad('Invalid employee id');
    const target = await User.findById(req.params.id).select('+seedKey');
    if (!target) throw new HttpError(404, 'Employee not found');
    if (String(target._id) === String(req.user._id)) throw bad('You cannot delete your own account');
    if (target.role === 'SUPER_ADMIN') {
      // The two owner logins (CEO, Co-Founder) stay; any other leftover admin account (e.g. admin@example.com) can be removed by an owner.
      if (req.user.role !== 'SUPER_ADMIN' || ['ADMIN', 'COFOUNDER'].includes(target.seedKey)) {
        throw new HttpError(403, 'The CEO and Co-Founder accounts cannot be deleted');
      }
    }
    if (req.user.role === 'HR_ADMIN' && target.role !== 'EMPLOYEE') throw new HttpError(403, 'HR Admin can only delete employee accounts');

    const punches = await Attendance.find({ employee: target._id });
    for (const row of punches) {
      await dropSelfie(row.selfie);
      await dropSelfie(row.checkoutSelfie);
    }
    const [att, pay, hist, leaves] = await Promise.all([
      Attendance.deleteMany({ employee: target._id }),
      Payroll.deleteMany({ employee: target._id }),
      PaymentHistory.deleteMany({ employee: target._id }),
      Leave.deleteMany({ employee: target._id }),
      PasswordReset.deleteMany({ user: target._id }),
      Lead.updateMany({ assignedTo: target._id }, { $unset: { assignedTo: 1 } }),
      User.updateMany({ manager: target._id }, { $unset: { manager: 1 } }),
    ]);
    await User.deleteOne({ _id: target._id });
    await audit(req, 'DELETE', 'User', target._id, {
      name: target.name,
      email: target.email,
      removed: { attendance: att.deletedCount, payroll: pay.deletedCount, payments: hist.deletedCount, leaves: leaves.deletedCount },
    });
    res.json({ message: `${target.name} was deleted` });
  }),
);

/** Admin sets a new temporary password; the person must change it at next sign-in. */
router.post(
  '/:id/reset-password',
  allow('SUPER_ADMIN', 'HR_ADMIN'),
  asyncHandler(async (req, res) => {
    if (!isObjectId(req.params.id)) throw bad('Invalid employee id');
    const target = await User.findById(req.params.id);
    if (!target) throw new HttpError(404, 'Employee not found');
    if (req.user.role === 'HR_ADMIN' && target.role !== 'EMPLOYEE') {
      throw new HttpError(403, 'HR Admin can only reset employee accounts');
    }
    if (String(target._id) === String(req.user._id)) throw bad('Use "Change password" for your own account');

    const temporaryPassword = String(req.body.password || '').trim() || generatePassword();
    const problem = passwordProblem(temporaryPassword);
    if (problem) throw bad(problem);

    await User.updateOne(
      { _id: target._id },
      {
        $set: {
          password: await bcrypt.hash(temporaryPassword, BCRYPT_ROUNDS),
          mustChangePassword: true,
          passwordChangedAt: new Date(),
          failedLogins: 0,
          lockUntil: null,
        },
      },
    );
    await audit(req, 'RESET_PASSWORD', 'User', target._id);
    res.json({ message: 'Temporary password set', temporaryPassword });
  }),
);

export default router;
