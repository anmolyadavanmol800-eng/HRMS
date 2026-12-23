import { Router } from 'express';
import ExcelJS from 'exceljs';
import { drawLogo, drawStamp, drawWatermark } from '../utils/logo.js';
import PDFDocument from 'pdfkit';
import { Payroll, PaymentHistory, User } from '../models.js';
import { protect, allow, asyncHandler } from '../middleware.js';
import { HttpError, bad, isObjectId } from '../utils/validate.js';
import { isValidDateStr, istParts } from '../utils/dates.js';
import { toCsv } from '../utils/csv.js';
import { salaryDueDate } from '../utils/payroll.js';
import { audit } from '../utils/audit.js';
import { getSettings } from '../services/settings.js';
import { generatePayroll, previewPayroll } from '../services/payrollService.js';
import { canAccessEmployee, teamMemberIds } from '../services/scope.js';

const router = Router();
router.use(protect);

// Salary is confidential: only the CEO / Co-Founder (Super Admin) can see or run payroll.
// Everyone else (HR, Manager/TL, employees) sees at most their OWN released slip.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dueLabel = (d) => { const [y, m, day] = String(d).split('-').map(Number); return `${day} ${MONTHS[m - 1]} ${y}`; };
const inr = (n) => `INR ${Number(n || 0).toFixed(2)}`;

function readPeriod(source) {
  const month = Number(source.month);
  const year = Number(source.year);
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2000 || year > 2100) {
    throw bad('Valid month and year are required');
  }
  return { month, year };
}

function currentPeriod() {
  const { year, month } = istParts();
  return { year, month };
}

const EMPLOYEE_FIELDS = 'name employeeId department designation monthlySalary joiningDate role';

/** Salary due date for a payroll row; older rows saved before this rule existed are worked out on the fly. */
const withDueDate = (doc) => {
  const p = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  if (!p.payDueDate) {
    const e = p.employee && typeof p.employee === 'object' ? p.employee : {};
    p.payDueDate = salaryDueDate({
      month: p.month, year: p.year,
      joiningDate: e.joiningDate ? new Date(e.joiningDate).toISOString().slice(0, 10) : null,
      exempt: e.role === 'SUPER_ADMIN',
    });
  }
  return p;
};

// ---------------------------------------------------------------- lists
/** Live "salary so far" for this month: own by default, or ?employee=<id> for reviewers who may see that person. */
router.get(
  '/preview',
  allow('SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    const { month, year } = req.query.month ? readPeriod(req.query) : currentPeriod();
    let target = req.user;
    if (req.query.employee && String(req.query.employee) !== String(req.user._id)) {
      if (!isObjectId(req.query.employee) || !(await canAccessEmployee(req.user, req.query.employee))) {
        throw new HttpError(403, 'Not permitted');
      }
      target = await User.findById(req.query.employee);
      if (!target) throw new HttpError(404, 'Employee not found');
    }
    res.json({ employee: { _id: target._id, name: target.name }, ...(await previewPayroll(target, month, year)) });
  }),
);

router.get(
  '/mine',
  asyncHandler(async (req, res) => {
    // An employee only sees a slip after HR / Admin / their Manager released it.
    const rows = await Payroll.find({ employee: req.user._id, superAdminStatus: 'APPROVED', slipReleased: true }).sort({ year: -1, month: -1 });
    res.json(rows.map((p) => withDueDate({ ...(typeof p.toObject === 'function' ? p.toObject() : p), employee: { joiningDate: req.user.joiningDate, role: req.user.role } })));
  }),
);

router.get(
  '/',
  allow('SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    const filter = {};
    if (req.user.role === 'MANAGER') filter.employee = { $in: await teamMemberIds(req.user) };
    if (req.query.month) filter.month = Number(req.query.month);
    if (req.query.year) filter.year = Number(req.query.year);

    const rows = await Payroll.find(filter)
      .populate('employee', EMPLOYEE_FIELDS)
      .populate('managerReviewedBy', 'name')
      .populate('approvedBy', 'name')
      .sort({ year: -1, month: -1, createdAt: -1 })
      .limit(1000);
    res.json(rows.map(withDueDate));
  }),
);

// ------------------------------------------------------------- workflow
router.post(
  '/generate',
  allow('SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    const { month, year } = readPeriod(req.body);
    const { generated, skipped } = await generatePayroll(month, year);
    await audit(req, 'GENERATE', 'Payroll', `${year}-${month}`, { generated: generated.length, skipped: skipped.length });
    res.json({
      message: 'Attendance-based payroll drafts generated',
      count: generated.length,
      skippedCount: skipped.length,
      skipped,
    });
  }),
);

// Deletes payroll history: one payslip, or every payslip of a month (CEO / Co-Founder only; cannot be undone).
router.delete(
  '/',
  allow('SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    const { month, year } = readPeriod(req.query);
    const rows = await Payroll.find({ month, year }).select('_id');
    const ids = rows.map((r) => r._id);
    await PaymentHistory.deleteMany({ payroll: { $in: ids } });
    const del = await Payroll.deleteMany({ _id: { $in: ids } });
    await audit(req, 'DELETE_MONTH', 'Payroll', `${year}-${month}`, { deleted: del.deletedCount ?? ids.length });
    res.json({ message: 'Payroll history deleted', count: del.deletedCount ?? ids.length });
  }),
);

router.delete(
  '/:id',
  allow('SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    if (!isObjectId(req.params.id)) throw bad('Invalid payroll id');
    const p = await Payroll.findById(req.params.id);
    if (!p) throw new HttpError(404, 'Payroll not found');
    await PaymentHistory.deleteMany({ payroll: p._id });
    await p.deleteOne();
    await audit(req, 'DELETE', 'Payroll', p._id, { employee: String(p.employee), month: p.month, year: p.year });
    res.json({ message: 'Payroll deleted' });
  }),
);

router.patch(
  '/:id/approve',
  allow('SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    const p = await Payroll.findById(req.params.id);
    if (!p) throw new HttpError(404, 'Payroll not found');
    if (!['APPROVED', 'REJECTED'].includes(req.body.status)) throw bad('Invalid approval status');
    if (p.superAdminStatus !== 'PENDING') throw new HttpError(409, 'Payroll is already finalized');

    p.superAdminStatus = req.body.status;
    p.approvedBy = req.user._id;
    if (req.body.status === 'APPROVED') {
      p.publishedAt = new Date();
      p.slipReleased = true; // employee can see/download the slip as soon as payroll is finally approved (Admin/HR can still hide it)
      p.slipReleasedBy = req.user._id;
    }
    await p.save();

    await audit(req, 'APPROVE', 'Payroll', p._id, { status: p.superAdminStatus });
    res.json(p);
  }),
);

/** Admin / HR / the person's Manager lets (or stops) an employee view and download their salary slip PDF. */
router.patch(
  '/:id/release',
  allow('SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    if (!isObjectId(req.params.id)) throw bad('Invalid payroll id');
    const p = await Payroll.findById(req.params.id);
    if (!p) throw new HttpError(404, 'Payroll not found');
        if (p.superAdminStatus !== 'APPROVED') throw new HttpError(409, 'The salary slip can be released only after final approval');
    p.slipReleased = req.body.released !== false;
    p.slipReleasedBy = req.user._id;
    await p.save();
    await audit(req, p.slipReleased ? 'RELEASE_SLIP' : 'HOLD_SLIP', 'Payroll', p._id);
    res.json(p);
  }),
);

router.patch(
  '/:id/payment',
  allow('SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    const p = await Payroll.findById(req.params.id);
    if (!p) throw new HttpError(404, 'Payroll not found');
    if (p.superAdminStatus !== 'APPROVED') throw bad('Approve payroll before marking payment');
    if (!['PAID', 'UNPAID', 'ON_HOLD'].includes(req.body.paymentStatus)) throw bad('Invalid payment status');

    let paymentDate;
    if (req.body.paymentStatus === 'PAID') {
      const day = req.body.paymentDate ? String(req.body.paymentDate).slice(0, 10) : null;
      if (day && !isValidDateStr(day)) throw bad('Payment date must be a valid date');
      paymentDate = day ? new Date(`${day}T00:00:00Z`) : new Date();
    }
    p.paymentStatus = req.body.paymentStatus;
    p.paymentDate = paymentDate;
    p.paymentReference = String(req.body.paymentReference || '').slice(0, 100);
    await p.save();
    await PaymentHistory.create({
      payroll: p._id,
      employee: p.employee,
      status: p.paymentStatus,
      amount: p.netSalary,
      paymentDate: p.paymentDate,
      reference: p.paymentReference,
      updatedBy: req.user._id,
    });
    await audit(req, 'PAYMENT', 'Payroll', p._id, { status: p.paymentStatus });
    res.json(p);
  }),
);

router.get(
  '/:id/payment-history',
  asyncHandler(async (req, res) => {
    if (!isObjectId(req.params.id)) throw bad('Invalid payroll id');
    const p = await Payroll.findById(req.params.id);
    if (!p) throw new HttpError(404, 'Payroll not found');
    if (req.user.role !== 'SUPER_ADMIN') throw new HttpError(403, 'Not allowed');
    res.json(await PaymentHistory.find({ payroll: p._id }).populate('updatedBy', 'name').sort({ createdAt: -1 }));
  }),
);

// -------------------------------------------------------------- exports
async function periodRows(req) {
  const { month, year } = readPeriod(req.query);
  const rows = await Payroll.find({ month, year }).populate('employee', 'name employeeId department').sort({ createdAt: 1 });
  return { rows, month, year };
}

const EXPORT_HEADERS = [
  'Employee ID', 'Employee', 'Department', 'Month', 'Year', 'Salary due date', 'Monthly salary', 'Working days', 'Present', 'Half days',
  'Paid leave', 'Unpaid leave', 'Absent', 'Net salary', 'Payment status', 'Payment date', 'Payment reference',
];
const exportRow = (p) => [
  p.employee?.employeeId || '', p.employee?.name || '', p.employee?.department || '', p.month, p.year,
  withDueDate(p).payDueDate, p.monthlySalary || 0, p.workingDays || 0, p.presentDays || 0, p.halfDays || 0,
  p.paidLeaveDays || 0, p.unpaidLeaveDays || 0, p.absentDays || 0, p.netSalary || 0,
  p.paymentStatus || 'UNPAID', p.paymentDate ? p.paymentDate.toISOString().slice(0, 10) : '', p.paymentReference || '',
];

router.get(
  '/export.xlsx',
  allow('SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    const { rows, month, year } = await periodRows(req);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Payroll');
    ws.addRow(EXPORT_HEADERS);
    for (const p of rows) ws.addRow(exportRow(p));
    // totals only for the salary columns (monthly salary, net salary)
    const totals = new Array(EXPORT_HEADERS.length).fill('');
    totals[1] = 'TOTAL';
    for (const col of [6, 13]) totals[col] = rows.reduce((sum, p) => sum + Number(exportRow(p)[col] || 0), 0);
    ws.addRow(totals);
    ws.getRow(1).font = { bold: true };
    ws.getRow(ws.rowCount).font = { bold: true };
    ws.columns.forEach((c) => (c.width = 16));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="payroll-${year}-${month}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  }),
);

router.get(
  '/export',
  allow('SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    const { rows, month, year } = await periodRows(req);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="payroll-${year}-${month}.csv"`);
    res.send(toCsv(EXPORT_HEADERS, rows.map(exportRow)));
  }),
);

// -------------------------------------------------------------- payslip
router.get(
  '/:id/payslip',
  asyncHandler(async (req, res) => {
    if (!isObjectId(req.params.id)) throw bad('Invalid payroll id');
    const p = await Payroll.findById(req.params.id).populate('employee', 'name employeeId department designation email joiningDate role');
    if (!p) throw new HttpError(404, 'Payslip not found');
    if (req.user.role !== 'SUPER_ADMIN' && String(p.employee._id) !== String(req.user._id)) throw new HttpError(403, 'Not allowed');
    if (p.superAdminStatus !== 'APPROVED') throw new HttpError(403, 'Payslip will be available after final approval');
    if (req.user.role !== 'SUPER_ADMIN' && !p.slipReleased) throw new HttpError(403, 'Your salary slip is not available yet.');

    const s = await getSettings();
    const label = `${MONTHS[p.month - 1]} ${p.year}`;
    const safeName = String(p.employee.employeeId || p.employee.name).replace(/[^A-Za-z0-9_-]+/g, '-');
    const filename = `Payslip-${safeName}-${p.year}-${String(p.month).padStart(2, '0')}.pdf`;

    const doc = new PDFDocument({ size: 'A4', margins: { top: 48, left: 48, right: 48, bottom: 20 } });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.view ? 'inline' : 'attachment'}; filename="${filename}"`);
    doc.pipe(res);
    drawWatermark(doc); // company board + stamp behind the content

    let y = 55;
    const hasLogo = drawLogo(doc, 55, y - 6, 52);
    const textX = hasLogo ? 118 : 55;
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(22).text(String(s.companyName).toUpperCase(), textX, y, { width: 540 - textX });
    y += 30;
    doc.font('Helvetica').fontSize(10).fillColor('#64748b').text('EMPLOYEE SALARY SLIP', textX, y);
    if (s.companyAddress) {
      y += 14;
      doc.text(s.companyAddress, textX, y, { width: 540 - textX });
    }
    y += Math.max(22, hasLogo ? 30 : 22);
    doc.moveTo(55, y).lineTo(540, y).strokeColor('#cbd5e1').stroke();
    y += 14;
    doc.font('Helvetica-Bold').fontSize(13).fillColor('#0f172a').text(`Pay period: ${label}`, 55, y);
    y += 28;

    const line = (name, value, bold = false) => {
      doc.font('Helvetica').fontSize(10).fillColor('#475569').text(name, 55, y, { width: 260, lineBreak: false });
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fillColor('#0f172a').text(String(value), 320, y, { width: 220, align: 'right', lineBreak: false });
      y += 18;
    };
    const section = (title) => {
      y += 6;
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#0f172a').text(title, 55, y);
      y += 20;
    };

    section('Employee');
    line('Name', p.employee.name);
    line('Employee ID', p.employee.employeeId || '-');
    line('Department', p.employee.department || '-');
    line('Designation', p.employee.designation || '-');
    line('Monthly salary', inr(p.monthlySalary));
    line('Salary payable on', dueLabel(withDueDate(p).payDueDate));

    section('Attendance');
    line('Working days in month', p.workingDays);
    line('Present days', p.presentDays);
    line('Half days', p.halfDays || 0);
    line('Paid leave days', p.paidLeaveDays || 0);
    line('Unpaid leave days', p.unpaidLeaveDays || 0);
    line('Absent days', p.absentDays || 0);
    line('Late occurrences', p.lateOccurrences || 0);

    y += 8;
    doc.rect(55, y, 485, 40).fill('#eff6ff');
    doc.fillColor('#1e3a8a').font('Helvetica-Bold').fontSize(13).text('NET SALARY', 70, y + 13, { lineBreak: false });
    doc.text(inr(p.netSalary), 320, y + 13, { width: 205, align: 'right', lineBreak: false });

    // company stamp + signature under the net salary box (transparent, so it reads like a real stamp)
    drawStamp(doc, y + 40 + 8, Math.min(80, 800 - (y + 48)));

    doc.font('Helvetica').fontSize(8).fillColor('#64748b').text(
      'System generated payslip. Valid after final payroll approval. Not a digitally signed statutory document.',
      55,
      806,
      { width: 485, align: 'center', lineBreak: false },
    );
    doc.end();
  }),
);

export default router;
