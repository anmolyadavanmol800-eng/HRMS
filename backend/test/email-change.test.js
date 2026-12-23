import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./harness/hooks.mjs', import.meta.url);
const { routes, User, users } = await import('./harness/stubs.mjs');
await import('../src/routes/employees.js');
const handlers = routes.find((r) => r.method === 'patch' && r.path === '/:id').handlers;
function call(user, id, body) {
  return new Promise((resolve) => {
    const res = { json: (b) => resolve({ status: 200, body: b }) };
    const req = { user, params: { id }, body, ip: '1.1.1.1', headers: {} };
    let i = 0;
    const next = (err) => (err ? resolve({ status: err.status || 500, error: err.message }) : run(i + 1));
    const run = (n) => { i = n; if (n < handlers.length) handlers[n](req, res, next); };
    run(0);
  });
}
const ID = { sa: 'a'.repeat(24), hr1: 'b'.repeat(24), hr2: 'c'.repeat(24), emp: 'e'.repeat(24), mgr: 'd'.repeat(24) };
const SA = { _id: ID.sa, role: 'SUPER_ADMIN' }, HR = { _id: ID.hr1, role: 'HR_ADMIN' }, MGR = { _id: ID.mgr, role: 'MANAGER' };
beforeEach(() => User.seed([
  { _id: ID.sa, role: 'SUPER_ADMIN', email: 'admin@x.com', name: 'A' },
  { _id: ID.hr1, role: 'HR_ADMIN', email: 'hr1@x.com', name: 'H1' },
  { _id: ID.hr2, role: 'HR_ADMIN', email: 'hr2@x.com', name: 'H2' },
  { _id: ID.emp, role: 'EMPLOYEE', email: 'emp@x.com', name: 'E' },
]));
const emailOf = (id) => users.find((u) => u._id === id).email;

test('super admin changes an HR email (stored lowercase)', async () => {
  const r = await call(SA, ID.hr1, { email: 'New.HR@Good.com' });
  assert.equal(r.status, 200);
  assert.equal(emailOf(ID.hr1), 'new.hr@good.com');
});
test('duplicate and invalid emails are refused', async () => {
  assert.equal((await call(SA, ID.hr1, { email: 'HR2@x.com' })).status, 409);
  assert.equal((await call(SA, ID.hr1, { email: 'not-an-email' })).status, 400);
  assert.equal(emailOf(ID.hr1), 'hr1@x.com');
});
test('keeping the same email is fine; HR can fix any email except the CEO account; manager cannot', async () => {
  assert.equal((await call(SA, ID.hr1, { email: 'hr1@x.com', name: 'H1' })).status, 200);
  assert.equal((await call(HR, ID.emp, { email: 'emp2@x.com' })).status, 200);
  assert.equal(emailOf(ID.emp), 'emp2@x.com');
  assert.equal((await call(HR, ID.sa, { email: 'x@x.com' })).status, 403);
  assert.equal((await call(HR, ID.hr2, { email: 'x@x.com' })).status, 200);
  assert.equal((await call(MGR, ID.emp, { email: 'y@x.com' })).status, 403);
});
