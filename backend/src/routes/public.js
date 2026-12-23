import { Router } from 'express';
import { asyncHandler } from '../middleware.js';
import { getSettings } from '../services/settings.js';
import { needsSetup } from '../services/setup.js';

const router = Router();

// Used by the login screen before anyone is signed in.
router.get(
  '/branding',
  asyncHandler(async (req, res) => {
    const s = await getSettings();
    res.json({
      companyName: s.companyName,
      tagline: s.tagline,
      brandColor: s.brandColor,
      logo: '/logo.jpg',
      needsSetup: await needsSetup(),
      selfRegistration: String(process.env.SELF_REGISTRATION || 'true') !== 'false',
    });
  }),
);

export default router;
