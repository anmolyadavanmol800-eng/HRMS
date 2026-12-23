// Small dependency-free validation helpers used by the routes.
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const bad = (message) => new HttpError(400, message);

export const isEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
// Strings and ObjectId objects only: arrays / objects from ?employee[]=... or ?employee[$ne]=... are rejected.
export const isObjectId = (value) => (typeof value === 'string' || (value && typeof value === 'object' && !Array.isArray(value) && typeof value.toHexString === 'function')) && /^[a-f\d]{24}$/i.test(String(value));

export function str(value, { max = 200, required = false, label = 'Value' } = {}) {
  const s = value === undefined || value === null ? '' : String(value).trim();
  if (required && !s) throw bad(`${label} is required`);
  if (s.length > max) throw bad(`${label} must be ${max} characters or fewer`);
  return s;
}

export function num(value, { min, max, def, label = 'Value', integer = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (def !== undefined) return def;
    throw bad(`${label} is required`);
  }
  const n = Number(value);
  if (!Number.isFinite(n)) throw bad(`${label} must be a number`);
  if (integer && !Number.isInteger(n)) throw bad(`${label} must be a whole number`);
  if (min !== undefined && n < min) throw bad(`${label} must be at least ${min}`);
  if (max !== undefined && n > max) throw bad(`${label} must be at most ${max}`);
  return n;
}

export function oneOf(value, list, { label = 'Value', def } = {}) {
  if ((value === undefined || value === null || value === '') && def !== undefined) return def;
  if (!list.includes(value)) throw bad(`${label} must be one of: ${list.join(', ')}`);
  return value;
}

/** Returns an error message, or null when the password is acceptable. */
export function passwordProblem(password) {
  const p = String(password || '');
  if (p.length < 10) return 'Password must be at least 10 characters';
  if (!/[A-Za-z]/.test(p) || !/\d/.test(p)) return 'Password must contain both letters and numbers';
  return null;
}

export const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
