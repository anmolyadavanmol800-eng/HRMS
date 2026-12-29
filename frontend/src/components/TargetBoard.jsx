import React, { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { Trophy } from 'lucide-react';
import api from '../api';
import { money, MONTHS } from '../lib/format';
import Avatar from './Avatar.jsx';

const Bar = ({ percent }) => (
    <div className="tg-bar"><span style={{ width: `${Math.min(100, percent)}%` }} className={percent >= 100 ? 'done' : ''} /></div>
);

/** Top 3 only: the topper's photo is big. Other people's numbers are never shown here. */
function Podium({ podium }) {
    if (!podium.length) return null;
    const first = podium.find((p) => p.rank === 1);
    const rest = podium.filter((p) => p.rank !== 1);
    const one = (p, size) => (
        <div key={p.rank} className={`tg-pod rank${p.rank} ${p.isMe ? 'me' : ''}`}>
            {p.rank === 1 && <span className="tg-crown">👑</span>}
            <div className="tg-ring"><Avatar name={p.name || p.initial} photo={p.photo} size={size} /></div>
            <span className="tg-medal">{p.rank === 1 ? '🥇' : p.rank === 2 ? '🥈' : '🥉'}</span>
            {p.name && <small className="tg-podname">{p.name}</small>}
        </div>
    );
    return (
        <div className="card tg-card tg-podium">
            <small className="tg-label">Top performers this month</small>
            <div className="tg-pods">
                {rest[0] && one(rest[0], 76)}
                {first && one(first, 132)}
                {rest[1] && one(rest[1], 76)}
            </div>
            {first && <p className="tg-topper">🏆 Topper of the month{first.isMe ? ' - that is you!' : ''}</p>}
        </div>
    );
}

/** Company target, own target (+ team for a TL) and the top 3 - shown on every role's dashboard. */
export default function TargetBoard() {
    const [data, setData] = useState(null);
    useEffect(() => { api.get('/targets/overview').then((r) => setData(r.data)).catch(() => setData(false)); }, []);
    if (data === null || data === false) return null; // never blocks the dashboard

    const [year, mm] = data.month.split('-').map(Number);
    const { company, me, team, podium } = data;

    return (
        <section className="tg-wrap">
            <div className="tg-head">
                <h3><Trophy size={17} /> Targets · {MONTHS[mm - 1]} {year}</h3>
                {data.canManage && <NavLink to="/targets" className="tiny-btn">Full ranking &amp; set targets</NavLink>}
            </div>
            <div className="tg-grid">
                <div className="tg-left">
                    <div className="card tg-card tg-company">
                        <small className="tg-label">Company target</small>
                        {company.target > 0 ? (
                            <>
                                <div className="tg-big">{money(company.achieved)} <span>of {money(company.target)}</span></div>
                                <Bar percent={company.percent} />
                                <div className="tg-foot"><b>{company.percent}%</b> achieved · {money(Math.max(0, company.target - company.achieved))} to go</div>
                            </>
                        ) : <p className="muted tg-empty">Company target for this month is not set yet.</p>}
                    </div>
                    {team && (
                        <div className="card tg-card tg-team">
                            <small className="tg-label">My team target</small>
                            {team.total.target > 0 ? (
                                <>
                                    <div className="tg-big">{money(team.total.achieved)} <span>of {money(team.total.target)}</span></div>
                                    <Bar percent={team.total.percent} />
                                    <div className="tg-foot"><b>{team.total.percent}%</b> achieved by you and your team · {money(Math.max(0, team.total.target - team.total.achieved))} to go</div>
                                </>
                            ) : <p className="muted tg-empty">Your team target is not set yet.</p>}
                            <ul className="tg-members">
                                <li><Avatar name="Me" size={28} /><span>You (personal)</span><b>{money(team.personal.achieved)}<em> / {money(team.personal.target)}</em></b></li>
                                {team.members.map((m) => (
                                    <li key={m._id}><Avatar name={m.name} photo={m.photo} size={28} /><span>{m.name}</span><b>{money(m.achieved)}<em> / {money(m.target)}</em></b></li>
                                ))}
                            </ul>
                        </div>
                    )}
                    <div className="card tg-card tg-mine">
                        <small className="tg-label">{team ? 'My personal target' : 'My target'}</small>
                        {me ? (
                            <>
                                <div className="tg-big">{money(me.achieved)} <span>of {money(me.target)}</span></div>
                                <Bar percent={me.percent} />
                                <div className="tg-foot"><b>{me.percent}%</b> achieved · Rank <b>{me.rank}</b> of {me.of}</div>
                            </>
                        ) : <p className="muted tg-empty">{team ? 'No personal target has been set for you this month.' : 'No target has been set for you this month.'}</p>}
                    </div>
                </div>
                <div className="tg-right">
                    {podium.length ? <Podium podium={podium} /> : <div className="card tg-card"><small className="tg-label">Top performers this month</small><p className="muted tg-empty">Top 3 will appear here once numbers are added.</p></div>}
                </div>
            </div>
        </section>
    );
}