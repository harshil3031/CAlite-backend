import { Router } from 'express';
import { dashboardController } from '../controllers/dashboard.controller.js';
import { authenticate } from '../middlewares/authenticate.js';
import { requireRole } from '../middlewares/requireRole.js';

const router = Router();

// Both ADMIN and STAFF can view the dashboard
router.get('/summary', authenticate, requireRole('admin', 'staff'), dashboardController.getSummary);

export default router;
