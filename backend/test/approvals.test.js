import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./harness/hooks.mjs', import.meta.url);
const { routes, User, users } = await import('./harness/stubs.mjs');
await import('../src/routes/employees.js');

function find(method, path) { return routes.find((r) => r.method === method && r.path === path).handlers; }
function call(handlers, user, { params = {}, body = {} } = {}) {
  return new Promise((resolve) => {
    const res = { json: (b) => resolve({ status: 200, body: b }) };
    const req = { user, params, body, ip: '1.1.1.1', headers: {} };
    let i = 0;
    const next = (err) => (err ? resolve({ status: err.status || 500, error: err.message }) : run(i + 1));
    const run = (n) => { i = n; if (n < handlers.length) handlers[n](req, res, next); };
    run(0);
  });
}
const ID = { sa: 'a'.repeat(24), hr: 'b'.repeat(24), m1: 'c'.repeat(24), m2: 'd'.repeat(24), emp: 'e'.repeat(24), p1: '1'.repeat(24), done: '2'.repeat(24) };
const SA = { _id: ID.sa, role: 'SUPER_ADMIN' }, HR = { _id: ID.hr, role: 'HR_ADMIN' }, M1 = { _id: ID.m1, role: 'MANAGER' }, EMP = { _id: ID.emp, role: 'EMPLOYEE' };
const stored = (id) => users.find((u) => u._id === id);

beforeEach(() => User.seed([
  { _id: ID.m1, role: 'MANAGER', active: true, approvalStatus: 'APPROVED' },
  { _id: ID.m2, role: 'MANAGER', active: true, approvalStatus: 'APPROVED' },
  { _id: ID.p1, role: 'EMPLOYEE', email: 'new@x.com', active: false, approvalStatus: 'PENDING' },
  { _id: ID.done, role: 'EMPLOYEE', email: 'old@x.com', active: true, approvalStatus: 'APPROVED' },
]));

test('an employee cannot see, approve or reject registrations', async () => {
  for (const [m, p] of [['get', '/pending'], ['post', '/:id/approve'], ['post', '/:id/reject']]) {
    const r = await call(find(m, p), EMP, { params: { id: ID.p1 } });
    assert.equal(r.status, 403);
  }
  assert.equal(stored(ID.p1).approvalStatus, 'PENDING');
});

test('a manager approves into their own team, ignoring any manager in the request', async () => {
  const r = await call(find('post', '/:id/approve'), M1, { params: { id: ID.p1 }, body: { manager: ID.m2, department: 'Sales', designation: 'Executive' } });
  assert.equal(r.status, 200);
  const u = stored(ID.p1);
  assert.equal(u.active, true);
  assert.equal(u.approvalStatus, 'APPROVED');
  assert.equal(u.manager, ID.m1);
  assert.equal(u.role, 'EMPLOYEE');
  assert.equal(u.department, 'Sales');
  assert.ok(u.employeeId);
});

test('admin and HR can approve; person stays an EMPLOYEE', async () => {
  for (const who of [SA, HR]) {
    User.seed([{ _id: ID.p1, role: 'EMPLOYEE', active: false, approvalStatus: 'PENDING' }]);
    const r = await call(find('post', '/:id/approve'), who, { params: { id: ID.p1 }, body: { role: 'SUPER_ADMIN' } });
    assert.equal(r.status, 200);
    assert.equal(stored(ID.p1).role, 'EMPLOYEE');
    assert.equal(stored(ID.p1).active, true);
  }
});

test('approving someone who is not pending, or twice, is refused', async () => {
  assert.equal((await call(find('post', '/:id/approve'), SA, { params: { id: ID.done } })).status, 404);
  assert.equal((await call(find('post', '/:id/approve'), SA, { params: { id: ID.p1 } })).status, 200);
  assert.equal((await call(find('post', '/:id/approve'), SA, { params: { id: ID.p1 } })).status, 404);
  assert.equal((await call(find('post', '/:id/approve'), SA, { params: { id: 'not-an-id' } })).status, 400);
});

test('reject locks the account; it cannot be rejected again or an active user rejected', async () => {
  assert.equal((await call(find('post', '/:id/reject'), HR, { params: { id: ID.p1 } })).status, 200);
  const u = stored(ID.p1);
  assert.equal(u.approvalStatus, 'REJECTED');
  assert.equal(u.active, false);
  assert.equal((await call(find('post', '/:id/reject'), HR, { params: { id: ID.p1 } })).status, 404);
  assert.equal((await call(find('post', '/:id/reject'), HR, { params: { id: ID.done } })).status, 404);
  assert.equal(stored(ID.done).active, true);
});
