// Integration hook: the REAL routes (attendance, crm, payroll) and the REAL services/scope.js run against a tiny
// in-memory database (stubs-int.mjs), so permissions and data scoping are tested end to end without MongoDB.
const STUB = new URL('./stubs-int.mjs', import.meta.url).href;
const FROM_ROUTES = new Set([
  'express', 'pdfkit', 'exceljs', '../models.js', '../middleware.js', '../services/settings.js', '../services/absent.js',
  '../storage.js', '../utils/audit.js', '../services/payrollService.js', '../utils/xlsxRows.js',
]);

export async function resolve(specifier, context, next) {
  const parent = context.parentURL || '';
  if (FROM_ROUTES.has(specifier) && parent.includes('/src/routes/')) return { url: STUB, shortCircuit: true };
  if (specifier === '../models.js' && parent.endsWith('/src/services/scope.js')) return { url: STUB, shortCircuit: true };
  return next(specifier, context);
}
