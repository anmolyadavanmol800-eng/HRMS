import React, { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { Trophy, Target as TargetIcon } from 'lucide-react';
import api from '../api';
import { money, MONTHS } from '../lib/format';
import Avatar from './Avatar.jsx';

const medal = (rank) => (rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `#${rank}`);
const Bar = ({ percent }) => (
    <div className="tg-bar"><span style={{ width: `${Math.min(100, percent)}%` }} className={percent >= 100 ? 'done' : ''} /></div>
);

/** Company target, my own target and the ranking - shown on every role's dashboard. */
export default function TargetBoard() {
    const [data, setData] = useState(null);
    useEffect(() => { api.get('/targets/overview').then((r) => setData(r.data)).catch(() => setData(false)); }, []);
    if (data === null || data === false) return null; // never blocks the dashboard

    const [year, mm] = data.month.split('-').map(Number);
    const label = `${MONTHS[mm - 1]} ${year}`;
    const { company, me, board } = data;

    return (
        <section className="tg-wrap">
            <div className="tg-head">
                <h3><Trophy size={17} /> Targets · {label}</h3>
                {data.canManage && <NavLink to="/targets" className="tiny-btn">Set targets</NavLink>}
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
                    <div className="card tg-card tg-mine">
                        <small className="tg-label">My target</small>
                        {me ? (
                            <>
                                <div className="tg-big">{money(me.achieved)} <span>of {money(me.target)}</span></div>
                                <Bar percent={me.percent} />
                                <div className="tg-foot"><b>{me.percent}%</b> achieved · Rank <b>{medal(me.rank)}</b> of {board.length}</div>
                            </>
                        ) : <p className="muted tg-empty">No target has been set for you this month.</p>}
                    </div>
                </div>
                <div className="card tg-card tg-board">
                    <small className="tg-label"><TargetIcon size={12} /> Leaderboard</small>
                    {board.length === 0 && <p className="muted tg-empty">Targets for this month have not been added yet.</p>}
                    <ol className="tg-list">
                        {board.map((r) => (
                            <li key={r.employee._id} className={`tg-row ${me && r.employee._id === me.employee._id ? 'me' : ''}`}>
                                <span className="tg-rank">{medal(r.rank)}</span>
                                <Avatar name={r.employee.name} photo={r.employee.photo} size={38} />
                                <div className="tg-info">
                                    <div className="tg-name"><b>{r.employee.name}</b><span>{money(r.achieved)}<em> / {money(r.target)}</em></span></div>
                                    <Bar percent={r.percent} />
                                </div>
                                <b className="tg-pct">{r.percent}%</b>
                            </li>
                        ))}
                    </ol>
                </div>
            </div>
        </section>
    );
}