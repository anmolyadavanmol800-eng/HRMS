import { Router } from 'express';
import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';
import { Attendance, Leave, User } from '../models.js';
import { protect, allow, asyncHandler } from '../middleware.js';
import { checkOutOutcome, geofenceCheck, geofenceConfigured, readPunch } from '../utils/punch.js';
import { HttpError, bad, isObjectId } from '../utils/validate.js';
import {
  eachDate,
  hhmmToMinutes,
  isValidDateStr,
  isWeeklyOff,
  istParts,
  localDate,
  monthRange,
  normalizeWeekConfig,
} from '../utils/dates.js';
import { computeLateMinutes, minutesBetween, statusForWork } from '../utils/attendance.js';
import { toCsv } from '../utils/csv.js';
import { audit } from '../utils/audit.js';
import { getSettings } from '../services/settings.js';
import { markAbsentees } from '../services/absent.js';
import { canAccessEmployee, employeeScope } from '../services/scope.js';
import { storeDataUrl, signedDownload, localFilePath, readDbFile, deleteStored } from '../storage.js';

const router = Router();
router.use(protect);

const ALL_ROLES = ['EMPLOYEE', 'MANAGER', 'HR_ADMIN', 'SUPER_ADMIN'];
const TEAM_ROLES = ['SUPER_ADMIN', 'HR_ADMIN', 'MANAGER'];
const IST_TIME = { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true };

const istTime = (d) => (d ? new Date(d).toLocaleTimeString('en-IN', IST_TIME) : '');

/** Reads month/year from the query string, defaulting to the current month in India. */
function monthFromQuery(query) {
  const today = istParts();
  const month = Number(query.month) || today.month;
  const year = Number(query.year) || today.year;
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2000 || year > 2100) {
    throw bad('Valid month and year are required');
  }
  return { month, year };
}

function ensureGeofenceConfigured(s) {
  if (!geofenceConfigured(s)) {
    throw new HttpError(503, 'Office location is not set up yet. Ask an admin to set it in Settings (use "Use my current location").');
  }
}

// --------------------------------------------------------------- punch
router.post(
  '/check-in',
  allow(...ALL_ROLES),
  asyncHandler(async (req, res) => {
    const { lat, lng, accuracy, selfie } = readPunch(req.body);
    const s = await getSettings();
    ensureGeofenceConfigured(s);

    const fence = geofenceCheck({ lat, lng }, s, accuracy);
    if (!fence.inside) throw new HttpError(403, `You are outside the office area (${Math.round(fence.distance)} m away, allowed ${s.radius} m)`);

    const date = localDate();
    const existing = await Attendance.findOne({ employee: req.user._id, date });
    if (existing?.checkIn) throw new HttpError(409, 'Already checked in today');

    const now = new Date();
    const selfieRef = await storeDataUrl(selfie, 'attendance');
    let record;
    try {
      // Only matches a row that has no check-in yet (e.g. an auto-marked ABSENT row). If a row with a check-in
      // exists (double click / two devices), the upsert hits the unique index and we answer 409.
      record = await Attendance.findOneAndUpdate(
        { employee: req.user._id, date, checkIn: null },
        {
          $set: {
            checkIn: now,
            checkInLocation: { lat, lng, distance: Math.round(fence.distance) },
            selfie: selfieRef,
            status: 'PRESENT', // present the moment they check in; check-out can still turn a very short day into a half day
            lateMinutes: computeLateMinutes(now, s.shiftStart, s.lateGraceMinutes),
          },
        },
        { upsert: true, new: true },
      );
    } catch (err) {
      if (err?.code === 11000) throw new HttpError(409, 'Already checked in today');
      throw err;
    }
    res.status(201).json(record);
  }),
);

router.post(
  '/check-out',
  allow(...ALL_ROLES),
  asyncHandler(async (req, res) => {
    const { lat, lng, accuracy, selfie } = readPunch(req.body);
    const s = await getSettings();
    ensureGeofenceConfigured(s);

    const fence = geofenceCheck({ lat, lng }, s, accuracy);
    if (!fence.inside) throw new HttpError(403, `Check-out must be done from inside the office area (${Math.round(fence.distance)} m away, allowed ${s.radius} m)`);

    const date = localDate();
    const record = await Attendance.findOne({ employee: req.user._id, date });
    const outcome = checkOutOutcome(record, new Date(), s);
    const selfieRef = await storeDataUrl(selfie, 'attendance');

    // Conditional update: a second simultaneous check-out finds checkOut already set and gets 409.
    const updated = await Attendance.findOneAndUpdate(
      { _id: record._id, checkOut: null },
      { $set: { ...outcome, checkOutLocation: { lat, lng, distance: Math.round(fence.distance) }, checkoutSelfie: selfieRef } },
      { new: true },
    );
    if (!updated) throw new HttpError(409, 'Already checked out');
    res.json(updated);
  }),
);

// ---------------------------------------------------------------- reads
router.get(
  '/mine',
  asyncHandler(async (req, res) => {
    res.json(await Attendance.find({ employee: req.user._id }).sort({ date: -1 }).limit(120));
  }),
);

/** My own month: records plus weekly-off dates so the calendar can colour every day. */
router.get(
  '/calendar',
  asyncHandler(async (req, res) => {
    const { month, year } = monthFromQuery(req.query);
    const { start, end, days } = monthRange(year, month);
    const lastDay = `${start.slice(0, 8)}${String(days).padStart(2, '0')}`;
    const [records, settings, leaves] = await Promise.all([
      Attendance.find({ employee: req.user._id, date: { $gte: start, $lt: end } }).sort({ date: 1 }),
      getSettings(),
      Leave.find({ employee: req.user._id, status: 'APPROVED', from: { $lte: lastDay }, to: { $gte: start } }),
    ]);
    const weekConfig = normalizeWeekConfig(settings);
    const monthDays = eachDate(start, lastDay);
    const offDays = monthDays.filter((d) => isWeeklyOff(d, weekConfig));
    const leaveDays = monthDays.filter((d) => leaves.some((l) => l.from <= d && l.to >= d) && !isWeeklyOff(d, weekConfig));
    res.json({ records, offDays, leaveDays });
  }),
);

/** Team attendance: admins see everyone, managers see their team. */
router.get(
  '/',
  allow(...TEAM_ROLES),
  asyncHandler(async (req, res) => {
    const filter = await employeeScope(req.user);
    if (req.user.role === 'MANAGER') filter.employee = { $in: filter.employee.$in.filter((id) => String(id) !== String(req.user._id)) };

    if (req.query.employee) {
      if (!isObjectId(req.query.employee) || !(await canAccessEmployee(req.user, req.query.employee))) {
        throw new HttpError(403, 'Not permitted');
      }
      filter.employee = req.query.employee;
    }
    if (req.query.date) {
      if (!isValidDateStr(req.query.date)) throw bad('Date must be YYYY-MM-DD');
      filter.date = req.query.date;
    } else if (req.query.month || req.query.year) {
      const { month, year } = monthFromQuery(req.query);
      const { start, end } = monthRange(year, month);
      filter.date = { $gte: start, $lt: end };
    }
    if (['PRESENT', 'HALF_DAY', 'ABSENT', 'PENDING'].includes(req.query.status)) filter.status = req.query.status;

    res.json(
      await Attendance.find(filter)
        .populate('employee', 'name employeeId department')
        .sort({ date: -1, createdAt: -1 })
        .limit(1000),
    );
  }),
);

router.get(
  '/:id/selfie/:kind',
  asyncHandler(async (req, res) => {
    const a = await Attendance.findById(req.params.id);
    if (!a) throw new HttpError(404, 'Attendance record not found');
    if (!(await canAccessEmployee(req.user, a.employee))) throw new HttpError(403, 'Not permitted');

    const value = req.params.kind === 'checkout' ? a.checkoutSelfie : req.params.kind === 'checkin' ? a.selfie : null;
    if (!value) throw new HttpError(404, 'Selfie not found');

    if (value.startsWith('data:image/')) {
      const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(value);
      if (!m) throw new HttpError(404, 'Invalid stored image');
      res.setHeader('Content-Type', m[1]);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.send(Buffer.from(m[2], 'base64'));
    }
    const m = /^storage:\/\/(local|s3|db)\/(.+)$/.exec(value);
    if (!m) throw new HttpError(404, 'Selfie storage reference is invalid');
    if (m[1] === 's3') return res.json({ url: await signedDownload(m[2], 's3', 180) });
    if (m[1] === 'db') {
      const file = await readDbFile(m[2]);
      if (!file) throw new HttpError(404, 'Selfie not found');
      res.setHeader('Content-Type', /^image\/(jpeg|png|webp)$/.test(file.contentType) ? file.contentType : 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.send(file.data);
    }
    return res.sendFile(await localFilePath(m[2]));
  }),
);

// -------------------------------------------------------------- manual
/** "HH:MM" on a given IST date -> Date (or undefined). */
function istDateTime(date, hhmm, label) {
  if (!hhmm) return undefined;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(hhmm))) throw bad(`${label} must be HH:MM`);
  return new Date(`${date}T${hhmm}:00+05:30`);
}

/**
 * Founder / HR / Admin / Manager marks (or fixes) the attendance of a person for a day, with no punch needed.
 * Admins and HR can mark anyone; a manager only their own team. Nobody but the Super Admin marks themselves.
 */
/** Removes the file behind a `storage://provider/key` selfie reference. Never throws. */
async function dropSelfie(ref) {
  const m = /^storage:\/\/(local|s3|db)\/(.+)$/.exec(ref || '');
  if (!m) return;
  try {
    await deleteStored(m[2], m[1]);
  } catch {
    /* a missing file must not block the delete */
  }
}

// Deletes attendance history (CEO / Co-Founder only; cannot be undone): one record, or a date range
// for one person or for everybody. Selfie files go with it.
router.delete(
  '/range',
  allow('SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    const { from, to } = req.query;
    if (!isValidDateStr(String(from)) || !isValidDateStr(String(to))) throw bad('Choose a From and a To date');
    if (String(to) < String(from)) throw bad('"To" date must not be before "From" date');
    const filter = { date: { $gte: String(from), $lte: String(to) } };
    if (req.query.employee) {
      if (!isObjectId(req.query.employee)) throw bad('Invalid employee');
      filter.employee = req.query.employee;
    }
    const rows = await Attendance.find(filter).select('selfie checkoutSelfie');
    for (const r of rows) {
      await dropSelfie(r.selfie);
      await dropSelfie(r.checkoutSelfie);
    }
    const del = await Attendance.deleteMany(filter);
    const count = del.deletedCount ?? rows.length;
    await audit(req, 'DELETE_RANGE', 'Attendance', `${from}..${to}`, { employee: req.query.employee || 'ALL', deleted: count });
    res.json({ message: 'Attendance history deleted', count });
  }),
);

router.delete(
  '/:id',
  allow('SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    if (!isObjectId(req.params.id)) throw bad('Invalid attendance id');
    const a = await Attendance.findById(req.params.id);
    if (!a) throw new HttpError(404, 'Attendance record not found');
    await dropSelfie(a.selfie);
    await dropSelfie(a.checkoutSelfie);
    await a.deleteOne();
    await audit(req, 'DELETE', 'Attendance', a._id, { employee: String(a.employee), date: a.date });
    res.json({ message: 'Attendance record deleted' });
  }),
);

router.post(
  '/manual',
  allow(...TEAM_ROLES),
  asyncHandler(async (req, res) => {
    if (!isObjectId(req.body.employee)) throw bad('Choose an employee');
    if (!['PRESENT', 'HALF_DAY', 'ABSENT'].includes(req.body.status)) throw bad('Status must be Present, Half day or Absent');

    const person = await User.findById(req.body.employee);
    if (!person) throw new HttpError(404, 'Employee not found');
    if (!(await canAccessEmployee(req.user, person._id))) throw new HttpError(403, 'You can mark attendance only for your own team');
    if (String(person._id) === String(req.user._id) && req.user.role !== 'SUPER_ADMIN') {
      throw new HttpError(403, 'You cannot mark your own attendance');
    }

    const s = await getSettings();
    const today = localDate();
    // One date, an explicit list of dates, or a from-to range (weekly offs are skipped in a range).
    let dates;
    let skippedOff = 0;
    if (Array.isArray(req.body.dates) && req.body.dates.length) {
      dates = [...new Set(req.body.dates.map(String))].sort();
    } else if (req.body.from || req.body.to) {
      const from = String(req.body.from || req.body.to);
      const to = String(req.body.to || req.body.from);
      if (!isValidDateStr(from) || !isValidDateStr(to)) throw bad('Dates must be YYYY-MM-DD');
      if (to < from) throw bad('"To" date must not be before "From" date');
      let all;
      try {
        all = eachDate(from, to);
      } catch {
        throw bad('Choose at most 62 days at a time');
      }
      const weekConfig = normalizeWeekConfig(s);
      dates = all.filter((d) => !isWeeklyOff(d, weekConfig));
      skippedOff = all.length - dates.length;
    } else {
      dates = [String(req.body.date || today)];
    }
    if (!dates.length) throw bad('No working days in the chosen range');
    if (dates.length > 62) throw bad('Choose at most 62 days at a time');
    for (const d of dates) {
      if (!isValidDateStr(d)) throw bad('Dates must be YYYY-MM-DD');
      if (d > today) throw bad('You cannot mark attendance for a future date');
    }

    const records = [];
    for (const date of dates) {
      const checkIn = istDateTime(date, req.body.checkIn, 'Check-in time');
      const checkOut = istDateTime(date, req.body.checkOut, 'Check-out time');
      if (checkIn && checkOut && checkOut <= checkIn) throw bad('Check-out must be after check-in');

      const set = {
        status: req.body.status,
        approvedBy: req.user._id,
        regularizationNote: `Marked ${req.body.status.toLowerCase().replace('_', ' ')} manually by ${req.user.name || req.user.role}`,
      };
      if (req.body.status === 'ABSENT') {
        set.lateMinutes = 0;
      } else {
        if (checkIn) {
          set.checkIn = checkIn;
          set.lateMinutes = computeLateMinutes(checkIn, s.shiftStart, s.lateGraceMinutes);
        }
        if (checkOut) set.checkOut = checkOut;
        if (checkIn && checkOut) set.workMinutes = minutesBetween(checkIn, checkOut);
      }
      const record = await Attendance.findOneAndUpdate({ employee: person._id, date }, { $set: set }, { upsert: true, new: true });
      records.push(record);
    }
    await audit(req, 'MANUAL_ATTENDANCE', 'Attendance', records[0]._id, {
      employee: String(person._id), dates: dates.length === 1 ? dates[0] : `${dates[0]}..${dates[dates.length - 1]} (${dates.length} days)`, status: req.body.status,
    });
    res.status(201).json(dates.length === 1 && !req.body.dates && !req.body.from ? records[0] : { count: records.length, skippedWeeklyOff: skippedOff, dates, records });
  }),
);

// -------------------------------------------------------------- review
router.patch(
  '/:id/review',
  allow(...TEAM_ROLES),
  asyncHandler(async (req, res) => {
    const a = await Attendance.findById(req.params.id);
    if (!a) throw new HttpError(404, 'Attendance not found');
    if (!(await canAccessEmployee(req.user, a.employee))) throw new HttpError(403, 'Not your team member');
    if (String(a.employee) === String(req.user._id) && req.user.role !== 'SUPER_ADMIN') {
      throw new HttpError(403, 'You cannot review your own attendance');
    }
    if (!['PRESENT', 'HALF_DAY', 'ABSENT'].includes(req.body.status)) throw bad('Invalid attendance status');

    a.status = req.body.status;
    a.approvedBy = req.user._id;
    await a.save();
    await audit(req, 'REVIEW', 'Attendance', a._id, { status: a.status, date: a.date });
    res.json(a);
  }),
);

// --------------------------------------------------------- corrections
/** An employee asks to fix (or add) the attendance of a past day. */
router.post(
  '/corrections',
  allow(...ALL_ROLES),
  asyncHandler(async (req, res) => {
    const { date } = req.body;
    if (!isValidDateStr(date)) throw bad('Date must be YYYY-MM-DD');
    if (date > localDate()) throw bad('You cannot request a correction for a future date');
    const note = String(req.body.note || '').trim().slice(0, 500);
    if (!note) throw bad('Please explain the reason for the correction');

    const toTime = (value, label) => {
      if (!value) return undefined;
      const t = new Date(value);
      if (Number.isNaN(t.getTime())) throw bad(`${label} is not a valid time`);
      if (istParts(t).date !== date) throw bad(`${label} must be on ${date}`);
      return t;
    };
    const requestedCheckIn = toTime(req.body.checkIn, 'Check-in time');
    const requestedCheckOut = toTime(req.body.checkOut, 'Check-out time');
    if (requestedCheckIn && requestedCheckOut && requestedCheckOut <= requestedCheckIn) {
      throw bad('Check-out must be after check-in');
    }

    let a = await Attendance.findOne({ employee: req.user._id, date });
    if (!a) a = new Attendance({ employee: req.user._id, date, status: 'ABSENT' });
    if (a.correctionRequest?.status === 'PENDING') throw new HttpError(409, 'A correction request for this day is already pending');

    a.regularizationNote = note;
    a.correctionRequest = { note, requestedCheckIn, requestedCheckOut, status: 'PENDING' };
    await a.save();

    res.status(201).json(a);
  }),
);

router.patch(
  '/:id/correction-review',
  allow(...TEAM_ROLES),
  asyncHandler(async (req, res) => {
    const a = await Attendance.findById(req.params.id);
    if (!a?.correctionRequest || a.correctionRequest.status !== 'PENDING') throw new HttpError(404, 'No pending correction request');
    if (!(await canAccessEmployee(req.user, a.employee))) throw new HttpError(403, 'Not your team member');
    if (String(a.employee) === String(req.user._id) && req.user.role !== 'SUPER_ADMIN') {
      throw new HttpError(403, 'You cannot review your own request');
    }
    if (!['APPROVED', 'REJECTED'].includes(req.body.status)) throw bad('Invalid status');

    a.correctionRequest.status = req.body.status;
    if (req.body.status === 'APPROVED') {
      const s = await getSettings();
      const { requestedCheckIn, requestedCheckOut } = a.correctionRequest;
      if (requestedCheckIn) {
        a.checkIn = requestedCheckIn;
        a.lateMinutes = computeLateMinutes(requestedCheckIn, s.shiftStart, s.lateGraceMinutes);
      }
      if (requestedCheckOut) a.checkOut = requestedCheckOut;
      if (a.checkIn && a.checkOut) {
        if (a.checkOut <= a.checkIn) throw bad('Check-out must be after check-in');
        a.workMinutes = minutesBetween(a.checkIn, a.checkOut);
        a.status = statusForWork(a.workMinutes, s.halfDayHours);
      } else if (a.checkIn) {
        a.status = 'PRESENT';
      }
      a.approvedBy = req.user._id;
    }
    await a.save();
    await audit(req, 'CORRECTION_REVIEW', 'Attendance', a._id, { status: req.body.status, date: a.date });
    res.json(a);
  }),
);

router.post(
  '/auto-mark-absent',
  allow('SUPER_ADMIN', 'HR_ADMIN'),
  asyncHandler(async (req, res) => {
    const today = localDate();
    const date = req.body.date || today;
    if (!isValidDateStr(date)) throw bad('Date must be YYYY-MM-DD');
    if (date > today) throw bad('You cannot mark absences for a future date');

    const s = await getSettings();
    if (date === today && istParts().minutes < hhmmToMinutes(s.shiftEnd)) {
      throw bad('Absent marking can only run after the shift has ended');
    }
    const result = await markAbsentees(date, s);
    await audit(req, 'MARK_ABSENT', 'Attendance', date, { count: result.count });
    res.json({
      message: result.count ? `${result.count} people marked absent for ${date}` : result.reason || 'Nobody needed to be marked absent',
      count: result.count,
      date,
    });
  }),
);

// -------------------------------------------------------------- exports
async function monthRows(req) {
  const { month, year } = monthFromQuery(req.query);
  const { start, end } = monthRange(year, month);
  const filter = { date: { $gte: start, $lt: end }, ...(await employeeScope(req.user)) };
  const rows = await Attendance.find(filter).populate('employee', 'name employeeId department').sort({ date: 1 }).limit(20000);
  return { rows, month, year };
}

router.get(
  '/export.xlsx',
  allow(...TEAM_ROLES),
  asyncHandler(async (req, res) => {
    const { rows, month, year } = await monthRows(req);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Attendance');
    ws.addRow(['Employee ID', 'Employee', 'Department', 'Date', 'Check-in', 'Check-out', 'Work minutes', 'Status', 'Late minutes']);
    for (const a of rows) {
      ws.addRow([
        a.employee?.employeeId || '',
        a.employee?.name || '',
        a.employee?.department || '',
        a.date,
        istTime(a.checkIn),
        istTime(a.checkOut),
        a.workMinutes || 0,
        a.status,
        a.lateMinutes || 0,
      ]);
    }
    ws.getRow(1).font = { bold: true };
    ws.columns.forEach((c) => (c.width = 18));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="attendance-${year}-${month}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  }),
);

router.get(
  '/export.pdf',
  allow(...TEAM_ROLES),
  asyncHandler(async (req, res) => {
    const { rows, month, year } = await monthRows(req);
    const s = await getSettings();
    const doc = new PDFDocument({ size: 'A4', margin: 36, layout: 'landscape' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="attendance-${year}-${month}.pdf"`);
    doc.pipe(res);

    const columns = [
      ['Employee', 36, 150],
      ['Date', 190, 70],
      ['Check-in', 265, 75],
      ['Check-out', 345, 75],
      ['Work', 425, 60],
      ['Late', 490, 60],
      ['Status', 555, 80],
    ];
    const rowHeight = 14;
    const drawRow = (cells, y) => {
      doc.font('Helvetica').fontSize(8);
      columns.forEach(([, x, w], i) => doc.text(String(cells[i] ?? ''), x, y, { width: w, lineBreak: false }));
    };

    doc.font('Helvetica-Bold').fontSize(16).text(`${s.companyName} - Attendance report ${month}/${year}`, 36, 36);
    let y = 70;
    const printHeader = () => {
      doc.font('Helvetica-Bold').fontSize(8);
      columns.forEach(([label, x, w]) => doc.text(label, x, y, { width: w, lineBreak: false }));
      y += rowHeight;
    };
    printHeader();
    for (const a of rows) {
      if (y > 540) {
        doc.addPage();
        y = 36;
        printHeader();
      }
      drawRow(
        [
          `${a.employee?.employeeId || '-'} ${a.employee?.name || ''}`.trim(),
          a.date,
          istTime(a.checkIn) || '-',
          istTime(a.checkOut) || '-',
          `${Math.floor((a.workMinutes || 0) / 60)}h ${(a.workMinutes || 0) % 60}m`,
          `${a.lateMinutes || 0} min`,
          a.status,
        ],
        y,
      );
      y += rowHeight;
    }
    doc.end();
  }),
);

router.get(
  '/export',
  allow(...TEAM_ROLES),
  asyncHandler(async (req, res) => {
    const { rows, month, year } = await monthRows(req);
    const csv = toCsv(
      ['Employee ID', 'Employee', 'Department', 'Date', 'Check In', 'Check Out', 'Work Minutes', 'Status', 'Late Minutes'],
      rows.map((a) => [
        a.employee?.employeeId,
        a.employee?.name,
        a.employee?.department,
        a.date,
        istTime(a.checkIn),
        istTime(a.checkOut),
        a.workMinutes || 0,
        a.status,
        a.lateMinutes || 0,
      ]),
    );
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="attendance-${year}-${month}.csv"`);
    res.send(csv);
  }),
);

export default router;
