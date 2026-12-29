import { envFile } from './src/loadEnv.js';
import fs from 'fs';
import crypto from 'crypto';
import path from 'path';
import express from 'express';
import helmet from 'helmet';
import mongoose from 'mongoose';
import cors from 'cors';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';

import authRoutes from './src/routes/auth.js';
import publicRoutes from './src/routes/public.js';
import { syncLogins } from './src/services/bootstrap.js';
import employeeRoutes from './src/routes/employees.js';
import attendanceRoutes from './src/routes/attendance.js';
import payrollRoutes from './src/routes/payroll.js';
import crmRoutes from './src/routes/crm.js';
import settingsRoutes from './src/routes/settings.js';
import moduleRoutes from './src/routes/modules.js';
import hrCaseRoutes from './src/routes/hrcases.js';
import targetRoutes from './src/routes/targets.js';
import dashboardRoutes from './src/routes/dashboard.js';
import { startScheduler } from './src/scheduler.js';

// ------------------------------------------------------------ environment
if (!process.env.MONGO_URI && process.env.NODE_ENV !== 'production') {
  process.env.MONGO_URI = 'mongodb://127.0.0.1:27017/goodcreditfinance'; // local default
}
if (!process.env.MONGO_URI) {
  console.error('MONGO_URI is missing. Check backend/.env (MONGO_URI).');
  process.exit(1);
}
const weakSecret = (v) => !v || v.length < 32 || v.startsWith('replace_with') || v.startsWith('change');
if (weakSecret(process.env.JWT_SECRET)) {
  if (process.env.NODE_ENV === 'production') {
    console.error('JWT_SECRET is missing or too weak. Set a long random value (48+ characters) in the host environment variables.');
    process.exit(1);
  }
  // Development convenience: create a private random secret once and keep it in .env
  const secret = crypto.randomBytes(48).toString('hex');
  try {
    const text = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '';
    const next = /^JWT_SECRET=.*$/m.test(text) ? text.replace(/^JWT_SECRET=.*$/m, `JWT_SECRET=${secret}`) : `${text}${text.endsWith('\n') || !text ? '' : '\n'}JWT_SECRET=${secret}\n`;
    fs.writeFileSync(envFile, next);
    console.log('Generated a new private JWT_SECRET and saved it in .env');
  } catch {
    console.warn('Could not save JWT_SECRET to .env; using a temporary one (everyone is signed out on restart).');
  }
  process.env.JWT_SECRET = secret;
}

const isProduction = process.env.NODE_ENV === 'production';
const allowedOrigins = (process.env.CLIENT_URL || '').split(',').map((o) => o.trim().replace(/\/$/, '')).filter(Boolean);
const isLocalOrigin = (origin) => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);

const limiter = (windowMs, limit, { failuresOnly = false } = {}) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: failuresOnly, // only wrong passwords count towards the sign-in limit
    message: { message: 'Too many attempts. Please wait a few minutes and try again.' },
  });

// -------------------------------------------------------------------- app
const app = express();
app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' }, contentSecurityPolicy: false }));
app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=()');
  next();
});
app.use(
  cors({
    origin(origin, callback) {
      // no Origin header = same-origin request, curl or a mobile app
      if (!origin || allowedOrigins.includes(origin) || (!isProduction && isLocalOrigin(origin))) return callback(null, true);
      return callback(null, false);
    },
    credentials: true,
    exposedHeaders: ['X-Total-Count', 'Content-Disposition'],
  }),
);
app.use('/api/', limiter(15 * 60 * 1000, 600));
app.use('/api/auth/login', limiter(15 * 60 * 1000, isProduction ? 20 : 200, { failuresOnly: true }));
app.use('/api/auth/register', limiter(60 * 60 * 1000, 10));
app.use('/api/auth/setup', limiter(60 * 60 * 1000, 10));
app.use('/api/auth/forgot-password', limiter(60 * 60 * 1000, 5));
app.use('/api/auth/reset-password', limiter(60 * 60 * 1000, 10));
app.use(express.json({ limit: '8mb' }));
if (!isProduction) app.use(morgan('dev'));

app.get('/api/health', (req, res) =>
  res.json({
    ok: true,
    service: 'Good Credit Finance API',
    database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    storage: process.env.S3_BUCKET && process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY ? 's3-configured' : 'local-private',
    biometricLiveness: process.env.LIVENESS_PROVIDER ? 'provider-configured' : 'not-configured',
  }),
);

app.use('/api/public', publicRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/employees', employeeRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/payroll', payrollRoutes);
app.use('/api/crm', crmRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/modules', moduleRoutes);
app.use('/api/hr-cases', hrCaseRoutes);
app.use('/api/targets', targetRoutes);
app.use('/api', (req, res) => res.status(404).json({ message: 'API route not found' }));

// Optionally serve the built frontend (single-server deployments only; with Render + Vercel this folder does not exist).
const staticDir = [process.env.PUBLIC_DIR, path.resolve('public'), path.resolve('../frontend/dist')]
  .filter(Boolean)
  .find((dir) => fs.existsSync(path.join(dir, 'index.html')));
if (staticDir) {
  app.use(express.static(staticDir));
  app.get('*', (req, res) => res.sendFile(path.join(staticDir, 'index.html')));
}

// ------------------------------------------------------------ error handler
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  let status = err.status || 500;
  let message = err.message || 'Server error';

  if (err.code === 11000) {
    status = 409;
    message = `${Object.keys(err.keyPattern || { value: 1 })[0]} already exists`;
  } else if (err.name === 'ValidationError') {
    status = 400;
    message = Object.values(err.errors || {}).map((e) => e.message).join('. ') || message;
  } else if (err.name === 'CastError') {
    status = 400;
    message = 'Invalid value supplied';
  } else if (err.code === 'LIMIT_FILE_SIZE') {
    status = 413;
    message = 'File is too large (max 8 MB)';
  } else if (err.type === 'entity.too.large') {
    status = 413;
    message = 'Request is too large';
  }

  if (status >= 500) {
    console.error(err);
    message = isProduction ? 'Server error' : message;
  }
  res.status(status).json({ message });
});

// ------------------------------------------------------------------ start
const port = Number(process.env.PORT || 5000);

try {
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 8000 });
} catch (err) {
  console.error(`\nCould not connect to MongoDB (${err.message}).`);
  console.error('Start MongoDB locally, or put a MongoDB Atlas URL in MONGO_URI.\n');
  process.exit(1);
}

console.log(`Connected to MongoDB database "${mongoose.connection.name}" on ${mongoose.connection.host}`);
for (const line of await syncLogins()) console.log(`Logins: ${line}`);

app.listen(port, () => {
  console.log(`Good Credit Finance API running on http://localhost:${port}`);
  startScheduler();
});
