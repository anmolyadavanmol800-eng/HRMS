import PasswordInput from '../components/PasswordInput.jsx';
import BrandMark from '../components/BrandMark.jsx';
import React, { useEffect, useState } from 'react';
import api, { errMsg } from '../api';
import { useFeedback } from '../components/Feedback';

function BrandHeader({ branding }) {
  return (
    <div className="brand login-brand">
      <BrandMark branding={branding} />
      <div>
        <b>{branding.companyName}</b>
        <small>{branding.tagline}</small>
      </div>
    </div>
  );
}

function SetupAdmin({ branding, onLogin }) {
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    if (form.password !== form.confirm) return setError('Passwords do not match.');
    setBusy(true);
    setError('');
    try {
      const { data } = await api.post('/auth/setup', { name: form.name, email: form.email, password: form.password });
      onLogin(data.token, data.user);
    } catch (err) {
      setError(errMsg(err, 'Could not create the Admin profile'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <div className="login-card">
        <BrandHeader branding={branding} />
        <div className="eyebrow">FIRST-TIME SETUP</div>
        <h1>Create Admin profile</h1>
        <p className="muted">This is the first start. Create the main Admin login. This screen disappears once it is done. HR, Managers and Team Leaders are added later from Employees.</p>
        <form onSubmit={submit}>
          <label htmlFor="sname">Full name</label>
          <input id="sname" value={form.name} onChange={set('name')} required />
          <label htmlFor="semail">Email address</label>
          <input id="semail" type="email" autoComplete="username" value={form.email} onChange={set('email')} required />
          <label htmlFor="spass">Password</label>
          <PasswordInput id="spass" autoComplete="new-password" minLength="10" value={form.password} onChange={set('password')} required />
          <label htmlFor="sconf">Confirm password</label>
          <PasswordInput id="sconf" autoComplete="new-password" minLength="10" value={form.confirm} onChange={set('confirm')} required />
          <small className="muted">At least 10 characters with letters and numbers.</small>
          {error && <div className="error">{error}</div>}
          <button className="primary full" disabled={busy}>{busy ? 'Creating...' : 'Create Admin profile'}</button>
        </form>
      </div>
    </div>
  );
}

export default function Login({ branding, onLogin }) {
  if (branding.needsSetup) return <SetupAdmin branding={branding} onLogin={onLogin} />;
  return <SignIn branding={branding} onLogin={onLogin} />;
}

function SignIn({ branding, onLogin }) {
  const { ask, notify } = useFeedback();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState('');
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) return setSlow(false);
    const t = setTimeout(() => setSlow(true), 6000);
    return () => clearTimeout(t);
  }, [busy]);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setWaiting('');
    try {
      const { data } = await api.post('/auth/login', { email, password });
      if (data.pending) {
        setWaiting(data.message);
      } else {
        onLogin(data.token, data.user);
      }
    } catch (err) {
      setError(errMsg(err, 'Unable to sign in. Check your email and password.'));
    } finally {
      setBusy(false);
    }
  }

  async function register() {
    const answer = await ask({
      title: 'Employee registration',
      description: 'Register with your own email. Admin, HR or your Manager must approve it before you can sign in.',
      fields: [
        { name: 'name', label: 'Full name', required: true },
        { name: 'email', label: 'Email address', type: 'email', required: true },
        { name: 'password', label: 'Password (10+ characters, letters and numbers)', type: 'password', required: true },
      ],
      submitLabel: 'Register',
    });
    if (!answer) return;
    try {
      const { data } = await api.post('/auth/register', answer);
      setWaiting(data.message);
    } catch (err) {
      notify.error(errMsg(err, 'Could not register'));
    }
  }

  async function forgotPassword() {
    const answer = await ask({
      title: 'Reset your password',
      description: 'Enter your account email and we will send a reset link.',
      fields: [{ name: 'email', label: 'Email address', type: 'email', required: true, defaultValue: email }],
      submitLabel: 'Send reset link',
    });
    if (!answer) return;
    try {
      const { data } = await api.post('/auth/forgot-password', { email: answer.email });
      if (data.developmentToken) {
        const next = await ask({
          title: 'Development reset',
          description: 'Email is not configured on this server, so you can set the new password right here.',
          fields: [{ name: 'password', label: 'New password (10+ characters, letters and numbers)', type: 'password', required: true }],
          submitLabel: 'Update password',
        });
        if (!next) return;
        await api.post('/auth/reset-password', { token: data.developmentToken, password: next.password });
        notify.success('Password updated. Sign in with your new password.');
      } else {
        notify.info(data.message);
      }
    } catch (err) {
      notify.error(errMsg(err, 'Could not start the reset'));
    }
  }

  return (
    <div className="login-wrap">
      <div className="login-card">
        <BrandHeader branding={branding} />
        <div className="eyebrow">WELCOME BACK</div>
        <h1>Sign in to your workspace</h1>
        <p className="muted">Manage people, attendance, payroll and customers.</p>
        <form onSubmit={submit}>
          <label htmlFor="email">Email address</label>
          <input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <label htmlFor="password">Password</label>
          <PasswordInput id="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          {error && <div className="error">{error}</div>}
          {waiting && <div className="notice"><b>Waiting for approval.</b>&nbsp;{waiting}</div>}
          {slow && <div className="notice">The server was sleeping and is starting now. This can take up to a minute, please wait.</div>}
          <button className="primary full" disabled={busy}>{busy ? 'Signing in...' : 'Sign in'}</button>
        </form>
        <div className="action-row" style={{ marginTop: 10 }}>
          <button type="button" className="tiny-btn" onClick={forgotPassword}>Forgot password?</button>
          {branding.selfRegistration !== false && <button type="button" className="tiny-btn" onClick={register}>New employee? Register</button>}
        </div>

      </div>
    </div>
  );
}

export function ResetPassword({ branding }) {
  const token = new URLSearchParams(window.location.search).get('token') || '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (password !== confirm) return setMessage('Passwords do not match.');
    setBusy(true);
    try {
      const { data } = await api.post('/auth/reset-password', { token, password });
      setMessage(data.message || 'Password updated.');
      setDone(true);
    } catch (err) {
      setMessage(errMsg(err, 'Reset link is invalid or expired.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <div className="login-card">
        <BrandHeader branding={branding} />
        <div className="eyebrow">ACCOUNT SECURITY</div>
        <h1>Set a new password</h1>
        {token ? (
          <form onSubmit={submit}>
            <label>New password</label>
            <PasswordInput minLength="10" value={password} onChange={(e) => setPassword(e.target.value)} required />
            <label>Confirm password</label>
            <PasswordInput minLength="10" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
            <small className="muted">At least 10 characters with letters and numbers.</small>
            {message && <div className={done ? 'notice' : 'error'}>{message}</div>}
            <button className="primary full" disabled={busy || done}>{busy ? 'Updating...' : 'Update password'}</button>
          </form>
        ) : (
          <div className="error">Reset token is missing. Request a new password reset email.</div>
        )}
        <a className="tiny-btn" href="/">Back to sign in</a>
      </div>
    </div>
  );
}

/** Shown right after signing in with a temporary password. */
export function ForcePasswordChange({ branding, onDone, onCancel }) {
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (form.newPassword !== form.confirm) return setError('New passwords do not match.');
    setBusy(true);
    setError('');
    try {
      const { data } = await api.post('/auth/change-password', { currentPassword: form.currentPassword, newPassword: form.newPassword });
      onDone(data.token, data.user);
    } catch (err) {
      setError(errMsg(err, 'Could not change the password'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <div className="login-card">
        <BrandHeader branding={branding} />
        <div className="eyebrow">ACTION REQUIRED</div>
        <h1>Choose a new password</h1>
        <p className="muted">You signed in with a temporary password. Please set your own before continuing.</p>
        <form onSubmit={submit}>
          <label>Temporary / current password</label>
          <PasswordInput value={form.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} required />
          <label>New password</label>
          <PasswordInput minLength="10" value={form.newPassword} onChange={(e) => setForm({ ...form, newPassword: e.target.value })} required />
          <label>Confirm new password</label>
          <PasswordInput minLength="10" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} required />
          <small className="muted">At least 10 characters with letters and numbers.</small>
          {error && <div className="error">{error}</div>}
          <button className="primary full" disabled={busy}>{busy ? 'Saving...' : 'Save and continue'}</button>
        </form>
        <button type="button" className="tiny-btn" onClick={onCancel}>Sign out</button>
      </div>
    </div>
  );
}
