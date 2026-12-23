// Usage: npm run add-employee
//        npm run add-employee -- someone@gmail.com "Full Name" "OptionalPassword"
// Creates an approved EMPLOYEE login (same starting password as the other logins unless you give one).
import '../src/loadEnv.js';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { User, nextSequence } from '../src/models.js';
import { DEFAULT_PASSWORD } from '../src/services/bootstrap.js';
import { isEmail, passwordProblem } from '../src/utils/validate.js';

if (!process.argv[2] || !process.argv[3]) {
  console.error('Usage: npm run add-employee -- someone@gmail.com "Full Name" ["Password"]');
  process.exit(1);
}
const email = String(process.argv[2]).trim().toLowerCase();
const name = String(process.argv[3]).trim();
const password = String(process.argv[4] || DEFAULT_PASSWORD);

if (!isEmail(email)) {
  console.error(`"${email}" is not a valid e-mail.`);
  process.exit(1);
}
const problem = process.argv[4] ? passwordProblem(password) : null; // the shared starting password is allowed as it is
if (problem) {
  console.error(`${problem}.`);
  process.exit(1);
}

await mongoose.connect(process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/goodcreditfinance');
try {
  if (await User.exists({ email })) {
    console.log(`${email} already exists - nothing to do.`);
  } else {
    await User.create({
      name,
      email,
      role: 'EMPLOYEE',
      password: await bcrypt.hash(password, Number(process.env.BCRYPT_ROUNDS || 12)),
      employeeId: `EMP-${String(await nextSequence('employee')).padStart(4, '0')}`,
      joiningDate: new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })}T00:00:00Z`),
      approvalStatus: 'APPROVED',
      active: true,
      mustChangePassword: false,
    });
    console.log(`Employee created: ${name} <${email}>. Sign in with the password "${password}".`);
  }
} finally {
  await mongoose.disconnect();
}
