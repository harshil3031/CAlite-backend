import { Router } from 'express';
import { dashboardController } from '../controllers/dashboard.controller.js';
import { complianceController } from '../controllers/compliance.controller.js';
import { authenticate } from '../middlewares/authenticate.js';
import { requireRole } from '../middlewares/requireRole.js';

const router = Router();

// Both ADMIN, STAFF, and SUPER_ADMIN can view the dashboard
router.get('/summary', authenticate, requireRole('admin', 'staff', 'super_admin'), dashboardController.getSummary);

// Dashboard compliance endpoints (Layer 3)
router.get('/overdue', authenticate, requireRole('admin', 'staff', 'super_admin'), complianceController.getOverdueList);
router.get('/compliance-summary', authenticate, requireRole('admin', 'staff', 'super_admin'), complianceController.getDashboardSummary);

export default router;
