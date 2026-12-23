import React, { useEffect, useState } from 'react';
import api, { errMsg } from '../api';
import { MONTHS, money } from '../lib/format';

/**
 * Live salary for the current month: counts real attendance so far (present days, half-days, paid leave),
 * and shows what the full month will be if the person is present on the remaining working days.
 * `employeeId` omitted = the signed-in person. Re-fetches when `refreshKey` changes.
 */
export default function SalaryPreview({ employeeId, refreshKey = 0, title = 'My salary this month' }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setError('');
    api.get('/payroll/preview', { params: { employee: employeeId || undefined } })
      .then((r) => alive && setData(r.data))
      .catch((e) => alive && setError(errMsg(e, 'Could not calculate salary')));
    return () => { alive = false; };
  }, [employeeId, refreshKey]);

  if (error) return <div className="notice">{error}</div>;
  if (!data) return <div className="card panel muted">Calculating salary...</div>;
  if (data.salaryNotSet) return <div className="card panel muted">Salary has not been set yet. Ask your manager or HR.</div>;

  const s = data.sofar;
  const rows = [
    ['Present days', s.presentDays],
    ['Half days', s.halfDays],
    ['Paid leave (no deduction)', s.paidLeaveDays],
    ['Unpaid leave', s.unpaidLeaveDays],
    ['Absent days', s.absentDays],
    ['Late marks', s.lateOccurrences],
  ];
  return (
    <div className="card panel salary-preview">
      <div className="panel-head">
        <div>
          <h3>{title}</h3>
          <p className="muted">{MONTHS[data.month - 1]} {data.year} · counted up to yesterday ({s.elapsedWorkingDays} of {s.workingDays} working days) · monthly salary {money(data.monthlySalary)}</p>
        </div>
      </div>
      <div className="salary-grid">
        <div className="salary-big">
          <small>Earned so far</small>
          <b>{money(s.netSalary)}</b>
          <small>Based on attendance</small>
        </div>
        <div className="salary-big alt">
          <small>Expected for the full month</small>
          <b>{money(data.projected.netSalary)}</b>
          <small>{data.remainingWorkingDays} working day(s) left - if present on all</small>
        </div>
      </div>
      <div className="salary-days">
        {rows.map(([label, value]) => <div key={label}><b>{value}</b><small>{label}</small></div>)}
      </div>
      {s.missedCheckouts > 0 && <p className="muted">{s.missedCheckouts} day(s) had no check-out; they are paid as present. Please remember to check out.</p>}
      <p className="muted">Estimate only. Final salary is confirmed when payroll is approved (attendance corrections can change it).</p>
    </div>
  );
}
