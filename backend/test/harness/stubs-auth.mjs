export const routes = [];
export function Router() {
  const r = {};
  for (const m of ['get', 'post', 'patch', 'put', 'delete']) r[m] = (path, ...handlers) => routes.push({ method: m, path, handlers });
  return r;
}
export default class Dummy {}
export const protect = (req, res, next) => next();
export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
export const audit = async () => {};

export const users = [];
let seq = 0;
const matches = (u, f) => Object.entries(f).every(([k, v]) => {
  if (k === '$nor') return !v.some((sub) => matches(u, sub));
  if (v && typeof v === 'object' && '$exists' in v) return (u[k] !== undefined) === v.$exists;
  if (v && typeof v === 'object' && '$ne' in v) return String(u[k]) !== String(v.$ne);
  return String(u[k]) === String(v);
});
const chain = (v) => ({ select: () => chain(v), then: (res, rej) => Promise.resolve(v).then(res, rej) });
export const nextSequence = async () => ++seq;
export const User = {
  reset: (list = []) => { users.length = 0; seq = 0; list.forEach((u) => users.push({ active: true, ...u })); },
  findOne: (f) => chain(users.find((u) => matches(u, f)) || null),
  find: (f) => chain(users.filter((u) => matches(u, f))),
  deleteOne: async (f) => { const i = users.findIndex((u) => matches(u, f)); if (i >= 0) users.splice(i, 1); return { deletedCount: i >= 0 ? 1 : 0 }; },
  exists: async (f) => (users.find((u) => matches(u, f)) ? { _id: 1 } : null),
  create: async (d) => {
    if (users.some((u) => u.email === String(d.email).trim().toLowerCase())) throw Object.assign(new Error('E11000'), { code: 11000 });
    const u = { _id: `id${users.length + 1}`, active: true, approvalStatus: 'APPROVED', ...d, email: String(d.email).trim().toLowerCase() };
    users.push(u);
    return u;
  },
  updateOne: async (f, update) => {
    const u = users.find((x) => matches(x, f));
    if (u) Object.assign(u, update.$set || {});
    return { modifiedCount: u ? 1 : 0 };
  },
};
const gone = () => ({ deleteMany: async () => ({ deletedCount: 0 }) });
export const Attendance = gone();
export const Leave = gone();
export const Payroll = gone();
export const PaymentHistory = gone();
export const PasswordReset = { updateMany: async () => {}, create: async () => {} };

export const settingRows = [];
export const Setting = {
  find: async () => settingRows.slice(),
  findOneAndUpdate: async (f, doc) => { const r = settingRows.find((x) => x.key === f.key); if (r) Object.assign(r, doc); else settingRows.push({ ...doc }); return doc; },
};
