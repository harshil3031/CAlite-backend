// ─────────────────────────────────────────────────────────────────────────────
// Compliance Routes — M03
// checkRecordLocked applied to mutating endpoints (NOT file, NOT unlock)
// ─────────────────────────────────────────────────────────────────────────────

import { Router } from 'express';
import { complianceController } from '../controllers/compliance.controller.js';
import { authenticate } from '../middlewares/authenticate.js';
import { requireRole } from '../middlewares/requireRole.js';
import { checkRecordLocked } from '../middlewares/checkRecordLocked.js';
import multer from 'multer';

// Multer for PDF evidence upload — max 10MB, memory storage
const evidenceUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
});

const router = Router();

// All compliance routes require authentication
router.use(authenticate);

// ── Platform Summary (Super Admin) ───────────────────────────────────────────
router.get(
    '/platform/summary',
    requireRole('super_admin'),
    complianceController.getPlatformSummary,
);

// ── Templates ────────────────────────────────────────────────────────────────
// Admin + Staff see subscribed only; Super Admin sees all
router.get(
    '/templates',
    requireRole('admin', 'staff', 'super_admin'),
    complianceController.listTemplates,
);

router.get(
    '/library',
    requireRole('admin'),
    complianceController.getLibrary,
);

router.post(
    '/templates',
    requireRole('super_admin'),
    complianceController.createTemplate,
);

router.put(
    '/templates/:id',
    requireRole('super_admin'),
    complianceController.updateTemplate,
);

// ── Subscriptions ────────────────────────────────────────────────────────────
router.post(
    '/subscriptions',
    requireRole('admin'),
    complianceController.subscribe,
);

router.delete(
    '/subscriptions/:templateId',
    requireRole('admin'),
    complianceController.unsubscribe,
);

// ── Records ──────────────────────────────────────────────────────────────────
router.get(
    '/records',
    requireRole('admin', 'staff'),
    complianceController.listRecords,
);

router.post(
    '/records',
    requireRole('admin'),
    complianceController.createManual,
);

router.get(
    '/records/:id',
    requireRole('admin', 'staff'),
    complianceController.getRecord,
);

// Status update — checkRecordLocked middleware
router.patch(
    '/records/:id/status',
    requireRole('admin', 'staff'),
    checkRecordLocked,
    complianceController.updateStatus,
);

// Due date override — checkRecordLocked middleware, Admin only
router.patch(
    '/records/:id/due-date',
    requireRole('admin'),
    checkRecordLocked,
    complianceController.overrideDueDate,
);

// Assignment — checkRecordLocked middleware, Admin only
router.patch(
    '/records/:id/assign',
    requireRole('admin'),
    checkRecordLocked,
    complianceController.assignRecord,
);

// Filing — NOT checkRecordLocked (handled in service — returns 409 not 403)
router.post(
    '/records/:id/file',
    requireRole('admin', 'staff'),
    evidenceUpload.single('evidence_pdf'),
    complianceController.fileRecord,
);

// Waive — checkRecordLocked middleware, Admin only
router.post(
    '/records/:id/waive',
    requireRole('admin'),
    checkRecordLocked,
    complianceController.waiveRecord,
);

// Unlock — NOT checkRecordLocked (the point IS to unlock)
router.post(
    '/records/:id/unlock',
    requireRole('admin'),
    complianceController.unlockRecord,
);

// Evidence URL — Admin + Staff
router.get(
    '/records/:id/evidence-url',
    requireRole('admin', 'staff'),
    complianceController.getEvidenceUrl,
);

export default router;
