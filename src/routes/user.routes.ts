import { Router } from 'express';
import { userController } from '../controllers/user.controller.js';
import { authenticate } from '../middlewares/authenticate.js';
import { requireRole } from '../middlewares/requireRole.js';

const router = Router();

// Public route to accept invite
router.post('/accept-invite', userController.acceptInvite);

// Admin only routes
router.use(authenticate);
router.use(requireRole('admin'));

router.post('/invite', userController.invite);
router.get('/', userController.getFirmUsers);
router.patch('/:id/deactivate', userController.deactivate);
router.patch('/:id/reactivate', userController.reactivate);

export default router;
