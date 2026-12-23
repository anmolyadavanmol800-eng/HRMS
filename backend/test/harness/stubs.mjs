import { parseSelfie } from '../../src/utils/punch.js';
import { HttpError } from '../../src/utils/validate.js';

export const routes = [];
export const state = { settings: {}, saved: [] };

export function Router() {
  const r = {};
  for (const m of ['get', 'post', 'patch', 'put', 'delete']) r[m] = (path, ...handlers) => routes.push({ method: m, path, handlers });
  r.use = () => {};
  return r;
}
export default class Dummy {}

export const protect = (req, res, next) => next();
export const allow = (...roles) => (req, res, next) => (roles.includes(req.user?.role) ? next() : next(new HttpError(403, 'Forbidden')));
export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
export const audit = async () => {};
export const getSettings = async () => ({ ...state.settings });
export const markAbsentees = async () => ({ count: 0 });
export const canAccessEmployee = async () => true;
export const employeeScope = async () => ({});
export const signedDownload = async () => null;
export const localFilePath = async (k) => k;
export const readDbFile = async () => null;
export const users = [];
const chain = (value) => ({ select: () => chain(value), populate: () => chain(value), then: (ok, err) => Promise.resolve(value).then(ok, err) });
function userDoc(data) {
  const d = { ...data, set(patch) { Object.assign(d, patch); }, async save() { return d; } };
  return d;
}
export const User = {
  find: () => ({ select: async () => [] }),
  findById: (id) => chain(users.find((u) => String(u._id) === String(id)) || null),
  exists: async (f = {}) => users.some((u) => Object.entries(f).every(([k, v]) => (v && typeof v === 'object' && '$ne' in v ? String(u[k]) !== String(v.$ne) : String(u[k]) === String(v)))),
  findOne: (filter) => chain(users.find((u) => Object.entries(filter).every(([k, v]) => String(u[k]) === String(v))) || null),
  findOneAndUpdate: (filter, update) => {
    const hit = users.find((u) => Object.entries(filter).every(([k, v]) => String(u[k]) === String(v)));
    if (hit) Object.assign(hit, update.$set || {});
    return chain(hit || null);
  },
  seed: (list) => { users.length = 0; users.push(...list.map(userDoc)); },
};
export const nextSequence = async () => 1;
// Collections the delete-employee route touches; each remembers what it was asked to remove.
const sink = () => ({ calls: [], deleteMany: async function (f) { this.calls.push(['deleteMany', f]); return { deletedCount: 0 }; }, updateMany: async function (f, u) { this.calls.push(['updateMany', f, u]); return {}; }, find: async () => [] });
export const Payroll = sink();
export const PaymentHistory = sink();
export const Leave = sink();
export const Lead = sink();
export const PasswordReset = sink();
export const deleteStored = async () => {};
User.deleteOne = async (f) => { const i = users.findIndex((u) => String(u._id) === String(f._id)); if (i >= 0) users.splice(i, 1); return { deletedCount: i >= 0 ? 1 : 0 }; };
User.updateMany = async () => ({});

// Same validation as the real storage layer, but the bytes stay in memory.
export async function storeDataUrl(dataUrl) {
  const { buffer, contentType } = parseSelfie(dataUrl);
  state.saved.push({ size: buffer.length, contentType });
  return `storage://local/fake-${state.saved.length}`;
}

// ---- tiny in-memory Attendance collection with the Mongo behaviours the routes depend on
const rows = [];
let seq = 0;
const isNil = (v) => v === null || v === undefined;
const matches = (doc, filter) => Object.entries(filter).every(([k, v]) => (v === null ? isNil(doc[k]) : String(doc[k]) === String(v)));
export const Attendance = {
  rows,
  reset: () => { rows.length = 0; seq = 0; },
  findOne: async (filter) => { const d = rows.find((x) => matches(x, filter)); return d ? { ...d } : null; },
  find: async (filter) => rows.filter((x) => matches(x, filter)).map((x) => ({ ...x })),
  deleteMany: async (filter) => { const keep = rows.filter((x) => !matches(x, filter)); const n = rows.length - keep.length; rows.length = 0; rows.push(...keep); return { deletedCount: n }; },
  findOneAndUpdate: async (filter, update, opts = {}) => {
    let doc = rows.find((x) => matches(x, filter));
    if (!doc) {
      if (!opts.upsert) return null;
      // unique index on (employee, date)
      if (rows.some((x) => String(x.employee) === String(filter.employee) && x.date === filter.date)) {
        const err = new Error('E11000 duplicate key');
        err.code = 11000;
        throw err;
      }
      doc = { _id: `a${++seq}`, employee: filter.employee, date: filter.date, lateMinutes: 0, workMinutes: 0 };
      rows.push(doc);
    }
    Object.assign(doc, update.$set || {});
    return { ...doc };
  },
};
