import test from 'node:test';
import assert from 'node:assert/strict';
import { phoneKey, emailKey, leadStatusPatch, leadFromCsvRow, canAssignTo } from '../src/utils/crm.js';

test('phoneKey matches the same number written differently', () => {
  assert.equal(phoneKey('+91 98765-43210'), '9876543210');
  assert.equal(phoneKey('09876543210'), '9876543210');
  assert.equal(phoneKey('12'), '');
  assert.equal(emailKey('  Foo@Bar.COM '), 'foo@bar.com');
});

test('lead status rules: lost needs a reason, converted stamps date, reopen clears', () => {
  const now = new Date('2026-12-05T10:00:00Z');
  assert.throws(() => leadStatusPatch({ status: 'NEW' }, 'LOST', ''), /reason/);
  const lost = leadStatusPatch({ status: 'NEW' }, 'LOST', 'Too expensive', now);
  assert.equal(lost.lostReason, 'Too expensive');
  assert.equal(lost.closedAt, now);
  const won = leadStatusPatch({ status: 'INTERESTED' }, 'CONVERTED', '', now);
  assert.equal(won.convertedAt, now);
  const reopened = leadStatusPatch({ status: 'LOST', lostReason: 'x' }, 'CONTACTED', '', now);
  assert.deepEqual([reopened.convertedAt, reopened.closedAt, reopened.lostReason], [null, null, null]);
  assert.deepEqual(leadStatusPatch({ status: 'NEW' }, 'NEW', ''), {});
});

test('lead CSV row mapping and validation', () => {
  assert.deepEqual(leadFromCsvRow({ Name: ' ' }), { error: 'Name is missing' });
  assert.match(leadFromCsvRow({ Name: 'A', Email: 'bad' }).error, /Invalid email/);
  assert.match(leadFromCsvRow({ Name: 'A', Value: '-5' }).error, /Invalid value/);
  const ok = leadFromCsvRow({ 'Lead Name': 'Asha', Mobile: '98765 43210', Value: '1,50,000', Company: 'Zed' });
  assert.equal(ok.fields.value, 150000);
  assert.equal(ok.fields.phone, '98765 43210');
  assert.equal(ok.fields.source, 'Import');
});

test('who may a lead be assigned to', () => {
  assert.equal(canAssignTo({ role: 'SUPER_ADMIN', _id: 'a' }, 'anyone'), true);
  assert.equal(canAssignTo({ role: 'HR_ADMIN', _id: 'h' }, 'anyone'), true);
  const tl = { role: 'MANAGER', _id: 'm1' };
  assert.equal(canAssignTo(tl, 'amit', ['amit', 'riya']), true); // own team
  assert.equal(canAssignTo(tl, 'm1', []), true); // self
  assert.equal(canAssignTo(tl, 'other', ['amit']), false); // someone else's team
  assert.equal(canAssignTo({ role: 'EMPLOYEE', _id: 'e1' }, 'e2'), false);
  assert.equal(canAssignTo({ role: 'EMPLOYEE', _id: 'e1' }, 'e1'), true);
  assert.equal(canAssignTo({ role: 'EMPLOYEE', _id: 'e1' }, 'tl', ['tl']), true); // own team leader
  assert.equal(canAssignTo({ role: 'EMPLOYEE', _id: 'e1' }, 'otherTl', ['tl']), false); // not someone else's TL
});
