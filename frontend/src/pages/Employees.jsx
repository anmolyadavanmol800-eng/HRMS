import React, { useEffect, useState } from 'react';
import { Plus, Upload, Search, Download } from 'lucide-react';
import api, { errMsg, fetchBlob } from '../api';
import { Heading, Field, SelectField, Empty, Badge, Modal } from '../components/ui';
import { useFeedback } from '../components/Feedback';
import SalaryPreview from '../components/SalaryPreview';
import { money, saveText, saveBlob, csvEscape } from '../lib/format';

const BLANK = {
  name: '', email: '', password: '', role: 'EMPLOYEE', employeeId: '', department: '', designation: '', manager: '', joiningDate: '',
  monthlySalary: '', basicSalary: '', hra: '', allowances: '', monthlyIncentives: '',
};

const roleLabel = (p) => (p.role === 'MANAGER' ? (/^(tl\b|team lead)/i.test(p.designation || '') ? 'TL' : 'Manager') : p.role === 'HR_ADMIN' ? 'HR / Admin' : p.role === 'SUPER_ADMIN' ? 'CEO / Co-Founder' : 'Employee');

const randomPassword = () => `Pf${Math.random().toString(36).slice(2, 8)}${Math.floor(10 + Math.random() * 89)}!x`;

const TEMPLATE = [
  'name,email,employeeId,department,designation,role,managerEmail,joiningDate,password',
  'Asha Patel,asha@yourcompany.com,,Sales,Sales Executive,EMPLOYEE,manager@yourcompany.com,2026-01-15,',
].join('\n');

function EmployeeForm({ initial, managers, role, editing, onSubmit, onCancel }) {
  const [form, setForm] = useState(initial);
  const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));
  const isSA = role === 'SUPER_ADMIN';
  // TL and Manager both run a team (same access); the choice only sets a default designation.
  const [kind, setKind] = useState(initial.role === 'MANAGER' && /^(tl\b|team lead)/i.test(initial.designation || '') ? 'TL' : initial.role);
  const pickKind = (v) => {
    setKind(v);
    setForm((f) => ({ ...f, role: v === 'TL' ? 'MANAGER' : v, designation: f.designation || (v === 'TL' ? 'Team Leader' : v === 'MANAGER' ? 'Manager' : '') }));
  };
  const roleOptions = [
    { value: 'EMPLOYEE', label: 'Employee' },
    { value: 'TL', label: 'TL (Team Leader)' },
    { value: 'MANAGER', label: 'Manager' },
    { value: 'HR_ADMIN', label: 'HR / Admin' },
    ...(isSA ? [{ value: 'SUPER_ADMIN', label: 'CEO / Co-Founder (full access)' }] : []),
  ];

  return (
    <form className="form-grid" onSubmit={(e) => { e.preventDefault(); onSubmit(form); }}>
      <Field label="Full name" value={form.name} onChange={set('name')} required />
      <Field label="Email" type="email" value={form.email} onChange={set('email')} required />
      {!editing && <Field label="Temporary password" value={form.password} onChange={set('password')} required />}
      <Field label="Employee ID (blank = automatic)" value={form.employeeId} onChange={set('employeeId')} />
      <Field label="Department" value={form.department} onChange={set('department')} />
      <Field label="Designation" value={form.designation} onChange={set('designation')} />
      <Field label="Joining date" type="date" value={form.joiningDate} onChange={set('joiningDate')} />
      {form.joiningDate && form.role !== 'SUPER_ADMIN' && (() => {
        const [y, m, d] = form.joiningDate.split('-').map(Number);
        const idx = y * 12 + (m - 1) + (d > 15 ? 2 : 1);
        const label = new Date(Date.UTC(Math.floor(idx / 12), idx % 12, 10)).toLocaleDateString('en-IN', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' });
        return <small className="muted" style={{ gridColumn: '1 / -1' }}>First salary (for the joining month) will be paid on {label}. Joined 1st-15th: 10th of next month. Joined after the 15th: 10th of the month after.</small>;
      })()}
      <SelectField label="Manager" value={form.manager} onChange={set('manager')} placeholder="No manager" options={managers.map((m) => ({ value: m._id, label: `${m.name} · ${m.email}` }))} />
      {true && (
        <SelectField label="Role" value={kind} onChange={pickKind} options={roleOptions} />
      )}
      {kind === 'SUPER_ADMIN' && <small className="muted" style={{ gridColumn: '1 / -1' }}>This person will get FULL access to the whole panel: all employees, salary, payroll, settings and CEO / Co-Founder controls.</small>}

      {isSA && <>
        <Field label="Monthly salary (₹)" type="number" min="0" value={form.monthlySalary} onChange={set('monthlySalary')} />
      </>}
      <div className="modal-actions" style={{ gridColumn: '1 / -1' }}>
        <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
        <button className="primary">{editing ? 'Save changes' : 'Create employee'}</button>
      </div>
    </form>
  );
}

function BulkImport({ onClose, onDone }) {
  const { notify } = useFeedback();
  const [csv, setCsv] = useState('');
  const [xlsx, setXlsx] = useState('');
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  async function readFile(e) {
    const file = e.target.files[0];
    if (!file) return;
    setFileName(file.name);
    if (/\.xlsx$/i.test(file.name)) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      setXlsx(btoa(bin));
      setCsv('');
    } else {
      setCsv(await file.text());
      setXlsx('');
    }
  }

  async function run() {
    setBusy(true);
    try {
      const { data } = await api.post('/employees/bulk-import', xlsx ? { xlsx } : { csv });
      setResult(data);
      onDone();
    } catch (err) {
      notify.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  function downloadCredentials() {
    const lines = ['name,email,employeeId,temporaryPassword', ...result.created.map((c) => [c.name, c.email, c.employeeId, c.temporaryPassword].map(csvEscape).join(','))];
    saveText(lines.join('\n'), 'new-employee-credentials.csv');
  }

  return (
    <Modal title="Import employees from Excel / CSV" onClose={onClose} wide>
      {!result ? (
        <>
          <p className="muted">
            Upload an Excel (.xlsx) or CSV file with a header row. Columns: name, email, employeeId, department, designation, role (EMPLOYEE, TL, MANAGER or HR), managerEmail, joiningDate (YYYY-MM-DD), password.
            Only name and email are required. If an email already exists, that person is UPDATED (role, department, manager ...) instead of skipped, so you can export, edit and import again; a temporary password is generated when left blank.
          </p>
          <div className="action-row" style={{ marginBottom: 12 }}>
            <button className="secondary" onClick={() => saveText(TEMPLATE, 'employee-import-template.csv')}>Download template</button>
            <label className="secondary file-btn">
              <Upload size={15} /> {fileName || 'Choose CSV file'}
              <input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={readFile} hidden />
            </label>
          </div>
          <div className="modal-actions">
            <button className="secondary" onClick={onClose}>Cancel</button>
            <button className="primary" disabled={!(csv || xlsx) || busy} onClick={run}>{busy ? 'Importing...' : 'Import'}</button>
          </div>
        </>
      ) : (
        <>
          <p><b>{result.created.length}</b> created, <b>{(result.updated || []).length}</b> updated, <b>{result.skipped.length}</b> skipped.</p>
          {result.created.length > 0 && (
            <>
              <div className="notice" style={{ marginBottom: 10 }}>Temporary passwords are shown only now. Download them and share them securely; each person must change theirs at first sign-in.</div>
              <button className="primary" onClick={downloadCredentials} style={{ marginBottom: 10 }}>Download credentials CSV</button>
            </>
          )}
          {result.skipped.length > 0 && (
            <div className="table-scroll">
              <table>
                <thead><tr><th>Line</th><th>Email</th><th>Reason</th></tr></thead>
                <tbody>{result.skipped.map((s) => <tr key={s.row}><td>{s.row}</td><td>{s.email}</td><td>{s.reason}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          <div className="modal-actions"><button className="primary" onClick={onClose}>Done</button></div>
        </>
      )}
    </Modal>
  );
}

const SALARY_FIELDS = [
  ['monthlySalary', 'Monthly salary (₹) - required'],
];

function SalaryModal({ employee, onClose, onSaved }) {
  const { notify } = useFeedback();
  const [form, setForm] = useState(() => Object.fromEntries(SALARY_FIELDS.map(([k]) => [k, employee[k] ?? ''])));
  const [busy, setBusy] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const body = { ...form };
      for (const [k] of SALARY_FIELDS) body[k] = form[k] === '' ? 0 : Number(form[k]);
      await api.patch(`/employees/${employee._id}/salary`, body);
      notify.success('Salary saved');
      setRefreshKey((n) => n + 1);
      onSaved();
    } catch (err) {
      notify.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Salary - ${employee.name}`} onClose={onClose} wide>
      <p className="muted">Salary is paid by attendance: every working day present counts, half-days count half, paid leave is NOT deducted, absent and unpaid leave are.</p>
      <form className="modal-fields" onSubmit={save}>
        {SALARY_FIELDS.map(([key, label]) => (
          <Field key={key} label={label} type="number" min="0" step="any" required={key === 'monthlySalary'} value={form[key]} onChange={(v) => setForm({ ...form, [key]: v })} />
        ))}
        <div className="modal-actions" style={{ gridColumn: '1 / -1' }}>
          <button type="button" className="secondary" onClick={onClose}>Close</button>
          <button className="primary" disabled={busy}>{busy ? 'Saving...' : 'Save salary'}</button>
        </div>
      </form>
      <SalaryPreview employeeId={employee._id} refreshKey={refreshKey} title={`${employee.name} - this month so far`} />
    </Modal>
  );
}

export default function Employees({ role }) {
  const { notify, ask, confirm } = useFeedback();
  const canManage = ['SUPER_ADMIN', 'HR_ADMIN'].includes(role);
  const [rows, setRows] = useState([]);
  const [managers, setManagers] = useState([]);
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState([]);
  const [modal, setModal] = useState(null); // { type: 'create' | 'edit' | 'import', employee? }

  const load = () =>
    api.get('/employees', { params: { q: query || undefined } }).then((res) => setRows(res.data)).catch((e) => notify.error(errMsg(e)));

  useEffect(() => {
    const timer = setTimeout(load, 250); // small debounce while typing
    return () => clearTimeout(timer);
  }, [query]);

  const loadPending = () => api.get('/employees/pending').then((res) => setPending(res.data)).catch(() => { });
  useEffect(() => { loadPending(); }, []);

  async function approve(person) {
    const fields = [
      { name: 'department', label: 'Department (optional)' },
      { name: 'designation', label: 'Designation (optional)' },
    ];
    if (canManage) {
      fields.push({ name: 'manager', label: 'Team leader / manager', type: 'select', options: [{ value: '', label: 'No manager' }, ...managers.map((m) => ({ value: m._id, label: m.name }))] });
    }
    const answer = await ask({
      title: `Approve ${person.name}?`,
      description: canManage ? `${person.email} will be able to sign in as an Employee.` : `${person.email} will join your team and can sign in.`,
      fields,
      submitLabel: 'Approve',
    });
    if (!answer) return;
    try {
      await api.post(`/employees/${person._id}/approve`, answer);
      notify.success(`${person.name} approved`);
      loadPending();
      load();
    } catch (err) {
      notify.error(errMsg(err));
    }
  }

  async function reject(person) {
    if (!(await confirm(`Reject ${person.name}'s registration?`, { confirmLabel: 'Reject', danger: true }))) return;
    try {
      await api.post(`/employees/${person._id}/reject`);
      notify.success('Registration rejected');
      loadPending();
    } catch (err) {
      notify.error(errMsg(err));
    }
  }

  useEffect(() => {
    if (canManage) api.get('/employees/managers').then((res) => setManagers(res.data)).catch(() => { });
  }, [canManage]);

  const toPayload = (f) => ({
    ...f,
    employeeId: f.employeeId || undefined,
    manager: f.manager || '',
    joiningDate: f.joiningDate || '',
  });

  async function create(form) {
    try {
      await api.post('/employees', toPayload(form));
      notify.success('Employee created. They must change the temporary password at first sign-in.');
      setModal(null);
      load();
    } catch (err) {
      notify.error(errMsg(err));
    }
  }

  async function update(form) {
    const { password, monthlySalary, basicSalary, hra, allowances, monthlyIncentives, ...rest } = toPayload(form); // salary is changed only from the Salary button
    try {
      await api.patch(`/employees/${modal.employee._id}`, rest);
      notify.success('Employee updated');
      setModal(null);
      load();
    } catch (err) {
      notify.error(errMsg(err));
    }
  }

  async function exportEmployees(kind) {
    try {
      saveBlob(await fetchBlob(`/employees/export.${kind}`), `employees.${kind}`);
    } catch (err) {
      notify.error(errMsg(err, 'Export failed'));
    }
  }

  async function deletePerson(person) {
    const ok = await confirm(`Delete ${person.name} permanently? Their account, attendance (with selfies), leave and payroll records will be erased from the system. This cannot be undone.`, {
      confirmLabel: 'Delete permanently',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/employees/${person._id}`);
      notify.success(`${person.name} deleted`);
      load();
    } catch (err) {
      notify.error(errMsg(err));
    }
  }

  async function resetPassword(person) {
    const answer = await ask({
      title: `Reset password for ${person.name}`,
      description: 'Leave blank to generate a temporary password. They must change it at next sign-in.',
      fields: [{ name: 'password', label: 'Temporary password (optional)', defaultValue: '' }],
      submitLabel: 'Reset password',
    });
    if (!answer) return;
    try {
      const { data } = await api.post(`/employees/${person._id}/reset-password`, { password: answer.password || undefined });
      await ask({
        title: 'Temporary password',
        description: `Share this with ${person.name} securely. It is shown only once.`,
        fields: [{ name: 'p', label: 'Temporary password', defaultValue: data.temporaryPassword }],
        submitLabel: 'Done',
      });
    } catch (err) {
      notify.error(errMsg(err));
    }
  }

  const editInitial = (p) => ({
    ...BLANK, ...p,
    manager: p.manager?._id || '',
    joiningDate: p.joiningDate ? p.joiningDate.slice(0, 10) : '',
    password: '',
  });

  return (
    <>
      <Heading
        title="Employees"
        sub={canManage ? 'Manage profiles, roles and managers. Salary is visible to CEO / Co-Founder only.' : 'People in your team.'}
        action={canManage && (
          <div className="action-row">
            <button className="secondary" onClick={() => exportEmployees('csv')}><Download size={16} /> Export CSV</button>
            <button className="secondary" onClick={() => exportEmployees('xlsx')}><Download size={16} /> Export Excel</button>
            <button className="secondary" onClick={() => setModal({ type: 'import' })}><Upload size={16} /> Import Excel / CSV</button>
            <button className="primary" onClick={() => setModal({ type: 'create' })}><Plus size={17} /> Add employee</button>
          </div>
        )}
      />

      {pending.length > 0 && (
        <div className="card table-card">
          <div className="table-title"><h3>Waiting for approval ({pending.length})</h3></div>
          <div className="table-scroll">
            <table>
              <thead><tr><th>Name</th><th>Email</th><th>Registered</th><th></th></tr></thead>
              <tbody>
                {pending.map((p) => (
                  <tr key={p._id}>
                    <td>{p.name}</td><td>{p.email}</td><td>{new Date(p.createdAt).toLocaleDateString('en-IN')}</td>
                    <td><div className="action-row"><button className="primary" onClick={() => approve(p)}>Approve</button><button className="secondary" onClick={() => reject(p)}>Reject</button></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="card table-card">
        <div className="table-title">
          <h3>Directory</h3>
          <div className="toolbar">
            <div className="search-box"><Search size={14} /><input placeholder="Search name, email, ID, department" value={query} onChange={(e) => setQuery(e.target.value)} /></div>
            <span className="pill">{rows.length} records</span>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr><th>Employee</th><th>Department</th><th>Role</th><th>Manager</th>{role === 'SUPER_ADMIN' && <th>Monthly salary</th>}<th>Status</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p._id}>
                  <td><b>{p.name}</b><small>{p.email} · {p.employeeId || 'No ID'}</small></td>
                  <td>{p.department || '—'}<small>{p.designation}</small></td>
                  <td>{roleLabel(p)}</td>
                  <td>{p.manager?.name || '—'}</td>
                  {role === 'SUPER_ADMIN' && <td>{money(p.monthlySalary)}</td>}
                  <td><Badge value={p.active ? 'ACTIVE' : 'INACTIVE'} tone={p.active ? 'good' : 'bad'} /></td>
                  {(
                    <td>
                      {(role === 'SUPER_ADMIN' || p.role !== 'SUPER_ADMIN') && (
                        <>
                          {role === 'SUPER_ADMIN' && <><button className="tiny-btn" onClick={() => setModal({ type: 'salary', employee: p })}>Salary</button>{' '}</>}
                          {canManage && <>
                            <button className="tiny-btn" onClick={() => setModal({ type: 'edit', employee: p })}>Edit</button>{' '}
                            <button className="tiny-btn" onClick={() => resetPassword(p)}>Reset password</button>{' '}
                            {(role === 'SUPER_ADMIN' || p.role === 'EMPLOYEE') && <button className="tiny-btn danger" onClick={() => deletePerson(p)}>Delete</button>}
                          </>}
                        </>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <Empty text="No employees found." />}
        </div>
      </div>

      {modal?.type === 'create' && (
        <Modal title="Add employee" onClose={() => setModal(null)} wide>
          <EmployeeForm initial={{ ...BLANK, password: randomPassword() }} managers={managers} role={role} onSubmit={create} onCancel={() => setModal(null)} />
        </Modal>
      )}
      {modal?.type === 'edit' && (
        <Modal title={`Edit ${modal.employee.name}`} onClose={() => setModal(null)} wide>
          <EmployeeForm editing initial={editInitial(modal.employee)} managers={managers} role={role} onSubmit={update} onCancel={() => setModal(null)} />
        </Modal>
      )}
      {modal?.type === 'salary' && <SalaryModal employee={modal.employee} onClose={() => setModal(null)} onSaved={load} />}
      {modal?.type === 'import' && <BulkImport onClose={() => setModal(null)} onDone={load} />}
    </>
  );
}
