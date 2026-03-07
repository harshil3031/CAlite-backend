import { Router } from 'express';
import { firmController } from '../controllers/firm.controller.js';
import { authenticate } from '../middlewares/authenticate.js';
import { requireRole } from '../middlewares/requireRole.js';

const router = Router();

router.use(authenticate);

// Both ADMIN and STAFF can view firm details
router.get('/me', requireRole('admin', 'staff'), firmController.getMe);

// Only ADMIN can update firm details
router.patch('/me', requireRole('admin'), firmController.updateMe);

// Only SUPER_ADMIN can view all firms
router.get('/', requireRole('super_admin'), firmController.getAllFirms);

export default router;
