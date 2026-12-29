import React from 'react';

/** Round profile photo; falls back to the first letter of the name. */
export default function Avatar({ name = '', photo = '', size = 40 }) {
    const style = { width: size, height: size, fontSize: Math.round(size * 0.42) };
    if (photo) return <img className="tg-avatar" style={style} src={photo} alt={name} />;
    return <span className="tg-avatar tg-avatar-letter" style={style}>{(name.trim()[0] || '?').toUpperCase()}</span>;
}