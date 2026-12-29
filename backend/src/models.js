import mongoose from 'mongoose';

const { Schema, model } = mongoose;
const ref = (name, extra = {}) => ({ type: Schema.Types.ObjectId, ref: name, ...extra });
const money = { type: Number, default: 0, min: 0 };

// ---------------------------------------------------------------- Users
const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true, select: false },
    role: { type: String, enum: ['SUPER_ADMIN', 'MANAGER', 'HR_ADMIN', 'EMPLOYEE'], default: 'EMPLOYEE' },
    employeeId: { type: String, trim: true, unique: true, sparse: true },
    department: String,
    designation: String,
    manager: ref('User'),
    joiningDate: Date,
    active: { type: Boolean, default: true },
    // Self-registered people start PENDING (and inactive) until Admin/HR/Manager approves.
    approvalStatus: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'APPROVED' },
    approvedBy: ref('User'),
    approvedAt: Date,
    // leaving the company (resignation / termination): the login works until the last working day (YYYY-MM-DD)
    exitDate: String,
    exitType: { type: String, enum: ['RESIGNED', 'TERMINATED'] },
    exitReason: String,
    photo: { type: String, select: false },

    // pay
    monthlySalary: money,
    basicSalary: money,
    hra: money,
    allowances: money,
    monthlyIncentives: money,

    // optional per-employee override of the company leave quota, e.g. { CASUAL: 8 }
    leaveQuota: Schema.Types.Mixed,

    // account security
    mustChangePassword: { type: Boolean, default: false },
    passwordChangedAt: Date,
    failedLogins: { type: Number, default: 0 },
    lockUntil: Date,
    lastLoginAt: Date,

    // logins managed from .env (ADMIN_EMAIL, HR1_EMAIL ...): which slot, and the last .env values that were applied
    seedKey: { type: String, select: false },
    seedEmail: { type: String, select: false },
    seedPwHash: { type: String, select: false },
  },
  { timestamps: true },
);
userSchema.index({ manager: 1 });
userSchema.index({ seedKey: 1 }, { unique: true, sparse: true });
userSchema.index({ role: 1, active: 1 });
userSchema.index({ approvalStatus: 1 });

// ----------------------------------------------------------- Attendance
const attendanceSchema = new Schema(
  {
    employee: ref('User', { required: true }),
    date: { type: String, required: true }, // YYYY-MM-DD in India time
    checkIn: Date,
    checkOut: Date,
    checkInLocation: { lat: Number, lng: Number, distance: Number },
    checkOutLocation: { lat: Number, lng: Number, distance: Number },
    selfie: String,
    checkoutSelfie: String,
    status: { type: String, enum: ['PRESENT', 'HALF_DAY', 'ABSENT', 'PENDING'], default: 'PENDING' },
    lateMinutes: { type: Number, default: 0 },
    workMinutes: { type: Number, default: 0 },
    regularizationNote: String,
    correctionRequest: {
      note: String,
      requestedCheckIn: Date,
      requestedCheckOut: Date,
      status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'] },
    },
    approvedBy: ref('User'),
  },
  { timestamps: true },
);
attendanceSchema.index({ employee: 1, date: 1 }, { unique: true });
attendanceSchema.index({ date: 1 });

// -------------------------------------------------------------- Payroll
const payrollSchema = new Schema(
  {
    employee: ref('User', { required: true }),
    month: Number,
    year: Number,
    monthlySalary: Number,
    payDueDate: String, // YYYY-MM-DD the salary is due (10th; joining-date rule)
    workingDays: Number,
    elapsedWorkingDays: Number,
    presentDays: Number,
    halfDays: { type: Number, default: 0 },
    paidLeaveDays: { type: Number, default: 0 },
    unpaidLeaveDays: { type: Number, default: 0 },
    absentDays: { type: Number, default: 0 },
    unpaidDays: Number,
    lateOccurrences: { type: Number, default: 0 },
    basicEarned: Number,
    hraEarned: Number,
    allowancesEarned: Number,
    incentives: Number,
    missedCheckouts: { type: Number, default: 0 },
    grossPay: { type: Number, default: 0 },
    netSalary: Number,
    // NOT_REQUIRED = the person has no manager, so only the Super Admin approves
    managerStatus: { type: String, enum: ['PENDING', 'RECOMMENDED', 'REJECTED', 'NOT_REQUIRED'], default: 'PENDING' },
    superAdminStatus: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'PENDING' },
    managerReviewedBy: ref('User'),
    approvedBy: ref('User'),
    publishedAt: Date,
    slipReleased: { type: Boolean, default: false }, // employee can view/download the PDF only after HR/Admin/Manager allow it
    slipReleasedBy: ref('User'),
    paymentStatus: { type: String, enum: ['UNPAID', 'PAID', 'ON_HOLD'], default: 'UNPAID' },
    paymentDate: Date,
    paymentReference: String,
  },
  { timestamps: true },
);
payrollSchema.index({ employee: 1, month: 1, year: 1 }, { unique: true });
payrollSchema.index({ year: 1, month: 1 });

const paymentHistorySchema = new Schema(
  {
    payroll: ref('Payroll', { required: true }),
    employee: ref('User', { required: true }),
    status: { type: String, enum: ['PAID', 'UNPAID', 'ON_HOLD'], required: true },
    amount: Number,
    paymentDate: Date,
    reference: String,
    updatedBy: ref('User'),
  },
  { timestamps: true },
);

// ------------------------------------------------------------------ CRM
const leadSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    company: String,
    email: String,
    phone: String,
    source: String,
    status: { type: String, enum: ['NEW', 'CONTACTED', 'INTERESTED', 'NOT_INTERESTED', 'CONVERTED', 'LOST'], default: 'NEW' },
    assignedTo: ref('User'),
    value: money,
    nextFollowUp: Date,
    notes: String,
    lostReason: String,
    convertedAt: Date,
    closedAt: Date,
    lastContactedAt: Date,
    lastRemark: String, // newest remark text, shown on the lead card
    lastRemarkAt: Date,
    phoneKey: { type: String, index: true },
    emailKey: { type: String, index: true },
    createdBy: ref('User'),
  },
  { timestamps: true },
);
leadSchema.index({ assignedTo: 1, status: 1 });
leadSchema.index({ convertedAt: 1, assignedTo: 1 });
leadSchema.index({ nextFollowUp: 1 });

const activitySchema = new Schema(
  {
    lead: ref('Lead', { required: true }),
    type: { type: String, enum: ['CALL', 'EMAIL', 'MEETING', 'NOTE', 'WHATSAPP'], default: 'NOTE' },
    note: String,
    nextFollowUp: Date,
    createdBy: ref('User'),
  },
  { timestamps: true },
);

// ----------------------------------------------------- HR / workspace
const leaveSchema = new Schema(
  {
    employee: ref('User', { required: true }),
    from: { type: String, required: true },
    to: { type: String, required: true },
    type: { type: String, enum: ['CASUAL', 'SICK', 'EARNED', 'UNPAID', 'OTHER'], default: 'CASUAL' },
    days: Number, // working days (weekly offs and paid holidays excluded)
    reason: String,
    status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'PENDING' },
    reviewedBy: ref('User'),
  },
  { timestamps: true },
);
leaveSchema.index({ employee: 1, from: 1 });

// -------------------------------------------------------------- System
const resetSchema = new Schema(
  {
    user: ref('User', { required: true }),
    tokenHash: { type: String, index: true },
    expiresAt: { type: Date, index: { expires: 0 } },
    used: { type: Boolean, default: false },
  },
  { timestamps: true },
);

const settingSchema = new Schema({ key: { type: String, unique: true }, value: Schema.Types.Mixed });

const auditSchema = new Schema(
  {
    actor: ref('User'),
    action: String,
    entity: String,
    entityId: String,
    details: Schema.Types.Mixed,
  },
  { timestamps: true },
);
auditSchema.index({ createdAt: -1 });
const hrCaseSchema = new Schema(
  {
    type: { type: String, enum: ['RESIGNATION', 'TERMINATION', 'ZTP', 'PIP'], required: true },
    employee: ref('User', { required: true }),
    raisedBy: ref('User'),
    status: { type: String, required: true },
    reason: String,
    category: String,
    severity: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] },
    incidentDate: String,
    goals: String,
    startDate: String,
    endDate: String,
    lastWorkingDay: String,
    decidedBy: ref('User'),
    decidedAt: Date,
    decisionNote: String,
    notes: [{ by: ref('User'), at: Date, text: String }],
  },
  { timestamps: true },
);
hrCaseSchema.index({ employee: 1, type: 1, createdAt: -1 });
hrCaseSchema.index({ type: 1, status: 1 });
const targetSchema = new Schema(
  {
    month: { type: String, required: true, index: true },
    employee: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    target: { type: Number, default: 0, min: 0 },
    achieved: { type: Number, default: 0, min: 0 },
    teamTarget: { type: Number, default: 0, min: 0 },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);
targetSchema.index({ month: 1, employee: 1 }, { unique: true });

const counterSchema = new Schema({ key: { type: String, unique: true }, seq: { type: Number, default: 0 } });

export const User = model('User', userSchema);
export const Attendance = model('Attendance', attendanceSchema);
export const Payroll = model('Payroll', payrollSchema);
export const PaymentHistory = model('PaymentHistory', paymentHistorySchema);
export const Lead = model('Lead', leadSchema);
export const Activity = model('Activity', activitySchema);
export const Leave = model('Leave', leaveSchema);
export const PasswordReset = model('PasswordReset', resetSchema);
// Files kept inside MongoDB (STORAGE_DRIVER=db) - for hosts whose disk is wiped on restart.
const storedFileSchema = new Schema({ data: { type: Buffer, required: true }, contentType: String, size: Number }, { timestamps: true });
export const StoredFile = model('StoredFile', storedFileSchema);
export const Setting = model('Setting', settingSchema);
export const AuditLog = model('AuditLog', auditSchema);
export const HrCase = model('HrCase', hrCaseSchema);
export const Target = model('Target', targetSchema);
export const Counter = model('Counter', counterSchema);

/** Atomic increasing number, used for invoice / quotation / employee numbers. */
export async function nextSequence(key) {
  const counter = await Counter.findOneAndUpdate({ key }, { $inc: { seq: 1 } }, { upsert: true, new: true });
  return counter.seq;
}
