import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

/** Password box with a show/hide eye. Accepts the same props as <input>. */
export default function PasswordInput({ className = '', style, ...props }) {
  const [show, setShow] = useState(false);
  return (
    <span className={`pw-wrap ${className}`} style={style}>
      <input {...props} type={show ? 'text' : 'password'} />
      <button type="button" className="pw-eye" tabIndex={-1} aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow((v) => !v)}>
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </span>
  );
}
