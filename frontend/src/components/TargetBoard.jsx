import React, { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { Trophy } from 'lucide-react';
import api from '../api';
import { money, MONTHS, todayStr } from '../lib/format';
import Avatar from './Avatar.jsx';

const Bar = ({ percent }) => (
    <div className="tg-bar"><span style={{ width: `${Math.min(100, percent)}%` }} className={percent >= 100 ? 'done' : ''} /></div>
);

/** Top 3 only: the topper's photo is big. Other people's numbers are never shown here. */
function Podium({ podium }) {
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
            {podium.length === 0 ? <p className="muted tg-empty">Top 3 will appear here once numbers are added.</p> : (
                <>
                    <div className="tg-pods">
                        {rest[0] && one(rest[0], 92)}
                        {first && one(first, 150)}
                        {rest[1] && one(rest[1], 92)}
                    </div>
                    {first && <p className="tg-topper">🏆 Topper of the month{first.isMe ? ' - that is you!' : ''}</p>}
                </>
            )}
        </div>
    );
}

/** Days left in the shown month (today included) - only for the current month. */
function paceOf(month, remaining) {
    const [y, m] = month.split('-').map(Number);
    const [ty, tm, td] = todayStr().split('-').map(Number);
    if (y !== ty || m !== tm) return null;
    const left = new Date(y, m, 0).getDate() - td + 1;
    return { left, perDay: remaining > 0 ? Math.ceil(remaining / left) : 0 };
}

/**
 * Top 3 photos first, then `children` (greeting and today's numbers), then company / team / own target cards.
 * `role` hides "My target" for CEO / Co-Founder / HR (they have no target).
 */
export default function TargetBoard({ role, children }) {
    const [data, setData] = useState(null);
    useEffect(() => { api.get('/targets/overview').then((r) => setData(r.data)).catch(() => setData(false)); }, []);
    if (data === null || data === false) return <>{children}</>; // never blocks the dashboard

    const [year, mm] = data.month.split('-').map(Number);
    const { company, me, team, podium } = data;
    const hasTarget = !['SUPER_ADMIN', 'HR_ADMIN'].includes(role);
    const remaining = company ? Math.max(0, company.target - company.achieved) : 0;
    const pace = company && company.target > 0 ? paceOf(data.month, remaining) : null;

    return (
        <>
            <Podium podium={podium} />
            {children}
            <section className="tg-wrap">
                <div className="tg-head">
                    <h3><Trophy size={17} /> Targets · {MONTHS[mm - 1]} {year}</h3>
                    {data.canManage && <NavLink to="/targets" className="tiny-btn">Full ranking &amp; set targets</NavLink>}
                </div>
                <div className="tg-cards">
                    {company && <div className="card tg-card tg-company">
                        <small className="tg-label">Company target</small>
                        {company.target > 0 ? (
                            <>
                                <div className="tg-big">{money(company.achieved)} <span>of {money(company.target)}</span></div>
                                <Bar percent={company.percent} />
                                <div className="tg-foot"><b>{company.percent}%</b> achieved · {money(remaining)} to go</div>
                                {pace && remaining > 0 && <div className="tg-pace">⏳ {pace.left} day{pace.left > 1 ? 's' : ''} left · about <b>{money(pace.perDay)}</b> needed per day</div>}
                            </>
                        ) : <p className="muted tg-empty">Company target for this month is not set yet.</p>}
                    </div>}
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
                    {hasTarget && (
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
                    )}
                </div>
            </section>
        </>
    );
}