// In-memory stand-ins used by the integration tests. A very small Mongo-like store: enough for the real routes.
import { parseSelfie } from '../../src/utils/punch.js';
import { HttpError } from '../../src/utils/validate.js';

// ------------------------------------------------------------------ express / middleware
export const routers = [];
export function Router() {
  const r = { routes: [] };
  for (const m of ['get', 'post', 'patch', 'put', 'delete']) r[m] = (path, ...handlers) => r.routes.push({ method: m, path, handlers });
  r.use = () => {};
  routers.push(r);
  return r;
}
export const protect = (req, res, next) => next();
export const allow = (...roles) => (req, res, next) => (roles.includes(req.user?.role) ? next() : next(new HttpError(403, 'Forbidden')));
export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
export const audit = async (req, action, entity, id, details) => { db.audit.push({ action, entity, id, details }); };

// ------------------------------------------------------------------ settings / misc services
export const state = { settings: {}, saved: [] };
export const getSettings = async () => ({ ...state.settings });
export const markAbsentees = async () => ({ count: 0 });
export const signedDownload = async () => null;
export const localFilePath = async (k) => k;
export const readDbFile = async () => null;
export const deleteStored = async () => {};
export async function storeDataUrl(dataUrl) {
  const { buffer, contentType } = parseSelfie(dataUrl);
  state.saved.push({ size: buffer.length, contentType });
  return `storage://local/fake-${state.saved.length}`;
}
export const generatePayroll = async () => ({ count: 0, skippedCount: 0 });
export const previewPayroll = async () => ({ salaryNotSet: true });
// "Excel" files in tests are just base64 JSON arrays of row objects.
export const xlsxToRows = async (b64) => JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));

// PDF stub: any method call works, end() finishes the response.
export default class PDFDocument {
  constructor() {
    this.page = { width: 595, height: 842 };
    this.y = 100;
    const proxy = new Proxy(this, {
      get(t, p) {
        if (p in t) return t[p];
        if (p === 'pipe') return (res) => { t._res = res; };
        if (p === 'end') return () => t._res?.end?.();
        if (p === 'then') return undefined;
        return () => proxy;
      },
      set(t, p, v) { t[p] = v; return true; },
    });
    return proxy;
  }
}
PDFDocument.Workbook = class {};

// ------------------------------------------------------------------ the tiny database
export const db = { audit: [] };
let idCounter = 0;
export const newId = () => (++idCounter).toString(16).padStart(24, '0');
const isNil = (v) => v === null || v === undefined;
const eq = (a, b) => (isNil(b) ? isNil(a) : !isNil(a) && String(a) === String(b));

function matchValue(docVal, cond) {
  if (cond && typeof cond === 'object' && !(cond instanceof Date) && Object.keys(cond).some((k) => k.startsWith('$'))) {
    return Object.entries(cond).every(([op, v]) => {
      if (op === '$in') return v.some((x) => eq(docVal, x));
      if (op === '$nin') return !v.some((x) => eq(docVal, x));
      if (op === '$ne') return !eq(docVal, v);
      if (op === '$gte') return !isNil(docVal) && docVal >= v;
      if (op === '$gt') return !isNil(docVal) && docVal > v;
      if (op === '$lte') return !isNil(docVal) && docVal <= v;
      if (op === '$lt') return !isNil(docVal) && docVal < v;
      if (op === '$exists') return v ? !isNil(docVal) : isNil(docVal);
      throw new Error(`stub: operator ${op} not supported`);
    });
  }
  return eq(docVal, cond);
}
const matches = (doc, filter = {}) => Object.entries(filter).every(([k, v]) => (k === '$or' ? v.some((f) => matches(doc, f)) : matchValue(doc[k], v)));

export function makeModel(name, { defaults = () => ({}), refs = {}, unique } = {}) {
  const docs = [];
  const wrap = (d) => {
    Object.defineProperty(d, 'set', { value(patch) { Object.assign(d, patch); }, enumerable: false, configurable: true, writable: true });
    Object.defineProperty(d, 'save', { value: async () => d, enumerable: false, configurable: true, writable: true });
    Object.defineProperty(d, 'deleteOne', { value: async () => { const i = docs.indexOf(d); if (i >= 0) docs.splice(i, 1); return { deletedCount: 1 }; }, enumerable: false, configurable: true, writable: true });
    return d;
  };
  const query = (compute, single) => {
    const q = { _pop: [], _sort: null, _limit: null, _distinct: null };
    q.select = () => q;
    q.lean = () => q;
    q.populate = (field, sel) => { q._pop.push([field, sel]); return q; };
    q.sort = (s) => { q._sort = s; return q; };
    q.limit = (n) => { q._limit = n; return q; };
    q.distinct = (f) => { q._distinct = f; return q; };
    q.then = (ok, err) => Promise.resolve().then(() => {
      let rows = compute();
      if (q._sort) {
        const [[k, dir]] = Object.entries(q._sort);
        rows = [...rows].sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * dir);
      }
      if (q._limit) rows = rows.slice(0, q._limit);
      if (q._distinct) return rows.map((r) => r[q._distinct]);
      if (q._pop.length) {
        rows = rows.map((r) => {
          const copy = wrap({ ...r });
          for (const [field] of q._pop) {
            const target = refs[field] && refs[field]();
            const hit = target && target.docs.find((x) => String(x._id) === String(r[field]));
            copy[field] = hit ? { ...hit } : null;
          }
          return copy;
        });
      }
      return single ? rows[0] || null : rows;
    }).then(ok, err);
    return q;
  };
  const model = {
    docs,
    reset: () => { docs.length = 0; },
    seed: (list) => { docs.length = 0; list.forEach((d) => docs.push(wrap({ _id: newId(), ...defaults(), ...d }))); return docs; },
    find: (f) => query(() => docs.filter((d) => matches(d, f)), false),
    findOne: (f) => query(() => docs.filter((d) => matches(d, f)), true),
    findById: (id) => query(() => docs.filter((d) => String(d._id) === String(id)), true),
    exists: async (f) => (docs.some((d) => matches(d, f)) ? { _id: 1 } : null),
    countDocuments: async (f) => docs.filter((d) => matches(d, f)).length,
    create: async (data) => {
      if (unique && docs.some((d) => unique.every((k) => String(d[k]) === String(data[k])))) { const e = new Error('E11000 duplicate key'); e.code = 11000; throw e; }
      const d = wrap({ _id: newId(), createdAt: new Date(), ...defaults(), ...data });
      docs.push(d);
      return d;
    },
    updateMany: async (f, u) => { const hit = docs.filter((d) => matches(d, f)); hit.forEach((d) => { Object.assign(d, u.$set || {}); Object.keys(u.$unset || {}).forEach((k) => delete d[k]); }); return { modifiedCount: hit.length }; },
    deleteMany: async (f) => { const keep = docs.filter((d) => !matches(d, f)); const n = docs.length - keep.length; docs.length = 0; docs.push(...keep); return { deletedCount: n }; },
    findOneAndUpdate: (filter, update, opts = {}) => query(() => {
      let d = docs.find((x) => matches(x, filter));
      if (!d) {
        if (!opts.upsert) return [];
        if (unique) {
          const probe = {}; unique.forEach((k) => { probe[k] = filter[k]; });
          if (docs.some((x) => unique.every((k) => String(x[k]) === String(probe[k])))) { const e = new Error('E11000 duplicate key'); e.code = 11000; throw e; }
        }
        const base = {}; Object.entries(filter).forEach(([k, v]) => { if (!k.startsWith('$') && (v === null || typeof v !== 'object')) base[k] = v; });
        d = wrap({ _id: newId(), ...defaults(), ...base });
        docs.push(d);
      }
      Object.assign(d, update.$set || {});
      return [d];
    }, true),
  };
  model.updateOne = async (f, u) => { const d = docs.find((x) => matches(x, f)); if (d) Object.assign(d, u.$set || {}); return { modifiedCount: d ? 1 : 0 }; };
  return model;
}

export const User = makeModel('User', { defaults: () => ({ active: true, approvalStatus: 'APPROVED' }) });
export const Attendance = makeModel('Attendance', { defaults: () => ({ lateMinutes: 0, workMinutes: 0, status: 'PENDING' }), unique: ['employee', 'date'], refs: { employee: () => User } });
export const Leave = makeModel('Leave', { defaults: () => ({ status: 'PENDING' }) });
export const Lead = makeModel('Lead', { defaults: () => ({ status: 'NEW', value: 0 }), refs: { assignedTo: () => User } });
export const Activity = makeModel('Activity', { refs: { createdBy: () => User } });
export const AuditLog = makeModel('AuditLog', { refs: { actor: () => User } });
export const Payroll = makeModel('Payroll', { defaults: () => ({ slipReleased: false, superAdminStatus: 'PENDING' }), refs: { employee: () => User } });
export const PaymentHistory = makeModel('PaymentHistory', { refs: { updatedBy: () => User } });
export const nextSequence = async () => 1;

export function resetAll() {
  [User, Attendance, Leave, Lead, Activity, AuditLog, Payroll, PaymentHistory].forEach((m) => m.reset());
  db.audit.length = 0;
  state.saved.length = 0;
}
