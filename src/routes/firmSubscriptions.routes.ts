// ─────────────────────────────────────────────────────────────────────────────
// Firm Compliance Subscription Routes
// ─────────────────────────────────────────────────────────────────────────────

import { Router } from 'express';
import { complianceController } from '../controllers/compliance.controller.js';
import { authenticate } from '../middlewares/authenticate.js';
import { requireRole } from '../middlewares/requireRole.js';

const router = Router();

router.use(authenticate);

// All subscription management is Admin only
router.get(
    '/compliance-subscriptions',
    requireRole('admin'),
    complianceController.getSubscriptions,
);

router.post(
    '/compliance-subscriptions',
    requireRole('admin'),
    complianceController.subscribe,
);

router.delete(
    '/compliance-subscriptions/:templateId',
    requireRole('admin'),
    complianceController.unsubscribe,
);

export default router;
