// Route/bootstrap tests for sign-in: real src/routes/auth.js and src/services/setup.js and bootstrap.js run against an in-memory User collection.
const dir = (f) => new URL(f, import.meta.url).href;
const MAP = {
  bcryptjs: dir('./stub-bcrypt.mjs'),
  jsonwebtoken: dir('./stub-jwt.mjs'),
  nodemailer: dir('./stub-nodemailer.mjs'),
  express: dir('./stubs-auth.mjs'),
  '../models.js': dir('./stubs-auth.mjs'),
  '../middleware.js': dir('./stubs-auth.mjs'),
  '../utils/audit.js': dir('./stubs-auth.mjs'),
};
export async function resolve(specifier, context, next) {
  if (MAP[specifier] && context.parentURL?.includes('/src/')) return { url: MAP[specifier], shortCircuit: true };
  return next(specifier, context);
}
