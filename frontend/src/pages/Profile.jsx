import PasswordInput from '../components/PasswordInput.jsx';
import React, { useEffect, useState } from 'react';
import { LogOut } from 'lucide-react';
import api, { errMsg } from '../api';
import { Heading } from '../components/ui';
import { useFeedback } from '../components/Feedback';
import PhotoPicker from '../components/PhotoPicker.jsx';

export default function Profile({ user, onPasswordChanged, onLogout }) {
  const { notify } = useFeedback();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [photo, setPhoto] = useState('');
  useEffect(() => { api.get('/targets/photo').then((r) => setPhoto(r.data.photo || '')).catch(() => { }); }, []);

  async function submit(e) {
    e.preventDefault();
    if (form.newPassword !== form.confirm) return notify.error('New passwords do not match.');
    setBusy(true);
    try {
      const { data } = await api.post('/auth/change-password', { currentPassword: form.currentPassword, newPassword: form.newPassword });
      onPasswordChanged(data.token, data.user);
      setForm({ currentPassword: '', newPassword: '', confirm: '' });
      notify.success('Password changed');
    } catch (err) {
      notify.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Heading
        title="My profile"
        sub="Your account details and password."
        action={onLogout && <button className="primary danger" onClick={onLogout}><LogOut size={16} /> Log out</button>}
      />
      <PhotoPicker name={user.name} photo={photo}
        onSave={async (p) => { await api.put('/targets/photo', { photo: p }); setPhoto(p); }}
        onRemove={async () => { await api.delete('/targets/photo'); setPhoto(''); }} />
      <div className="card panel">
        <div className="info-line"><span>Name</span><b>{user.name}</b></div>
        <div className="info-line"><span>Email</span><b>{user.email}</b></div>
        <div className="info-line"><span>Employee ID</span><b>{user.employeeId || '—'}</b></div>
        <div className="info-line"><span>Role</span><b>{user.role.replace('_', ' ')}</b></div>
        <div className="info-line"><span>Department</span><b>{user.department || '—'}</b></div>
      </div>
      <form className="card form-grid" onSubmit={submit}>
        <h3 style={{ gridColumn: '1 / -1', margin: 0 }}>Change password</h3>
        <label>Current password<PasswordInput value={form.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} required /></label>
        <span />
        <label>New password<PasswordInput minLength="10" value={form.newPassword} onChange={(e) => setForm({ ...form, newPassword: e.target.value })} required /></label>
        <label>Confirm new password<PasswordInput minLength="10" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} required /></label>
        <small className="muted" style={{ gridColumn: '1 / -1' }}>At least 10 characters with letters and numbers. Other devices are signed out when you change it.</small>
        <button className="primary" disabled={busy}>{busy ? 'Saving...' : 'Change password'}</button>
      </form>
    </>
  );
}
