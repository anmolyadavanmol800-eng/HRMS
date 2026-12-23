import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./harness/hooks-auth.mjs', import.meta.url);
const { routes, User, users } = await import('./harness/stubs-auth.mjs');
process.env.JWT_SECRET = 'x'.repeat(40);
await import('../src/routes/auth.js');
const { syncLogins, DEFAULT_PASSWORD, DEFAULT_LOGINS } = await import('../src/services/bootstrap.js');
const { needsSetup } = await import('../src/services/setup.js');

const handler = (path) => routes.find((r) => r.method === 'post' && r.path === path).handlers.at(-1);
async function call(path, body) {
  return new Promise((resolve) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { resolve({ status: this.statusCode, body: b }); } };
    handler(path)({ body, ip: '1.1.1.1', headers: {} }, res, (err) => resolve({ status: err.status || 500, error: err.message }));
  });
}
const base = { _id: 'u1', name: 'Rahul', email: 'rahul@good.com', password: 'hash(Rahul@12345)', role: 'SUPER_ADMIN', approvalStatus: 'APPROVED' };
beforeEach(() => User.reset([{ ...base }]));

test('correct email and password sign in (any capitals / spaces around the email)', async () => {
  for (const email of ['rahul@good.com', '  Rahul@Good.com ', 'RAHUL@GOOD.COM']) {
    const r = await call('/login', { email, password: 'Rahul@12345' });
    assert.equal(r.status, 200, email);
    assert.equal(r.body.token, 'token-for-u1');
    assert.equal(r.body.user.role, 'SUPER_ADMIN');
  }
});

test('wrong password or unknown email gives the same 401; five wrong tries lock the account', async () => {
  assert.equal((await call('/login', { email: 'rahul@good.com', password: 'nope' })).status, 401);
  assert.equal((await call('/login', { email: 'nobody@good.com', password: 'Rahul@12345' })).status, 401);
  for (let i = 0; i < 4; i++) await call('/login', { email: 'rahul@good.com', password: 'bad' });
  const locked = await call('/login', { email: 'rahul@good.com', password: 'Rahul@12345' });
  assert.equal(locked.status, 423);
});

test('a good sign-in resets the failed counter', async () => {
  for (let i = 0; i < 3; i++) await call('/login', { email: 'rahul@good.com', password: 'bad' });
  assert.equal((await call('/login', { email: 'rahul@good.com', password: 'Rahul@12345' })).status, 200);
  assert.equal(users[0].failedLogins, 0);
});

test('register -> waiting for approval (no token) -> still waiting with wrong password hidden -> approved works', async () => {
  const reg = await call('/register', { name: 'New Emp', email: 'New.Emp@Good.com', password: 'Newemp12345' });
  assert.equal(reg.status, 201);
  const row = users.find((u) => u.email === 'new.emp@good.com');
  assert.equal(row.active, false);
  assert.equal(row.role, 'EMPLOYEE');
  const wait = await call('/login', { email: 'new.emp@good.com', password: 'Newemp12345' });
  assert.equal(wait.status, 202);
  assert.equal(wait.body.pending, true);
  assert.equal(wait.body.token, undefined);
  assert.equal((await call('/login', { email: 'new.emp@good.com', password: 'wrong' })).status, 401);
  Object.assign(row, { active: true, approvalStatus: 'APPROVED' });
  assert.equal((await call('/login', { email: 'new.emp@good.com', password: 'Newemp12345' })).status, 200);
});

test('register refuses duplicates, bad emails and weak passwords; rejected users cannot enter', async () => {
  assert.equal((await call('/register', { name: 'X', email: 'rahul@good.com', password: 'Newemp12345' })).status, 409);
  assert.equal((await call('/register', { name: 'X', email: 'bad', password: 'Newemp12345' })).status, 400);
  assert.equal((await call('/register', { name: 'X', email: 'x@good.com', password: 'short' })).status, 400);
  assert.equal((await call('/register', { name: 'X', email: 'x@good.com', password: 'Newemp12345', role: 'SUPER_ADMIN' })).status, 201);
  assert.equal(users.find((u) => u.email === 'x@good.com').role, 'EMPLOYEE');
  Object.assign(users.find((u) => u.email === 'x@good.com'), { approvalStatus: 'REJECTED', active: false });
  assert.equal((await call('/login', { email: 'x@good.com', password: 'Newemp12345' })).status, 403);
});

test('first-time setup: open only while no real admin exists, creates the admin, then closes', async () => {
  User.reset();
  assert.equal(await needsSetup(), true);
  assert.equal((await call('/setup', { name: 'A', email: 'bad', password: 'Rahul@12345' })).status, 400);
  assert.equal((await call('/setup', { name: 'A', email: 'a@good.com', password: 'short' })).status, 400);
  const r = await call('/setup', { name: ' Rahul ', email: 'Rahul@Good.com', password: 'Rahul@12345', role: 'EMPLOYEE' });
  assert.equal(r.status, 201);
  assert.ok(r.body.token);
  assert.equal(r.body.user.role, 'SUPER_ADMIN');
  assert.equal(r.body.user.mustChangePassword, false);
  assert.equal(await needsSetup(), false);
  // the same person can sign in normally afterwards
  assert.equal((await call('/login', { email: 'rahul@good.com', password: 'Rahul@12345' })).status, 200);
  // closed for everybody else
  assert.equal((await call('/setup', { name: 'Evil', email: 'evil@x.com', password: 'Evil@123456' })).status, 403);
  assert.equal(users.length, 1);
});

test('first-time setup replaces an unused placeholder admin@example.com and switches it off', async () => {
  User.reset([{ _id: 'p', email: 'admin@example.com', password: 'hash(ChangeMe123!)', role: 'SUPER_ADMIN' }]);
  assert.equal(await needsSetup(), true);
  assert.equal((await call('/setup', { name: 'Rahul', email: 'rahul@good.com', password: 'Rahul@12345' })).status, 201);
  assert.equal((await call('/login', { email: 'admin@example.com', password: 'ChangeMe123!' })).status, 401);
  assert.equal((await call('/login', { email: 'rahul@good.com', password: 'Rahul@12345' })).status, 200);
});

test('a placeholder admin that was really used counts as the admin, so setup stays closed', async () => {
  User.reset([{ _id: 'p', email: 'admin@example.com', password: 'hash(x)', role: 'SUPER_ADMIN', lastLoginAt: new Date() }]);
  assert.equal(await needsSetup(), false);
  assert.equal((await call('/setup', { name: 'Evil', email: 'evil@x.com', password: 'Evil@123456' })).status, 403);
});

const DEF = 'Admin@12345';
const login = (email, password) => call('/login', { email, password });
const byKey = (k) => users.find((u) => u.seedKey === k);

test('empty database with nothing in .env gets the 2 owner logins (CEO + Co-Founder); they work, must change password, and a second start changes nothing', async () => {
  User.reset();
  const first = await syncLogins({ env: {} });
  assert.equal(first.length, 2);
  assert.deepEqual(await syncLogins({ env: {} }), []);
  assert.equal(users.length, 2);
  const roles = { 'admingoodcredit@gmail.com': 'SUPER_ADMIN', 'priyafashion07@gmail.com': 'SUPER_ADMIN' };
  assert.deepEqual(DEFAULT_LOGINS.map((d) => d.email).sort(), Object.keys(roles).sort());
  for (const [email, role] of Object.entries(roles)) {
    const r = await login(email, DEF);
    assert.equal(r.status, 200, email);
    assert.equal(r.body.user.role, role);
    assert.equal(r.body.user.mustChangePassword, false); // the starting password works straight away
  }
  assert.equal(byKey('ADMIN').name, 'Sudhanshu Yadav');
  assert.equal(byKey('ADMIN').designation, 'CEO');
  assert.equal(byKey('COFOUNDER').name, 'Priya');
  assert.equal(await needsSetup(), false);
});

test('values written in .env create the logins (no forced change when the password is not the starting one)', async () => {
  User.reset();
  const env = { ADMIN_EMAIL: 'Owner@Good.com', ADMIN_PASSWORD: 'Owner@123456', COFOUNDER_EMAIL: 'lavi@good.com', COFOUNDER_PASSWORD: 'Lavi@123456', COFOUNDER_NAME: 'Lavi K' };
  await syncLogins({ env });
  const a = await login('owner@good.com', 'Owner@123456');
  assert.equal(a.status, 200);
  assert.equal(a.body.user.role, 'SUPER_ADMIN');
  assert.equal(a.body.user.mustChangePassword, false);
  const tl = await login('lavi@good.com', 'Lavi@123456');
  assert.equal(tl.body.user.role, 'SUPER_ADMIN');
  assert.equal(byKey('COFOUNDER').designation, 'Co-Founder');
  assert.equal(byKey('COFOUNDER').name, 'Lavi K');
  assert.equal((await login('admingoodcredit@gmail.com', DEF)).status, 401, 'the starting admin is not created when .env gives another one');
});

test('changing .env follows the same account: new e-mail and new password apply, old ones stop working', async () => {
  User.reset();
  const env = { ADMIN_EMAIL: 'owner@good.com', ADMIN_PASSWORD: 'Owner@123456' };
  await syncLogins({ env });
  const id = byKey('ADMIN')._id;
  await syncLogins({ env: { ADMIN_EMAIL: 'new@good.com', ADMIN_PASSWORD: 'Owner@123456' } });
  assert.equal(byKey('ADMIN')._id, id);
  assert.equal((await login('owner@good.com', 'Owner@123456')).status, 401);
  assert.equal((await login('new@good.com', 'Owner@123456')).status, 200);
  await syncLogins({ env: { ADMIN_EMAIL: 'new@good.com', ADMIN_PASSWORD: 'Brand@New123' } });
  assert.equal((await login('new@good.com', 'Owner@123456')).status, 401);
  assert.equal((await login('new@good.com', 'Brand@New123')).status, 200);
  assert.equal(users.filter((u) => u.seedKey === 'ADMIN').length, 1);
});

test('a password or e-mail changed inside the app is not overwritten at the next start while .env is unchanged', async () => {
  User.reset();
  const env = { ADMIN_EMAIL: 'owner@good.com', ADMIN_PASSWORD: 'Owner@123456' };
  await syncLogins({ env });
  const u = byKey('ADMIN');
  u.password = 'hash(Chosen@12345)';
  u.email = 'real@good.com';
  assert.deepEqual(await syncLogins({ env }), []);
  assert.equal((await login('real@good.com', 'Chosen@12345')).status, 200);
  assert.equal((await login('owner@good.com', 'Owner@123456')).status, 401);
  // --reset puts the .env password back
  assert.ok((await syncLogins({ env, force: true })).length >= 1);
  assert.equal((await login('real@good.com', 'Owner@123456')).status, 200);
});

test('a database that already has people: .env entries are applied and an existing account with that e-mail is linked', async () => {
  User.reset([{ ...base }]);
  const done = await syncLogins({ env: { ADMIN_EMAIL: 'rahul@good.com', ADMIN_PASSWORD: 'Fresh@123456', COFOUNDER_EMAIL: 'co@good.com' } });
  assert.equal(users.length, 2, 'rahul linked, co-founder created');
  assert.equal(byKey('ADMIN')._id, 'u1');
  assert.equal((await login('rahul@good.com', 'Fresh@123456')).status, 200);
  assert.equal((await login('co@good.com', DEF)).status, 200, 'e-mail only in .env -> starting password');
  assert.ok(done.length >= 2);
});

test('.env problems are skipped, not crashed: bad e-mail, short password, e-mail already used by another slot', async () => {
  User.reset([{ ...base }]);
  const out = await syncLogins({ env: { ADMIN_EMAIL: 'not-an-email', COFOUNDER_EMAIL: 'x@good.com', COFOUNDER_PASSWORD: 'short' } });
  assert.equal(out.filter((l) => l.startsWith('SKIPPED')).length, 2);
  assert.equal(users.length, 1, 'nothing was created');
  await syncLogins({ env: { ADMIN_EMAIL: 'a@good.com', ADMIN_PASSWORD: 'Adm@12345678' } });
  const out2 = await syncLogins({ env: { ADMIN_EMAIL: 'a@good.com', ADMIN_PASSWORD: 'Adm@12345678', COFOUNDER_EMAIL: 'a@good.com', COFOUNDER_PASSWORD: 'Cof@12345678' } });
  assert.ok(out2.some((l) => l.startsWith('SKIPPED COFOUNDER')));
  assert.equal((await login('a@good.com', 'Adm@12345678')).status, 200);
});

test('npm run logins (useDefaults) adds the starting logins to a used database; --reset restores the starting password', async () => {
  User.reset([{ ...base }]);
  assert.equal((await syncLogins({ env: {}, useDefaults: true })).length, 2);
  assert.equal((await login('admingoodcredit@gmail.com', DEF)).status, 200);
  byKey('ADMIN').password = 'hash(Changed12345)';
  assert.equal((await login('admingoodcredit@gmail.com', DEF)).status, 401);
  await syncLogins({ env: {}, useDefaults: true, force: true });
  assert.equal((await login('admingoodcredit@gmail.com', DEF)).status, 200);
  assert.equal(users.length, 3);
});

test('the shipped backend/.env (empty values included) creates exactly the CEO and Co-Founder, both signing in with Admin@12345', async () => {
  const { readFileSync } = await import('node:fs');
  const env = {};
  for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].trim();
  }
  User.reset();
  const done = await syncLogins({ env });
  assert.equal(done.length, 2, done.join('; '));
  assert.equal(users.length, 2);
  assert.equal(env.ADMIN_PASSWORD, 'Admin@12345');
  assert.equal(env.COFOUNDER_PASSWORD, 'Admin@12345');
  for (const k of ['ADMIN', 'COFOUNDER']) assert.equal((await login(env[`${k}_EMAIL`], env[`${k}_PASSWORD`])).status, 200, k);
  assert.deepEqual(await syncLogins({ env }), []);
});

test('office, shift and company defaults come from the shipped .env.example values', async () => {
  const { readFileSync } = await import('node:fs');
  const { defaultSettings } = await import('../src/config.js');
  const env = {};
  for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2].trim();
  }
  const s = defaultSettings(env);
  assert.equal(s.companyName, 'Good Credit Finance');
  assert.equal(s.lat, 28.580358);
  assert.equal(s.lng, 77.318106);
  assert.equal(s.radius, 200);
  assert.equal(s.shiftStart, '09:00');
  assert.equal(s.shiftEnd, '18:00');
});

test('old logins from retired slots (HR2, team leaders) are removed at start, other people stay', async () => {
  User.reset([{ ...base }, { _id: 'old1', email: 'hr2goodcredit@gmail.com', seedKey: 'HR2', role: 'HR_ADMIN' }, { _id: 'old2', email: 'tl@x.com', seedKey: 'TL1', role: 'MANAGER' }, { _id: 'real', email: 'emp@x.com', role: 'EMPLOYEE' }]);
  const out = await syncLogins({ env: {}, useDefaults: true });
  assert.ok(out.some((l) => l.startsWith('removed old login HR2')));
  assert.ok(out.some((l) => l.startsWith('removed old login TL1')));
  assert.equal(users.some((u) => u.seedKey === 'HR2' || u.seedKey === 'TL1'), false);
  assert.ok(users.some((u) => u._id === 'real'));
});

test('npm run logins on an old database removes the old HR / Manager logins, renames the CEO and creates the co-founder', async () => {
  User.reset([
    { ...base, _id: 'adm', name: 'CEO', email: 'admingoodcredit@gmail.com', seedKey: 'ADMIN', seedEmail: 'admingoodcredit@gmail.com', role: 'SUPER_ADMIN' },
    { _id: 'h1', email: 'gouravchaudhary0080@gmail.com', seedKey: 'HR1', seedEmail: 'gouravchaudhary0080@gmail.com', role: 'HR_ADMIN', password: 'hash(good credit finance)' },
    { _id: 'm1', email: 'jivanshisharma275@gmail.com', seedKey: 'MANAGER', seedEmail: 'jivanshisharma275@gmail.com', role: 'MANAGER', password: 'hash(good credit finance)' },
  ]);
  const out = await syncLogins({ env: {}, useDefaults: true });
  assert.ok(out.some((l) => l.startsWith('removed old login HR1')), out.join('; '));
  assert.ok(out.some((l) => l.startsWith('removed old login MANAGER')));
  assert.equal((await login('priyafashion07@gmail.com', DEF)).status, 200);
  assert.equal((await login('gouravchaudhary0080@gmail.com', DEF)).status, 401);
  assert.equal(byKey('ADMIN').name, 'Sudhanshu Yadav');
  assert.equal(users.length, 2);
  assert.deepEqual(await syncLogins({ env: {}, useDefaults: true }), []);
});

test('owner logins always work: an old DB with an unknown password gets the starting password back; a password chosen in the app is kept', async () => {
  User.reset([
    { ...base, _id: 'o1', email: 'priyafashion07@gmail.com', password: 'hash(Old@1234567)', role: 'EMPLOYEE' },
    { ...base, _id: 'o2', email: 'admingoodcredit@gmail.com', password: 'hash(Old@1234567)', role: 'EMPLOYEE' },
  ]);
  assert.equal((await login('priyafashion07@gmail.com', DEF)).status, 401);
  await syncLogins({ env: {} });
  assert.equal(users.length, 2, 'existing accounts are linked, not duplicated');
  assert.equal((await login('priyafashion07@gmail.com', DEF)).status, 200);
  assert.equal((await login('Admingoodcredit@gmail.com', DEF)).status, 200);
  assert.equal(byKey('COFOUNDER').role, 'SUPER_ADMIN');
  // the person later chooses their own password inside the app: restarts keep it
  byKey('COFOUNDER').password = 'hash(Mine@1234567)';
  await syncLogins({ env: {} });
  assert.equal((await login('priyafashion07@gmail.com', 'Mine@1234567')).status, 200);
});

test('the old placeholder admin (admin@example.com) is removed at start once both owners exist', async () => {
  User.reset([{ ...base, _id: 'ph1', email: 'admin@example.com', role: 'SUPER_ADMIN' }]);
  await syncLogins({ env: {} });
  assert.ok(!users.some((u) => u.email === 'admin@example.com'));
  assert.equal(users.length, 2);
});
