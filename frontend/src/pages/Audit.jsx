import React, { useEffect, useState } from 'react';
import api, { errMsg } from '../api';
import { Heading, Empty, SelectField } from '../components/ui';
import { useFeedback } from '../components/Feedback';
import { fmtDateTime } from '../lib/format';

const ENTITIES = ['User', 'Attendance', 'Payroll', 'Leave', 'Lead', 'Settings'];

export default function Audit() {
  const { notify } = useFeedback();
  const [rows, setRows] = useState([]);
  const [entity, setEntity] = useState('');

  useEffect(() => {
    api.get('/crm/audit', { params: { entity: entity || undefined } }).then((res) => setRows(res.data)).catch((e) => notify.error(errMsg(e)));
  }, [entity]);

  return (
    <>
      <Heading title="Audit log" sub="Who did what, and when." />
      <div className="card filter-row">
        <SelectField label="Filter by record type" value={entity} onChange={setEntity} placeholder="All" options={ENTITIES.map((e) => ({ value: e, label: e }))} />
      </div>
      <div className="card table-card">
        <div className="table-scroll">
          <table>
            <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th>Details</th></tr></thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x._id}>
                  <td>{fmtDateTime(x.createdAt)}</td>
                  <td>{x.actor?.name || 'System'}</td>
                  <td>{x.action}</td>
                  <td>{x.entity}</td>
                  <td><small>{JSON.stringify(x.details || {})}</small></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <Empty text="Nothing logged yet." />}
        </div>
      </div>
    </>
  );
}
