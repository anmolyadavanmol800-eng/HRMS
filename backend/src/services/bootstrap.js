import bcrypt from 'bcryptjs';
import { User, Attendance, Leave, Payroll, PaymentHistory, nextSequence } from '../models.js';

/**
 * The two owner logins (CEO and Co-Founder) are kept in .env and synced at every start:
 *   ADMIN_EMAIL / ADMIN_PASSWORD and COFOUNDER_EMAIL / COFOUNDER_PASSWORD (optional *_NAME)
 * Everybody else (HR, managers, TLs, employees) is added from inside the app.
 * - A slot is created if it does not exist yet (people can then be changed from the app as usual).
 * - Change an e-mail or password in .env (or on Render) and restart: that same account follows the new value.
 *   A value is applied only when it differs from the one applied last time, so a password the person chose
 *   inside the app is not overwritten on every restart.
 * - A brand new empty database with nothing set in .env still gets the two starting logins below.
 */
export const DEFAULT_PASSWORD = 'Admin@12345';
export const SLOTS = [
  { key: 'ADMIN', name: 'Sudhanshu Yadav', role: 'SUPER_ADMIN', designation: 'CEO', department: 'Management', email: 'admingoodcredit@gmail.com' },
  { key: 'COFOUNDER', name: 'Priya', role: 'SUPER_ADMIN', designation: 'Co-Founder', department: 'Management', email: 'priyafashion07@gmail.com' },
];
/** Logins that older versions created automatically and that no longer exist; they are removed at start. */
export const RETIRED_KEYS = ['HR1', 'HR2', 'MANAGER', 'TL1', 'TL2'];
export const DEFAULT_LOGINS = SLOTS.filter((s) => s.email);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const rounds = () => Number(process.env.BCRYPT_ROUNDS || 12);

/**
 * @param {object}  o
 * @param {boolean} o.force        re-apply the .env password even if it did not change
 * @param {boolean} o.useDefaults  use the starting e-mails/password for slots not set in .env (default: only on an empty database)
 * @returns {Promise<string[]>} what was done, for the log
 */
export async function syncLogins({ force = false, useDefaults, env = process.env } = {}) {
  const dbEmpty = !(await User.exists({}));
  const withDefaults = useDefaults ?? true; // the two owner logins always exist, with the starting e-mails/password unless .env says otherwise
  void dbEmpty;
  const done = [];

  for (const slot of SLOTS) {
    const envEmail = String(env[`${slot.key}_EMAIL`] || '').trim().toLowerCase();
    const envPw = String(env[`${slot.key}_PASSWORD`] || '');
    const envName = String(env[`${slot.key}_NAME`] || '').trim();
    const email = envEmail || (withDefaults ? slot.email || '' : '');
    if (!email) continue;
    if (!EMAIL_RE.test(email)) {
      done.push(`SKIPPED ${slot.key}: "${email}" is not a valid e-mail`);
      continue;
    }
    if (envPw && envPw.length < 8) {
      done.push(`SKIPPED ${slot.key}: password in .env must be at least 8 characters`);
      continue;
    }
    const password = envPw || (withDefaults ? DEFAULT_PASSWORD : '');

    let user = await User.findOne({ seedKey: slot.key }).select('+seedEmail +seedPwHash');
    if (!user) {
      const sameEmail = await User.findOne({ email }).select('+seedKey +seedEmail +seedPwHash');
      if (sameEmail && sameEmail.seedKey && sameEmail.seedKey !== slot.key) {
        done.push(`SKIPPED ${slot.key}: ${email} is already used by ${sameEmail.seedKey}`);
        continue;
      }
      user = sameEmail;
    }

    if (!user) {
      const pw = password || DEFAULT_PASSWORD;
      const hash = await bcrypt.hash(pw, rounds());
      await User.create({
        name: envName || slot.name,
        email,
        role: slot.role,
        designation: slot.designation,
        department: slot.department,
        password: hash,
        employeeId: `EMP-${String(await nextSequence('employee')).padStart(4, '0')}`,
        joiningDate: new Date(),
        mustChangePassword: false, // the owners asked for the starting password to work at sign-in; they can change it any time
        seedKey: slot.key,
        seedEmail: email,
        seedPwHash: hash,
      });
      done.push(`created ${slot.key} (${email})`);
      continue;
    }

    const set = {};
    if (slot.key === 'ADMIN' && ['CEO', 'Admin', 'Super Admin'].includes(user.name) && !envName) set.name = slot.name;
    if (!user.seedKey) {
      // an account with this e-mail already existed: it becomes this slot
      Object.assign(set, { seedKey: slot.key, seedEmail: email, role: slot.role, active: true, approvalStatus: 'APPROVED' });
      done.push(`linked ${slot.key} to existing ${email}`);
    } else if (email && email !== user.seedEmail) {
      // `email` is the value from .env, or (for `npm run logins` / an empty database) the built-in starting e-mail
      if (email !== user.email) {
        const taken = await User.exists({ email, _id: { $ne: user._id } });
        if (taken) {
          done.push(`SKIPPED ${slot.key}: ${email} is already used by another person`);
          continue;
        }
        set.email = email;
        done.push(`${slot.key} e-mail changed to ${email}`);
      }
      set.seedEmail = email;
    }

    if (envPw) {
      const same = user.seedPwHash ? await bcrypt.compare(envPw, user.seedPwHash) : false;
      if (force || !same) {
        const hash = await bcrypt.hash(envPw, rounds());
        Object.assign(set, {
          password: hash,
          seedPwHash: hash,
          mustChangePassword: false,
          passwordChangedAt: new Date(),
          failedLogins: 0,
          lockUntil: null,
        });
        done.push(`${slot.key} password set from .env`);
      }
    } else if (withDefaults) {
      // no password in .env: the starting password applies, unless it is already the one in use
      const same = user.seedPwHash ? await bcrypt.compare(DEFAULT_PASSWORD, user.seedPwHash) : false;
      if (!force && same) {
        if (Object.keys(set).length) await User.updateOne({ _id: user._id }, { $set: set });
        continue;
      }
      const hash = await bcrypt.hash(DEFAULT_PASSWORD, rounds());
      Object.assign(set, { password: hash, seedPwHash: hash, mustChangePassword: false, failedLogins: 0, lockUntil: null });
      done.push(`${slot.key} password reset to the starting password`);
    }

    if (Object.keys(set).length) await User.updateOne({ _id: user._id }, { $set: set });
  }

  // The old placeholder admin (admin@example.com) is not an owner: remove it once the real owners exist.
  if ((await User.exists({ seedKey: 'ADMIN' })) && (await User.exists({ seedKey: 'COFOUNDER' }))) {
    const ph = await User.findOne({ email: 'admin@example.com' }).select('+seedKey');
    if (ph && !ph.seedKey) {
      await Promise.all([
        Attendance.deleteMany({ employee: ph._id }), Leave.deleteMany({ employee: ph._id }),
        Payroll.deleteMany({ employee: ph._id }), PaymentHistory.deleteMany({ employee: ph._id }),
      ]);
      await User.deleteOne({ _id: ph._id });
      done.push('removed old placeholder admin admin@example.com');
    }
  }

  // Remove accounts that came from logins which no longer exist (their records go with them).
  for (const key of RETIRED_KEYS) {
    const old = await User.findOne({ seedKey: key });
    if (!old) continue;
    await Promise.all([
      Attendance.deleteMany({ employee: old._id }),
      Leave.deleteMany({ employee: old._id }),
      Payroll.deleteMany({ employee: old._id }),
      PaymentHistory.deleteMany({ employee: old._id }),
    ]);
    await User.deleteOne({ _id: old._id });
    done.push(`removed old login ${key} (${old.email})`);
  }
  return done;
}
