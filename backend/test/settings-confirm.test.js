import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./harness/hooks-auth.mjs', import.meta.url);
const { settingRows } = await import('./harness/stubs-auth.mjs');
const { getSettings, saveSettings } = await import('../src/services/settings.js');
beforeEach(() => { settingRows.length = 0; });

test('office location is unconfirmed until an admin saves a different position', async () => {
  assert.notEqual((await getSettings()).officeConfirmed, true);
  const s = await getSettings();
  // saving the form with the untouched estimate does not confirm it
  await saveSettings({ ...s, companyName: 'Good Credit Finance' });
  assert.notEqual((await getSettings()).officeConfirmed, true);
  // saving the real position (e.g. "Use my current location") does
  await saveSettings({ ...s, lat: 28.5811, lng: 77.3192 });
  const after = await getSettings();
  assert.equal(after.officeConfirmed, true);
  assert.equal(after.lat, 28.5811);
  // and it stays confirmed on later saves
  await saveSettings({ ...after, companyName: 'Good Credit Finance' });
  assert.equal((await getSettings()).officeConfirmed, true);
});
