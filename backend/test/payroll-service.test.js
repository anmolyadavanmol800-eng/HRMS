import test, { beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./harness/hooks-payroll.mjs', import.meta.url);
const { db } = await import('./harness/stubs-payroll.mjs');
const { generatePayroll, previewPayroll } = await import('../src/services/payrollService.js');

// "Today" is 5 Dec 2026, so November 2026 is complete.
const WEEK = { weeklyOff: [0], offSaturdays: [] };
const WORKING = [];
for (let d = 1; d <= 30; d++) {
  const key = `2026-11-${String(d).padStart(2, '0')}`;
  if (new Date(`${key}T00:00:00Z`).getUTCDay() !== 0) WORKING.push(key);
}
const present = (employee, dates = WORKING, extra = {}) => dates.map((date) => ({ employee, date, status: 'PRESENT', lateMinutes: 0, ...extra }));

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 5, 6, 0) });
  Object.assign(db, { users: [], attendance: [], leaves: [], payrolls: [], settings: { ...WEEK } });
});

test('generates a payroll for everyone with a salary, any role, honouring attendance', async () => {
  db.users = [
    { _id: 'e1', name: 'Employee', role: 'EMPLOYEE', monthlySalary: 24000, manager: 'm1' },
    { _id: 'm1', name: 'Manager', role: 'MANAGER', monthlySalary: 48000 },
    { _id: 'sa', name: 'Owner', role: 'SUPER_ADMIN', monthlySalary: 60000 },
    { _id: 'x', name: 'No salary', role: 'EMPLOYEE', monthlySalary: 0 },
  ];
  db.attendance = [...present('e1', WORKING.slice(2)), ...present('m1')]; // e1 missed the first two working days
  const { generated, skipped } = await generatePayroll(11, 2026);
  assert.equal(skipped.length, 0);
  assert.equal(generated.length, 3);
  const by = Object.fromEntries(generated.map((p) => [p.employee, p]));
  assert.equal(by.e1.absentDays, 2);
  assert.equal(by.e1.grossPay, 22080); // 23 of 25 working days
  assert.equal(by.e1.managerStatus, 'PENDING'); // has a manager
  assert.equal(by.m1.grossPay, 48000);
  assert.equal(by.m1.managerStatus, 'NOT_REQUIRED'); // no manager: only Super Admin approves
  assert.equal(by.sa.grossPay, 60000); // owner needs no punching
  assert.ok(!by.x);
});

test('approved leave, unpaid leave and half-days flow through the service', async () => {
  db.users = [{ _id: 'e1', role: 'EMPLOYEE', monthlySalary: 24000 }];
  const days = WORKING.filter((d) => !['2026-11-10', '2026-11-11', '2026-11-12'].includes(d));
  db.attendance = present('e1', days);
  db.attendance.find((a) => a.date === '2026-11-02').status = 'HALF_DAY';
  db.leaves = [
    { employee: 'e1', status: 'APPROVED', from: '2026-11-10', to: '2026-11-10', type: 'CASUAL' },
    { employee: 'e1', status: 'APPROVED', from: '2026-11-11', to: '2026-11-11', type: 'UNPAID' },
    { employee: 'e1', status: 'PENDING', from: '2026-11-12', to: '2026-11-12', type: 'CASUAL' }, // not approved => absent
  ];
  const [p] = (await generatePayroll(11, 2026)).generated;
  assert.deepEqual([p.paidLeaveDays, p.unpaidLeaveDays, p.absentDays, p.halfDays], [1, 1, 1, 1]);
  assert.equal(p.grossPay, 24000 - 960 - 960 - 480); // unpaid leave, absent, half day
});

test('payroll can be generated any number of times: approved/paid ones are recalculated and reset to draft', async () => {
  db.users = [{ _id: 'e1', role: 'EMPLOYEE', monthlySalary: 24000 }, { _id: 'e2', role: 'EMPLOYEE', monthlySalary: 24000 }];
  db.attendance = [...present('e1'), ...present('e2')];
  await generatePayroll(11, 2026);
  assert.equal(db.payrolls.length, 2);
  Object.assign(db.payrolls[0], { superAdminStatus: 'APPROVED', slipReleased: true, paymentStatus: 'PAID', paymentReference: 'X1' });
  db.attendance = db.attendance.filter((a) => !(a.employee === 'e1' && a.date === '2026-11-02')); // correction came later
  const again = await generatePayroll(11, 2026);
  assert.equal(db.payrolls.length, 2, 'no duplicates');
  assert.equal(again.skipped.length, 0);
  const e1 = db.payrolls.find((p) => p.employee === 'e1');
  assert.equal(e1.absentDays, 1);
  assert.equal(e1.superAdminStatus, 'PENDING');
  assert.equal(e1.slipReleased, false);
  assert.equal(e1.paymentStatus, 'UNPAID');
  assert.ok(!e1.paymentReference);
  assert.equal((await generatePayroll(11, 2026)).skipped.length, 0); // and again
  assert.equal(db.payrolls.length, 2);
});

test('current month: only finished days are charged', async () => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 10, 11, 6, 0) }); // 11 Nov
  db.users = [{ _id: 'e1', role: 'EMPLOYEE', monthlySalary: 24000 }];
  db.attendance = present('e1', WORKING.filter((d) => d < '2026-11-11'));
  const [p] = (await generatePayroll(11, 2026)).generated;
  assert.equal(p.absentDays, 0);
  assert.equal(p.presentDays, 8);
});

test('mid-month joiner is paid only from the joining date; no deductions', async () => {
  db.settings = { ...WEEK, defaultTdsRate: 5 };
  db.users = [
    { _id: 'j', role: 'EMPLOYEE', monthlySalary: 20000, joiningDate: new Date('2026-11-16T00:00:00Z'), pfApplicable: true, esiApplicable: true },
    { _id: 'rich', role: 'EMPLOYEE', monthlySalary: 50000, pfApplicable: true, esiApplicable: true, tdsRate: 10 },
  ];
  db.attendance = [...present('j', WORKING.filter((d) => d >= '2026-11-16')), ...present('rich')];
  const out = Object.fromEntries((await generatePayroll(11, 2026)).generated.map((p) => [p.employee, p]));
  assert.equal(out.j.absentDays, 0);
  assert.equal(out.j.presentDays, 13);
  assert.equal(out.j.grossPay, 10400); // 13 / 25 of 20000
  assert.equal(out.j.netSalary, 10400);
  assert.equal(out.rich.netSalary, 50000);
});

test('live preview: salary so far follows real attendance; paid leave is not cut; projection assumes present ahead', async () => {
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 10, 16, 6, 0) }); // 16 Nov 2026 (Monday), 11:30 IST
  const user = { _id: 'e1', role: 'EMPLOYEE', monthlySalary: 24000 };
  // finished working days: 2-7 and 9-14, i.e. 12 days. Present on 7, half-day on 1, absent 1, casual leave 1, unpaid 1
  const done = WORKING.filter((d) => d < '2026-11-16');
  assert.equal(done.length, 12);
  const att = present('e1', done.slice(0, 7));
  att[0].status = 'HALF_DAY';
  db.attendance = att; // days 8..10 of `done` (3 days) get: absent, casual leave, unpaid leave
  db.leaves = [
    { employee: 'e1', status: 'APPROVED', from: done[8], to: done[8], type: 'CASUAL' },
    { employee: 'e1', status: 'APPROVED', from: done[9], to: done[9], type: 'UNPAID' },
  ];
  // done[7] absent (no row), done[10] and done[11] also absent (no row)
  const p = await previewPayroll(user, 11, 2026);
  assert.equal(p.sofar.elapsedWorkingDays, 12);
  assert.equal(p.sofar.presentDays, 6);
  assert.equal(p.sofar.halfDays, 1);
  assert.equal(p.sofar.paidLeaveDays, 1);
  assert.equal(p.sofar.unpaidLeaveDays, 1);
  assert.equal(p.sofar.absentDays, 3);
  // paid leave is NOT cut: 6 present + 0.5 half + 1 paid leave = 7.5 days * 960
  assert.equal(p.sofar.grossPay, 7200);
  assert.equal(p.remainingWorkingDays, 13); // 16-21, 23-28, 30 (22 and 29 are Sundays)
  // projection: 7.5 + 13 remaining days present
  assert.equal(p.projected.grossPay, 19680);
  assert.equal(p.projected.absentDays, 3);
  // nothing was written
  assert.equal(db.payrolls.length, 0);
});

test('live preview: no salary set, and a finished month has no projection difference', async () => {
  assert.deepEqual(await previewPayroll({ _id: 'x', monthlySalary: 0 }, 11, 2026), { salaryNotSet: true, month: 11, year: 2026 });
  db.attendance = present('e1');
  const p = await previewPayroll({ _id: 'e1', role: 'EMPLOYEE', monthlySalary: 24000 }, 11, 2026); // today is 5 Dec
  assert.equal(p.remainingWorkingDays, 0);
  assert.equal(p.sofar.grossPay, 24000);
  assert.equal(p.projected.grossPay, 24000);
});
