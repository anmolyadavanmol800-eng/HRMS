import React, { useEffect, useRef, useState } from 'react';
import { Camera } from 'lucide-react';
import { Modal } from './ui';

/** Live camera preview; resolves with a JPEG data URL when the person presses Capture. */
export default function CameraModal({ onCapture, onCancel }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    if (!navigator.mediaDevices?.getUserMedia) {
      // Not a secure page, or a browser that cannot open a live camera (some in-app browsers, old iPhones): use the phone's own camera app instead.
      setError(window.isSecureContext === false
        ? 'Live camera needs a secure connection (HTTPS) or localhost. You can still take the photo with your phone camera below.'
        : 'This browser cannot open the live camera (it often happens inside WhatsApp / app browsers). Take the photo with your phone camera below, or open this page in Safari / Chrome.');
      return undefined;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      .then((stream) => {
        if (cancelled) return stream.getTracks().forEach((t) => t.stop());
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
        return undefined;
      })
      .catch((e) => {
        if (e?.name === 'NotAllowedError') setError('Camera permission was denied. Allow the camera in your browser settings, or take the photo with your phone camera below.');
        else if (e?.name === 'NotFoundError') setError('No camera was found on this device.');
        else if (e?.name === 'NotReadableError') setError('The camera is being used by another app. Close it and try again.');
        else setError('Could not open the camera. Allow camera permission and try again.');
      });
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  /** Photo taken with the phone's own camera app (works in every mobile browser); shrunk like a live snapshot. */
  function fromFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 640 / img.width);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      onCapture(canvas.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setError('That photo could not be read. Please try again.');
    };
    img.src = url;
  }

  function snap() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    // Shrink to at most 640px wide: small upload, fast on mobile data, still clear enough to recognise a face.
    const scale = Math.min(1, 640 / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    onCapture(canvas.toDataURL('image/jpeg', 0.8));
  }

  return (
    <Modal title="Take a selfie" onClose={onCancel}>
      {error ? (
        <div className="error">{error}</div>
      ) : (
        <video ref={videoRef} autoPlay playsInline muted className="camera-video" style={{ transform: 'scaleX(-1)' }} />
      )}
      <div className="modal-actions" style={{ flexWrap: 'wrap' }}>
        <button className="secondary" onClick={onCancel}>Cancel</button>
        {error && (
          <label className="primary" style={{ cursor: 'pointer' }}>
            <Camera size={16} /> Take photo with phone camera
            <input type="file" accept="image/*" capture="user" onChange={fromFile} style={{ display: 'none' }} />
          </label>
        )}
        <button className="primary" disabled={!!error} onClick={snap}><Camera size={16} /> Capture</button>
      </div>
    </Modal>
  );
}
