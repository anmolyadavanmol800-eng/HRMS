// Pure helpers for check-in / check-out (no database, no Express) so they can be tested thoroughly.
import { distanceMeters } from './geo.js';
import { HttpError, bad } from './validate.js';
import { minutesBetween, statusForWork } from './attendance.js';

export const MAX_SELFIE_BYTES = 5 * 1024 * 1024;

/** Detects the real image type from the first bytes, so a text file cannot pass as "image/jpeg". */
export function sniffImage(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

/** Parses "data:image/jpeg;base64,..." and verifies size and real content. Throws a 400 HttpError. */
export function parseSelfie(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(dataUrl || ''));
  if (!m) throw bad('A live camera photo (JPEG, PNG or WEBP) is required');
  const buffer = Buffer.from(m[2], 'base64');
  if (!buffer.length) throw bad('The camera photo is empty');
  if (buffer.length > MAX_SELFIE_BYTES) throw bad('The camera photo is too large (max 5 MB)');
  const real = sniffImage(buffer);
  if (!real) throw bad('The uploaded file is not a valid image');
  return { buffer, contentType: real, ext: real.split('/')[1] };
}

/** Validates the body of a punch request: GPS point (+ optional accuracy in metres) and selfie. */
export function readPunch(body = {}) {
  const { lat, lng, accuracy } = body;
  const okCoords = typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  if (!okCoords) throw bad('GPS location is required. Allow location access and try again.');
  parseSelfie(body.selfie); // validates; the caller stores the original string
  const acc = Number(accuracy);
  return { lat, lng, accuracy: Number.isFinite(acc) && acc >= 0 ? acc : 0, selfie: body.selfie };
}

/** True when the office location has been configured with real values. */
export function geofenceConfigured(s) {
  return Number.isFinite(s.lat) && Number.isFinite(s.lng) && !(s.lat === 0 && s.lng === 0) && Number.isFinite(s.radius) && s.radius > 0;
}

/**
 * Is the person inside the allowed area? GPS is rarely exact, so we forgive up to `min(accuracy, 50)` metres
 * of the reported accuracy, but never more.
 */
export function geofenceCheck(point, settings, accuracy = 0) {
  const distance = distanceMeters(point, { lat: settings.lat, lng: settings.lng });
  const tolerance = Math.min(Math.max(0, accuracy), 50);
  return { distance, inside: distance - tolerance <= settings.radius, tolerance };
}

/**
 * What happens at check-out. `record` is today's attendance row.
 * Returns the fields to store, or throws an HttpError the API sends back as-is.
 */
export function checkOutOutcome(record, now, settings) {
  if (!record?.checkIn) throw bad('Check in first');
  if (record.checkOut) throw new HttpError(409, 'Already checked out');
  const workMinutes = minutesBetween(record.checkIn, now);
  const status = statusForWork(workMinutes, settings.halfDayHours);
  return { checkOut: now, workMinutes, status };
}
