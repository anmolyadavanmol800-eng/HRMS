import React, { useEffect, useState } from 'react';
import { Download, Eye, Plus, Trash2 } from 'lucide-react';
import api, { errMsg, fetchBlob } from '../api';
import { Heading, Empty, Badge, Modal, MonthYearFilter } from '../components/ui';
import { useFeedback } from '../components/Feedback';
import SalaryPreview from '../components/SalaryPreview';
import { MONTHS, currentMonthYear, fmtDate, money, saveBlob } from '../lib/format';

export default function Payroll({ role }) {
  const { notify, ask, confirm } = useFeedback();
  // Only the CEO / Co-Founder (Super Admin) sees company payroll. Everyone else sees just their own slips.
  const isEmployee = role !== 'SUPER_ADMIN';
  const isAdmin = role === 'SUPER_ADMIN';
  const [{ month, year }, setPeriod] = useState(currentMonthYear);
  const setMonth = (m) => setPeriod((p) => ({ ...p, month: m }));
  const setYear = (y) => setPeriod((p) => ({ ...p, year: y }));
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(null);

  const load = () => {
    const request = isEmployee ? api.get('/payroll/mine') : api.get('/payroll', { params: { month, year } });
    request.then((res) => setRows(res.data)).catch((e) => notify.error(errMsg(e, 'Could not load payroll')));
  };
  useEffect(load, [role, month, year]);

  async function generate() {
    const redo = rows.filter((r) => r.superAdminStatus === 'APPROVED' || r.paymentStatus !== 'UNPAID').length;
    if (redo && !(await confirm(`${redo} payroll(s) of this month are already approved or paid. Generating again recalculates them from attendance and sets them back to "pending approval" (slip hidden, payment reset to unpaid). Continue?`, { confirmLabel: 'Generate again', danger: true }))) return;
    setBusy(true);
    try {
      const { data } = await api.post('/payroll/generate', { month, year });
      notify.success(`${data.count} payroll(s) generated. You can generate again any time.`);
      load();
    } catch (err) {
      notify.error(errMsg(err, 'Payroll generation failed'));
    } finally {
      setBusy(false);
    }
  }

  async function removeOne(row) {
    if (!(await confirm(`Delete the payroll of ${row.employee?.name || 'this employee'} for ${MONTHS[row.month - 1] || row.month} ${row.year}? Its payment history is deleted too. This cannot be undone.`, { confirmLabel: 'Delete', danger: true }))) return;
    try {
      await api.delete(`/payroll/${row._id}`);
      notify.success('Payroll deleted');
      load();
    } catch (err) {
      notify.error(errMsg(err, 'Delete failed'));
    }
  }

  async function removeMonth() {
    if (!(await confirm(`Delete ALL payroll of ${MONTHS[month - 1]} ${year} (${rows.length} slip(s)) with payment history? This cannot be undone.`, { confirmLabel: 'Delete month', danger: true }))) return;
    try {
      const { data } = await api.delete('/payroll', { params: { month, year } });
      notify.success(`${data.count} payroll(s) deleted`);
      load();
    } catch (err) {
      notify.error(errMsg(err, 'Delete failed'));
    }
  }

  async function act(id, endpoint, status) {
    if (status === 'REJECTED' && !(await confirm('Reject this payroll? You can regenerate it after fixing the data.', { confirmLabel: 'Reject', danger: true }))) return;
    try {
      await api.patch(`/payroll/${id}/${endpoint}`, { status });
      load();
    } catch (err) {
      notify.error(errMsg(err, 'Action failed'));
    }
  }

  async function setPayment(row, paymentStatus) {
    let paymentReference = '';
    if (paymentStatus === 'PAID') {
      const answer = await ask({
        title: 'Record payment',
        fields: [{ name: 'reference', label: 'Payment reference / UTR (optional)' }],
        submitLabel: 'Mark as paid',
      });
      if (!answer) return;
      paymentReference = answer.reference;
    }
    try {
      await api.patch(`/payroll/${row._id}/payment`, { paymentStatus, paymentReference });
      load();
    } catch (err) {
      notify.error(errMsg(err, 'Payment update failed'));
    }
  }

  async function showHistory(row) {
    try {
      const { data } = await api.get(`/payroll/${row._id}/payment-history`);
      setHistory({ row, items: data });
    } catch (err) {
      notify.error(errMsg(err));
    }
  }

  async function exportFile(path, filename) {
    try {
      saveBlob(await fetchBlob(path, { month, year }), filename);
    } catch (err) {
      notify.error(errMsg(err, 'Export failed'));
    }
  }

  async function payslip(id) {
    try {
      saveBlob(await fetchBlob(`/payroll/${id}/payslip`), `Payslip-${id}.pdf`);
    } catch (err) {
      notify.error(errMsg(err, 'Payslip is available only after final approval.'));
    }
  }

  async function viewSlip(id) {
    const win = window.open('', '_blank'); // opened first so the browser does not block the pop-up
    try {
      const blob = await fetchBlob(`/payroll/${id}/payslip`, { view: 1 });
      const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
      if (win) win.location.href = url;
      else window.location.href = url;
    } catch (err) {
      if (win) win.close();
      notify.error(errMsg(err, 'Could not open the payslip.'));
    }
  }

  async function release(row, released) {
    try {
      await api.patch(`/payroll/${row._id}/release`, { released });
      notify.success(released ? 'Salary slip released to the employee' : 'Salary slip hidden from the employee');
      load();
    } catch (err) {
      notify.error(errMsg(err, 'Could not change slip access'));
    }
  }

  const totals = rows.reduce((t, p) => ({ gross: t.gross + (p.grossPay || 0), net: t.net + (p.netSalary || 0) }), { gross: 0, net: 0 });

  return (
    <>
      <Heading
        title={isEmployee ? 'My payslips' : 'Payroll & salary slips'}
        sub={isEmployee ? 'Your salary slips appear here after the payroll is approved. You can view and download them.' : 'Salary is calculated from attendance, half-days and leave. Visible to CEO / Co-Founder only.'}
        action={isAdmin && <button className="primary" disabled={busy} onClick={generate}><Plus size={17} />{busy ? 'Generating...' : 'Generate payroll'}</button>}
      />
      {!isEmployee && <SalaryPreview />}
      {!isEmployee && (
        <div className="card filter-row">
          <MonthYearFilter month={month} year={year} setMonth={setMonth} setYear={setYear} MONTHS={MONTHS} />
          {isAdmin && (
            <>
              <button className="secondary" onClick={() => exportFile('/payroll/export.xlsx', `payroll-${year}-${month}.xlsx`)}><Download size={15} /> Excel</button>
              <button className="secondary" onClick={() => exportFile('/payroll/export', `payroll-${year}-${month}.csv`)}><Download size={15} /> CSV</button>
              <button className="secondary danger-btn" disabled={!rows.length} onClick={removeMonth}><Trash2 size={15} /> Delete month</button>
            </>
          )}
        </div>
      )}

      <div className="card table-card">
        <div className="table-title">
          <h3>Salary statement</h3>
          <div className="toolbar">
            {!isEmployee && <span className="pill">Gross {money(totals.gross)} · Net {money(totals.net)}</span>}
            <span className="pill">{rows.length} records</span>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {!isEmployee && <th>Employee</th>}
                <th>Period</th><th>Days (work / present / half / leave / absent)</th><th>Salary (as per attendance)</th><th>Salary date</th>
                <th>Final</th><th>Payment</th><th>Workflow</th><th>Slip</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                return (
                  <tr key={p._id}>
                    {!isEmployee && <td><b>{p.employee?.name}</b><small>{p.employee?.employeeId}</small></td>}
                    <td>{MONTHS[p.month - 1].slice(0, 3)} {p.year}</td>
                    <td>{p.workingDays} / {p.presentDays} / {p.halfDays || 0} / {p.paidLeaveDays || 0} / {p.absentDays || 0}</td>
                    <td><b>{money(p.netSalary)}</b><small>of {money(p.monthlySalary)} monthly</small></td>
                    <td><b>{fmtDate(p.payDueDate)}</b>{p.paymentStatus === 'PAID' ? <small>Paid</small> : <small>Due</small>}</td>
                    <td><Badge value={p.superAdminStatus} /></td>
                    <td>
                      <Badge value={p.paymentStatus || 'UNPAID'} />
                      {p.paymentDate && <small>{fmtDate(p.paymentDate)} {p.paymentReference}</small>}
                      <div style={{ marginTop: 4 }}>
                        <button className="tiny-btn" onClick={() => showHistory(p)}>History</button>{' '}
                        {isAdmin && p.superAdminStatus === 'APPROVED' && (
                          <select value={p.paymentStatus || 'UNPAID'} onChange={(e) => setPayment(p, e.target.value)}>
                            <option value="UNPAID">Unpaid</option><option value="PAID">Paid</option><option value="ON_HOLD">On hold</option>
                          </select>
                        )}
                      </div>
                    </td>
                    <td>
                      {role === 'SUPER_ADMIN' && p.superAdminStatus === 'PENDING' && (
                        <>
                          <button className="tiny-btn" onClick={() => act(p._id, 'approve', 'APPROVED')}>Approve</button>{' '}
                          <button className="tiny-btn" onClick={() => act(p._id, 'approve', 'REJECTED')}>Reject</button>
                        </>
                      )}
                      {role === 'SUPER_ADMIN' && <button className="tiny-btn" title="Delete this payroll" onClick={() => removeOne(p)}><Trash2 size={12} /> Delete</button>}
                    </td>
                    <td>
                      {p.superAdminStatus === 'APPROVED' ? (
                        <>
                          <button className="tiny-btn" onClick={() => viewSlip(p._id)}><Eye size={12} /> View</button>{' '}
                          <button className="tiny-btn" onClick={() => payslip(p._id)}><Download size={12} /> Download</button>
                          {!isEmployee && (
                            <div style={{ marginTop: 4 }}>
                              <button className="tiny-btn" onClick={() => release(p, !p.slipReleased)}>
                                {p.slipReleased ? 'Employee can see it · Hide' : 'Allow employee'}
                              </button>
                            </div>
                          )}
                        </>
                      ) : <small>After approval</small>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && <Empty text={isEmployee ? 'No salary slip has been released to you yet.' : 'No payroll for this month. Click "Generate payroll".'} />}
        </div>
      </div>

      {history && (
        <Modal title={`Payment history - ${history.row.employee?.name || MONTHS[history.row.month - 1]}`} onClose={() => setHistory(null)}>
          {history.items.length ? history.items.map((h) => (
            <div className="info-line" key={h._id}>
              <span><Badge value={h.status} /> {h.reference}</span>
              <b>{money(h.amount)} · {fmtDate(h.paymentDate || h.createdAt)}</b>
            </div>
          )) : <Empty text="No payment updates yet." />}
        </Modal>
      )}
    </>
  );
}
