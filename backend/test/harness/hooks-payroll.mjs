const STUB = new URL('./stubs-payroll.mjs', import.meta.url).href;
export async function resolve(specifier, context, next) {
  if (context.parentURL?.endsWith('/src/services/payrollService.js') && ['../models.js', './settings.js'].includes(specifier)) {
    return { url: STUB, shortCircuit: true };
  }
  return next(specifier, context);
}
