import React, { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import api, { errMsg } from '../api';
import { Heading, Field, SelectField, Empty, Badge } from '../components/ui';
import { useFeedback } from '../components/Feedback';
import { fmtDate, money, todayStr } from '../lib/format';

const REVIEWERS = ['SUPER_ADMIN', 'HR_ADMIN'];

/** Shared load / create / review plumbing for the small list-and-form pages. */
function useModule(path) {
  const { notify } = useFeedback();
  const [rows, setRows] = useState([]);
  const load = () => api.get(`/modules/${path}`).then((res) => setRows(res.data)).catch((e) => notify.error(errMsg(e)));
  useEffect(() => { load(); }, [path]);
  return { rows, load, notify };
}

const ReviewButtons = ({ row, onReview }) => (
  <>
    <button className="tiny-btn" onClick={() => onReview(row, 'APPROVED', true)}>Approve (Paid)</button>{' '}
    <button className="tiny-btn" onClick={() => onReview(row, 'APPROVED', false)}>Approve (Unpaid)</button>{' '}
    <button className="tiny-btn" onClick={() => onReview(row, 'REJECTED')}>Reject</button>
  </>
);

// ------------------------------------------------------------------ Leave
export function LeavePage({ role }) {
  const { rows, load, notify } = useModule('leaves');
  const { confirm } = useFeedback();
  const [balance, setBalance] = useState(null);
  const [show, setShow] = useState(false);
  const [form, setForm] = useState({ from: '', to: '', reason: '' });
  const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));
  const me = JSON.parse(localStorage.getItem('pf_user') || '{}');

  const loadBalance = () => api.get('/modules/leave-balance').then((res) => setBalance(res.data.balance)).catch(() => {});
  useEffect(() => { loadBalance(); }, []);

  async function apply(e) {
    e.preventDefault();
    try {
      await api.post('/modules/leaves', form);
      notify.success('Leave request submitted');
      setShow(false);
      setForm({ from: '', to: '', reason: '' });
      load();
      loadBalance();
    } catch (err) {
      notify.error(errMsg(err));
    }
  }

  async function review(row, status, paid) {
    try {
      await api.patch(`/modules/leaves/${row._id}/review`, { status, paid });
      load();
    } catch (err) {
      notify.error(errMsg(err));
    }
  }

  async function cancel(row) {
    if (!(await confirm('Cancel this leave request?', { confirmLabel: 'Cancel request', danger: true }))) return;
    try {
      await api.delete(`/modules/leaves/${row._id}`);
      load();
      loadBalance();
    } catch (err) {
      notify.error(errMsg(err));
    }
  }

  return (
    <>
      <Heading title="Leave management" sub="Apply for leave, check your balance and review team requests." action={<button className="primary" onClick={() => setShow(!show)}><Plus size={17} /> Apply leave</button>} />

      {balance && (
        <div className="stats-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0,1fr))' }}>
          {Object.entries(balance).map(([type, b]) => (
            <div className="stat card" key={type}>
              <div className="stat-label">{type[0] + type.slice(1).toLowerCase()} leave</div>
              <div className="stat-value">{b.remaining}<span className="muted" style={{ fontSize: 13 }}> / {b.quota}</span></div>
              <div className="stat-sub">{b.used} used · {b.pending} pending</div>
              <div className="progress"><div style={{ width: `${b.quota ? Math.min(100, ((b.used + b.pending) / b.quota) * 100) : 0}%` }} /></div>
            </div>
          ))}
        </div>
      )}

      {show && (
        <form className="card form-grid" onSubmit={apply}>
          <Field label="From date" type="date" value={form.from} onChange={set('from')} required />
          <Field label="To date" type="date" min={form.from} value={form.to} onChange={set('to')} required />
          <Field label="Reason" value={form.reason} onChange={set('reason')} />
          <small className="muted" style={{ gridColumn: '1 / -1' }}>Weekly offs are not counted. Admin / HR decide whether the leave is paid or unpaid.</small>
          <button className="primary">Submit request</button>
        </form>
      )}

      <div className="card table-card">
        <div className="table-title"><h3>Requests</h3><span className="pill">{rows.length} records</span></div>
        <div className="table-scroll">
          <table>
            <thead><tr><th>Employee</th><th>Dates</th><th>Type</th><th>Days</th><th>Reason</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              {rows.map((x) => {
                const mine = x.employee?._id === (me.id || me._id);
                return (
                  <tr key={x._id}>
                    <td>{x.employee?.name}</td>
                    <td>{x.from} → {x.to}</td>
                    <td>{x.status === 'APPROVED' ? (x.type === 'UNPAID' ? 'Unpaid' : 'Paid') : '—'}</td>
                    <td>{x.days}</td>
                    <td>{x.reason || '—'}</td>
                    <td><Badge value={x.status} /></td>
                    <td>
                      {x.status === 'PENDING' && REVIEWERS.includes(role) && (!mine || role === 'SUPER_ADMIN') && <ReviewButtons row={x} onReview={review} />}
                      {x.status === 'PENDING' && mine && <button className="tiny-btn" onClick={() => cancel(x)}>Cancel</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && <Empty text="No leave requests yet." />}
        </div>
      </div>
    </>
  );
}
