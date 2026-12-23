import test, { before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./harness/hooks.mjs', import.meta.url);
const { routes, state, Attendance } = await import('./harness/stubs.mjs');
await import('../src/routes/attendance.js');

const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 3)]);
const selfie = `data:image/jpeg;base64,${JPG.toString('base64')}`;
const OFFICE = { lat: 28.5355, lng: 77.391 };
const north = (m) => ({ lat: OFFICE.lat + m / 111195, lng: OFFICE.lng });
const handler = (method, path) => routes.find((r) => r.method === method && r.path === path).handlers.at(-1);

/** Runs a route handler like Express would; resolves { status, body } or { status, error }. */
function call(method, path, { user, body }) {
  return new Promise((resolve) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { resolve({ status: this.statusCode, body: b }); }, setHeader() {}, send(b) { resolve({ status: this.statusCode, body: b }); } };
    handler(method, path)({ user, body, query: {}, params: {} }, res, (err) => resolve({ status: err.status || 500, error: err.message }));
  });
}
const punch = (kind, user, where = north(20), extra = {}) => call('post', `/${kind}`, { user, body: { ...where, accuracy: 8, selfie, ...extra } });

// 9 Dec 2026 (Wednesday) 09:00 IST = 03:30 UTC
const IST = (h, m = 0) => Date.UTC(2026, 11, 9, h, m) - 330 * 60000;
const amit = { _id: 'u1', role: 'EMPLOYEE', name: 'Amit' };
const bina = { _id: 'u2', role: 'MANAGER', name: 'Bina' };

before(() => { mock.timers.enable({ apis: ['Date'], now: IST(8, 55) }); });
beforeEach(() => {
  Attendance.reset();
  state.saved.length = 0;
  state.settings = { ...OFFICE, radius: 200, shiftStart: '09:00', shiftEnd: '18:00', lateGraceMinutes: 10, halfDayHours: 4 };
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: IST(8, 55) });
});
const setNow = (h, m = 0) => { mock.timers.reset(); mock.timers.enable({ apis: ['Date'], now: IST(h, m) }); };

test('normal day: check-in on time, PRESENT at check-in, still PRESENT after 9h, selfies stored twice', async () => {
  const a = await punch('check-in', amit);
  assert.equal(a.status, 201);
  assert.equal(a.body.status, 'PRESENT');
  assert.equal(a.body.lateMinutes, 0);
  assert.ok(a.body.checkInLocation.distance <= 21);
  setNow(18, 0);
  const b = await punch('check-out', amit);
  assert.equal(b.status, 200);
  assert.equal(b.body.status, 'PRESENT');
  assert.equal(b.body.workMinutes, 545); // 08:55 -> 18:00
  assert.equal(state.saved.length, 2);
  assert.ok(a.body.selfie.startsWith('storage://') && b.body.checkoutSelfie.startsWith('storage://'));
});

test('late arrival is measured after the grace period', async () => {
  setNow(9, 40);
  const a = await punch('check-in', amit);
  assert.equal(a.body.lateMinutes, 30);
});

test('short day => HALF_DAY', async () => {
  setNow(9, 0);
  await punch('check-in', amit);
  setNow(12, 30);
  const b = await punch('check-out', amit);
  assert.equal(b.body.status, 'HALF_DAY');
  assert.equal(b.body.workMinutes, 210);
});

test('outside the office is refused for both punches and nothing is stored', async () => {
  const far = await punch('check-in', amit, north(900));
  assert.equal(far.status, 403);
  assert.match(far.error, /outside the office area/);
  assert.equal(Attendance.rows.length, 0);
  await punch('check-in', amit);
  const farOut = await punch('check-out', amit, north(900));
  assert.equal(farOut.status, 403);
  assert.equal(Attendance.rows[0].checkOut, undefined);
});

test('GPS accuracy forgives a few metres but not a different place', async () => {
  const edge = await punch('check-in', amit, north(235), { accuracy: 40 }); // 235-40=195 <= 200
  assert.equal(edge.status, 201);
  Attendance.reset();
  const tooFar = await punch('check-in', amit, north(235), { accuracy: 5 });
  assert.equal(tooFar.status, 403);
});

test('second check-in the same day is refused and keeps the first time', async () => {
  const first = await punch('check-in', amit);
  setNow(9, 30);
  const again = await punch('check-in', amit);
  assert.equal(again.status, 409);
  assert.equal(Attendance.rows.length, 1);
  assert.equal(new Date(Attendance.rows[0].checkIn).getTime(), new Date(first.body.checkIn).getTime());
});

test('two simultaneous check-ins (double click) create exactly one record', async () => {
  const [x, y] = await Promise.all([punch('check-in', amit), punch('check-in', amit)]);
  assert.deepEqual([x.status, y.status].sort(), [201, 409]);
  assert.equal(Attendance.rows.length, 1);
});

test('check-out needs a check-in, and cannot be done twice (even simultaneously)', async () => {
  const noIn = await punch('check-out', amit);
  assert.equal(noIn.status, 400);
  await punch('check-in', amit);
  setNow(17, 0);
  const [x, y] = await Promise.all([punch('check-out', amit), punch('check-out', amit)]);
  assert.deepEqual([x.status, y.status].sort(), [200, 409]);
  const later = await punch('check-out', amit);
  assert.equal(later.status, 409);
});

test('an auto-marked ABSENT row can still be checked in later the same day', async () => {
  Attendance.rows.push({ _id: 'x1', employee: 'u1', date: '2026-12-09', status: 'ABSENT', lateMinutes: 0, workMinutes: 0 });
  setNow(19, 0);
  const a = await punch('check-in', amit);
  assert.equal(a.status, 201);
  assert.equal(Attendance.rows.length, 1);
  assert.equal(Attendance.rows[0].status, 'PRESENT');
});

test('different people do not interfere; every role can punch', async () => {
  const [a, b] = await Promise.all([punch('check-in', amit), punch('check-in', bina)]);
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  assert.equal(Attendance.rows.length, 2);
});

test('bad requests: no photo, fake photo, no GPS, office not configured', async () => {
  assert.equal((await call('post', '/check-in', { user: amit, body: { ...north(10) } })).status, 400);
  assert.equal((await punch('check-in', amit, north(10), { selfie: 'data:image/jpeg;base64,' + Buffer.from('plain text file').toString('base64') })).status, 400);
  assert.equal((await call('post', '/check-in', { user: amit, body: { selfie } })).status, 400);
  state.settings = { ...state.settings, lat: 0, lng: 0 };
  const r = await punch('check-in', amit);
  assert.equal(r.status, 503);
  assert.match(r.error, /Office location/);
  assert.equal(Attendance.rows.length, 0);
});

test('repeat the full day 100 times for 100 different people', async () => {
  for (let i = 0; i < 100; i++) {
    const user = { _id: `p${i}`, role: 'EMPLOYEE' };
    const minutesLate = i % 40;
    setNow(9, 10 + minutesLate);
    const a = await punch('check-in', user, north(i % 150));
    assert.equal(a.status, 201, `check-in #${i}`);
    assert.equal(a.body.lateMinutes, minutesLate);
    setNow(9, 10 + minutesLate + (i % 2 ? 180 : 420));
    const b = await punch('check-out', user, north((i * 7) % 150));
    assert.equal(b.status, 200, `check-out #${i}`);
    assert.equal(b.body.status, i % 2 ? 'HALF_DAY' : 'PRESENT');
  }
  assert.equal(Attendance.rows.length, 100);
});

// ------------------------------------------------ manual attendance
const SUPER = { _id: 'sa', role: 'SUPER_ADMIN', name: 'Founder' };
const hr = { _id: 'hr', role: 'HR_ADMIN', name: 'HR' };
const { users: stubUsers } = await import('./harness/stubs.mjs');
const manual = (user, body) => call('post', '/manual', { user, body });

test('manual attendance: HR marks an employee present with times; late minutes and work time are worked out', async () => {
  stubUsers.length = 0;
  stubUsers.push({ _id: 'u1', role: 'EMPLOYEE' });
  const r = await manual(hr, { employee: 'a'.repeat(24), date: '2026-12-08', status: 'PRESENT', checkIn: '09:40', checkOut: '18:00' });
  assert.equal(r.status, 404); // unknown person
  stubUsers.push({ _id: 'a'.repeat(24), role: 'EMPLOYEE' });
  const ok = await manual(hr, { employee: 'a'.repeat(24), date: '2026-12-08', status: 'PRESENT', checkIn: '09:40', checkOut: '18:00' });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.status, 'PRESENT');
  assert.equal(ok.body.lateMinutes, 30);
  assert.equal(ok.body.workMinutes, 500);
  assert.equal(Attendance.rows.length, 1);
});

test('manual attendance can overwrite an existing day (e.g. wrongly ABSENT -> PRESENT)', async () => {
  const id = 'b'.repeat(24);
  stubUsers.push({ _id: id, role: 'EMPLOYEE' });
  await manual(hr, { employee: id, date: '2026-12-07', status: 'ABSENT' });
  const r = await manual(SUPER, { employee: id, date: '2026-12-07', status: 'PRESENT' });
  assert.equal(r.status, 201);
  assert.equal(Attendance.rows.length, 1);
  assert.equal(Attendance.rows[0].status, 'PRESENT');
});

test('manual attendance rules: no future dates, valid status/time, HR cannot mark self', async () => {
  const id = 'c'.repeat(24);
  stubUsers.push({ _id: id, role: 'EMPLOYEE' });
  assert.equal((await manual(hr, { employee: id, date: '2026-12-31', status: 'PRESENT' })).status, 400);
  assert.equal((await manual(hr, { employee: id, date: '2026-12-08', status: 'PENDING' })).status, 400);
  assert.equal((await manual(hr, { employee: id, date: '2026-12-08', status: 'PRESENT', checkIn: '25:00' })).status, 400);
  assert.equal((await manual(hr, { employee: id, date: '2026-12-08', status: 'PRESENT', checkIn: '10:00', checkOut: '09:00' })).status, 400);
  const selfId = 'd'.repeat(24);
  stubUsers.push({ _id: selfId, role: 'HR_ADMIN' });
  assert.equal((await manual({ _id: selfId, role: 'HR_ADMIN', name: 'HR' }, { employee: selfId, date: '2026-12-08', status: 'PRESENT' })).status, 403);
});
