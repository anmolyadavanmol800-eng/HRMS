import { User } from '../models.js';

export const ADMIN_ROLES = ['SUPER_ADMIN', 'HR_ADMIN'];
export const isAdmin = (user) => ADMIN_ROLES.includes(user.role);

/** ids of the people who report to this manager. */
export const teamMemberIds = (user) => User.find({ manager: user._id }).distinct('_id');

/**
 * Which employees' records may this user see?
 * null  -> everyone (Super Admin / HR)
 * array -> only those ids (a manager sees self + team, an employee sees self)
 */
export async function visibleEmployeeIds(user) {
  if (isAdmin(user)) return null;
  if (user.role === 'MANAGER') return [user._id, ...(await teamMemberIds(user))];
  return [user._id];
}

/** Mongo filter fragment for a field that holds an employee id. */
export async function employeeScope(user, field = 'employee') {
  const ids = await visibleEmployeeIds(user);
  return ids ? { [field]: { $in: ids } } : {};
}

export async function canAccessEmployee(user, employeeId) {
  if (isAdmin(user)) return true;
  if (String(employeeId) === String(user._id)) return true;
  if (user.role === 'MANAGER') return Boolean(await User.exists({ _id: employeeId, manager: user._id }));
  return false;
}
