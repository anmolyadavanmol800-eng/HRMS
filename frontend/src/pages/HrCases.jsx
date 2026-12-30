import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import api, { errMsg } from '../api';
import { Heading, Field, SelectField, Empty, Badge, Modal } from '../components/ui';
import { useFeedback } from '../components/Feedback';
import { fmtDate, todayStr } from '../lib/format';

const DECIDERS = ['SUPER_ADMIN', 'HR_ADMIN'];
const RAISERS = ['SUPER_ADMIN', 'HR_ADMIN', 'MANAGER'];
const ZTP_CATEGORIES = ['Misbehaviour / abuse', 'Harassment', 'Fraud / theft', 'Data or customer-information breach', 'Violence or threat', 'Substance abuse', 'Other'];
const SEVERITY = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((v) => ({ value: v, label: v[0] + v.slice(1).toLowerCase() }));

const TABS = [
    { key: 'RESIGNATION', label: 'Resignation' },
    { key: 'TERMINATION', label: 'Termination', roles: DECIDERS },
    { key: 'ZTP', label: 'ZTP' },
    { key: 'PIP', label: 'PIP' },
];

const Text = ({ label, value, onChange, rows = 3, ...rest }) => (
    <label style={{ gridColumn: '1 / -1' }}>
        {label}
        <textarea rows={rows} value={value ?? ''} onChange={(e) => onChange(e.target.value)} {...rest} />
    </label>
);

/** Small form dialog: title, fields, submit. */
function FormModal({ title, onClose, onSubmit, submitLabel = 'Save', danger, children }) {
    const [busy, setBusy] = useState(false);
    async function go(e) {
        e.preventDefault();
        setBusy(true);
        try {
            await onSubmit();
            onClose();
        } catch {
            /* the caller shows the error */
        } finally {
            setBusy(false);
        }
    }
    return (
        <Modal title={title} onClose={onClose}>
            <form className="modal-fields" onSubmit={go}>
                {children}
                <div className="modal-actions" style={{ gridColumn: '1 / -1' }}>
                    <button type="button" className="secondary" onClick={onClose}>Cancel</button>
                    <button className={danger ? 'primary danger-btn' : 'primary'} disabled={busy}>{busy ? 'Please wait...' : submitLabel}</button>
                </div>
            </form>
        </Modal>
    );
}

export default function HrCases({ role }) {
    const { notify, confirm } = useFeedback();
    const me = JSON.parse(localStorage.getItem('pf_user') || '{}');
    const myId = me.id || me._id; // the saved login has `id`
    const canDecide = DECIDERS.includes(role);
    const canRaise = RAISERS.includes(role);
    const tabs = TABS.filter((t) => !t.roles || t.roles.includes(role));
    const [tab, setTab] = useState('RESIGNATION');
    const [rows, setRows] = useState([]);
    const [people, setPeople] = useState([]);
    const [dialog, setDialog] = useState(null); // { kind, row? }
    const [form, setForm] = useState({});
    const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));

    const load = () => api.get('/hr-cases').then((r) => setRows(r.data)).catch((e) => notify.error(errMsg(e)));
    useEffect(() => {
        load();
        if (canRaise) {
            api.get('/employees').then((r) => setPeople(r.data.filter((p) => p.active !== false && p.role !== 'SUPER_ADMIN' && p._id !== myId))).catch(() => { });
        }
    }, []);

    const open = (kind, row, initial = {}) => { setForm(initial); setDialog({ kind, row }); };
    const close = () => setDialog(null);
    const peopleOptions = useMemo(() => people.map((p) => ({ value: p._id, label: `${p.name}${p.employeeId ? ` (${p.employeeId})` : ''}` })), [people]);
    const list = rows.filter((r) => r.type === tab);

    // One helper for every request: shows the error and re-throws so the dialog stays open.
    async function send(method, url, body, okText) {
        try {
            await api[method](url, body);
            notify.success(okText);
            load();
        } catch (err) {
            notify.error(errMsg(err));
            throw err;
        }
    }
    async function remove(row) {
        if (!(await confirm('Delete this record permanently? This does not bring back an account that was switched off.', { confirmLabel: 'Delete', danger: true }))) return;
        try {
            await api.delete(`/hr-cases/${row._id}`);
            load();
        } catch (err) {
            notify.error(errMsg(err));
        }
    }
    async function withdraw(row) {
        if (!(await confirm('Withdraw your resignation?', { confirmLabel: 'Withdraw', danger: true }))) return;
        try {
            await api.patch(`/hr-cases/${row._id}/withdraw`);
            load();
        } catch (err) {
            notify.error(errMsg(err));
        }
    }

    const who = (r) => (
        <>
            <b>{r.employee?.name || 'Removed employee'}</b>
            <small className="muted" style={{ display: 'block' }}>{[r.employee?.employeeId, r.employee?.department].filter(Boolean).join(' · ')}</small>
        </>
    );
    const delBtn = (r) => role === 'SUPER_ADMIN' && <button className="tiny-btn" title="Delete record" onClick={() => remove(r)}><Trash2 size={12} /></button>;

    const action = {
        RESIGNATION: !(role === 'SUPER_ADMIN') && (
            <button className="primary" onClick={() => open('resign', null, { lastWorkingDay: '', reason: '' })}><Plus size={17} /> Submit resignation</button>
        ),
        TERMINATION: canDecide && <button className="primary danger-btn" onClick={() => open('terminate', null, { employee: '', reason: '', effectiveDate: todayStr() })}><Plus size={17} /> Terminate employee</button>,
        ZTP: canRaise && <button className="primary" onClick={() => open('ztp', null, { employee: '', category: ZTP_CATEGORIES[0], severity: 'MEDIUM', incidentDate: todayStr(), reason: '' })}><Plus size={17} /> Raise ZTP case</button>,
        PIP: canRaise && <button className="primary" onClick={() => open('pip', null, { employee: '', reason: '', goals: '', startDate: todayStr(), endDate: '' })}><Plus size={17} /> Start PIP</button>,
    }[tab];

    return (
        <>
            <Heading
                title="Exit & discipline"
                sub={canRaise ? 'Resignations, terminations, ZTP (zero tolerance policy) cases and performance improvement plans.' : 'Your resignation, and any ZTP / PIP record about you.'}
                action={action || undefined}
            />

            <div className="tabs" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
                {tabs.map((t) => (
                    <button key={t.key} className={tab === t.key ? 'primary' : 'secondary'} onClick={() => setTab(t.key)}>
                        {t.label} <span className="muted" style={{ marginLeft: 4 }}>{rows.filter((r) => r.type === t.key).length}</span>
                    </button>
                ))}
            </div>

            <div className="card table-card">
                <div className="table-scroll">
                    {tab === 'RESIGNATION' && (
                        <table>
                            <thead><tr><th>Employee</th><th>Reason</th><th>Last working day</th><th>Status</th><th>Decided by</th><th>Actions</th></tr></thead>
                            <tbody>
                                {list.map((r) => (
                                    <tr key={r._id}>
                                        <td>{who(r)}</td>
                                        <td>{r.reason}</td>
                                        <td>{fmtDate(r.lastWorkingDay)}</td>
                                        <td><Badge value={r.status} /></td>
                                        <td>{r.decidedBy?.name || '-'}{r.decisionNote && <small className="muted" style={{ display: 'block' }}>{r.decisionNote}</small>}</td>
                                        <td className="actions">
                                            {r.status === 'PENDING' && r.employee?._id && r.employee._id === myId && <button className="tiny-btn" onClick={() => withdraw(r)}>Withdraw</button>}
                                            {r.status === 'PENDING' && canDecide && r.employee?._id && r.employee._id !== myId && (
                                                <>
                                                    <button className="tiny-btn" onClick={() => open('resignDecide', r, { decision: 'APPROVED', lastWorkingDay: r.lastWorkingDay, note: '' })}>Accept</button>
                                                    <button className="tiny-btn danger" onClick={() => open('resignDecide', r, { decision: 'REJECTED', lastWorkingDay: r.lastWorkingDay, note: '' })}>Decline</button>
                                                </>
                                            )}
                                            {delBtn(r)}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}

                    {tab === 'TERMINATION' && (
                        <table>
                            <thead><tr><th>Employee</th><th>Reason</th><th>Effective from</th><th>Done by</th><th>Actions</th></tr></thead>
                            <tbody>
                                {list.map((r) => (
                                    <tr key={r._id}>
                                        <td>{who(r)}</td>
                                        <td>{r.reason}</td>
                                        <td>{fmtDate(r.lastWorkingDay)}</td>
                                        <td>{r.raisedBy?.name || '-'}</td>
                                        <td className="actions">{delBtn(r)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}

                    {tab === 'ZTP' && (
                        <table>
                            <thead><tr><th>Employee</th><th>Category</th><th>Severity</th><th>Incident</th><th>Status</th><th>Actions</th></tr></thead>
                            <tbody>
                                {list.map((r) => (
                                    <tr key={r._id}>
                                        <td>{who(r)}</td>
                                        <td>{r.category}</td>
                                        <td><Badge value={r.severity} tone={['HIGH', 'CRITICAL'].includes(r.severity) ? 'bad' : 'warn'} /></td>
                                        <td>{fmtDate(r.incidentDate)}</td>
                                        <td><Badge value={r.status} /></td>
                                        <td className="actions">
                                            <button className="tiny-btn" onClick={() => open('view', r)}>View</button>
                                            {r.status === 'OPEN' && canDecide && <button className="tiny-btn" onClick={() => open('ztpDecide', r, { action: 'WARNING', note: '', effectiveDate: todayStr() })}>Decide</button>}
                                            {r.status === 'OPEN' && canRaise && <button className="tiny-btn" onClick={() => open('note', r, { text: '' })}>Add note</button>}
                                            {delBtn(r)}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}

                    {tab === 'PIP' && (
                        <table>
                            <thead><tr><th>Employee</th><th>Period</th><th>Goals</th><th>Status</th><th>Actions</th></tr></thead>
                            <tbody>
                                {list.map((r) => (
                                    <tr key={r._id}>
                                        <td>{who(r)}</td>
                                        <td>{fmtDate(r.startDate)} to {fmtDate(r.endDate)}</td>
                                        <td style={{ maxWidth: 260 }}>{r.goals}</td>
                                        <td><Badge value={r.status} /></td>
                                        <td className="actions">
                                            <button className="tiny-btn" onClick={() => open('view', r)}>View</button>
                                            {r.status === 'ACTIVE' && canRaise && <button className="tiny-btn" onClick={() => open('note', r, { text: '' })}>Add review</button>}
                                            {r.status === 'ACTIVE' && canDecide && <button className="tiny-btn" onClick={() => open('pipOutcome', r, { outcome: 'PASSED', note: '', endDate: '', terminate: false })}>Close / extend</button>}
                                            {delBtn(r)}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </div>
                {!list.length && <Empty text="Nothing here yet." />}
            </div>

            {dialog?.kind === 'resign' && (
                <FormModal title="Submit resignation" submitLabel="Submit" onClose={close} onSubmit={() => send('post', '/hr-cases/resignation', form, 'Resignation submitted')}>
                    <Field label="Last working day" type="date" required min={todayStr()} value={form.lastWorkingDay} onChange={set('lastWorkingDay')} />
                    <Text label="Reason" required value={form.reason} onChange={set('reason')} />
                    <p className="muted" style={{ gridColumn: '1 / -1' }}>HR / CEO will approve it and can change the last working day. You can use the app until that day.</p>
                </FormModal>
            )}

            {dialog?.kind === 'resignDecide' && (
                <FormModal title={`Resignation: ${dialog.row.employee?.name}`} submitLabel="Confirm" onClose={close}
                    onSubmit={() => send('patch', `/hr-cases/${dialog.row._id}/resignation-decision`, form, form.decision === 'APPROVED' ? 'Resignation accepted' : 'Resignation declined')}>
                    <SelectField label="Decision" value={form.decision} onChange={set('decision')} options={[{ value: 'APPROVED', label: 'Accept' }, { value: 'REJECTED', label: 'Decline' }]} />
                    {form.decision === 'APPROVED' && <Field label="Last working day" type="date" required value={form.lastWorkingDay} onChange={set('lastWorkingDay')} />}
                    <Text label="Note (optional)" value={form.note} onChange={set('note')} rows={2} />
                </FormModal>
            )}

            {dialog?.kind === 'terminate' && (
                <FormModal title="Terminate employee" submitLabel="Terminate" danger onClose={close}
                    onSubmit={async () => {
                        if (!(await confirm('Terminate this employee? Their login stops from the effective date.', { confirmLabel: 'Terminate', danger: true }))) throw new Error('cancelled');
                        await send('post', '/hr-cases/terminate', form, 'Employee terminated');
                    }}>
                    <SelectField label="Employee" required value={form.employee} onChange={set('employee')} options={peopleOptions} placeholder="Choose..." />
                    <Field label="Effective from" type="date" required value={form.effectiveDate} onChange={set('effectiveDate')} />
                    <Text label="Reason" required value={form.reason} onChange={set('reason')} />
                </FormModal>
            )}

            {dialog?.kind === 'ztp' && (
                <FormModal title="Raise ZTP case" submitLabel="Raise case" onClose={close} onSubmit={() => send('post', '/hr-cases/ztp', form, 'ZTP case raised')}>
                    <SelectField label="Employee" required value={form.employee} onChange={set('employee')} options={peopleOptions} placeholder="Choose..." />
                    <SelectField label="Category" value={form.category} onChange={set('category')} options={ZTP_CATEGORIES.map((c) => ({ value: c, label: c }))} />
                    <SelectField label="Severity" value={form.severity} onChange={set('severity')} options={SEVERITY} />
                    <Field label="Incident date" type="date" max={todayStr()} value={form.incidentDate} onChange={set('incidentDate')} />
                    <Text label="What happened" required value={form.reason} onChange={set('reason')} />
                </FormModal>
            )}

            {dialog?.kind === 'ztpDecide' && (
                <FormModal title={`ZTP decision: ${dialog.row.employee?.name}`} submitLabel="Save decision" onClose={close}
                    onSubmit={() => send('patch', `/hr-cases/${dialog.row._id}/ztp-decision`, form, 'ZTP decision saved')}>
                    <SelectField label="Action" value={form.action} onChange={set('action')} options={[
                        { value: 'WARNING', label: 'Written warning' },
                        { value: 'TERMINATE', label: 'Terminate' },
                        { value: 'NO_ACTION', label: 'No action / close' },
                    ]} />
                    {form.action === 'TERMINATE' && <Field label="Effective from" type="date" value={form.effectiveDate} onChange={set('effectiveDate')} />}
                    <Text label="Note" value={form.note} onChange={set('note')} rows={2} />
                </FormModal>
            )}

            {dialog?.kind === 'pip' && (
                <FormModal title="Start performance improvement plan" submitLabel="Start PIP" onClose={close} onSubmit={() => send('post', '/hr-cases/pip', form, 'PIP started')}>
                    <SelectField label="Employee" required value={form.employee} onChange={set('employee')} options={peopleOptions} placeholder="Choose..." />
                    <Field label="Start date" type="date" value={form.startDate} onChange={set('startDate')} />
                    <Field label="End date" type="date" required min={form.startDate} value={form.endDate} onChange={set('endDate')} />
                    <Text label="Why is a PIP needed" required value={form.reason} onChange={set('reason')} rows={2} />
                    <Text label="Goals / what must improve" required value={form.goals} onChange={set('goals')} />
                </FormModal>
            )}

            {dialog?.kind === 'pipOutcome' && (
                <FormModal title={`Close PIP: ${dialog.row.employee?.name}`} submitLabel="Save" onClose={close}
                    onSubmit={() => send('patch', `/hr-cases/${dialog.row._id}/pip-outcome`, form, 'PIP updated')}>
                    <SelectField label="Outcome" value={form.outcome} onChange={set('outcome')} options={[
                        { value: 'PASSED', label: 'Passed (improved)' },
                        { value: 'EXTENDED', label: 'Extend the PIP' },
                        { value: 'FAILED', label: 'Failed' },
                    ]} />
                    {form.outcome === 'EXTENDED' && <Field label="New end date" type="date" required min={dialog.row.endDate} value={form.endDate} onChange={set('endDate')} />}
                    {form.outcome === 'FAILED' && (
                        <label style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, alignItems: 'center' }}>
                            <input type="checkbox" checked={!!form.terminate} onChange={(e) => set('terminate')(e.target.checked)} style={{ width: 'auto' }} />
                            Also terminate this employee
                        </label>
                    )}
                    <Text label="Note" value={form.note} onChange={set('note')} rows={2} />
                </FormModal>
            )}

            {dialog?.kind === 'note' && (
                <FormModal title={`Add note: ${dialog.row.employee?.name}`} submitLabel="Add" onClose={close} onSubmit={() => send('post', `/hr-cases/${dialog.row._id}/notes`, form, 'Note added')}>
                    <Text label="Review note" required value={form.text} onChange={set('text')} />
                </FormModal>
            )}

            {dialog?.kind === 'view' && (
                <Modal title={`${dialog.row.type} · ${dialog.row.employee?.name}`} onClose={close} wide>
                    <div className="modal-fields">
                        <p style={{ gridColumn: '1 / -1' }}><b>Status:</b> <Badge value={dialog.row.status} /></p>
                        {dialog.row.category && <p><b>Category:</b> {dialog.row.category} ({dialog.row.severity})</p>}
                        {dialog.row.reason && <p style={{ gridColumn: '1 / -1' }}><b>Details:</b> {dialog.row.reason}</p>}
                        {dialog.row.goals && <p style={{ gridColumn: '1 / -1' }}><b>Goals:</b> {dialog.row.goals}</p>}
                        {dialog.row.decisionNote && <p style={{ gridColumn: '1 / -1' }}><b>Decision note:</b> {dialog.row.decisionNote}</p>}
                        <div style={{ gridColumn: '1 / -1' }}>
                            <b>Review notes</b>
                            {(dialog.row.notes || []).length ? dialog.row.notes.map((n, i) => (
                                <p key={i} className="muted">{fmtDate(n.at)} · {n.by?.name || ''}: {n.text}</p>
                            )) : <p className="muted">No notes yet.</p>}
                        </div>
                    </div>
                </Modal>
            )}
        </>
    );
}