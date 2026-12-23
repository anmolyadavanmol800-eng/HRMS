// Usage: npm run clean-data -- --yes
// Removes ALL data except the two owner logins (CEO + Co-Founder): every other person, attendance (and selfies),
// leave, payroll, CRM leads and remarks, audit log and password-reset records.
// The CEO / Co-Founder accounts are re-created if missing and their password is set to the starting password.
// Company settings are kept. Without --yes nothing is deleted.
import '../src/loadEnv.js';
import mongoose from 'mongoose';
import { User, Attendance, Leave, Payroll, PaymentHistory, Lead, Activity, AuditLog, PasswordReset } from '../src/models.js';
import { syncLogins } from '../src/services/bootstrap.js';
import { deleteStored } from '../src/storage.js';

const uri = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/goodcreditfinance';
await mongoose.connect(uri);
console.log(`Database: ${uri}`);

const log = await syncLogins({ force: true, useDefaults: true, env: {} }); // starting e-mails + password, ignoring any old values in .env
console.log(log.join('\n') || 'Owner logins already match.');
const owners = await User.find({ seedKey: { $in: ['ADMIN', 'COFOUNDER'] } }).select('_id email');
const keep = owners.map((u) => u._id);
const others = await User.countDocuments({ _id: { $nin: keep } });

if (!process.argv.includes('--yes')) {
  console.log(`\nDry run: ${others} other account(s) and all attendance, leave, payroll, CRM and audit data WOULD be deleted.`);
  console.log('Run again with --yes to do it:  npm run clean-data -- --yes');
  await mongoose.disconnect();
  process.exit(0);
}

for (const a of await Attendance.find({}).select('selfie checkoutSelfie')) {
  for (const f of [a.selfie, a.checkoutSelfie]) {
    const m = /^storage:\/\/(local|s3|db)\/(.+)$/.exec(String(f || ''));
    if (m) await deleteStored(m[2], m[1]).catch(() => {});
  }
}
const res = await Promise.all([
  Attendance.deleteMany({}), Leave.deleteMany({}), Payroll.deleteMany({}), PaymentHistory.deleteMany({}),
  Lead.deleteMany({}), Activity.deleteMany({}), AuditLog.deleteMany({}), PasswordReset.deleteMany({}),
  User.deleteMany({ _id: { $nin: keep } }),
]);
console.log(`\nDone. Deleted ${res[8].deletedCount} account(s) and all other data.`);
await User.updateMany({ _id: { $in: keep } }, { $set: { manager: null } });
for (const u of owners) console.log(`kept: ${u.email}  (password: Admin@12345)`);
for (const k of ['ADMIN', 'COFOUNDER']) {
  const e = process.env[`${k}_EMAIL`];
  const pw = process.env[`${k}_PASSWORD`];
  if ((pw && pw !== 'Admin@12345') || (e && !/^(admingoodcredit|priyafashion07)@gmail\.com$/i.test(e))) {
    console.log(`\nWARNING: your backend/.env still has old ${k}_EMAIL / ${k}_PASSWORD values. The server applies .env at every start,`);
    console.log('so set them to the new ones (ADMIN_PASSWORD=Admin@12345 and COFOUNDER_PASSWORD=Admin@12345) or delete those lines; otherwise the old password comes back.');
  }
}
await mongoose.disconnect();
