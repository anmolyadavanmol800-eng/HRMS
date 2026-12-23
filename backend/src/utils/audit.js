import { AuditLog } from '../models.js';

/** Writes an audit entry; a failure here must never break the request. */
export async function audit(req, action, entity, entityId, details = {}) {
  try {
    await AuditLog.create({
      actor: req.user?._id,
      action,
      entity,
      entityId: String(entityId ?? ''),
      details,
    });
  } catch (err) {
    console.error('Audit log failed:', err.message);
  }
}
