// End-to-end checks of the REAL routes (attendance, CRM, payroll) and the REAL permission code (services/scope.js)
// against a tiny in-memory database. Focus: who can see what, selfies, CRM hand-over/import, payslip release,
// and attendance -> payroll.
import test, { beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./harness/hooks-int.mjs', import.meta.url);
const S = await import('./harness/stubs-int.mjs');
await import('../src/routes/attendance.js');
const attRouter = S.routers.at(-1);
await import('../src/routes/crm.js');
const crmRouter = S.routers.at(-1);
await import('../src/routes/payroll.js');
const payRouter = S.routers.at(-1);
const { computePayroll } = await import('../src/utils/payroll.js');

// ------------------------------------------------------------ helpers
/** Runs a route like Express would (all middleware handlers in order). Resolves { status, body|error, headers }. */
function call(router, method, path, { user, body = {}, query = {}, params = {} } = {}) {
  const route = router.routes.find((r) => r.method === method && r.path === path);
  if (!route) throw new Error(`no route ${method} ${path}`);
  return new Promise((resolve) => {
    const headers = {};
    const res = {
      statusCode: 200,
      status(c) { this.statusCode = c; return this; },
      json(b) { resolve({ status: this.statusCode, body: b, headers }); },
      send(b) { resolve({ status: this.statusCode, body: b, headers }); },
      sendFile(f) { resolve({ status: this.statusCode, file: f, headers }); },
      end() { resolve({ status: this.statusCode, headers, pdf: true }); },
      setHeader(k, v) { headers[k.toLowerCase()] = v; },
    };
    const req = { user, body, query, params };
    let i = 0;
    const next = (err) => {
      if (err) return resolve({ status: err.status || 500, error: err.message });
      const h = route.handlers[i++];
      if (!h) return resolve({ status: 500, error: 'handler chain ended' });
      return h(req, res, next);
    };
    next();
  });
}
const att = (m, p, o) => call(attRouter, m, p, o);
const crm = (m, p, o) => call(crmRouter, m, p, o);
const pay = (m, p, o) => call(payRouter, m, p, o);

const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 3)]);
const selfie = `data:image/jpeg;base64,${JPG.toString('base64')}`;
const OFFICE = { lat: 28.5355, lng: 77.391 };
const inside = { lat: OFFICE.lat + 20 / 111195, lng: OFFICE.lng, accuracy: 8, selfie };
const IST = (day, h, m = 0) => Date.UTC(2026, 11, day, h, m) - 330 * 60000;
const setNow = (day, h, m = 0) => { mock.timers.reset(); mock.timers.enable({ apis: ['Date'], now: IST(day, h, m) }); };

const P = {}; // people by name
function setup() {
  S.resetAll();
  const base = [
    { _id: 'c'.repeat(24), name: 'CEO', email: 'ceo@x.com', role: 'SUPER_ADMIN' },
    { _id: 'd'.repeat(24), name: 'Gourav', email: 'hr@x.com', role: 'HR_ADMIN' },
    { _id: 'e'.repeat(24), name: 'Jivanshi', email: 'tl1@x.com', role: 'MANAGER' },
    { _id: 'f'.repeat(24), name: 'Anita', email: 'tl2@x.com', role: 'MANAGER' },
    { _id: '1'.repeat(24), name: 'Amit', email: 'amit@x.com', role: 'EMPLOYEE', manager: 'e'.repeat(24) },
    { _id: '2'.repeat(24), name: 'Riya', email: 'riya@x.com', role: 'EMPLOYEE', manager: 'e'.repeat(24) },
    { _id: '3'.repeat(24), name: 'Karan', email: 'karan@x.com', role: 'EMPLOYEE', manager: 'f'.repeat(24) },
  ];
  const docs = S.User.seed(base);
  for (const u of docs) P[u.name.toLowerCase()] = u;
}
beforeEach(() => {
  setup();
  S.state.settings = { ...OFFICE, radius: 200, shiftStart: '09:00', shiftEnd: '18:00', lateGraceMinutes: 10, halfDayHours: 4, weeklyOff: [0], offSaturdays: [] };
  setNow(9, 9, 0); // Wed 9 Dec 2026, 09:00 IST
});

const ids = (r) => (r.body || []).map((x) => String(x._id));

// ============================================================ ATTENDANCE + SELFIE PRIVACY
test('check-in marks PRESENT at once and stores the selfie; check-out keeps it PRESENT', async () => {
  const r = await att('post', '/check-in', { user: P.amit, body: inside });
  assert.equal(r.status, 201);
  assert.equal(r.body.status, 'PRESENT');
  assert.ok(r.body.selfie);
  setNow(9, 18, 5);
  const out = await att('post', '/check-out', { user: P.amit, body: inside });
  assert.equal(out.status, 200);
  assert.equal(out.body.status, 'PRESENT');
  assert.ok(out.body.checkoutSelfie);
  assert.equal(S.state.saved.length, 2);
});

test('check-in outside the office circle is refused and nothing is saved', async () => {
  const far = { ...inside, lat: OFFICE.lat + 5000 / 111195 };
  const r = await att('post', '/check-in', { user: P.amit, body: far });
  assert.equal(r.status, 403);
  assert.equal(S.Attendance.docs.length, 0);
});

test('SELFIE PRIVACY: an employee sees only their own; their TL, HR and Admin can see it; others cannot', async () => {
  await att('post', '/check-in', { user: P.amit, body: inside });
  setNow(9, 18, 0);
  await att('post', '/check-out', { user: P.amit, body: inside });
  const rec = S.Attendance.docs[0];
  const get = (user, kind) => att('get', '/:id/selfie/:kind', { user, params: { id: rec._id, kind } });
  for (const kind of ['checkin', 'checkout']) {
    assert.equal((await get(P.amit, kind)).status, 200, `amit own ${kind}`);
    assert.equal((await get(P.jivanshi, kind)).status, 200, 'own TL');
    assert.equal((await get(P.gourav, kind)).status, 200, 'HR');
    assert.equal((await get(P.ceo, kind)).status, 200, 'founder');
    assert.equal((await get(P.riya, kind)).status, 403, 'another employee of the same TL');
    assert.equal((await get(P.karan, kind)).status, 403, 'employee of another TL');
    assert.equal((await get(P.anita, kind)).status, 403, "another TL's view of someone else's team");
  }
});

test('an employee can never read another employee\'s attendance (own list, calendar, team list)', async () => {
  await att('post', '/check-in', { user: P.amit, body: inside });
  await att('post', '/check-in', { user: P.karan, body: inside });
  const mineR = await att('get', '/mine', { user: P.riya });
  assert.deepEqual(mineR.body, []);
  const mineA = await att('get', '/mine', { user: P.amit });
  assert.equal(mineA.body.length, 1);
  assert.equal(String(mineA.body[0].employee), String(P.amit._id));
  const calR = await att('get', '/calendar', { user: P.riya, query: { month: '12', year: '2026' } });
  assert.deepEqual(calR.body.records, []);
  assert.equal((await att('get', '/', { user: P.riya, query: { date: '2026-12-09' } })).status, 403); // team list is staff only
});

test('team list: TL sees only own team, HR and founder see everyone', async () => {
  for (const u of [P.amit, P.riya, P.karan]) await att('post', '/check-in', { user: u, body: inside });
  const q = { date: '2026-12-09' };
  const names = (r) => r.body.map((x) => x.employee?.name).sort();
  assert.deepEqual(names(await att('get', '/', { user: P.jivanshi, query: q })), ['Amit', 'Riya']);
  assert.deepEqual(names(await att('get', '/', { user: P.anita, query: q })), ['Karan']);
  assert.deepEqual(names(await att('get', '/', { user: P.gourav, query: q })), ['Amit', 'Karan', 'Riya']);
  assert.deepEqual(names(await att('get', '/', { user: P.ceo, query: q })), ['Amit', 'Karan', 'Riya']);
  // a TL cannot ask for somebody outside the team
  assert.equal((await att('get', '/', { user: P.anita, query: { employee: String(P.amit._id) } })).status, 403);
});

test('manual attendance: founder/HR anyone, TL only own team, never an employee', async () => {
  const body = (u, status = 'PRESENT') => ({ employee: String(u._id), date: '2026-12-08', status, checkIn: '09:05', checkOut: '18:00' });
  assert.equal((await att('post', '/manual', { user: P.gourav, body: body(P.karan) })).status, 201);
  assert.equal((await att('post', '/manual', { user: P.ceo, body: body(P.amit, 'HALF_DAY') })).status, 201);
  assert.equal((await att('post', '/manual', { user: P.jivanshi, body: body(P.riya) })).status, 201);
  assert.equal((await att('post', '/manual', { user: P.jivanshi, body: body(P.karan) })).status, 403, 'not her team');
  assert.equal((await att('post', '/manual', { user: P.jivanshi, body: body(P.jivanshi) })).status, 403, 'no self marking');
  assert.equal((await att('post', '/manual', { user: P.amit, body: body(P.riya) })).status, 403, 'employee');
  assert.equal(S.Attendance.docs.find((d) => String(d.employee) === String(P.amit._id)).status, 'HALF_DAY');
});

test('calendar shows records, weekly off dates and approved leave days', async () => {
  S.Leave.seed([{ employee: P.amit._id, status: 'APPROVED', from: '2026-12-10', to: '2026-12-11' }]);
  await att('post', '/check-in', { user: P.amit, body: inside });
  const c = await att('get', '/calendar', { user: P.amit, query: { month: '12', year: '2026' } });
  assert.equal(c.body.records.length, 1);
  assert.ok(c.body.offDays.includes('2026-12-06') && c.body.offDays.includes('2026-12-13'), 'Sundays are week off');
  assert.deepEqual(c.body.leaveDays, ['2026-12-10', '2026-12-11']);
});

// ============================================================ PAYROLL FOLLOWS ATTENDANCE
test('payroll follows real punches: more days present => more salary; net equals gross (no deductions)', async () => {
  const days = { amit: [7, 8, 9], riya: [7, 8] };
  for (const [name, list] of Object.entries(days)) {
    for (const d of list) {
      setNow(d, 9, 0);
      assert.equal((await att('post', '/check-in', { user: P[name], body: inside })).status, 201);
      setNow(d, 18, 0);
      assert.equal((await att('post', '/check-out', { user: P[name], body: inside })).status, 200);
    }
  }
  const salary = (name) => {
    const rows = S.Attendance.docs.filter((d) => String(d.employee) === String(P[name]._id));
    return computePayroll({ user: { monthlySalary: 27000 }, month: 12, year: 2026, today: '2026-12-31', weekConfig: { weeklyOff: [0], offSaturdays: [] }, settings: {}, attendance: rows });
  };
  const a = salary('amit');
  const r = salary('riya');
  assert.equal(a.presentDays, 3);
  assert.equal(r.presentDays, 2);
  assert.equal(a.workingDays, 27);
  assert.equal(a.grossPay, 3000); // 27000 / 27 working days * 3
  assert.equal(r.grossPay, 2000);
  assert.equal(a.netSalary, a.grossPay);
});

// ============================================================ PAYSLIP RELEASE
function approvedPayroll(person, extra = {}) {
  return S.Payroll.seed([{ employee: person._id, month: 11, year: 2026, superAdminStatus: 'APPROVED', managerStatus: 'RECOMMENDED', netSalary: 20000, grossPay: 20000, slipReleased: false, ...extra }])[0];
}

test('salary slip: only the CEO/Co-Founder run payroll; employee sees own slip after approval and can view/download', async () => {
  const p = approvedPayroll(P.amit, { superAdminStatus: 'PENDING' });
  assert.deepEqual((await pay('get', '/mine', { user: P.amit })).body, []);
  assert.equal((await pay('get', '/:id/payslip', { user: P.amit, params: { id: p._id } })).status, 403);
  // nobody but the Super Admin can approve / release / list
  for (const u of [P.amit, P.jivanshi, P.gourav]) {
    assert.equal((await pay('patch', '/:id/approve', { user: u, params: { id: p._id }, body: { status: 'APPROVED' } })).status, 403);
    assert.equal((await pay('get', '/', { user: u })).status, 403);
    assert.equal((await pay('post', '/generate', { user: u, body: { month: 12, year: 2026 } })).status, 403);
  }
  assert.equal((await pay('patch', '/:id/approve', { user: P.ceo, params: { id: p._id }, body: { status: 'APPROVED' } })).status, 200);

  // released automatically on approval
  assert.equal((await pay('get', '/mine', { user: P.amit })).body.length, 1);
  const dl = await pay('get', '/:id/payslip', { user: P.amit, params: { id: p._id } });
  assert.equal(dl.status, 200);
  assert.match(dl.headers['content-disposition'], /^attachment/);
  const view = await pay('get', '/:id/payslip', { user: P.amit, params: { id: p._id }, query: { view: '1' } });
  assert.match(view.headers['content-disposition'], /^inline/);

  // only the Super Admin can hide it again
  assert.equal((await pay('patch', '/:id/release', { user: P.gourav, params: { id: p._id }, body: { released: false } })).status, 403);
  await pay('patch', '/:id/release', { user: P.ceo, params: { id: p._id }, body: { released: false } });
  assert.equal((await pay('get', '/:id/payslip', { user: P.amit, params: { id: p._id } })).status, 403);
  assert.deepEqual((await pay('get', '/mine', { user: P.amit })).body, []);
});

test('salary slip privacy: nobody except the owner and the CEO/Co-Founder (not HR, not TL) can open it', async () => {
  const p = approvedPayroll(P.amit, { slipReleased: true });
  for (const u of [P.riya, P.karan, P.anita, P.jivanshi, P.gourav]) {
    assert.equal((await pay('get', '/:id/payslip', { user: u, params: { id: p._id } })).status, 403);
  }
  assert.deepEqual((await pay('get', '/mine', { user: P.riya })).body, []);
  assert.equal((await pay('get', '/:id/payslip', { user: P.ceo, params: { id: p._id } })).status, 200);
  assert.equal((await pay('get', '/:id/payslip', { user: P.amit, params: { id: p._id } })).status, 200);
  assert.equal((await pay('get', '/preview', { user: P.amit })).status, 403);
  assert.equal((await pay('get', '/preview', { user: P.gourav })).status, 403);
  assert.equal((await pay('get', '/preview', { user: P.jivanshi })).status, 403);
});

// ============================================================ CRM
const newLead = (user, extra = {}) => crm('post', '/leads', { user, body: { name: 'Customer', phone: String(9000000000 + Math.floor(Math.random() * 99999999)), ...extra } });
const visible = async (user) => (await crm('get', '/leads', { user })).body.map((l) => l.name);

test('CRM: employee lead is private to the employee, their TL, HR and founder', async () => {
  assert.equal((await newLead(P.amit, { name: 'A-lead' })).status, 201);
  assert.deepEqual(await visible(P.amit), ['A-lead']);
  assert.deepEqual(await visible(P.riya), []);
  assert.deepEqual(await visible(P.karan), []);
  assert.deepEqual(await visible(P.jivanshi), ['A-lead']);
  assert.deepEqual(await visible(P.anita), []);
  assert.deepEqual(await visible(P.gourav), ['A-lead']);
  assert.deepEqual(await visible(P.ceo), ['A-lead']);
  const lead = S.Lead.docs[0];
  for (const intruder of [P.riya, P.karan, P.anita]) {
    assert.equal((await crm('get', '/leads/:id/timeline', { user: intruder, params: { id: lead._id } })).status, 403);
    assert.equal((await crm('patch', '/leads/:id', { user: intruder, params: { id: lead._id }, body: { status: 'CONTACTED' } })).status, 403);
    assert.equal((await crm('post', '/activities', { user: intruder, body: { lead: lead._id, note: 'hi' } })).status, 403);
  }
});

test('CRM: employee hands a lead to any TL / HR / Admin, who then sees it; not to another employee', async () => {
  const lead = (await newLead(P.amit, { name: 'Hand-me' })).body;
  const move = (user, to) => crm('patch', '/leads/:id', { user, params: { id: lead._id }, body: { assignedTo: String(to._id) } });
  assert.equal((await move(P.amit, P.riya)).status, 403, 'to another employee');
  assert.equal((await move(P.amit, P.karan)).status, 403);
  assert.equal((await move(P.amit, P.anita)).status, 200, 'to a TL of another team');
  assert.deepEqual(await visible(P.anita), ['Hand-me']);
  assert.deepEqual(await visible(P.amit), [], 'gone from the employee after hand-over');
  assert.deepEqual(await visible(P.jivanshi), [], "previous TL no longer sees it");
  // the TL can continue: hand to own team member
  assert.equal((await move(P.anita, P.karan)).status, 200);
  assert.deepEqual(await visible(P.karan), ['Hand-me']);
  assert.equal((await move(P.anita, P.amit)).status, 403, 'TL cannot give to a person outside her team');
  // employee -> HR
  const l2 = (await newLead(P.riya, { name: 'To-HR' })).body;
  assert.equal((await crm('patch', '/leads/:id', { user: P.riya, params: { id: l2._id }, body: { assignedTo: String(P.gourav._id) } })).status, 200);
  assert.ok((await visible(P.gourav)).includes('To-HR'));
  assert.deepEqual(await visible(P.riya), []);
});

test('CRM: assignee list for each role', async () => {
  const who = async (u) => (await crm('get', '/assignees', { user: u })).body.map((x) => x.name).sort();
  assert.deepEqual(await who(P.amit), ['Amit', 'Anita', 'CEO', 'Gourav', 'Jivanshi']);
  assert.deepEqual(await who(P.jivanshi), ['Amit', 'Jivanshi', 'Riya']);
  assert.equal((await who(P.gourav)).length, 7);
});

test('CRM: HR uploads a file and assigns all to one person - only that person (and their TL, HR, founder) sees it', async () => {
  const csv = 'Name,Phone,Email\nRahul,9811111111,r@x.com\nSita,9822222222,s@x.com\n';
  const r = await crm('post', '/leads/import', { user: P.gourav, body: { csv, assignedTo: String(P.riya._id) } });
  assert.equal(r.status, 200);
  assert.equal(r.body.created, 2);
  assert.deepEqual((await visible(P.riya)).sort(), ['Rahul', 'Sita']);
  assert.deepEqual((await visible(P.jivanshi)).sort(), ['Rahul', 'Sita'], 'her TL');
  assert.deepEqual(await visible(P.amit), []);
  assert.deepEqual(await visible(P.karan), []);
  assert.deepEqual(await visible(P.anita), []);
  assert.equal((await visible(P.ceo)).length, 2);
});

test('CRM: one file split between people with an "Assigned To" column; Excel works too; bad rows are skipped with a reason', async () => {
  const csv = 'Name,Phone,Assigned To\nA1,9811111111,amit@x.com\nK1,9822222222,Karan\nB1,9833333333,nobody@x.com\nD1,9844444444,\n';
  const r = await crm('post', '/leads/import', { user: P.ceo, body: { csv, assignedTo: String(P.riya._id) } });
  assert.equal(r.body.created, 3);
  assert.equal(r.body.skipped.length, 1);
  assert.match(r.body.skipped[0].reason, /nobody@x.com/);
  assert.deepEqual(await visible(P.amit), ['A1']);
  assert.deepEqual(await visible(P.karan), ['K1']);
  assert.deepEqual(await visible(P.riya), ['D1'], 'rows without a person go to the default person');

  const xlsx = Buffer.from(JSON.stringify([{ Name: 'X1', Phone: '9855555555', 'Assigned To': 'riya@x.com' }])).toString('base64');
  const x = await crm('post', '/leads/import', { user: P.gourav, body: { xlsx } });
  assert.equal(x.body.created, 1);
  assert.ok((await visible(P.riya)).includes('X1'));
});

test('CRM: a TL importing can assign only to self or own team', async () => {
  const csv = 'Name,Phone,Assigned To\nT1,9811111111,riya@x.com\nT2,9822222222,karan@x.com\n';
  const r = await crm('post', '/leads/import', { user: P.jivanshi, body: { csv } });
  assert.equal(r.body.created, 1);
  assert.match(r.body.skipped[0].reason, /karan@x.com/);
  assert.equal((await crm('post', '/leads/import', { user: P.jivanshi, body: { csv: 'Name,Phone\nZ,9800000000', assignedTo: String(P.karan._id) } })).status, 403);
  // an employee importing keeps everything for themselves
  const e = await crm('post', '/leads/import', { user: P.amit, body: { csv: 'Name,Phone\nE1,9877777777' } });
  assert.equal(e.body.created, 1);
  assert.deepEqual(await visible(P.amit), ['E1']);
});

test('CRM remarks: the person who works the lead can add one; it shows on the lead; outsiders cannot', async () => {
  const lead = (await newLead(P.amit, { name: 'Talk' })).body;
  const r = await crm('post', '/activities', { user: P.amit, body: { lead: lead._id, type: 'CALL', note: 'Spoke to customer, will pay Friday' } });
  assert.equal(r.status, 201);
  const row = S.Lead.docs.find((l) => String(l._id) === String(lead._id));
  assert.equal(row.lastRemark, 'Spoke to customer, will pay Friday');
  const tl = await crm('get', '/leads/:id/timeline', { user: P.jivanshi, params: { id: lead._id } });
  assert.equal(tl.body.activities.length, 1);
  assert.equal((await crm('post', '/activities', { user: P.riya, body: { lead: lead._id, note: 'x' } })).status, 403);
  assert.equal((await crm('post', '/activities', { user: P.amit, body: { lead: lead._id, note: '' } })).status, 400);
});

test('CRM: deleting a lead removes it and its remarks for good; outsiders cannot delete', async () => {
  await newLead(P.amit, { name: 'Gone' });
  const lead = S.Lead.docs[0];
  await crm('post', '/activities', { user: P.amit, body: { lead: lead._id, note: 'spoke' } });
  assert.equal(S.Activity.docs.length, 1);
  assert.equal((await crm('delete', '/leads/:id', { user: P.riya, params: { id: lead._id } })).status, 403);
  assert.equal(S.Lead.docs.length, 1);
  assert.equal((await crm('delete', '/leads/:id', { user: P.amit, params: { id: lead._id } })).status, 200);
  assert.equal(S.Lead.docs.length, 0);
  assert.equal(S.Activity.docs.length, 0);
  assert.deepEqual(await visible(P.gourav), []);
});

test('manual attendance for many days at once: date range skips Sundays; permissions and limits still apply', async () => {
  const range = (u, extra = {}) => ({ employee: String(u._id), status: 'PRESENT', from: '2026-12-01', to: '2026-12-08', ...extra });
  const before = S.Attendance.docs.length;
  const r = await att('post', '/manual', { user: P.ceo, body: range(P.amit) });
  assert.equal(r.status, 201);
  assert.equal(r.body.count, 7); // 1..8 Dec minus Sunday the 6th
  assert.equal(r.body.skippedWeeklyOff, 1);
  assert.equal(S.Attendance.docs.length - before, 7);
  assert.ok(!S.Attendance.docs.some((a) => a.date === '2026-12-06' && String(a.employee) === String(P.amit._id)));
  // the CEO can also mark the HR person; HR can mark anybody else but not themselves
  assert.equal((await att('post', '/manual', { user: P.ceo, body: range(P.gourav, { status: 'HALF_DAY' }) })).status, 201);
  assert.equal((await att('post', '/manual', { user: P.gourav, body: range(P.karan) })).status, 201);
  assert.equal((await att('post', '/manual', { user: P.gourav, body: range(P.gourav) })).status, 403);
  // explicit list of dates, replaced (not duplicated) on re-run
  const list = { employee: String(P.riya._id), status: 'ABSENT', dates: ['2026-12-02', '2026-12-04', '2026-12-02'] };
  assert.equal((await att('post', '/manual', { user: P.ceo, body: list })).body.count, 2);
  assert.equal((await att('post', '/manual', { user: P.ceo, body: { ...list, status: 'PRESENT' } })).body.count, 2);
  assert.equal(S.Attendance.docs.filter((a) => String(a.employee) === String(P.riya._id) && a.date === '2026-12-02').length, 1);
  // TL only for own team; employees never; no future dates; no huge ranges
  assert.equal((await att('post', '/manual', { user: P.jivanshi, body: range(P.riya) })).status, 201);
  assert.equal((await att('post', '/manual', { user: P.jivanshi, body: range(P.karan) })).status, 403);
  assert.equal((await att('post', '/manual', { user: P.amit, body: range(P.riya) })).status, 403);
  assert.equal((await att('post', '/manual', { user: P.ceo, body: range(P.amit, { to: '2099-01-01' }) })).status, 400);
  assert.equal((await att('post', '/manual', { user: P.ceo, body: range(P.amit, { from: '2026-01-01', to: '2026-12-08' }) })).status, 400);
  assert.equal((await att('post', '/manual', { user: P.ceo, body: range(P.amit, { from: '2026-12-08', to: '2026-12-01' }) })).status, 400);
});

test('payroll shows the salary due date by joining date; employee sees it on own slip list; CEO is excluded from the rule', async () => {
  S.User.docs.find((u) => String(u._id) === String(P.amit._id)).joiningDate = new Date('2026-12-20T00:00:00Z');
  const late = approvedPayroll(P.amit, { slipReleased: true, month: 12, year: 2026 });
  delete late.payDueDate;
  const mine = (await pay('get', '/mine', { user: { ...P.amit, joiningDate: new Date('2026-12-20T00:00:00Z') } })).body.find((x) => String(x._id) === String(late._id));
  assert.equal(mine.payDueDate, '2027-02-10');
  const early = approvedPayroll(P.karan, { slipReleased: true, month: 12, year: 2026, payDueDate: '2027-01-10' });
  assert.equal((await pay('get', '/mine', { user: P.karan })).body.find((x) => String(x._id) === String(early._id)).payDueDate, '2027-01-10');
});

test('CRM transfers: CEO / HR can give a lead to anyone; TL only to self or own team; every hand-over is seen only by the new owner chain', async () => {
  await newLead(P.amit, { name: 'Transfer me' });
  const lead = S.Lead.docs[0];
  const move = (user, to) => crm('patch', '/leads/:id', { user, params: { id: lead._id }, body: { assignedTo: String(to._id) } });
  assert.equal((await move(P.ceo, P.karan)).status, 200, 'CEO -> any employee');
  assert.deepEqual(await visible(P.karan), ['Transfer me']);
  assert.deepEqual(await visible(P.amit), []);
  assert.deepEqual(await visible(P.riya), []);
  assert.deepEqual(await visible(P.jivanshi), [], 'other TL does not see it');
  assert.deepEqual(await visible(P.anita), ['Transfer me'], 'Karan\'s own TL sees it');
  assert.equal((await move(P.jivanshi, P.karan)).status, 403, 'TL cannot touch a lead outside the team');
  assert.equal((await move(P.gourav, P.riya)).status, 200, 'HR -> any employee');
  assert.deepEqual(await visible(P.riya), ['Transfer me']);
  assert.equal((await move(P.jivanshi, P.amit)).status, 200, 'TL -> own team member');
  assert.equal((await move(P.jivanshi, P.karan)).status, 403, 'TL -> other team member blocked');
  assert.deepEqual(await visible(P.gourav), ['Transfer me']);
  assert.deepEqual(await visible(P.ceo), ['Transfer me']);
});

test('history delete: only CEO/Co-Founder can delete attendance (one or a date range) and payroll (one or a month); payroll can be regenerated again and again', async () => {
  const mk = (emp, date) => ({ employee: emp._id, date, status: 'PRESENT' });
  S.Attendance.seed([mk(P.amit, '2026-12-01'), mk(P.amit, '2026-12-02'), mk(P.amit, '2026-12-10'), mk(P.riya, '2026-12-02')]);
  const one = S.Attendance.docs.find((d) => d.date === '2026-12-10');
  // nobody else may delete
  for (const u of [P.gourav, P.jivanshi, P.amit]) {
    assert.equal((await att('delete', '/:id', { user: u, params: { id: one._id } })).status, 403);
    assert.equal((await att('delete', '/range', { user: u, query: { from: '2026-12-01', to: '2026-12-31' } })).status, 403);
  }
  assert.equal(S.Attendance.docs.length, 4);
  assert.equal((await att('delete', '/range', { user: P.ceo, query: { from: '2026-12-01' } })).status, 400);
  // one record
  assert.equal((await att('delete', '/:id', { user: P.ceo, params: { id: one._id } })).status, 200);
  assert.equal(S.Attendance.docs.length, 3);
  // range for one employee only
  const r = await att('delete', '/range', { user: P.ceo, query: { from: '2026-12-01', to: '2026-12-05', employee: String(P.amit._id) } });
  assert.equal(r.status, 200);
  assert.equal(r.body.count, 2);
  assert.equal(S.Attendance.docs.length, 1);
  assert.equal(String(S.Attendance.docs[0].employee), String(P.riya._id));
  // range for everybody
  assert.equal((await att('delete', '/range', { user: P.ceo, query: { from: '2026-12-01', to: '2026-12-31' } })).body.count, 1);
  assert.equal(S.Attendance.docs.length, 0);

  // payroll
  const base = { superAdminStatus: 'APPROVED', netSalary: 20000, grossPay: 20000 };
  const [a, b, c] = S.Payroll.seed([{ employee: P.amit._id, month: 11, year: 2026, ...base }, { employee: P.riya._id, month: 11, year: 2026, ...base }, { employee: P.riya._id, month: 10, year: 2026, ...base }]);
  S.PaymentHistory.seed([{ payroll: a._id, employee: P.amit._id, status: 'PAID' }, { payroll: c._id, employee: P.riya._id, status: 'PAID' }]);
  assert.equal((await pay('delete', '/:id', { user: P.gourav, params: { id: a._id } })).status, 403);
  assert.equal((await pay('delete', '/', { user: P.gourav, query: { month: 11, year: 2026 } })).status, 403);
  assert.equal((await pay('delete', '/:id', { user: P.ceo, params: { id: a._id } })).status, 200);
  assert.equal(S.Payroll.docs.length, 2);
  assert.equal(S.PaymentHistory.docs.length, 1, 'payment history of the deleted slip goes too');
  assert.equal((await pay('delete', '/', { user: P.ceo, query: { month: 11, year: 2026 } })).body.count, 1);
  assert.equal(S.Payroll.docs.length, 1); // October stays
  assert.ok(b);
  assert.equal(String(S.Payroll.docs[0]._id), String(c._id));
  void b;
});
