import { Router } from 'express';
import { clientController } from '../controllers/client.controller.js';
import { complianceController } from '../controllers/compliance.controller.js';
import { authenticate } from '../middlewares/authenticate.js';
import { requireRole } from '../middlewares/requireRole.js';

const router = Router();

// All routes require authentication
router.use(authenticate);

// create, list, getById, update require ADMIN or STAFF
router.post('/', requireRole('admin', 'staff'), clientController.createClient);
router.get('/', requireRole('admin', 'staff'), clientController.listClients);
router.get('/:id', requireRole('admin', 'staff'), clientController.getClientById);
router.patch('/:id', requireRole('admin', 'staff'), clientController.updateClient);

// deactivate and reactivate require ADMIN
router.delete('/:id', requireRole('admin'), clientController.deactivateClient);
router.post('/:id/reactivate', requireRole('admin'), clientController.reactivateClient);

// M03: Compliance records for a specific client
router.get('/:clientId/compliance', requireRole('admin', 'staff'), complianceController.listByClient);

export default router;

