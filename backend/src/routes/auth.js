import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import nodemailer from 'nodemailer';
import { User, PasswordReset, nextSequence } from '../models.js';
import { needsSetup, realAdminFilter, PLACEHOLDER_ADMIN } from '../services/setup.js';
import { protect, asyncHandler } from '../middleware.js';
import { HttpError, bad, isEmail, passwordProblem, str } from '../utils/validate.js';
import { hasLeft } from '../utils/exit.js';
import { audit } from '../utils/audit.js';

const router = Router();
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const BCRYPT_ROUNDS = Number(process.env.BCRYPT_ROUNDS || 12);

export const publicUser = (u) => ({
  id: u._id,
  name: u.name,
  email: u.email,
  role: u.role,
  department: u.department,
  designation: u.designation,
  employeeId: u.employeeId,
  mustChangePassword: Boolean(u.mustChangePassword),
});

const signToken = (user) =>
  jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '12h' });

const smtpConfigured = () =>
  Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS && process.env.SMTP_FROM);

router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const user = await User.findOne({ email }).select('+password');

    if (user?.lockUntil && user.lockUntil > new Date()) {
      return res.status(423).json({ message: 'Too many failed attempts. This account is locked for a few minutes.' });
    }

    const passwordOk = Boolean(user) && (await bcrypt.compare(password, user.password));
    if (passwordOk && user.approvalStatus === 'PENDING') {
      return res.status(202).json({ pending: true, message: 'Your registration is waiting for approval from Admin, HR or your Manager. You can enter once it is approved.' });
    }
    if (passwordOk && user.approvalStatus === 'REJECTED') {
      return res.status(403).json({ message: 'Your registration was not approved. Please contact HR.' });
    }
    const valid = passwordOk && user.active && !hasLeft(user);
    if (!valid) {
      if (user) {
        const failed = (user.failedLogins || 0) + 1;
        const lock = failed >= MAX_FAILED_LOGINS;
        await User.updateOne(
          { _id: user._id },
          { $set: { failedLogins: lock ? 0 : failed, lockUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60000) : null } },
        );
      }
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    await User.updateOne({ _id: user._id }, { $set: { failedLogins: 0, lockUntil: null, lastLoginAt: new Date() } });
    res.json({ token: signToken(user), user: publicUser(user) });
  }),
);

export const selfRegistrationEnabled = () => String(process.env.SELF_REGISTRATION || 'true') !== 'false';

/** Employee signs up with their own email; stays inactive until someone approves. */
router.post(
  '/register',
  asyncHandler(async (req, res) => {
    if (!selfRegistrationEnabled()) throw new HttpError(403, 'Self registration is turned off. Please ask HR to create your account.');
    const name = str(req.body.name, { max: 100, required: true, label: 'Name' });
    const email = str(req.body.email, { max: 150, required: true, label: 'Email' }).toLowerCase();
    if (!isEmail(email)) throw bad('Enter a valid email address');
    const password = String(req.body.password || '');
    const problem = passwordProblem(password);
    if (problem) throw bad(problem);
    if (await User.exists({ email })) throw new HttpError(409, 'This email is already registered. Try signing in or ask HR.');

    const user = await User.create({
      name,
      email,
      role: 'EMPLOYEE',
      password: await bcrypt.hash(password, BCRYPT_ROUNDS),
      active: false,
      approvalStatus: 'PENDING',
      mustChangePassword: false,
    });
    await audit({ user, ip: req.ip, headers: req.headers }, 'SELF_REGISTER', 'User', user._id, { email });
    res.status(201).json({ message: 'Registration received. You can sign in after Admin, HR or your Manager approves it.' });
  }),
);

/**
 * First-time setup: while no Super Admin exists, the website shows "Create Admin profile".
 * It works only once; after that this route is closed. No admin e-mail or password is kept in .env.
 */
router.post(
  '/setup',
  asyncHandler(async (req, res) => {
    if (!(await needsSetup())) throw new HttpError(403, 'Setup is already done. Please sign in.');
    const name = str(req.body.name, { max: 100, required: true, label: 'Name' });
    const email = str(req.body.email, { max: 150, required: true, label: 'Email' }).toLowerCase();
    if (!isEmail(email)) throw bad('Enter a valid email address');
    const password = String(req.body.password || '');
    const problem = passwordProblem(password);
    if (problem) throw bad(problem);
    if (await User.exists({ email })) throw new HttpError(409, 'This email is already in use');

    const user = await User.create({
      name,
      email,
      role: 'SUPER_ADMIN',
      designation: 'Admin',
      department: 'Management',
      password: await bcrypt.hash(password, BCRYPT_ROUNDS),
      employeeId: `EMP-${String(await nextSequence('employee')).padStart(4, '0')}`,
      joiningDate: new Date(),
      mustChangePassword: false,
    });
    // Two people pressing the button at the same moment: only the earliest profile is kept.
    const admins = await User.find(realAdminFilter).select('_id');
    const first = admins.map((a) => String(a._id)).sort()[0];
    if (first !== String(user._id)) {
      await User.deleteOne({ _id: user._id });
      throw new HttpError(409, 'Setup was just completed by someone else. Please sign in.');
    }
    // A leftover, never-used placeholder admin must not stay usable.
    await User.updateOne({ email: PLACEHOLDER_ADMIN, lastLoginAt: { $exists: false }, active: true }, { $set: { active: false } });
    await User.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date() } });
    await audit({ user, ip: req.ip, headers: req.headers }, 'FIRST_ADMIN_SETUP', 'User', user._id, { email });
    res.status(201).json({ token: signToken(user), user: publicUser(user) });
  }),
);

router.post(
  '/forgot-password',
  asyncHandler(async (req, res) => {
    const generic = { message: 'If the account exists, a password reset link has been sent.' };
    const user = await User.findOne({ email: String(req.body.email || '').trim().toLowerCase(), active: true });
    if (!user) return res.json(generic);

    await PasswordReset.updateMany({ user: user._id, used: false }, { used: true });
    const token = crypto.randomBytes(32).toString('hex');
    await PasswordReset.create({
      user: user._id,
      tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    });
    const base = (process.env.CLIENT_URL || 'http://localhost:5173').split(',')[0].replace(/\/$/, '');
    const resetUrl = `${base}/reset-password?token=${encodeURIComponent(token)}`;

    if (smtpConfigured()) {
      try {
        const transporter = nodemailer.createTransport({
          host: process.env.SMTP_HOST,
          port: Number(process.env.SMTP_PORT || 587),
          secure: String(process.env.SMTP_SECURE || 'false') === 'true',
          auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
        });
        await transporter.sendMail({
          from: process.env.SMTP_FROM,
          to: user.email,
          subject: 'Reset your password',
          text: `Use this link within 30 minutes to reset your password: ${resetUrl}`,
          html: `<p>You requested a password reset.</p><p><a href="${resetUrl}">Reset password</a></p><p>This link expires in 30 minutes. If you did not request this, ignore this email.</p>`,
        });
      } catch (err) {
        console.error('Password reset email failed:', err.message);
      }
      return res.json(generic);
    }

    // Local development without SMTP: hand the token back, but never in production.
    const devMode = process.env.NODE_ENV !== 'production' && process.env.ALLOW_DEV_RESET_TOKEN === 'true';
    res.json(devMode ? { ...generic, developmentToken: token, resetUrl } : generic);
  }),
);

router.post(
  '/reset-password',
  asyncHandler(async (req, res) => {
    const { token, password } = req.body;
    if (!token) throw bad('Reset token is required');
    const problem = passwordProblem(password);
    if (problem) throw bad(problem);

    const tokenHash = crypto.createHash('sha256').update(String(token)).digest('hex');
    const reset = await PasswordReset.findOne({ tokenHash, used: false, expiresAt: { $gt: new Date() } });
    if (!reset) throw bad('Reset token is invalid or expired');

    await User.updateOne(
      { _id: reset.user },
      {
        $set: {
          password: await bcrypt.hash(String(password), BCRYPT_ROUNDS),
          passwordChangedAt: new Date(),
          mustChangePassword: false,
          failedLogins: 0,
          lockUntil: null,
        },
      },
    );
    reset.used = true;
    await reset.save();
    res.json({ message: 'Password updated. Please sign in.' });
  }),
);

router.post(
  '/change-password',
  protect,
  asyncHandler(async (req, res) => {
    const { currentPassword, newPassword } = req.body;
    const user = await User.findById(req.user._id).select('+password');
    if (!(await bcrypt.compare(String(currentPassword || ''), user.password))) throw bad('Current password is incorrect');
    const problem = passwordProblem(newPassword);
    if (problem) throw bad(problem);
    if (newPassword === currentPassword) throw bad('Choose a password different from the current one');

    user.password = await bcrypt.hash(String(newPassword), BCRYPT_ROUNDS);
    user.passwordChangedAt = new Date();
    user.mustChangePassword = false;
    await user.save();
    await audit(req, 'CHANGE_PASSWORD', 'User', user._id);
    res.json({ message: 'Password changed', token: signToken(user), user: publicUser(user) });
  }),
);

router.get('/me', protect, (req, res) => res.json({ user: publicUser(req.user) }));

export default router;
