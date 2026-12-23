import React, { useEffect, useState } from 'react';
import { MapPin } from 'lucide-react';
import api, { errMsg } from '../api';
import { Heading, Field } from '../components/ui';
import { useFeedback } from '../components/Feedback';
import { WEEKDAYS } from '../lib/format';

const NUMBER_KEYS = [
  'lat', 'lng', 'radius', 'lateGraceMinutes', 'halfDayHours', 'autoAbsentAfterMinutes',
];

function Section({ title, hint, children }) {
  return (
    <div className="card panel settings-section">
      <h3>{title}</h3>
      {hint && <p className="muted">{hint}</p>}
      <div className="form-grid flat">{children}</div>
    </div>
  );
}

export default function SettingsPage() {
  const { notify } = useFeedback();
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (key) => (value) => setS((v) => ({ ...v, [key]: value }));
  const setQuota = (key) => (value) => setS((v) => ({ ...v, leaveQuota: { ...v.leaveQuota, [key]: value } }));

  useEffect(() => {
    api.get('/settings').then((res) => setS(res.data)).catch((e) => notify.error(errMsg(e)));
  }, []);

  if (!s) return <Heading title="Settings" sub="Loading..." />;

  const toggleList = (key, value) => setS((v) => {
    const list = new Set(v[key] || []);
    if (list.has(value)) list.delete(value);
    else list.add(value);
    return { ...v, [key]: [...list].sort() };
  });

  function useMyLocation() {
    if (!navigator.geolocation) return notify.error('Location is not available in this browser.');
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setS((v) => ({ ...v, lat: Number(p.coords.latitude.toFixed(6)), lng: Number(p.coords.longitude.toFixed(6)) }));
        notify.success('Location filled in. Stand inside the office when you do this, then press Save.');
      },
      () => notify.error('Could not read your location. Allow location access and try again.'),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  }

  async function save(e) {
    e.preventDefault();
    const body = { ...s };
    for (const key of NUMBER_KEYS) body[key] = Number(body[key]);
    body.leaveQuota = Object.fromEntries(Object.entries(s.leaveQuota || {}).map(([k, v]) => [k, Number(v)]));
    delete body.autoAbsentLastRun;
    setBusy(true);
    try {
      const { data } = await api.put('/settings', body);
      setS(data.settings);
      window.dispatchEvent(new Event('pf-branding-changed'));
      notify.success('Settings saved');
    } catch (err) {
      notify.error(errMsg(err, 'Save failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Heading title="Settings" sub="Company branding, office location, working week, leave and payroll policy." />
      <form onSubmit={save}>
        <Section title="Company & branding" hint="Shown on the login page, sidebar, payslips.">
          <Field label="Company name" value={s.companyName} onChange={set('companyName')} required />
          <Field label="Tagline" value={s.tagline} onChange={set('tagline')} />
          <Field label="Address (printed on payslips)" value={s.companyAddress} onChange={set('companyAddress')} />
          <label>Brand colour<input type="color" value={s.brandColor} onChange={(e) => set('brandColor')(e.target.value)} /></label>
        </Section>

        <Section title="Office location" hint="Attendance only works inside this circle. Open this page while standing in your office and press the button.">
          <Field label="Office name" value={s.officeName} onChange={set('officeName')} />
          <Field label="Latitude" type="number" step="any" value={s.lat} onChange={set('lat')} />
          <Field label="Longitude" type="number" step="any" value={s.lng} onChange={set('lng')} />
          <Field label="Allowed radius (metres, 25-2000)" type="number" value={s.radius} onChange={set('radius')} />
          <button type="button" className="secondary" onClick={useMyLocation}><MapPin size={15} /> Use my current location</button>
        </Section>

        <Section title="Working week" hint="Weekly offs are not working days for attendance, leave and payroll.">
          <Field label="Shift starts" type="time" value={s.shiftStart} onChange={set('shiftStart')} />
          <Field label="Shift ends" type="time" value={s.shiftEnd} onChange={set('shiftEnd')} />
          <div className="checks-group">
            <span>Weekly off days</span>
            <div className="checks">
              {WEEKDAYS.map((day, i) => (
                <label key={day} className="check"><input type="checkbox" checked={(s.weeklyOff || []).includes(i)} onChange={() => toggleList('weeklyOff', i)} /> {day}</label>
              ))}
            </div>
          </div>
          <div className="checks-group">
            <span>Saturdays off (only if Saturday is not already a weekly off)</span>
            <div className="checks">
              {[1, 2, 3, 4, 5].map((n) => (
                <label key={n} className="check"><input type="checkbox" checked={(s.offSaturdays || []).includes(n)} onChange={() => toggleList('offSaturdays', n)} /> {n}{['st', 'nd', 'rd', 'th', 'th'][n - 1]}</label>
              ))}
            </div>
          </div>
        </Section>

        <Section title="Attendance policy">
          <Field label="Late grace (minutes)" type="number" value={s.lateGraceMinutes} onChange={set('lateGraceMinutes')} />
          <Field label="Half-day if worked less than (hours)" type="number" step="any" value={s.halfDayHours} onChange={set('halfDayHours')} />
          <Field label="Mark absentees this many minutes after shift end" type="number" value={s.autoAbsentAfterMinutes} onChange={set('autoAbsentAfterMinutes')} />
        </Section>

        <Section title="Yearly leave quota (days per person)" hint="Individual quotas can be overridden per employee later.">
          <Field label="Casual leave" type="number" value={s.leaveQuota?.CASUAL} onChange={setQuota('CASUAL')} />
          <Field label="Sick leave" type="number" value={s.leaveQuota?.SICK} onChange={setQuota('SICK')} />
          <Field label="Earned leave" type="number" value={s.leaveQuota?.EARNED} onChange={setQuota('EARNED')} />
        </Section>

        <button className="primary" disabled={busy}>{busy ? 'Saving...' : 'Save settings'}</button>
      </form>
    </>
  );
}
