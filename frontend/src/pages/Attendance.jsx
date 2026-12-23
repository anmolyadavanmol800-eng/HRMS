import React, { useEffect, useState } from 'react';
import { Camera, Download, ShieldCheck, Trash2, UserCheck } from 'lucide-react';
import api, { errMsg, fetchBlob } from '../api';
import { Heading, Empty, Badge, Modal, MonthYearFilter, Field, SelectField } from '../components/ui';
import { useFeedback } from '../components/Feedback';
import CameraModal from '../components/CameraModal';
import { MONTHS, WEEKDAYS, currentMonthYear, fmtTime, hoursMinutes, saveBlob, todayStr } from '../lib/format';

const TEAM_ROLES = ['SUPER_ADMIN', 'HR_ADMIN', 'MANAGER'];

/** Small photo shown straight in the table; loads only when scrolled into view. Click opens the big viewer. */
function SelfieThumb({ record, kind, onOpen }) {
  const [src, setSrc] = useState('');
  const [state, setState] = useState('idle'); // idle | loading | none | ready
  const ref = React.useRef(null);
  const hasPhoto = kind === 'checkin' ? record.selfie : record.checkoutSelfie;

  useEffect(() => {
    if (!hasPhoto) return undefined;
    let alive = true;
    let objectUrl = '';
    const load = async () => {
      setState('loading');
      try {
        const blob = await fetchBlob(`/attendance/${record._id}/selfie/${kind}`);
        let url;
        if (blob.type.includes('json')) url = JSON.parse(await blob.text()).url;
        else url = objectUrl = URL.createObjectURL(blob);
        if (alive) { setSrc(url); setState('ready'); }
      } catch {
        if (alive) setState('none');
      }
    };
    const node = ref.current;
    let observer;
    if (node && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) { observer.disconnect(); load(); }
      }, { rootMargin: '200px' });
      observer.observe(node);
    } else load();
    return () => {
      alive = false;
      if (observer) observer.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [record._id, kind, hasPhoto]);

  return (
    <span className="selfie-thumb" ref={ref} title={kind === 'checkin' ? 'Check-in photo' : 'Check-out photo'}>
      {state === 'ready' ? (
        <img src={src} alt={`${kind} selfie`} onClick={() => onOpen(record)} />
      ) : (
        <span className="selfie-thumb-empty">{!hasPhoto ? '—' : state === 'none' ? '!' : <Camera size={14} />}</span>
      )}
      <small>{kind === 'checkin' ? 'In' : 'Out'}</small>
    </span>
  );
}

function SelfieViewer({ record, onClose }) {
  const [images, setImages] = useState({});
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    const urls = [];
    (async () => {
      for (const kind of ['checkin', 'checkout']) {
        try {
          const blob = await fetchBlob(`/attendance/${record._id}/selfie/${kind}`);
          let src;
          if (blob.type.includes('json')) src = JSON.parse(await blob.text()).url;
          else {
            src = URL.createObjectURL(blob);
            urls.push(src);
          }
          if (alive) setImages((prev) => ({ ...prev, [kind]: src }));
        } catch {
          /* missing selfie is fine */
        }
      }
      if (alive) setError('done');
    })();
    return () => {
      alive = false;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [record._id]);

  return (
    <Modal title={`Selfies - ${record.employee?.name || 'You'} · ${record.date}`} onClose={onClose} wide>
      <div className="selfie-grid">
        {['checkin', 'checkout'].map((kind) => (
          <div key={kind}>
            <b>{kind === 'checkin' ? 'Check-in' : 'Check-out'}</b>
            {images[kind] ? <img src={images[kind]} alt={kind} /> : <div className="empty">{error ? 'No photo' : 'Loading...'}</div>}
          </div>
        ))}
      </div>
    </Modal>
  );
}

/** CEO / Co-Founder: permanently delete attendance history (with selfies) for one person or everybody. */
function DeleteHistoryModal({ onClose, onDone }) {
  const { notify, confirm } = useFeedback();
  const [people, setPeople] = useState([]);
  const [form, setForm] = useState({ employee: '', from: '', to: todayStr() });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get('/employees').then((r) => setPeople(r.data)).catch((e) => notify.error(errMsg(e)));
  }, []);
  async function go(e) {
    e.preventDefault();
    const who = people.find((p) => p._id === form.employee)?.name || 'EVERYONE';
    if (!(await confirm(`Permanently delete attendance of ${who} from ${form.from} to ${form.to}, including selfies? This cannot be undone.`, { confirmLabel: 'Delete', danger: true }))) return;
    setBusy(true);
    try {
      const params = { from: form.from, to: form.to };
      if (form.employee) params.employee = form.employee;
      const { data } = await api.delete('/attendance/range', { params });
      notify.success(`${data.count} attendance record(s) deleted`);
      onDone();
      onClose();
    } catch (err) {
      notify.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="Delete attendance history" onClose={onClose}>
      <form className="modal-fields" onSubmit={go}>
        <label>Employee
          <select value={form.employee} onChange={(e) => setForm({ ...form, employee: e.target.value })}>
            <option value="">All employees</option>
            {people.map((p) => <option key={p._id} value={p._id}>{p.name}{p.employeeId ? ` (${p.employeeId})` : ''}</option>)}
          </select>
        </label>
        <Field label="From date" type="date" required value={form.from} onChange={(v) => setForm({ ...form, from: v })} />
        <Field label="To date" type="date" required value={form.to} onChange={(v) => setForm({ ...form, to: v })} />
        <p className="muted" style={{ gridColumn: '1 / -1' }}>Every attendance record in this period is removed for good.</p>
        <div className="modal-actions" style={{ gridColumn: '1 / -1' }}>
          <button type="button" className="secondary" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy}>{busy ? 'Deleting...' : 'Delete history'}</button>
        </div>
      </form>
    </Modal>
  );
}

const MANUAL_STATUS = [
  { value: 'PRESENT', label: 'Present' },
  { value: 'HALF_DAY', label: 'Half day' },
  { value: 'ABSENT', label: 'Absent' },
];

/** Founder / HR / Admin / Manager marks anyone's attendance by hand. */
function ManualAttendanceModal({ onClose, onSaved }) {
  const { notify } = useFeedback();
  const [people, setPeople] = useState([]);
  const [form, setForm] = useState({ employee: '', date: todayStr(), from: todayStr(), to: todayStr(), status: 'PRESENT', checkIn: '', checkOut: '' });
  const [multi, setMulti] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get('/employees', { params: { active: true } }).then((r) => setPeople(r.data)).catch((e) => notify.error(errMsg(e)));
  }, []);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const { employee, status, checkIn, checkOut } = form;
      const body = multi ? { employee, status, checkIn, checkOut, from: form.from, to: form.to } : { employee, status, checkIn, checkOut, date: form.date };
      const { data } = await api.post('/attendance/manual', body);
      notify.success(multi ? `Attendance saved for ${data.count} day(s)${data.skippedWeeklyOff ? ` · ${data.skippedWeeklyOff} weekly off skipped` : ''}` : 'Attendance saved');
      onSaved();
      onClose();
    } catch (err) {
      notify.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  const timed = form.status !== 'ABSENT';
  return (
    <Modal title="Mark attendance" onClose={onClose}>
      <form className="modal-fields" onSubmit={save}>
        <label>Employee
          <select required value={form.employee} onChange={(e) => setForm({ ...form, employee: e.target.value })}>
            <option value="">Choose employee</option>
            {people.map((p) => <option key={p._id} value={p._id}>{p.name}{p.employeeId ? ` (${p.employeeId})` : ''}</option>)}
          </select>
        </label>
        <label className="check-row" style={{ gridColumn: '1 / -1', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} /> Mark several days at once (date range)
        </label>
        {multi ? (
          <>
            <Field label="From date" type="date" required max={todayStr()} value={form.from} onChange={(v) => setForm({ ...form, from: v })} />
            <Field label="To date" type="date" required max={todayStr()} value={form.to} onChange={(v) => setForm({ ...form, to: v })} />
          </>
        ) : (
          <Field label="Date" type="date" required max={todayStr()} value={form.date} onChange={(v) => setForm({ ...form, date: v })} />
        )}
        <SelectField label="Status" value={form.status} onChange={(v) => setForm({ ...form, status: v })} options={MANUAL_STATUS} />
        {timed && <Field label="Check-in time (optional)" type="time" value={form.checkIn} onChange={(v) => setForm({ ...form, checkIn: v })} />}
        {timed && <Field label="Check-out time (optional)" type="time" value={form.checkOut} onChange={(v) => setForm({ ...form, checkOut: v })} />}
        <p className="muted" style={{ gridColumn: '1 / -1' }}>If this person already has attendance on a chosen day, it will be replaced. In a date range, weekly offs are skipped (up to 62 days).</p>
        <div className="modal-actions" style={{ gridColumn: '1 / -1' }}>
          <button type="button" className="secondary" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy}>{busy ? 'Saving...' : 'Save attendance'}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function Attendance({ role }) {
  const { notify, ask, confirm } = useFeedback();
  const isTeam = TEAM_ROLES.includes(role);
  const [{ month, year }, setPeriod] = useState(currentMonthYear);
  const setMonth = (m) => setPeriod((p) => ({ ...p, month: m }));
  const setYear = (y) => setPeriod((p) => ({ ...p, year: y }));

  const [mine, setMine] = useState([]);
  const [calendar, setCalendar] = useState({ records: [], offDays: [] });
  const [team, setTeam] = useState([]);
  const [teamDate, setTeamDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [camera, setCamera] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const loadMine = () => {
    api.get('/attendance/mine').then((res) => setMine(res.data)).catch(() => {});
    api.get('/attendance/calendar', { params: { month, year } }).then((res) => setCalendar(res.data)).catch(() => {});
  };
  const loadTeam = () => {
    if (!isTeam) return;
    api.get('/attendance', { params: teamDate ? { date: teamDate } : { month, year } }).then((res) => setTeam(res.data)).catch((e) => notify.error(errMsg(e)));
  };
  useEffect(loadMine, [month, year]);
  useEffect(loadTeam, [month, year, teamDate, role]);

  const today = mine.find((r) => r.date === todayStr());

  const takeSelfie = () => new Promise((resolve, reject) => setCamera({ resolve, reject }));
  const closeCamera = () => setCamera(null);

  function getPosition() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('Location is not available in this browser.'));
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy || 0) }),
        (e) => reject(new Error(
          e?.code === 1 ? 'Location permission was denied. Allow location access in your browser and try again.'
            : e?.code === 3 ? 'Getting your location took too long. Move near a window or turn on GPS and try again.'
              : 'Could not get your location. Turn on GPS / location services and try again.',
        )),
        { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
      );
    });
  }

  async function punch(kind) {
    setBusy(true);
    try {
      const position = await getPosition();
      const selfie = await takeSelfie();
      closeCamera();
      await api.post(`/attendance/${kind}`, { ...position, selfie });
      notify.success(kind === 'check-in' ? 'Checked in successfully' : 'Checked out successfully');
      loadMine();
      loadTeam();
    } catch (err) {
      closeCamera();
      if (err?.message === 'cancelled') return;
      notify.error(err?.response ? errMsg(err) : err?.message || 'Could not complete the request');
    } finally {
      setBusy(false);
    }
  }

  async function removeRecord(a) {
    if (!(await confirm(`Delete the attendance of ${a.employee?.name || 'this employee'} on ${a.date}? This cannot be undone.`, { confirmLabel: 'Delete', danger: true }))) return;
    try {
      await api.delete(`/attendance/${a._id}`);
      notify.success('Attendance record deleted');
      loadTeam();
      loadMine();
    } catch (err) {
      notify.error(errMsg(err));
    }
  }

  async function review(id, status) {
    try {
      await api.patch(`/attendance/${id}/review`, { status });
      loadTeam();
    } catch (err) {
      notify.error(errMsg(err));
    }
  }

  async function reviewCorrection(id, status) {
    try {
      await api.patch(`/attendance/${id}/correction-review`, { status });
      notify.success(`Correction ${status.toLowerCase()}`);
      loadTeam();
      loadMine();
    } catch (err) {
      notify.error(errMsg(err));
    }
  }

  async function requestCorrection(date) {
    const answer = await ask({
      title: 'Request attendance correction',
      description: 'Tell us what happened. Add the correct times if you know them (India time).',
      fields: [
        { name: 'date', label: 'Date', type: 'date', required: true, defaultValue: date || todayStr(), max: todayStr() },
        { name: 'note', label: 'Reason', type: 'textarea', required: true, placeholder: 'e.g. Phone camera was not working' },
        { name: 'checkIn', label: 'Correct check-in time (optional)', type: 'time' },
        { name: 'checkOut', label: 'Correct check-out time (optional)', type: 'time' },
      ],
      submitLabel: 'Submit request',
    });
    if (!answer) return;
    const iso = (t) => (t ? new Date(`${answer.date}T${t}:00+05:30`).toISOString() : undefined);
    try {
      await api.post('/attendance/corrections', { date: answer.date, note: answer.note, checkIn: iso(answer.checkIn), checkOut: iso(answer.checkOut) });
      notify.success('Correction request sent for approval');
      loadMine();
    } catch (err) {
      notify.error(errMsg(err));
    }
  }

  async function markAbsent() {
    try {
      const { data } = await api.post('/attendance/auto-mark-absent', {});
      notify.success(data.message);
      loadTeam();
    } catch (err) {
      notify.error(errMsg(err));
    }
  }

  async function download(path, filename) {
    try {
      saveBlob(await fetchBlob(path, { month, year }), filename);
    } catch (err) {
      notify.error(errMsg(err, 'Export failed'));
    }
  }

  // ---- calendar helpers
  const daysInMonth = new Date(year, month, 0).getDate();
  const firstWeekday = new Date(year, month - 1, 1).getDay();
  const byDate = new Map(calendar.records.map((r) => [r.date, r]));
  const offDays = new Set(calendar.offDays);
  const leaveDays = new Set(calendar.leaveDays || []);

  return (
    <>
      <Heading
        title="Attendance"
        sub="Office GPS, live selfie and monthly tracking."
        action={(
          <div className="action-row">
            <button className="primary" disabled={busy || !!today?.checkIn} onClick={() => punch('check-in')}><Camera size={17} /> Check in</button>
            <button className="secondary" disabled={busy || !today?.checkIn || !!today?.checkOut} onClick={() => punch('check-out')}>Check out</button>
            <button className="secondary" onClick={() => requestCorrection()}>Request correction</button>
          </div>
        )}
      />
      <div className="notice"><ShieldCheck size={18} /> Attendance works only inside the office circle. Camera and precise location are required. Check-in and check-out each capture a new selfie inside the office area.</div>

      {isTeam && (
        <div className="card filter-row">
          <MonthYearFilter month={month} year={year} setMonth={setMonth} setYear={setYear} MONTHS={MONTHS} />
        </div>
      )}

      <div className="card table-card">
        <div className="table-title"><h3>My calendar - {MONTHS[month - 1]} {year}</h3><span className="muted">Tap a day to see the photos and times</span></div>
        <div className="attendance-calendar">
          {WEEKDAYS.map((w) => <div className="calendar-weekday" key={w}>{w}</div>)}
          {Array.from({ length: firstWeekday }, (_, i) => <div className="calendar-empty" key={`e${i}`} />)}
          {Array.from({ length: daysInMonth }, (_, i) => {
            const d = i + 1;
            const key = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
            const record = byDate.get(key);
            const today = todayStr();
            let cls = '';
            let label = '';
            if (record) {
              const st = record.status === 'PENDING' ? 'PRESENT' : record.status;
              cls = st.toLowerCase();
              label = st === 'HALF_DAY' ? 'Half day' : st === 'ABSENT' ? 'Absent' : 'Present';
            } else if (offDays.has(key)) {
              cls = 'off';
              label = 'Week off';
            } else if (leaveDays.has(key)) {
              cls = 'leave';
              label = 'Leave';
            } else if (key < today) {
              cls = 'absent';
              label = 'Absent';
            }
            return (
              <div className={`calendar-day ${cls}${record ? ' clickable' : ''}`} key={key} title={label} onClick={record ? () => setViewing(record) : undefined}>
                <b>{d}</b>
                <small>{label}</small>
              </div>
            );
          })}
        </div>
      </div>

      {isTeam && (
        <div className="card table-card">
          <div className="table-title">
            <h3>{role === 'MANAGER' ? 'Team attendance' : 'Company attendance'}</h3>
            <div className="toolbar">
              <label className="inline-field">Single day<input type="date" value={teamDate} onChange={(e) => setTeamDate(e.target.value)} /></label>
              {teamDate && <button className="tiny-btn" onClick={() => setTeamDate('')}>Show month</button>}
              <button className="secondary" onClick={() => download('/attendance/export.xlsx', `attendance-${year}-${month}.xlsx`)}><Download size={15} /> Excel</button>
              <button className="secondary" onClick={() => download('/attendance/export.pdf', `attendance-${year}-${month}.pdf`)}><Download size={15} /> PDF</button>
              <button className="primary" onClick={() => setManualOpen(true)}><UserCheck size={15} /> Mark attendance</button>
              {['SUPER_ADMIN', 'HR_ADMIN'].includes(role) && <button className="secondary" onClick={markAbsent}>Mark absentees</button>}
              {role === 'SUPER_ADMIN' && <button className="secondary danger-btn" onClick={() => setDeleteOpen(true)}><Trash2 size={15} /> Delete history</button>}
            </div>
          </div>
          <div className="table-scroll">
            <table>
              <thead><tr><th>Employee</th><th>Date</th><th>Check in</th><th>Check out</th><th>Photos</th><th>Duration</th><th>Late</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                {team.map((a) => (
                  <tr key={a._id}>
                    <td><b>{a.employee?.name}</b><small>{a.employee?.department}</small></td>
                    <td>{a.date}</td>
                    <td>{fmtTime(a.checkIn)}</td>
                    <td>{fmtTime(a.checkOut)}</td>
                    <td className="selfie-cell"><SelfieThumb record={a} kind="checkin" onOpen={setViewing} /><SelfieThumb record={a} kind="checkout" onOpen={setViewing} /></td>
                    <td>{hoursMinutes(a.workMinutes)}</td>
                    <td>{a.lateMinutes || 0} min</td>
                    <td><Badge value={a.status} /></td>
                    <td>
                      <button className="tiny-btn" onClick={() => review(a._id, 'PRESENT')}>Present</button>{' '}
                      <button className="tiny-btn" onClick={() => review(a._id, 'HALF_DAY')}>Half</button>{' '}
                      <button className="tiny-btn" onClick={() => review(a._id, 'ABSENT')}>Absent</button>{' '}
                      {role === 'SUPER_ADMIN' && <button className="tiny-btn" title="Delete this record" onClick={() => removeRecord(a)}><Trash2 size={12} /></button>}{' '}
                      {a.correctionRequest?.status === 'PENDING' && (
                        <div className="correction-box">
                          <small>Correction: {a.correctionRequest.note}</small>
                          <button className="tiny-btn" onClick={() => reviewCorrection(a._id, 'APPROVED')}>Approve</button>{' '}
                          <button className="tiny-btn" onClick={() => reviewCorrection(a._id, 'REJECTED')}>Reject</button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!team.length && <Empty text="No attendance records for this period." />}
          </div>
        </div>
      )}

      {camera && <CameraModal onCapture={(img) => camera.resolve(img)} onCancel={() => camera.reject(new Error('cancelled'))} />}
      {manualOpen && <ManualAttendanceModal onClose={() => setManualOpen(false)} onSaved={() => { loadTeam(); loadMine(); }} />}
      {deleteOpen && <DeleteHistoryModal onClose={() => setDeleteOpen(false)} onDone={() => { loadTeam(); loadMine(); }} />}
      {viewing && <SelfieViewer record={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}
