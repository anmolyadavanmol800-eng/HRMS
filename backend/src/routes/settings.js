import { Router } from 'express';
import { protect, allow, asyncHandler } from '../middleware.js';
import { getSettings, saveSettings } from '../services/settings.js';
import { audit } from '../utils/audit.js';

const router = Router();
router.use(protect);

router.get('/', asyncHandler(async (req, res) => res.json(await getSettings())));

router.put(
  '/',
  allow('SUPER_ADMIN', 'HR_ADMIN'),
  asyncHandler(async (req, res) => {
    const { patch, settings } = await saveSettings(req.body);
    await audit(req, 'UPDATE', 'Settings', 'company', { keys: Object.keys(patch) });
    res.json({ message: 'Settings saved', settings });
  }),
);

export default router;
