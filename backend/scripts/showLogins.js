// Usage: npm run show-logins   (prints every account in the database: e-mail, role, active, approval)
import '../src/loadEnv.js';
import mongoose from 'mongoose';
import { User } from '../src/models.js';

const uri = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/goodcreditfinance';
await mongoose.connect(uri);
console.log(`Database: ${uri}`);
const rows = await User.find({}).select('name email role active approvalStatus').sort({ createdAt: 1 });
for (const u of rows) console.log(`${u.email.padEnd(36)} ${u.role.padEnd(12)} ${u.active ? 'active' : 'INACTIVE'} ${u.approvalStatus || ''}  ${u.name}`);
console.log(`${rows.length} account(s)`);
const env = ['ADMIN', 'COFOUNDER'].filter((k) => process.env[`${k}_EMAIL`]).map((k) => `${k}_EMAIL=${process.env[`${k}_EMAIL`]}`);
console.log(env.length ? `\n.env has: ${env.join('  ')}` : '\n.env has no *_EMAIL lines.');
await mongoose.disconnect();
