// Pure CRM helpers (no database access) so they can be unit-tested.

/** Keeps only digits and compares the last 10 (so +91 98765 43210 == 09876543210). */
export function phoneKey(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 7 ? digits.slice(-10) : '';
}

/**
 * Who may a lead be handed to?
 * Super Admin / HR: any active person. Manager: only self or own team. Employee: self or their own team leader
 * (teamIds holds the manager for an employee).
 */
export function canAssignTo(user, targetId, teamIds = []) {
  if (['SUPER_ADMIN', 'HR_ADMIN'].includes(user.role)) return true;
  return [user._id, ...teamIds].some((id) => String(id) === String(targetId));
}

export const emailKey = (email) => String(email || '').trim().toLowerCase();

/**
 * Applies a status change to a lead and returns the fields to store.
 * LOST needs a reason; CONVERTED/LOST stamp closedAt; moving back to an open stage clears them.
 */
export function leadStatusPatch(current, nextStatus, lostReason, now = new Date()) {
  if (nextStatus === current.status && !(nextStatus === 'LOST' && lostReason)) return {};
  if (nextStatus === 'LOST') {
    const reason = String(lostReason || current.lostReason || '').trim();
    if (!reason) {
      const err = new Error('Please give a reason for losing this lead');
      err.status = 400;
      throw err;
    }
    return { status: 'LOST', lostReason: reason, closedAt: now, convertedAt: null };
  }
  if (nextStatus === 'CONVERTED') return { status: 'CONVERTED', convertedAt: now, closedAt: now, lostReason: null };
  return { status: nextStatus, convertedAt: null, closedAt: null, lostReason: null };
}

/** Maps a CSV row (any header casing) to lead fields; returns { fields } or { error }. */
export function leadFromCsvRow(row) {
  const get = (...names) => {
    for (const n of names) {
      const hit = Object.keys(row).find((k) => k.trim().toLowerCase() === n);
      if (hit && String(row[hit]).trim()) return String(row[hit]).trim();
    }
    return '';
  };
  const name = get('name', 'lead name', 'full name');
  if (!name) return { error: 'Name is missing' };
  const email = get('email');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: `Invalid email "${email}"` };
  const value = get('value', 'deal value', 'amount');
  const valueNum = value === '' ? 0 : Number(value.replace(/,/g, ''));
  if (!Number.isFinite(valueNum) || valueNum < 0) return { error: `Invalid value "${value}"` };
  return {
    fields: {
      name: name.slice(0, 120),
      company: get('company').slice(0, 120),
      email,
      phone: get('phone', 'mobile').slice(0, 30),
      source: (get('source') || 'Import').slice(0, 60),
      value: valueNum,
      notes: get('notes').slice(0, 2000),
    },
  };
}
