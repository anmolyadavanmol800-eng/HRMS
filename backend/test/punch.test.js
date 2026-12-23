import test from 'node:test';
import assert from 'node:assert/strict';
import { sniffImage, parseSelfie, readPunch, geofenceCheck, geofenceConfigured, checkOutOutcome } from '../src/utils/punch.js';
import { distanceMeters } from '../src/utils/geo.js';
import { computeLateMinutes } from '../src/utils/attendance.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 2)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(20)]);
const url = (mime, buf) => `data:${mime};base64,${buf.toString('base64')}`;
const OFFICE = { lat: 28.5355, lng: 77.391, radius: 200, shiftStart: '09:00', lateGraceMinutes: 10, halfDayHours: 4 };
// ~1 degree latitude = 111.19 km, so 0.001 deg = ~111 m
const at = (metresNorth) => ({ lat: OFFICE.lat + metresNorth / 111195, lng: OFFICE.lng });

test('image type is detected from real bytes', () => {
  assert.equal(sniffImage(PNG), 'image/png');
  assert.equal(sniffImage(JPG), 'image/jpeg');
  assert.equal(sniffImage(WEBP), 'image/webp');
  assert.equal(sniffImage(Buffer.from('<html>not an image at all</html>')), null);
  assert.equal(sniffImage(Buffer.alloc(3)), null);
});

test('selfie: accepts jpeg/png/webp, rejects fakes, empties and oversize', () => {
  assert.equal(parseSelfie(url('image/jpeg', JPG)).contentType, 'image/jpeg');
  assert.equal(parseSelfie(url('image/png', PNG)).ext, 'png');
  assert.equal(parseSelfie(url('image/webp', WEBP)).ext, 'webp');
  assert.throws(() => parseSelfie(url('image/jpeg', Buffer.from('this is plain text pretending to be jpeg'))), /not a valid image/);
  assert.throws(() => parseSelfie('data:image/gif;base64,R0lGODlh'), /required/);
  assert.throws(() => parseSelfie('data:text/html;base64,PGh0bWw+'), /required/);
  assert.throws(() => parseSelfie(''), /required/);
  assert.throws(() => parseSelfie(undefined), /required/);
  assert.throws(() => parseSelfie('data:image/jpeg;base64,'), /required/);
  assert.throws(() => parseSelfie(url('image/jpeg', Buffer.concat([JPG, Buffer.alloc(5 * 1024 * 1024)]))), /too large/);
  // mime says png but bytes are jpeg: we trust the bytes
  assert.equal(parseSelfie(url('image/png', JPG)).contentType, 'image/jpeg');
});

test('punch body validation', () => {
  const selfie = url('image/jpeg', JPG);
  assert.deepEqual(readPunch({ lat: 28.5, lng: 77.3, accuracy: 12, selfie }), { lat: 28.5, lng: 77.3, accuracy: 12, selfie });
  assert.equal(readPunch({ lat: 28.5, lng: 77.3, selfie }).accuracy, 0);
  assert.equal(readPunch({ lat: 28.5, lng: 77.3, accuracy: -5, selfie }).accuracy, 0);
  for (const bad of [{}, { lat: '28.5', lng: 77.3 }, { lat: 91, lng: 0 }, { lat: 0, lng: 181 }, { lat: NaN, lng: 1 }, { lat: null, lng: null }]) {
    assert.throws(() => readPunch({ ...bad, selfie }), /GPS/);
  }
  assert.throws(() => readPunch({ lat: 28.5, lng: 77.3 }), /camera photo/);
  assert.throws(() => readPunch(undefined), /GPS/);
});

test('geofence configuration check', () => {
  assert.equal(geofenceConfigured(OFFICE), true);
  assert.equal(geofenceConfigured({ ...OFFICE, lat: 0, lng: 0 }), false);
  assert.equal(geofenceConfigured({ ...OFFICE, radius: 0 }), false);
  assert.equal(geofenceConfigured({ ...OFFICE, lat: NaN }), false);
  assert.equal(geofenceConfigured({ lat: 28, lng: 77 }), false);
});

test('geofence: inside, edge, outside; GPS accuracy forgiven up to 50 m only', () => {
  assert.equal(distanceMeters(OFFICE, OFFICE), 0);
  assert.ok(Math.abs(distanceMeters(OFFICE, at(100)) - 100) < 1);
  assert.equal(geofenceCheck(OFFICE, OFFICE, 0).inside, true);
  assert.equal(geofenceCheck(at(150), OFFICE, 0).inside, true);
  assert.equal(geofenceCheck(at(199), OFFICE, 0).inside, true);
  assert.equal(geofenceCheck(at(210), OFFICE, 0).inside, false);
});

test('geofence tolerance details', () => {
  assert.equal(geofenceCheck(at(240), OFFICE, 30).inside, false); // 210 > 200
  assert.equal(geofenceCheck(at(240), OFFICE, 40).inside, true); // 200 <= 200
  assert.equal(geofenceCheck(at(400), OFFICE, 500).inside, false); // tolerance capped at 50 m
  assert.equal(geofenceCheck(at(240), OFFICE, -100).tolerance, 0);
  assert.equal(geofenceCheck(at(1000), OFFICE, 0).inside, false);
  // a point in a different city is never inside
  assert.equal(geofenceCheck({ lat: 19.076, lng: 72.8777 }, OFFICE, 50).inside, false);
});

test('check-out rules', () => {
  const inAt = new Date('2026-12-09T03:30:00Z'); // 09:00 IST
  const out = (mins, over = {}) => checkOutOutcome({ checkIn: inAt, ...over }, new Date(inAt.getTime() + mins * 60000), OFFICE);
  assert.throws(() => checkOutOutcome(null, new Date(), OFFICE), /Check in first/);
  assert.throws(() => checkOutOutcome({}, new Date(), OFFICE), /Check in first/);
  assert.throws(() => out(480, { checkOut: new Date() }), /Already checked out/);
  assert.equal(out(480).status, 'PRESENT');
  assert.equal(out(480).workMinutes, 480);
  assert.equal(out(240).status, 'PRESENT'); // exactly the half-day limit is a full present day
  assert.equal(out(239).status, 'HALF_DAY');
  assert.equal(out(5).status, 'HALF_DAY');
  assert.equal(out(0).workMinutes, 0);
});

test('late minutes across the day (IST, grace 10 min)', () => {
  const late = (hhmmIst) => {
    const [h, m] = hhmmIst.split(':').map(Number);
    const utc = h * 60 + m - 330; // IST = UTC+5:30
    return computeLateMinutes(new Date(Date.UTC(2026, 11, 9, 0, utc)), OFFICE.shiftStart, OFFICE.lateGraceMinutes);
  };
  assert.equal(late('08:30'), 0);
  assert.equal(late('09:00'), 0);
  assert.equal(late('09:10'), 0);
  assert.equal(late('09:11'), 1);
  assert.equal(late('09:45'), 35);
  assert.equal(late('11:00'), 110);
});

// -------- full-day simulation, repeated many times with different people/times ---------------
// Same decisions the routes make: geofence -> check-in once -> check-out once -> status.
function simulateDay({ inside, checkInIst, hoursWorked, doubleCheckIn = false, doubleCheckOut = false }) {
  const selfie = url('image/jpeg', JPG);
  let row = null;
  const [h, m] = checkInIst.split(':').map(Number);
  const inTime = new Date(Date.UTC(2026, 11, 9, 0, h * 60 + m - 330));
  const point = inside ? at(60) : at(900);
  const punch = readPunch({ ...point, accuracy: 10, selfie });
  const attempt = () => {
    if (!geofenceCheck(punch, OFFICE, punch.accuracy).inside) return 'OUTSIDE';
    if (row?.checkIn) return 'ALREADY_IN';
    row = { checkIn: inTime, status: 'PENDING', lateMinutes: computeLateMinutes(inTime, OFFICE.shiftStart, OFFICE.lateGraceMinutes) };
    return 'IN';
  };
  const results = [attempt()];
  if (doubleCheckIn) results.push(attempt());
  if (results[0] !== 'IN') return { results, row };
  const outTime = new Date(inTime.getTime() + hoursWorked * 3600000);
  const out = () => {
    const o = checkOutOutcome(row, outTime, OFFICE);
    Object.assign(row, o);
    return 'OUT';
  };
  results.push(out());
  if (doubleCheckOut) {
    try { out(); } catch (e) { results.push(e.status); }
  }
  return { results, row };
}

test('simulated working days: 200 combinations behave consistently', () => {
  let runs = 0;
  for (const inside of [true, false]) {
    for (const checkInIst of ['08:45', '09:05', '09:30', '10:15', '12:00']) {
      for (const hoursWorked of [0.25, 3.9, 4, 6, 8, 9.5]) {
        for (const doubleCheckIn of [false, true]) {
          for (const doubleCheckOut of [false, true]) {
            const { results, row } = simulateDay({ inside, checkInIst, hoursWorked, doubleCheckIn, doubleCheckOut });
            runs++;
            if (!inside) {
              assert.deepEqual(results.filter((r) => r !== 'OUTSIDE').length, 0);
              assert.equal(row, null);
              continue;
            }
            assert.equal(results[0], 'IN');
            if (doubleCheckIn) assert.equal(results[1], 'ALREADY_IN');
            assert.equal(row.status, hoursWorked * 60 < 240 ? 'HALF_DAY' : 'PRESENT');
            assert.equal(row.workMinutes, Math.round(hoursWorked * 60));
            if (doubleCheckOut) assert.equal(results.at(-1), 409);
            const [h, m] = checkInIst.split(':').map(Number);
            assert.equal(row.lateMinutes, Math.max(0, h * 60 + m - 540 - 10));
          }
        }
      }
    }
  }
  assert.equal(runs, 240);
});
