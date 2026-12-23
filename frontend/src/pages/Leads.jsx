import React, { useEffect, useState } from 'react';
import { Download, MessageCircle, Phone, Plus, Upload } from 'lucide-react';
import api, { errMsg } from '../api';
import { Heading, Field, SelectField, Modal } from '../components/ui';
import { useFeedback } from '../components/Feedback';
import { money, todayStr, fmtDateTime, saveBlob, telHref, whatsappHref } from '../lib/format';
import { fetchBlob } from '../api';

const STAGES = ['NEW', 'CONTACTED', 'INTERESTED', 'NOT_INTERESTED', 'CONVERTED'];
const STAGE_LABEL = { NEW: 'New', CONTACTED: 'Contacted', INTERESTED: 'Interested', NOT_INTERESTED: 'Not interested', CONVERTED: 'Converted' };
// old "Lost" leads are shown as Not interested
const stageOf = (x) => (x.status === 'LOST' ? 'NOT_INTERESTED' : x.status);
const BLANK = { name: '', company: '', phone: '', email: '', source: 'Website', value: '', assignedTo: '', nextFollowUp: '' };

/** One-tap Call and WhatsApp buttons so nobody has to copy the number. */
function ContactButtons({ lead, big = false }) {
  const tel = telHref(lead.phone);
  const wa = whatsappHref(lead.phone, `Hello ${lead.name}, `);
  if (!tel) return <small className="muted">No valid phone number</small>;
  const cls = big ? 'contact-btn big' : 'contact-btn';
  return (
    <div className="contact-row">
      <a className={`${cls} call`} href={tel} onClick={(e) => e.stopPropagation()}><Phone size={big ? 16 : 13} /> Call</a>
      <a className={`${cls} wa`} href={wa} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}><MessageCircle size={big ? 16 : 13} /> WhatsApp</a>
    </div>
  );
}

const ROLE_NAMES = { SUPER_ADMIN: 'Admin', HR_ADMIN: 'HR', MANAGER: 'TL / Manager' };
const personLabel = (p) => (ROLE_NAMES[p.role] ? `${p.name} (${ROLE_NAMES[p.role]})` : p.name);

const ACTIVITY_TYPES = ['CALL', 'EMAIL', 'MEETING', 'WHATSAPP', 'NOTE'].map((t) => ({ value: t, label: t }));

function ImportLeads({ people, role, onClose, onDone }) {
  const { notify } = useFeedback();
  const [csv, setCsv] = useState('');
  const [xlsx, setXlsx] = useState('');
  const [fileName, setFileName] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    try {
      const { data } = await api.post('/crm/leads/import', xlsx ? { xlsx, assignedTo } : { csv, assignedTo });
      setResult(data);
      notify.success(`${data.created} lead(s) imported`);
      onDone();
    } catch (e) {
      notify.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

 async function pick(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    setResult(null);
    setFileName(f.name);
    if (/\.xlsx$/i.test(f.name)) {
      const bytes = new Uint8Array(await f.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      setXlsx(btoa(bin));
      setCsv('');
    } else if (/\.csv$/i.test(f.name)) {
      setCsv(await f.text());
      setXlsx('');
    } else {
      notify.error('Please choose an Excel (.xlsx) or CSV file');
    }
  }

  const ready = Boolean(csv || xlsx);
  return (
    <Modal title="Import leads (Excel or CSV)" onClose={onClose} wide>
      <p className="muted">
        Columns: Name (required), Company, Phone, Email, Source, Value, Notes. Optional "Assigned To" (person's e-mail or name) sends a row to that person.
        Rows without it go to the person chosen below. Only the person a lead is assigned to (and their team leader, HR and Admin) can see it. Duplicates (same phone or email) are skipped.
      </p>
      <div className="toolbar">
        <label className="file-btn">
          <Upload size={16} /> Choose Excel / CSV file
          <input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={pick} />
        </label>
        {people.length > 0 && <SelectField label="Assign all to" value={assignedTo} onChange={setAssignedTo} placeholder={['MANAGER', 'EMPLOYEE'].includes(role) ? 'Me' : 'Unassigned'} options={people.map((p) => ({ value: p._id, label: personLabel(p) }))} />}
      </div>
      {ready && <p className="muted">{fileName}: {xlsx ? 'Excel file ready.' : `${csv.split(/\r?\n/).filter(Boolean).length - 1} row(s) ready.`}</p>}
      {result && (
        <div className="notice">
          Imported {result.created}, skipped {result.skipped.length}.
          {result.skipped.slice(0, 8).map((r) => <div key={r.line}>Line {r.line}: {r.reason}</div>)}
        </div>
      )}
      <div className="modal-actions">
        <button className="secondary" onClick={onClose}>Close</button>
        <button className="primary" disabled={!ready || busy} onClick={run}>{busy ? 'Importing...' : 'Import'}</button>
      </div>
    </Modal>
  );
}

function LeadDetail({ lead, canLog, onClose, onChanged }) {
  const { notify } = useFeedback();
  const [data, setData] = useState(null);
  const [form, setForm] = useState({ type: 'CALL', note: '', nextFollowUp: '' });

  const load = () => api.get(`/crm/leads/${lead._id}/timeline`).then((r) => setData(r.data)).catch((e) => notify.error(errMsg(e)));
  useEffect(() => { load(); }, [lead._id]);

  async function log(e) {
    e.preventDefault();
    try {
      await api.post('/crm/activities', { lead: lead._id, ...form });
      setForm({ type: 'CALL', note: '', nextFollowUp: '' });
      notify.success('Remark saved');
      load();
      onChanged();
    } catch (err) {
      notify.error(errMsg(err));
    }
  }

  const l = data?.lead || lead;
  return (
    <Modal title={l.name} onClose={onClose} wide>
      <p className="muted">{l.company || 'Individual'} · {l.phone || 'No phone'} · {l.email || 'No email'} · Source: {l.source || '-'}</p>
      <ContactButtons lead={l} big />
      <p><b>{money(l.value)}</b> · {l.status}{l.lostReason ? ` · Lost: ${l.lostReason}` : ''}</p>
      {l.notes && <p className="muted">{l.notes}</p>}
      {canLog && (
        <form className="correction-box modal-fields" onSubmit={log}>
          <label style={{ gridColumn: '1 / -1' }}>Remark (what did the customer say?)<textarea rows={3} required maxLength={1000} placeholder="e.g. Spoke to customer, will pay on Friday" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
          <SelectField label="How did you talk?" value={form.type} onChange={(v) => setForm({ ...form, type: v })} options={ACTIVITY_TYPES} />
          <Field label="Next follow-up (optional)" type="date" min={todayStr()} value={form.nextFollowUp} onChange={(v) => setForm({ ...form, nextFollowUp: v })} />
          <button className="primary">Save remark</button>
        </form>
      )}
      <h4>Remarks</h4>
      {!data ? <p className="muted">Loading...</p> : data.activities.length === 0 ? <p className="muted">No remarks yet.</p> : data.activities.map((a) => (
        <div className="info-line" key={a._id}><span><b>{a.type}</b> — {a.note}</span><span className="muted">{a.createdBy?.name} · {fmtDateTime(a.createdAt)}</span></div>
      ))}
    </Modal>
  );
}

export default function Leads({ role }) {
  const { notify, ask, confirm } = useFeedback();
  const canCreate = true; // every role can add unlimited leads of their own
  const isStaff = role !== 'EMPLOYEE'; // staff can also assign leads to others
  const [rows, setRows] = useState([]);
  const [people, setPeople] = useState([]);
  const [show, setShow] = useState(false);
  const [form, setForm] = useState(BLANK);
  const [modal, setModal] = useState(null);
  const [q, setQ] = useState('');
  const [mine, setMine] = useState(false);
  const [owner, setOwner] = useState('');
  const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));

  const load = () => api.get('/crm/leads').then((res) => setRows(res.data)).catch((e) => notify.error(errMsg(e)));
  useEffect(() => {
    load();
    api.get('/crm/assignees').then((res) => setPeople(res.data)).catch(() => {});
  }, []);

  const [another, setAnother] = useState(false);
  async function save(e) {
    e.preventDefault();
    try {
      try {
        await api.post('/crm/leads', { ...form, value: form.value || 0 });
      } catch (err) {
        if (err.response?.status !== 409) throw err;
        const yes = await confirm(errMsg(err), { confirmLabel: 'Save anyway', title: 'Duplicate lead?' });
        if (!yes) return;
        await api.post('/crm/leads', { ...form, value: form.value || 0, force: true });
      }
      notify.success('Lead added');
      setForm({ ...BLANK, source: form.source });
      if (!another) setShow(false);
      load();
    } catch (err) {
      notify.error(errMsg(err));
    }
  }

  async function changeStatus(lead, status) {
    return update(lead._id, { status });
  }

  async function deleteLead(lead) {
    if (!(await confirm(`Delete "${lead.name}" permanently? The lead and all its remarks will be removed and cannot be recovered.`, { confirmLabel: 'Delete permanently', danger: true }))) return;
    try {
      await api.delete(`/crm/leads/${lead._id}`);
      notify.success('Lead deleted');
      setModal(null);
      load();
    } catch (err) {
      notify.error(errMsg(err));
    }
  }

  async function exportCsv() {
    try {
      saveBlob(await fetchBlob('/crm/leads/export.csv'), 'leads.csv');
    } catch (err) {
      notify.error(errMsg(err));
    }
  }

  async function update(id, patch) {
    try {
      await api.patch(`/crm/leads/${id}`, patch);
      load();
    } catch (err) {
      notify.error(errMsg(err));
    }
  }

  async function followUp(lead) {
    const answer = await ask({
      title: `Follow-up for ${lead.name}`,
      fields: [{ name: 'date', label: 'Next follow-up date', type: 'date', required: true, min: todayStr(), defaultValue: lead.nextFollowUp ? lead.nextFollowUp.slice(0, 10) : '' }],
      submitLabel: 'Save',
    });
    if (answer) update(lead._id, { nextFollowUp: answer.date });
  }

  const needle = q.trim().toLowerCase();
  const filtered = rows.filter((x) => (!mine || !x.assignedTo) && (!owner || (owner === 'none' ? !x.assignedTo : x.assignedTo?._id === owner)) && (!needle || [x.name, x.company, x.phone, x.email].some((v) => String(v || '').toLowerCase().includes(needle))));
  const overdue = (x) => x.nextFollowUp && x.nextFollowUp.slice(0, 10) < todayStr();

  // per-person scoreboard so staff can see who is working their leads and how
  const board = new Map();
  for (const x of rows) {
    const key = x.assignedTo?._id || 'none';
    const row = board.get(key) || { key, name: x.assignedTo?.name || 'Unassigned', total: 0, overdue: 0, ...Object.fromEntries(STAGES.map((st) => [st, 0])) };
    row.total++;
    row[stageOf(x)] = (row[stageOf(x)] || 0) + 1;
    if (overdue(x)) row.overdue++;
    board.set(key, row);
  }
  const scoreboard = [...board.values()].sort((a, b) => b.total - a.total);

  async function assign(lead, personId) {
    await update(lead._id, { assignedTo: personId });
    notify.success(personId ? 'Lead handed over' : 'Lead unassigned');
  }

  return (
    <>
      <Heading
        title="CRM leads"
        sub={isStaff ? 'See every lead of your people, hand leads to a person, and track how each one is doing.' : 'Only your own leads are shown here. Add as many as you need, and hand a lead to your team leader, HR or Admin from its card when you need help; they will see it.'}
        action={canCreate && (
          <div className="action-row">
            <button className="secondary" onClick={exportCsv}><Download size={16} /> Export</button>
            <button className="secondary" onClick={() => setModal({ type: 'import' })}><Upload size={16} /> Import</button>
            <button className="primary" onClick={() => setShow(!show)}><Plus size={17} /> Add lead</button>
          </div>
        )}
      />
      <div className="toolbar">
        <div className="search-box"><input placeholder="Search name, company, phone, email" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {isStaff && (
          <select value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Filter by person">
            <option value="">All people</option>
            {scoreboard.map((r) => <option key={r.key} value={r.key}>{r.name} ({r.total})</option>)}
          </select>
        )}
        {role !== 'MANAGER' && isStaff && <label className="check"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only unassigned</label>}
      </div>
      {isStaff && scoreboard.length > 0 && (
        <div className="card table-card" style={{ marginBottom: 14 }}>
          <div className="table-title"><h3>Who is working on what</h3><span className="pill">{rows.length} leads</span></div>
          <div className="table-scroll">
            <table>
              <thead><tr><th>Person</th><th>Total</th>{STAGES.map((st) => <th key={st}>{STAGE_LABEL[st]}</th>)}<th>Overdue follow-ups</th></tr></thead>
              <tbody>
                {scoreboard.map((r) => (
                  <tr key={r.key} style={{ cursor: 'pointer' }} onClick={() => setOwner(owner === r.key ? '' : r.key)}>
                    <td><b>{r.name}</b></td><td>{r.total}</td>{STAGES.map((st) => <td key={st}>{r[st]}</td>)}
                    <td style={r.overdue ? { color: '#b91c1c', fontWeight: 600 } : undefined}>{r.overdue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {show && (
        <form className="card form-grid" onSubmit={save}>
          <Field label="Lead name" value={form.name} onChange={set('name')} required />
          <Field label="Company" value={form.company} onChange={set('company')} />
          <Field label="Phone" value={form.phone} onChange={set('phone')} />
          <Field label="Email" type="email" value={form.email} onChange={set('email')} />
          <Field label="Source" value={form.source} onChange={set('source')} />
          <Field label="Deal value (₹)" type="number" min="0" value={form.value} onChange={set('value')} />
          {(isStaff || people.length > 1) && <SelectField label="Assign to" value={form.assignedTo} onChange={set('assignedTo')} placeholder={['MANAGER', 'EMPLOYEE'].includes(role) ? 'Me' : 'Unassigned'} options={people.map((p) => ({ value: p._id, label: personLabel(p) }))} />}
          <Field label="First follow-up" type="date" value={form.nextFollowUp} onChange={set('nextFollowUp')} />
          <button className="primary" onClick={() => setAnother(false)}>Save lead</button>
          <button className="secondary" type="submit" onClick={() => setAnother(true)}>Save &amp; add another</button>
        </form>
      )}
      <div className="kanban">
        {STAGES.map((stage) => {
          const items = filtered.filter((x) => stageOf(x) === stage);
          return (
            <div className={`kanban-col stage-${stage.toLowerCase()}`} key={stage}>
              <div className="kanban-head">{STAGE_LABEL[stage]}<span>{items.length}</span></div>
              <div className="kanban-body">
              {items.map((x) => (
                <div className="lead-card card" key={x._id}>
                  <b style={{ cursor: 'pointer' }} onClick={() => setModal({ type: 'detail', lead: x })}>{x.name}</b>
                  <small>{x.company || 'Individual'} · {x.phone || 'No phone'}</small>
                  <ContactButtons lead={x} />
                  {isStaff || people.length > 1 ? (
                    <select value={x.assignedTo?._id || ''} onChange={(e) => assign(x, e.target.value)} aria-label="Assign to">
                      {!['MANAGER', 'EMPLOYEE'].includes(role) && <option value="">Unassigned</option>}
                      {people.map((p) => <option key={p._id} value={p._id}>{role === 'EMPLOYEE' && p._id !== x.assignedTo?._id ? `Hand over to: ${personLabel(p)}` : `Assigned to: ${personLabel(p)}`}</option>)}
                    </select>
                  ) : <small>Owner: {x.assignedTo?.name || 'Unassigned'}</small>}
                  <strong>{money(x.value)}</strong>
                  <select value={stageOf(x)} onChange={(e) => changeStatus(x, e.target.value)}>
                    {STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
                  </select>
                  {x.lostReason && <small>Lost: {x.lostReason}</small>}
                  {x.lastRemark && <p className="lead-remark" title={x.lastRemarkAt ? fmtDateTime(x.lastRemarkAt) : ''}>💬 {x.lastRemark}</p>}
                  <button className="tiny-btn danger" onClick={() => deleteLead(x)}>Delete</button>
                  <button className="tiny-btn" onClick={() => setModal({ type: 'detail', lead: x })}>{x.lastRemark ? 'Remarks' : 'Add remark'}</button>
                  <button className="tiny-btn" style={overdue(x) ? { background: '#fee2e2', color: '#b91c1c' } : undefined} onClick={() => followUp(x)}>
                    {x.nextFollowUp ? `${overdue(x) ? 'OVERDUE · ' : 'Follow-up '}${x.nextFollowUp.slice(0, 10)}` : 'Set follow-up'}
                  </button>
                </div>
              ))}
              </div>
            </div>
          );
        })}
      </div>
      {modal?.type === 'import' && <ImportLeads people={people} role={role} onClose={() => setModal(null)} onDone={load} />}
      {modal?.type === 'detail' && <LeadDetail lead={modal.lead} canLog={canCreate} onClose={() => setModal(null)} onChanged={load} />}
    </>
  );
}
