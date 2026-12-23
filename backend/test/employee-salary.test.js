import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./harness/hooks.mjs', import.meta.url);
const { routes, User, users } = await import('./harness/stubs.mjs');
await import('../src/routes/employees.js');

const handler = routes.find((r) => r.method === 'patch' && r.path === '/:id/salary').handlers;
function call(user, id, body) {
  return new Promise((resolve) => {
    const res = { json: (b) => resolve({ status: 200, body: b }) };
    const req = { user, params: { id }, body };
    const next = (err) => (err ? resolve({ status: err.status || 500, error: err.message }) : run(i + 1));
    let i = 0;
    const run = (n) => { i = n; if (n < handler.length) handler[n](req, res, next); };
    run(0);
  });
}
// ObjectId-looking ids
const ID = { sa: 'a'.repeat(24), hr: 'b'.repeat(24), m1: 'c'.repeat(24), m2: 'd'.repeat(24), e1: 'e'.repeat(24), e2: 'f'.repeat(24) };
const SA = { _id: ID.sa, role: 'SUPER_ADMIN' }, HR = { _id: ID.hr, role: 'HR_ADMIN' }, M1 = { _id: ID.m1, role: 'MANAGER' }, M2 = { _id: ID.m2, role: 'MANAGER' };
const EMP = { _id: ID.e1, role: 'EMPLOYEE' };

beforeEach(() => User.seed([
  { _id: ID.sa, role: 'SUPER_ADMIN', monthlySalary: 100000 },
  { _id: ID.hr, role: 'HR_ADMIN', monthlySalary: 60000 },
  { _id: ID.m1, role: 'MANAGER', monthlySalary: 50000 },
  { _id: ID.m2, role: 'MANAGER', monthlySalary: 50000 },
  { _id: ID.e1, role: 'EMPLOYEE', manager: ID.m1, monthlySalary: 0 },
  { _id: ID.e2, role: 'EMPLOYEE', manager: ID.m2, monthlySalary: 20000 },
]));
const salaryOf = (id) => users.find((u) => u._id === id).monthlySalary;

test('salary is private: manager/TL and HR can never set (or read) anyone\'s salary', async () => {
  for (const who of [M1, HR]) {
    for (const target of [ID.e1, ID.e2, ID.m1, ID.hr]) {
      assert.equal((await call(who, target, { monthlySalary: 24000 })).status, 403);
    }
  }
  assert.equal(salaryOf(ID.e1), 0);
  assert.equal(salaryOf(ID.e2), 20000);
});

test('super admin can set anyone\'s salary', async () => {
  assert.equal((await call(SA, ID.m1, { monthlySalary: 70000 })).status, 200);
  assert.equal(salaryOf(ID.m1), 70000);
  assert.equal((await call(SA, ID.hr, { monthlySalary: 65000 })).status, 200);
});

test('employees cannot set salary at all (not even their own)', async () => {
  assert.equal((await call(EMP, ID.e1, { monthlySalary: 999999 })).status, 403);
  assert.equal(salaryOf(ID.e1), 0);
});

test('validation: required, numeric, no negatives, basic <= monthly, ids', async () => {
  assert.equal((await call(SA, ID.e1, {})).status, 400);
  assert.equal((await call(SA, ID.e1, { monthlySalary: 'abc' })).status, 400);
  assert.equal((await call(SA, ID.e1, { monthlySalary: -5 })).status, 400);
  assert.equal((await call(SA, ID.e1, { monthlySalary: 10000, basicSalary: 20000 })).status, 400);
  assert.equal((await call(SA, 'not-an-id', { monthlySalary: 1000 })).status, 400);
  assert.equal((await call(SA, '9'.repeat(24), { monthlySalary: 1000 })).status, 404);
  assert.equal(salaryOf(ID.e1), 0);
});

test('only salary fields are accepted (role, email, manager cannot be slipped in)', async () => {
  await call(SA, ID.e1, { monthlySalary: 25000, role: 'SUPER_ADMIN', manager: ID.m2, email: 'x@y.z', active: false });
  const e = users.find((u) => u._id === ID.e1);
  assert.equal(e.role, 'EMPLOYEE');
  assert.equal(e.manager, ID.m1);
  assert.equal(e.email, undefined);
  assert.notEqual(e.active, false);
});

// ------------------------------------------------ delete employee
import { Attendance } from './harness/stubs.mjs';
const del = routes.find((r) => r.method === 'delete' && r.path === '/:id').handlers;
const callDelete = (user, id) => new Promise((resolve) => {
  const res = { json: (b) => resolve({ status: 200, body: b }) };
  let i = 0;
  const next = (err) => (err ? resolve({ status: err.status || 500, error: err.message }) : run(i + 1));
  const run = (n) => { i = n; if (n < del.length) del[n]({ user, params: { id }, body: {} }, res, next); };
  run(0);
});

test('delete: Super Admin removes an employee and their attendance; the account is gone', async () => {
  Attendance.reset();
  Attendance.rows.push({ _id: 'a1', employee: ID.e2, date: '2026-12-01' }, { _id: 'a2', employee: ID.e1, date: '2026-12-01' });
  const r = await callDelete(SA, ID.e2);
  assert.equal(r.status, 200);
  assert.equal(users.find((u) => u._id === ID.e2), undefined);
  assert.deepEqual(Attendance.rows.map((x) => x._id), ['a2']); // only that person's rows went
});

test('delete: HR can delete employees but not managers; nobody deletes themselves or the Super Admin', async () => {
  assert.equal((await callDelete(HR, ID.m1)).status, 403);
  assert.equal((await callDelete(HR, ID.sa)).status, 403);
  assert.equal((await callDelete(SA, ID.sa)).status, 400);
  assert.equal((await callDelete(HR, ID.e1)).status, 200);
  assert.equal((await callDelete(HR, ID.e1)).status, 404);
  assert.equal((await callDelete(EMP, ID.e2)).status, 403);
});

// ------------------------------------------------ role change (employee -> TL / Manager / HR)
const patchH = routes.find((r) => r.method === 'patch' && r.path === '/:id').handlers;
const edit = (user, id, body) => new Promise((resolve) => {
  const res = { json: (b) => resolve({ status: 200, body: b }) };
  const req = { user, params: { id }, body };
  let i = 0;
  const run = (n) => { i = n; if (n < patchH.length) patchH[n](req, res, (err) => (err ? resolve({ status: err.status || 500, error: err.message }) : run(i + 1))); };
  run(0);
});
const roleOf = (id) => users.find((u) => u._id === id).role;

test('CEO and HR can turn an employee into a TL / Manager; employees and managers cannot change roles', async () => {
  assert.equal((await edit(SA, ID.e1, { name: 'E', role: 'MANAGER' })).status, 200);
  assert.equal(roleOf(ID.e1), 'MANAGER');
  assert.equal((await edit(HR, ID.e2, { role: 'HR_ADMIN' })).status, 200);
  assert.equal(roleOf(ID.e2), 'HR_ADMIN');
  assert.equal((await edit(M1, ID.m2, { role: 'EMPLOYEE' })).status, 403);
  assert.equal((await edit(HR, ID.sa, { role: 'EMPLOYEE' })).status, 403);
  assert.equal((await edit(SA, ID.sa, { role: 'EMPLOYEE' })).status, 400);
  assert.equal((await edit(HR, ID.hr, { role: 'EMPLOYEE' })).status, 400, 'not your own role');
  assert.equal((await edit(SA, ID.e1, { role: 'BOSS' })).status, 400);
});

test('legacy salary data never blocks a role edit, and the edit form cannot wipe salary for HR', async () => {
  users.find((u) => u._id === ID.e1).basicSalary = 99999; // old data: basic higher than monthly
  assert.equal((await edit(SA, ID.e1, { role: 'MANAGER' })).status, 200);
  assert.equal((await edit(HR, ID.e2, { role: 'MANAGER', monthlySalary: 0 })).status, 200);
  assert.equal(salaryOf(ID.e2), 20000);
});

// ------------------------------------------------ import file updates existing people
const importH = routes.find((r) => r.method === 'post' && r.path === '/bulk-import').handlers;
const doImport = (user, csv) => new Promise((resolve) => {
  const res = { status() { return this; }, json: (b) => resolve({ status: 200, body: b }) };
  let i = 0;
  const run = (n) => { i = n; if (n < importH.length) importH[n]({ user, body: { csv } }, res, (err) => (err ? resolve({ status: err.status || 500, error: err.message }) : run(i + 1))); };
  run(0);
});

test('importing a sheet with an existing email updates that person (role TL/Manager) instead of skipping', async () => {
  users.find((u) => u._id === ID.e1).email = 'e1@x.com';
  users.find((u) => u._id === ID.sa).email = 'ceo@x.com';
  const r = await doImport(SA, 'name,email,role,department\nE One,e1@x.com,TL,Sales\nCEO,ceo@x.com,EMPLOYEE,\n');
  assert.equal(r.body.updated.length, 1);
  assert.equal(r.body.skipped.length, 1, 'the CEO account is never changed by import');
  assert.equal(roleOf(ID.e1), 'MANAGER');
  assert.equal(users.find((u) => u._id === ID.e1).department, 'Sales');
  assert.equal(roleOf(ID.sa), 'SUPER_ADMIN');
});
