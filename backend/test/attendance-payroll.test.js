import test from 'node:test';
import assert from 'node:assert/strict';
import { computePayroll } from '../src/utils/payroll.js';
import { computeLateMinutes, statusForWork } from '../src/utils/attendance.js';
import { leaveWorkingDates } from '../src/utils/leave.js';

// November 2026: starts on a Sunday. Sundays off (1,8,15,22,29) + holiday on Mon 9th => 24 working days.
const WEEK = { weeklyOff: [0], offSaturdays: [] };
const HOLIDAYS = new Set(['2026-11-09']);
const TODAY = '2026-12-05';
const user = { monthlySalary: 24000 }; // basic 12000 + hra 4800 + allowance 7200, i.e. 1000 per working day
const WORKING = [];
for (let d = 1; d <= 30; d++) {
  const key = `2026-11-${String(d).padStart(2, '0')}`;
  const dow = new Date(`${key}T00:00:00Z`).getUTCDay();
  if (dow !== 0 && !HOLIDAYS.has(key)) WORKING.push(key);
}
const row = (date, status = 'PRESENT', extra = {}) => ({ date, status, lateMinutes: 0, ...extra });
const run = (over = {}) => computePayroll({ user, month: 11, year: 2026, today: TODAY, holidaySet: HOLIDAYS, weekConfig: WEEK, settings: {}, ...over });

test('fixture has 24 working days', () => assert.equal(WORKING.length, 24));

test('full attendance pays the full salary; off days and holiday are not counted', () => {
  const r = run({ attendance: WORKING.map((d) => row(d)) });
  assert.equal(r.workingDays, 24);
  assert.equal(r.presentDays, 24);
  assert.equal(r.grossPay, 24000);
  assert.equal(r.netSalary, 24000);
});

test('absent, half-day, paid leave, unpaid leave and late marks all flow into salary', () => {
  const att = WORKING.map((d) => row(d));
  const set = (date, patch) => Object.assign(att.find((a) => a.date === date), patch);
  set('2026-11-02', { status: 'ABSENT' });
  att.splice(att.findIndex((a) => a.date === '2026-11-03'), 1); // no record at all = absent too
  set('2026-11-04', { status: 'HALF_DAY' });
  set('2026-11-05', { lateMinutes: 25 });
  set('2026-11-06', { lateMinutes: 10 });
  const leaves = [
    { from: '2026-11-10', to: '2026-11-10', type: 'CASUAL' }, // paid
    { from: '2026-11-11', to: '2026-11-11', type: 'UNPAID' },
  ];
  const r = run({ attendance: att, leaves });
  assert.equal(r.absentDays, 2);
  assert.equal(r.halfDays, 1);
  assert.equal(r.paidLeaveDays, 1);
  assert.equal(r.unpaidLeaveDays, 1);
  assert.equal(r.lateOccurrences, 2);
  // payable = 24 - 2 absent - 1 unpaid leave - 0.5 half day = 20.5 days
  assert.equal(r.grossPay, 20500);
  assert.equal(r.netSalary, 20500); // no late deduction: pay follows attendance only
});

test('leave spanning a Sunday and the holiday only costs working days', () => {
  const days = leaveWorkingDates('2026-11-07', '2026-11-10', HOLIDAYS, WEEK); // Sat, Sun, Mon(holiday), Tue
  assert.deepEqual(days, ['2026-11-07', '2026-11-10']);
  const att = WORKING.filter((d) => !days.includes(d)).map((d) => row(d));
  const r = run({ attendance: att, leaves: [{ from: '2026-11-07', to: '2026-11-10', type: 'SICK' }] });
  assert.equal(r.paidLeaveDays, 2);
  assert.equal(r.absentDays, 0);
  assert.equal(r.grossPay, 24000);
});

test('forgotten check-out is paid as present and reported, not treated as absent', () => {
  const att = WORKING.map((d) => row(d));
  Object.assign(att[3], { status: 'PENDING', checkIn: new Date('2026-11-05T04:00:00Z') });
  const r = run({ attendance: att });
  assert.equal(r.absentDays, 0);
  assert.equal(r.missedCheckouts, 1);
  assert.equal(r.grossPay, 24000);
});

test('PENDING row without a check-in (should not exist) still counts as absent', () => {
  const att = WORKING.map((d) => row(d));
  att[3].status = 'PENDING';
  assert.equal(run({ attendance: att }).absentDays, 1);
});

test('mid-month joiner is paid only from the joining date', () => {
  const att = WORKING.filter((d) => d >= '2026-11-16').map((d) => row(d));
  const r = run({ attendance: att, joiningDate: '2026-11-16' });
  assert.equal(r.absentDays, 0);
  assert.equal(r.presentDays, 13); // 16-21, 23-28 and 30 (Sundays 22, 29 off)
});

test('current month: today and future days are neither paid nor absent', () => {
  const att = WORKING.filter((d) => d <= '2026-11-10').map((d) => row(d));
  const r = computePayroll({ user, month: 11, year: 2026, today: '2026-11-11', holidaySet: HOLIDAYS, weekConfig: WEEK, attendance: att });
  assert.equal(r.absentDays, 0);
  assert.equal(r.elapsedWorkingDays, 7); // 2-7 and 10 (9th is a holiday)
});

test('owner (attendanceExempt) is paid in full without punching', () => {
  assert.equal(run({ attendance: [], attendanceExempt: true }).grossPay, 24000);
  assert.equal(run({ attendance: [] }).grossPay, 0);
});

test('only the monthly salary counts: incentive/basic/HRA fields are ignored, no PF, ESI or TDS', () => {
  const r = run({
    user: { ...user, pfApplicable: true, tdsRate: 10, monthlyBonus: 999, monthlyIncentives: 5000 },
    attendance: WORKING.map((d) => row(d)),
  });
  assert.equal(r.incentives, 0);
  assert.equal(r.grossPay, 24000);
  assert.equal(r.netSalary, 24000);
  for (const k of ['pfDeduction', 'esiDeduction', 'tdsDeduction', 'lateDeduction', 'bonus']) assert.equal(r[k], undefined);
});

test('late minutes use IST shift start and grace', () => {
  // 09:30 IST = 04:00 UTC
  assert.equal(computeLateMinutes(new Date('2026-11-05T04:00:00Z'), '09:00', 10), 20);
  assert.equal(computeLateMinutes(new Date('2026-11-05T03:35:00Z'), '09:00', 10), 0);
  assert.equal(statusForWork(239, 4), 'HALF_DAY');
  assert.equal(statusForWork(240, 4), 'PRESENT');
});
