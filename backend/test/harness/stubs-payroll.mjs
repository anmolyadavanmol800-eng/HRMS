// In-memory stand-ins for the collections generatePayroll() reads and writes.
export const db = { users: [], attendance: [], leaves: [], payrolls: [], settings: {} };
const inRange = (v, lo, hi) => v >= lo && v < hi;
const ids = (f) => new Set((f?.$in || []).map(String));

export const User = { find: async (f) => db.users.filter((u) => u.active !== false && (f.monthlySalary?.$gt === undefined || u.monthlySalary > f.monthlySalary.$gt)) };
export const Attendance = { find: (f) => ({ lean: async () => db.attendance.filter((a) => ids(f.employee).has(String(a.employee)) && inRange(a.date, f.date.$gte, f.date.$lt)) }) };
export const Leave = { find: (f) => ({ lean: async () => db.leaves.filter((l) => ids(f.employee).has(String(l.employee)) && l.status === 'APPROVED' && l.from < f.from.$lt && l.to >= f.to.$gte) }) };
function makeDoc(data) {
  const d = { ...data, set(patch) { Object.assign(d, patch); }, async save() { return d; } };
  return d;
}
export const Payroll = {
  find: async (f) => db.payrolls.filter((p) => ids(f.employee).has(String(p.employee)) && p.month === f.month && p.year === f.year),
  create: async (data) => { const d = makeDoc({ _id: `p${db.payrolls.length + 1}`, paymentStatus: 'UNPAID', ...data }); db.payrolls.push(d); return d; },
};
export const getSettings = async () => ({ ...db.settings });
