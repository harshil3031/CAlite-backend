import { Router } from 'express';
import { importController } from '../controllers/import.controller.js';
import { authenticate } from '../middlewares/authenticate.js';
import { requireRole } from '../middlewares/requireRole.js';
import { upload } from '../utils/multer.js';

const router = Router();

router.use(authenticate);
router.use(requireRole('admin'));

// GET /api/v1/import/template — no multer, just send CSV
router.get('/template', importController.getTemplate);

// POST /api/v1/import/validate — multer parses file upload
router.post('/validate', upload.single('file'), importController.validateImport);

// POST /api/v1/import/confirm — commit import session
router.post('/confirm', importController.confirmImport);

export default router;
