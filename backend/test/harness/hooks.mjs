// Module-resolution hook used by route tests: swaps the database, Express, auth and storage for in-memory stand-ins
// so the REAL route handlers in src/routes/attendance.js can run without MongoDB or node_modules.
const STUB = new URL('./stubs.mjs', import.meta.url).href;
const REPLACED = new Set(['express', 'pdfkit', 'exceljs', 'bcryptjs', '../models.js', '../middleware.js', '../services/settings.js', '../services/absent.js', '../services/scope.js', '../storage.js', '../utils/audit.js']);

export async function resolve(specifier, context, next) {
  if (REPLACED.has(specifier) && context.parentURL?.includes('/src/routes/')) return { url: STUB, shortCircuit: true };
  return next(specifier, context);
}
