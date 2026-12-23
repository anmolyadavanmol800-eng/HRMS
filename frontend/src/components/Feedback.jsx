import PasswordInput from './PasswordInput.jsx';
import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';

const FeedbackContext = createContext(null);

/** notify.success / notify.error toasts, ask() for small forms and confirm() for yes/no questions. */
export const useFeedback = () => useContext(FeedbackContext);

function FormDialog({ dialog, onClose }) {
  const { config } = dialog;
  const fields = config.fields || [];
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((f) => [f.name, f.defaultValue ?? ''])));
  const set = (name, value) => setValues((v) => ({ ...v, [name]: value }));

  function submit(e) {
    e.preventDefault();
    onClose(values);
  }

  return (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose(null)}>
      <form className="modal card" onSubmit={submit}>
        <h3>{config.title}</h3>
        {config.description && <p className="muted">{config.description}</p>}
        <div className="modal-fields">
          {fields.map((f) => (
            <label key={f.name}>
              {f.label}
              {f.type === 'select' ? (
                <select value={values[f.name]} required={f.required} onChange={(e) => set(f.name, e.target.value)}>
                  {(f.options || []).map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              ) : f.type === 'textarea' ? (
                <textarea rows={3} value={values[f.name]} required={f.required} placeholder={f.placeholder} onChange={(e) => set(f.name, e.target.value)} />
              ) : f.type === 'password' ? (
                <PasswordInput
                  value={values[f.name]}
                  required={f.required}
                  placeholder={f.placeholder}
                  autoFocus={fields[0] === f}
                  onChange={(e) => set(f.name, e.target.value)}
                />
              ) : (
                <input
                  type={f.type || 'text'}
                  value={values[f.name]}
                  required={f.required}
                  placeholder={f.placeholder}
                  min={f.min}
                  max={f.max}
                  step={f.step}
                  autoFocus={fields[0] === f}
                  onChange={(e) => set(f.name, e.target.value)}
                />
              )}
            </label>
          ))}
        </div>
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={() => onClose(null)}>Cancel</button>
          <button className="primary">{config.submitLabel || 'OK'}</button>
        </div>
      </form>
    </div>
  );
}

function ConfirmDialog({ dialog, onClose }) {
  return (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose(false)}>
      <div className="modal card">
        <h3>{dialog.title || 'Please confirm'}</h3>
        <p>{dialog.message}</p>
        <div className="modal-actions">
          <button className="secondary" onClick={() => onClose(false)}>Cancel</button>
          <button className={dialog.danger ? 'primary danger' : 'primary'} autoFocus onClick={() => onClose(true)}>
            {dialog.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function FeedbackProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [dialog, setDialog] = useState(null);
  const counter = useRef(0);

  const push = useCallback((message, type) => {
    const id = ++counter.current;
    setToasts((t) => [...t, { id, message, type }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), type === 'error' ? 6000 : 4000);
  }, []);

  const notify = useMemo(
    () => ({
      success: (m) => push(m, 'success'),
      error: (m) => push(m, 'error'),
      info: (m) => push(m, 'info'),
    }),
    [push],
  );

  const ask = useCallback((config) => new Promise((resolve) => setDialog({ kind: 'form', config, resolve })), []);
  const confirm = useCallback(
    (message, options = {}) =>
      new Promise((resolve) => setDialog({ kind: 'confirm', message, confirmLabel: 'Confirm', ...options, resolve })),
    [],
  );

  const closeDialog = (result) => {
    dialog?.resolve(result);
    setDialog(null);
  };

  const value = useMemo(() => ({ notify, ask, confirm }), [notify, ask, confirm]);

  return (
    <FeedbackContext.Provider value={value}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.type}`}>{t.message}</div>
        ))}
      </div>
      {dialog?.kind === 'form' && <FormDialog dialog={dialog} onClose={closeDialog} />}
      {dialog?.kind === 'confirm' && <ConfirmDialog dialog={dialog} onClose={closeDialog} />}
    </FeedbackContext.Provider>
  );
}
