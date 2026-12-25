import jwt from 'jsonwebtoken';
import { User } from './models.js';
import { hasLeft } from './utils/exit.js';

/** Verifies the Bearer token and loads req.user. */
export async function protect(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return res.status(401).json({ message: 'Authentication required' });

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    } catch {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }

    const user = await User.findById(decoded.id);
    if (!user || !user.active || hasLeft(user)) return res.status(401).json({ message: 'Account unavailable' });
    // Tokens issued before the last password change are no longer valid.
    if (user.passwordChangedAt && decoded.iat < Math.floor(user.passwordChangedAt.getTime() / 1000)) {
      return res.status(401).json({ message: 'Session expired. Please sign in again.' });
    }

    // A temporary password must be replaced before anything else can be used.
    if (user.mustChangePassword && !req.originalUrl.startsWith('/api/auth/')) {
      return res.status(403).json({ code: 'PASSWORD_CHANGE_REQUIRED', message: 'Please change your temporary password first' });
    }

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export const allow = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : res.status(403).json({ message: 'Insufficient permissions' });

export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
