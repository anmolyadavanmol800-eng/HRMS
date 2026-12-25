import cron from 'node-cron';
import { Setting, User } from './models.js';
import { hhmmToMinutes, istParts, localDate } from './utils/dates.js';
import { getSettings, setSettingValue } from './services/settings.js';
import { markAbsentees } from './services/absent.js';

/**
 * Runs every minute but marks absentees only once per day, as soon as the shift end plus the
 * configured delay has passed. If the server was down at that exact minute it simply catches up
 * on the next tick, so a day is never skipped.
 */
async function autoMarkAbsent() {
  const s = await getSettings();
  const now = istParts();
  const dueAt = hhmmToMinutes(s.shiftEnd) + Number(s.autoAbsentAfterMinutes || 0);
  if (now.minutes < dueAt) return;

  const last = await Setting.findOne({ key: 'autoAbsentLastRun' });
  if (last?.value === now.date) return;

  const result = await markAbsentees(now.date, s);
  await setSettingValue('autoAbsentLastRun', now.date); // only after success, so a failed run is retried on the next minute
  if (result.count) console.log(`[scheduler] marked ${result.count} people absent for ${now.date}`);
}
/** People whose last working day has passed are made inactive (they can no longer sign in anyway). */
async function deactivateLeavers() {
  const r = await User.updateMany({ active: true, exitDate: { $lt: localDate() } }, { $set: { active: false } });
  if (r.modifiedCount) console.log(`[scheduler] switched off ${r.modifiedCount} account(s) after their last working day`);
}

const safely = (name, fn) => async () => {
  try {
    await fn();
  } catch (err) {
    console.error(`[scheduler] ${name} failed:`, err.message);
  }
};

export function startScheduler() {
  const options = { timezone: 'Asia/Kolkata' };
  cron.schedule('* * * * *', safely('auto absent', autoMarkAbsent), options);
  cron.schedule('15 * * * *', safely('deactivate leavers', deactivateLeavers), options);
}
