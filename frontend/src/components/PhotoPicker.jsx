import React, { useRef, useState } from 'react';
import { Camera, Trash2 } from 'lucide-react';
import { errMsg } from '../api';
import { shrinkPhoto } from '../lib/photo';
import { useFeedback } from './Feedback';
import Avatar from './Avatar.jsx';

/** Profile photo with "Change photo" / "Remove". onSave(dataUrl) and onRemove() talk to the server. */
export default function PhotoPicker({ name, photo, onSave, onRemove, size = 72, compact = false }) {
    const { notify } = useFeedback();
    const input = useRef(null);
    const [busy, setBusy] = useState(false);

    async function pick(e) {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        setBusy(true);
        try {
            await onSave(await shrinkPhoto(file));
            notify.success('Photo saved');
        } catch (err) {
            notify.error(err?.response ? errMsg(err) : err.message);
        } finally {
            setBusy(false);
        }
    }

    async function remove() {
        setBusy(true);
        try {
            await onRemove();
            notify.success('Photo removed');
        } catch (err) {
            notify.error(errMsg(err));
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className={`tg-photo ${compact ? 'compact' : ''}`}>
            <Avatar name={name} photo={photo} size={size} />
            <div className="tg-photo-actions">
                <input ref={input} type="file" accept="image/*" hidden onChange={pick} />
                <button type="button" className="tiny-btn" disabled={busy} onClick={() => input.current?.click()}>
                    <Camera size={12} /> {busy ? 'Saving...' : photo ? 'Change' : 'Add photo'}
                </button>
                {photo && !compact && <button type="button" className="tiny-btn danger" disabled={busy} onClick={remove}><Trash2 size={12} /> Remove</button>}
            </div>
        </div>
    );
}