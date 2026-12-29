import React, { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { Clock, CheckCircle2, CalendarDays, Briefcase } from 'lucide-react';
import api from '../api';
import NewYearLights from '../components/NewYearLights';
import TargetBoard from '../components/TargetBoard';
import { Heading, Stat, Badge } from '../components/ui';
import { fmtTime } from '../lib/format';

const greeting = () => {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(new Date()));
  return hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
};
function TodayCard({ me, shift }) {
  const today = me?.today;
  return (
    <div className="card panel">
      <div className="panel-head">
        <div><h3>My day</h3><p className="muted">Shift {shift?.start} - {shift?.end}</p></div>
        <Clock size={20} />
      </div>
      {today?.checkIn ? (
        <>
          <div className="info-line"><span>Checked in</span><b>{fmtTime(today.checkIn)}</b></div>
          <div className="info-line"><span>Checked out</span><b>{today.checkOut ? fmtTime(today.checkOut) : 'Not yet'}</b></div>
          <div className="info-line"><span>Status</span><Badge value={today.status} /></div>
          {today.lateMinutes > 0 && <div className="info-line"><span>Late by</span><b>{today.lateMinutes} min</b></div>}
        </>
      ) : (
        <p className="muted">You have not checked in today.</p>
      )}
      <div className="info-line"><span>This month</span><b>{me?.presentDaysThisMonth || 0} present · {me?.halfDaysThisMonth || 0} half · {me?.lateDaysThisMonth || 0} late</b></div>
      <NavLink to="/attendance" className="primary full" style={{ textDecoration: 'none', marginBottom: 0 }}>Go to attendance</NavLink>
    </div>
  );
}

export default function Dashboard({ user, role }) {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api.get('/dashboard').then((res) => setData(res.data)).catch(() => setFailed(true));
  }, []);

  const isStaff = role !== 'EMPLOYEE';
  const team = data?.team;
  const approvals = data?.approvals;
  const waiting = approvals ? approvals.leaves + approvals.corrections + (role === 'SUPER_ADMIN' ? approvals.payroll : 0) : 0;

  return (
    <div className="dashboard-wm">
      <NewYearLights />
      {failed && <div className="error">Could not load the dashboard. Check that the backend is running.</div>}

      {/* Top 3 photos come first, then today's numbers, then the target cards */}
      <TargetBoard role={role}>
        <Heading title={`Good ${greeting()}, ${user?.name?.split(' ')[0] || 'there'}`} sub="Here is what is happening in your workspace today." />

        {isStaff && team && (
          <div className="stats-grid">
            <Stat title="Present today" value={team.checkedInToday} sub="Checked in today" Icon={CheckCircle2} tone="green" to="/attendance" />
            <Stat title="Late today" value={team.lateToday} sub="After grace period" Icon={Clock} tone="orange" to="/attendance" />
            <Stat title="On leave" value={team.onLeaveToday} sub="Approved leave today" Icon={CalendarDays} tone="purple" to="/leave" />
            {approvals && <Stat title="Waiting for you" value={waiting} sub="Approvals to review" Icon={Briefcase} tone="blue" to="/leave" />}
          </div>
        )}

        {!isStaff && data && (
          <div className="stats-grid">
            <Stat title="Present this month" value={data.me.presentDaysThisMonth} sub="Full days" Icon={CheckCircle2} tone="green" to="/attendance" />
            <Stat title="Late this month" value={data.me.lateDaysThisMonth} sub="Days" Icon={Clock} tone="orange" to="/attendance" />
          </div>
        )}
      </TargetBoard>

      {isStaff && approvals && (
        <div className="card panel" style={{ marginBottom: 18 }}>
          <div className="panel-head"><div><h3>Waiting for your approval</h3><p className="muted">Click an item to review it</p></div></div>
          <div className="module-grid approvals">
            <NavLink to="/leave" className="module"><b>{approvals.leaves}</b><small>Leave requests</small></NavLink>
            <NavLink to="/attendance" className="module"><b>{approvals.corrections}</b><small>Attendance corrections</small></NavLink>
            {role === 'SUPER_ADMIN' && <NavLink to="/payroll" className="module"><b>{approvals.payroll}</b><small>Payroll reviews</small></NavLink>}
          </div>
        </div>
      )}

      {/* CEO / Co-Founder do not punch attendance, so they have no "My day" card */}
      {role !== 'SUPER_ADMIN' && (
        <div className="content-grid">
          {data && <TodayCard me={data.me} shift={data.shift} />}
        </div>
      )}
    </div>
  );
}