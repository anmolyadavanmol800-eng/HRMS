// Usage: npm run logins             (apply the Admin/HR/Manager logins from .env now; missing ones are created)
//        npm run logins -- --reset  (also put the .env password - or the starting password - back on them)
import '../src/loadEnv.js';
import mongoose from 'mongoose';
import { syncLogins } from '../src/services/bootstrap.js';

await mongoose.connect(process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/goodcreditfinance');
const done = await syncLogins({ force: process.argv.includes('--reset'), useDefaults: true });
console.log(done.length ? done.join('\n') : 'Nothing to do - the logins already match .env.');
await mongoose.disconnect();
