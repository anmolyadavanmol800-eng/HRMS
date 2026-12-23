import test from 'node:test';
import assert from 'node:assert/strict';
import { computeBalance, leaveWorkingDates } from '../src/utils/leave.js';
import { csvCell, parseCsv, toCsv } from '../src/utils/csv.js';
import { computeLateMinutes, minutesBetween, statusForWork } from '../src/utils/attendance.js';
import { HttpError, isEmail, num, oneOf, passwordProblem, str } from '../src/utils/validate.js';
import { defaultSettings, validateSettingsPatch } from '../src/config.js';

const week = { weeklyOff: [0] };

test('leave days skip weekly offs and paid holidays', () => {
  // Fri 4 Dec - Tue 8 Dec 2026: Fri, Sat, (Sun off), Mon, Tue = 4 working days
  assert.equal(leaveWorkingDates('2026-12-04', '2026-12-08', new Set(), week).length, 4);
  assert.equal(leaveWorkingDates('2026-12-04', '2026-12-08', new Set(['2026-12-07']), week).length, 3);
});

test('leave balance counts approved and pending separately', () => {
  const leaves = [
    { type: 'CASUAL', status: 'APPROVED', from: '2026-12-07', to: '2026-12-08' },
    { type: 'CASUAL', status: 'PENDING', from: '2026-12-14', to: '2026-12-14' },
    { type: 'CASUAL', status: 'REJECTED', from: '2026-12-15', to: '2026-12-16' },
    { type: 'UNPAID', status: 'APPROVED', from: '2026-12-17', to: '2026-12-18' },
  ];
  const b = computeBalance({ quota: { CASUAL: 12, SICK: 10, EARNED: 15 }, leaves, year: 2026, holidaySet: new Set(), weekConfig: week });
  assert.deepEqual(b.CASUAL, { quota: 12, used: 2, pending: 1, remaining: 9 });
  assert.equal(b.SICK.remaining, 10);
  assert.equal(b.UNPAID, undefined);
});

test('leave spanning two years only counts days inside the requested year', () => {
  const leaves = [{ type: 'EARNED', status: 'APPROVED', from: '2026-12-30', to: '2027-01-02' }];
  const b = computeBalance({ quota: { EARNED: 15 }, leaves, year: 2026, holidaySet: new Set(), weekConfig: week });
  assert.equal(b.EARNED.used, 2); // 30 and 31 Dec
});

test('parseCsv handles quotes, commas, CRLF and BOM', () => {
  const rows = parseCsv('﻿name,email,department\r\n"Doe, Jane",jane@x.com,"R&D ""Labs"""\r\n\r\nBob,bob@x.com,Sales\r\n');
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { name: 'Doe, Jane', email: 'jane@x.com', department: 'R&D "Labs"' });
  assert.equal(rows[1].name, 'Bob');
  assert.deepEqual(parseCsv(''), []);
});

test('csvCell blocks formula injection but keeps numbers', () => {
  assert.equal(csvCell('=SUM(A1)'), `"'=SUM(A1)"`);
  assert.equal(csvCell(-5), '"-5"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell(null), '""');
  assert.equal(toCsv(['a', 'b'], [[1, '@x']]), `"a","b"\n"1","'@x"`);
});

test('late minutes use India time and the grace period', () => {
  // 03:40 UTC = 09:10 IST ; shift 09:00, grace 5 -> 5 minutes late
  assert.equal(computeLateMinutes(new Date('2026-12-08T03:40:00Z'), '09:00', 5), 5);
  assert.equal(computeLateMinutes(new Date('2026-12-08T03:20:00Z'), '09:00', 10), 0);
  assert.equal(minutesBetween('2026-12-08T04:00:00Z', '2026-12-08T12:30:00Z'), 510);
  assert.equal(statusForWork(200, 4), 'HALF_DAY');
  assert.equal(statusForWork(240, 4), 'PRESENT');
});

test('validators accept good values and reject bad ones with HttpError', () => {
  assert.ok(isEmail('a@b.co'));
  assert.ok(!isEmail('not-an-email'));
  assert.equal(str('  hi ', { max: 5 }), 'hi');
  assert.throws(() => str('', { required: true, label: 'Name' }), HttpError);
  assert.throws(() => str('x'.repeat(10), { max: 5 }), HttpError);
  assert.equal(num('12.5', { min: 0 }), 12.5);
  assert.equal(num('', { def: 3 }), 3);
  assert.throws(() => num('abc'), HttpError);
  assert.throws(() => num(-1, { min: 0 }), HttpError);
  assert.equal(oneOf('A', ['A', 'B']), 'A');
  assert.throws(() => oneOf('C', ['A', 'B']), HttpError);
  assert.equal(passwordProblem('short1'), 'Password must be at least 10 characters');
  assert.equal(passwordProblem('onlyletterslong'), 'Password must contain both letters and numbers');
  assert.equal(passwordProblem('Welcome12345'), null);
});

test('settings validation keeps known keys only and enforces rules', () => {
  const patch = validateSettingsPatch({ companyName: ' Acme ', radius: '150', hacker: 'x', weeklyOff: [0, 6], offSaturdays: [2, 4] });
  assert.deepEqual(patch, { companyName: 'Acme', radius: 150, weeklyOff: [0, 6], offSaturdays: [2, 4] });
  assert.throws(() => validateSettingsPatch({ radius: 5 }), HttpError);
  assert.throws(() => validateSettingsPatch({ lat: 120 }), HttpError);
  assert.throws(() => validateSettingsPatch({ shiftStart: '22:00', shiftEnd: '23:00' }), HttpError);
  assert.throws(() => validateSettingsPatch({ shiftStart: '10:00', shiftEnd: '09:00' }), HttpError);
  assert.throws(() => validateSettingsPatch({ weeklyOff: [0, 1, 2, 3, 4, 5] }), HttpError);
  assert.throws(() => validateSettingsPatch({ brandColor: 'red' }), HttpError);
  assert.deepEqual(validateSettingsPatch({ leaveQuota: { CASUAL: 8 } }).leaveQuota, { CASUAL: 8, SICK: 12, EARNED: 15 });
  assert.equal(defaultSettings({}).shiftStart, '09:00');
});
