import React, { useCallback, useEffect, useState } from 'react';
import api, { errMsg } from '../api';
import { Heading, Empty } from '../components/ui';
import { useFeedback } from '../components/Feedback';
import { money, todayStr } from '../lib/format';
import PhotoPicker from '../components/PhotoPicker.jsx';

function Row({ person, month, onChanged }) {
    const { notify } = useFeedback();
    const [target, setTarget] = useState(String(person.target || ''));
    const [achieved, setAchieved] = useState(String(person.achieved || ''));
    const [teamTarget, setTeamTarget] = useState(String(person.teamTarget || ''));
    const isTL = person.role === 'MANAGER';
    const [busy, setBusy] = useState(false);
    const [photo, setPhoto] = useState(person.photo || '');
    const dirty = Number(target || 0) !== person.target || Number(achieved || 0) !== person.achieved || (isTL && Number(teamTarget || 0) !== (person.teamTarget || 0));

    async function save() {
        setBusy(true);
        try {
            await api.put(`/targets/person/${person._id}`, { month, target: Number(target || 0), achieved: Number(achieved || 0), ...(isTL ? { teamTarget: Number(teamTarget || 0) } : {}) });
            notify.success(`${person.name} saved`);
            onChanged();
        } catch (err) {
            notify.error(errMsg(err));
        } finally {
            setBusy(false);
        }
    }

    return (
        <tr>
            <td>
                <PhotoPicker compact size={40} name={person.name} photo={photo}
                    onSave={async (p) => { await api.put(`/targets/photo/${person._id}`, { photo: p }); setPhoto(p); }}
                    onRemove={async () => { await api.delete(`/targets/photo/${person._id}`); setPhoto(''); }} />
            </td>
            <td>{person.rank ? <b>#{person.rank}</b> : '—'}</td>
            <td>
                <b>{person.name}</b><small>{isTL ? 'TL / Manager' : person.designation || 'Employee'}</small>
                {isTL && (
                    <div className="tg-teambox">
                        <label>Team target (₹)<input className="tg-input" type="number" min="0" inputMode="numeric" placeholder="e.g. 3000000" value={teamTarget} onChange={(e) => setTeamTarget(e.target.value)} /></label>
                        {person.team && <small>Team of {person.team.members}: {money(person.team.achieved)} of {money(person.team.target)} ({person.team.percent}%)</small>}
                    </div>
                )}
            </td>
            <td><input className="tg-input" type="number" min="0" inputMode="numeric" placeholder="0" value={target} onChange={(e) => setTarget(e.target.value)} /></td>
            <td><input className="tg-input" type="number" min="0" inputMode="numeric" placeholder="0" value={achieved} onChange={(e) => setAchieved(e.target.value)} /></td>
            <td>{Number(target) > 0 ? `${Math.round((Number(achieved || 0) / Number(target)) * 100)}%` : '—'}</td>
            <td><button className="primary" disabled={busy || !dirty} onClick={save}>{busy ? '...' : 'Save'}</button></td>
        </tr>
    );
}

export default function Targets() {
    const { notify } = useFeedback();
    const [month, setMonth] = useState(todayStr().slice(0, 7));
    const [data, setData] = useState(null);
    const [company, setCompany] = useState('');
    const [error, setError] = useState('');

    const load = useCallback(async () => {
        try {
            const { data: d } = await api.get('/targets/manage', { params: { month } });
            setData(d);
            setCompany(String(d.company?.target || ''));
            setError('');
        } catch (err) {
            setError(errMsg(err));
        }
    }, [month]);
    useEffect(() => { setData(null); load(); }, [load]);

    async function saveCompany() {
        try {
            await api.put('/targets/company', { month, target: Number(company || 0) });
            notify.success('Company target saved');
            load();
        } catch (err) {
            notify.error(errMsg(err));
        }
    }

    const ranked = data ? [...data.people].sort((a, b) => b.achieved - a.achieved || a.name.localeCompare(b.name)).map((p, i) => ({ ...p, rank: p.achieved > 0 ? i + 1 : 0 })) : [];
    const total = data ? data.people.reduce((s, p) => s + p.achieved, 0) : 0;

    return (
        <>
            <Heading title="Targets" sub="Set targets and enter what each person has achieved. Only you (CEO / HR) see everyone's numbers here; employees see just the top 3 photos on the dashboard. CEO, Co-Founder and HR are not part of the ranking." />
            <div className="card form-grid tg-month">
                <label>Month<input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label>
                {data?.company && <>
                    <label>Company target (₹)<input type="number" min="0" inputMode="numeric" placeholder="e.g. 5000000" value={company} onChange={(e) => setCompany(e.target.value)} /></label>
                    <button className="primary" onClick={saveCompany}>Save company target</button>
                    <small className="muted" style={{ gridColumn: '1 / -1' }}>Company achieved so far (sum of everyone below): <b>{money(total)}</b></small>
                </>}
            </div>
            {error && <div className="error">{error}</div>}
            <div className="card table-card">
                <div className="table-scroll">
                    <table>
                        <thead><tr><th>Photo</th><th>Rank</th><th>Person</th><th>Target (₹)</th><th>Achieved (₹)</th><th>%</th><th /></tr></thead>
                        <tbody>
                            {ranked.map((p) => <Row key={`${month}-${p._id}`} person={p} month={month} onChanged={load} />)}
                            {data && data.people.length === 0 && <tr><td colSpan="7"><Empty text="No employees yet" /></td></tr>}
                        </tbody>
                    </table>
                </div>
            </div>
        </>
    );
}