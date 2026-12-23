import React from 'react';
import { NavLink } from 'react-router-dom';
import { statusTone, titleCase } from '../lib/format';

export function Heading({ title, sub, action }) {
  return (
    <div className="heading">
      <div>
        <div className="eyebrow">WORKSPACE</div>
        <h1>{title}</h1>
        {sub && <p className="muted">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

export function Stat({ title, value, sub, Icon, tone = 'blue', to }) {
  const body = (
    <>
      <div className={`stat-icon ${tone}`}>
        <Icon size={20} />
      </div>
      <div className="stat-label">{title}</div>
      <div className="stat-value">{value}</div>
      <div className="stat-sub">{sub}</div>
    </>
  );
  return to ? (
    <NavLink to={to} className="stat card stat-link">{body}</NavLink>
  ) : (
    <div className="stat card">{body}</div>
  );
}

export function Field({ label, value, onChange, type = 'text', ...rest }) {
  return (
    <label>
      {label}
      <input type={type} value={value ?? ''} onChange={(e) => onChange(e.target.value)} {...rest} />
    </label>
  );
}

export function SelectField({ label, value, onChange, options, placeholder, ...rest }) {
  return (
    <label>
      {label}
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value)} {...rest}>
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  );
}

export const Empty = ({ text }) => <div className="empty">{text}</div>;

export const Badge = ({ value, tone }) => (
  <span className={`status ${tone || statusTone(value)}`}>{titleCase(value)}</span>
);

export function Modal({ title, onClose, children, wide }) {
  return (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal card ${wide ? 'wide' : ''}`}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="tiny-btn" onClick={onClose}>Close</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Module({ Icon, title, desc, href }) {
  return (
    <NavLink to={href} className="module">
      <div className="module-icon"><Icon size={19} /></div>
      <div>
        <b>{title}</b>
        <small>{desc}</small>
      </div>
    </NavLink>
  );
}

export const MonthYearFilter = ({ month, year, setMonth, setYear, MONTHS }) => (
  <>
    <label>
      Month
      <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
        {MONTHS.map((name, i) => (
          <option key={name} value={i + 1}>{name}</option>
        ))}
      </select>
    </label>
    <label>
      Year
      <input type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} />
    </label>
  </>
);
