import { Setting } from '../models.js';
import { defaultSettings, validateSettingsPatch } from '../config.js';

/** Company settings = defaults overridden by whatever an admin saved. */
export async function getSettings() {
  const rows = await Setting.find();
  return { ...defaultSettings(), ...Object.fromEntries(rows.map((row) => [row.key, row.value])) };
}

export async function saveSettings(body) {
  const current = await getSettings();
  const patch = validateSettingsPatch(body, current);
  // The shipped office position is only an estimate: it counts as confirmed once an admin saves a different one.
  const fresh = defaultSettings();
  if ((patch.lat !== undefined && patch.lat !== fresh.lat) || (patch.lng !== undefined && patch.lng !== fresh.lng)) {
    await Setting.findOneAndUpdate({ key: 'officeConfirmed' }, { key: 'officeConfirmed', value: true }, { upsert: true, new: true });
  }
  for (const [key, value] of Object.entries(patch)) {
    await Setting.findOneAndUpdate({ key }, { key, value }, { upsert: true, new: true });
  }
  return { patch, settings: await getSettings() };
}

export async function setSettingValue(key, value) {
  await Setting.findOneAndUpdate({ key }, { key, value }, { upsert: true, new: true });
}
