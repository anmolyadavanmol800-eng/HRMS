// Usage: npm run reset-admin -- "NewPassword123"
import '../src/loadEnv.js';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { User } from '../src/models.js';
import { passwordProblem } from '../src/utils/validate.js';

const password = process.argv[2];
const problem = passwordProblem(password);
if (problem) {
  console.error(`${problem}. Usage: npm run reset-admin -- "NewPassword123"`);
  process.exit(1);
}

await mongoose.connect(process.env.MONGO_URI);
const admin = await User.findOne({ role: 'SUPER_ADMIN' });
if (!admin) {
  console.error('No Super Admin exists yet. Open the website and create the Admin profile on the first screen.');
} else {
  await User.updateOne(
    { _id: admin._id },
    { $set: { password: await bcrypt.hash(password, 12), passwordChangedAt: new Date(), mustChangePassword: false, failedLogins: 0, lockUntil: null } },
  );
  console.log(`Password reset for ${admin.email}`);
}
await mongoose.disconnect();
