import test from 'node:test';
import assert from 'node:assert/strict';
import { computePayroll } from '../src/utils/payroll.js';

// December 2026: 31 days, 4 Sundays (6, 13, 20, 27) -> 27 working days (no holidays).
const base = {
  user: { monthlySalary: 27000, basicSalary: 13500, hra: 5400, allowances: 8100 },
  month: 12,
  year: 2026,
  weekConfig: { weeklyOff: [0] },
  settings: {},
};
const workingDays = [];
for (let d = 1; d <= 31; d++) {
  const date = `2026-12-${String(d).padStart(2, '0')}`;
  if (new Date(`${date}T00:00:00Z`).getUTCDay() !== 0) workingDays.push(date);
}

test('full attendance for a finished month pays the full salary', () => {
  const attendance = workingDays.map((date) => ({ date, status: 'PRESENT', lateMinutes: 0 }));
  const r = computePayroll({ ...base, today: '2027-01-01', attendance });
  assert.equal(r.workingDays, 27);
  assert.equal(r.presentDays, 27);
  assert.equal(r.absentDays, 0);
  assert.equal(r.grossPay, 27000);
  assert.equal(r.netSalary, 27000);
});

test('absent days, half days and approved leave change the payable days', () => {
  const attendance = workingDays.slice(0, 20).map((date) => ({ date, status: 'PRESENT', lateMinutes: 0 }));
  attendance[0].status = 'HALF_DAY';
  const r = computePayroll({
    ...base,
    today: '2027-01-01',
    attendance,
    leaves: [{ from: '2026-12-22', to: '2026-12-23', type: 'CASUAL' }],
  });
  // 20 attendance rows; 22-23 Dec are on approved leave, so leave wins over those rows:
  // 17 present + 1 half + 2 paid leave + 7 absent = 27 elapsed
  assert.equal(r.presentDays, 17);
  assert.equal(r.halfDays, 1);
  assert.equal(r.paidLeaveDays, 2);
  assert.equal(r.absentDays, 7);
  assert.equal(r.elapsedWorkingDays, 27);
  assert.equal(r.grossPay, 19500);
});

test('unpaid leave is not payable and is not counted as absent', () => {
  const r = computePayroll({
    ...base,
    today: '2027-01-01',
    attendance: workingDays.slice(2).map((date) => ({ date, status: 'PRESENT', lateMinutes: 0 })),
    leaves: [{ from: '2026-12-01', to: '2026-12-02', type: 'UNPAID' }],
  });
  assert.equal(r.unpaidLeaveDays, 2);
  assert.equal(r.absentDays, 0);
  assert.equal(r.grossPay, 25000);
});

test('today and future days are never treated as absent', () => {
  const r = computePayroll({ ...base, today: '2026-12-10', attendance: [] });
  // working days before 10 Dec: 1,2,3,4,5,7,8,9 = 8
  assert.equal(r.absentDays, 8);
  assert.equal(r.elapsedWorkingDays, 8);
});

test('weekly off configuration changes the working day count', () => {
  const r = computePayroll({ ...base, weekConfig: { weeklyOff: [0, 6] }, today: '2027-01-01' });
  assert.equal(r.workingDays, 23); // 31 - 4 Sundays - 4 Saturdays
});

test('paid holidays are excluded from working days', () => {
  const r = computePayroll({ ...base, holidaySet: new Set(['2026-12-25']), today: '2027-01-01' });
  assert.equal(r.workingDays, 26);
});

test('days before the joining date are neither paid nor absent', () => {
  const r = computePayroll({ ...base, today: '2027-01-01', joiningDate: '2026-12-16', attendance: workingDays.filter((d) => d >= '2026-12-16').map((date) => ({ date, status: 'PRESENT', lateMinutes: 0 })) });
  assert.equal(r.absentDays, 0);
  assert.equal(r.presentDays, 14); // working days from 16 Dec to 31 Dec
  assert.ok(r.grossPay < 27000 && r.grossPay > 0);
});

test('net salary equals gross: no deductions or bonus, rounded to paise', () => {
  const attendance = workingDays.map((date) => ({ date, status: 'PRESENT', lateMinutes: date <= '2026-12-03' ? 15 : 0 }));
  const r = computePayroll({
    ...base,
    user: { ...base.user, monthlyIncentives: 1000, monthlyBonus: 5000, pfApplicable: true, tdsRate: 10 },
    today: '2027-01-01',
    attendance,
    settings: { lateDeductionPerOccurrence: 100, employeePfRate: 12 },
  });
  assert.equal(r.lateOccurrences, 3);
  assert.equal(r.grossPay, 27000);
  assert.equal(r.netSalary, 27000);
});

// ---------------------------------------------------------------- salary due date (joining rule)
import { salaryDueDate } from '../src/utils/payroll.js';

test('salary date: joined 1st-15th of a month -> 10th of the next month; 16th onwards -> 10th of the month after', () => {
  const due = (joiningDate, month = 12, year = 2026, exempt = false) => salaryDueDate({ month, year, joiningDate, exempt });
  assert.equal(due('2026-12-01'), '2027-01-10');
  assert.equal(due('2026-12-15'), '2027-01-10');
  assert.equal(due('2026-12-16'), '2027-02-10');
  assert.equal(due('2026-12-31'), '2027-02-10');
  assert.equal(due('2026-11-20', 11), '2027-01-10');
  assert.equal(due('2026-10-16', 10), '2026-12-10');
  assert.equal(due('2026-06-10', 6), '2026-07-10');
});

test('salary date: months after the joining month, old joiners and the CEO / Co-Founder use the normal 10th of next month', () => {
  assert.equal(salaryDueDate({ month: 1, year: 2027, joiningDate: '2026-12-20' }), '2027-02-10');
  assert.equal(salaryDueDate({ month: 2, year: 2027, joiningDate: '2026-12-20' }), '2027-03-10');
  assert.equal(salaryDueDate({ month: 12, year: 2026, joiningDate: null }), '2027-01-10');
  assert.equal(salaryDueDate({ month: 12, year: 2026, joiningDate: '2026-12-25', exempt: true }), '2027-01-10');
  assert.equal(salaryDueDate({ month: 12, year: 2026, joiningDate: '2025-03-25' }), '2027-01-10');
});

test('computePayroll returns the due date (Super Admin excluded from the joining rule)', () => {
  const r = computePayroll({ ...base, joiningDate: '2026-12-18', today: '2027-01-01', attendance: [] });
  assert.equal(r.payDueDate, '2027-02-10');
  const ceo = computePayroll({ ...base, joiningDate: '2026-12-18', today: '2027-01-01', attendance: [], attendanceExempt: true });
  assert.equal(ceo.payDueDate, '2027-01-10');
});
