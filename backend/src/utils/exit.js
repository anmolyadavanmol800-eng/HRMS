import { localDate } from './dates.js';

/** True once the last working day has passed: the person can no longer sign in. */
export const hasLeft = (user, today = localDate()) => Boolean(user?.exitDate && user.exitDate < today);