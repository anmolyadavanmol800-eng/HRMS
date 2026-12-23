import { User } from '../models.js';

export const PLACEHOLDER_ADMIN = 'admin@example.com';

/** An active Super Admin that is a real person (an unused placeholder admin@example.com does not count). */
export const realAdminFilter = {
  role: 'SUPER_ADMIN',
  active: true,
  $nor: [{ email: PLACEHOLDER_ADMIN, lastLoginAt: { $exists: false } }],
};

export const needsSetup = async () => !(await User.exists(realAdminFilter));
