import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  dowOf,
  eachDate,
  hhmmToMinutes,
  isValidDateStr,
  isWeeklyOff,
  isWorkingDay,
  istParts,
  monthRange,
} from '../src/utils/dates.js';

test('istParts converts a UTC instant to India time across midnight', () => {
  const p = istParts(new Date('2026-12-08T20:00:00Z'));
  assert.equal(p.date, '2026-12-09');
  assert.equal(p.hour, 1);
  assert.equal(p.minute, 30);
  assert.equal(p.minutes, 90);
});

test('isValidDateStr rejects impossible dates', () => {
  assert.ok(isValidDateStr('2026-02-28'));
  assert.ok(!isValidDateStr('2026-02-30'));
  assert.ok(!isValidDateStr('26-02-10'));
  assert.ok(!isValidDateStr(''));
});

test('dowOf, addDays and monthRange work on plain date strings', () => {
  assert.equal(dowOf('2026-12-08'), 2); // Tuesday
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.deepEqual(monthRange(2026, 12), { start: '2026-12-01', end: '2027-01-01', days: 31 });
  assert.equal(monthRange(2024, 2).days, 29);
});

test('eachDate lists inclusive ranges and rejects huge ranges', () => {
  assert.deepEqual(eachDate('2026-12-30', '2027-01-01'), ['2026-12-30', '2026-12-31', '2027-01-01']);
  assert.throws(() => eachDate('2020-01-01', '2026-01-01'), RangeError);
});

test('weekly off supports Sunday only, custom days and nth Saturday rules', () => {
  assert.ok(isWeeklyOff('2026-12-06', { weeklyOff: [0] })); // Sunday
  assert.ok(!isWeeklyOff('2026-12-05', { weeklyOff: [0] })); // Saturday
  assert.ok(isWeeklyOff('2026-12-05', { weeklyOff: [0], offSaturdays: [1, 3] })); // 1st Saturday
  assert.ok(!isWeeklyOff('2026-12-12', { weeklyOff: [0], offSaturdays: [1, 3] })); // 2nd Saturday
  assert.ok(isWeeklyOff('2026-12-19', { weeklyOff: [0], offSaturdays: [1, 3] })); // 3rd Saturday
  assert.ok(isWeeklyOff('2026-12-05', { weeklyOff: [0, 6] })); // every Saturday
  assert.ok(isWeeklyOff('2026-12-06', undefined)); // defaults to Sunday
});

test('holidays are not working days', () => {
  const holidays = new Set(['2026-12-25']);
  assert.ok(!isWorkingDay('2026-12-25', holidays, { weeklyOff: [0] }));
  assert.ok(isWorkingDay('2026-12-24', holidays, { weeklyOff: [0] }));
});

test('hhmmToMinutes', () => {
  assert.equal(hhmmToMinutes('09:30'), 570);
});
