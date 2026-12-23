import { useState } from 'react';

/** Company logo; falls back to the first letter if the image is missing. */
export default function BrandMark({ branding }) {
  const [broken, setBroken] = useState(false);
  if (branding.logo && !broken) {
    return <img className="brand-logo" src={branding.logo} alt={branding.companyName} onError={() => setBroken(true)} />;
  }
  return <div className="brand-mark">{String(branding.companyName || '?')[0]}</div>;
}
