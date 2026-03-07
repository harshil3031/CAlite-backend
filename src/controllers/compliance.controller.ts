// ─────────────────────────────────────────────────────────────────────────────
// Compliance Controller — Thin layer: parse → service → respond
// firmId ALWAYS from req.firmId (JWT), NEVER from request body
// ─────────────────────────────────────────────────────────────────────────────

import { Request, Response, NextFunction } from 'express';
import * as complianceService from '../services/compliance.service.js';
import {
    updateStatusSchema,
    fileRecordSchema,
    unlockRecordSchema,
    waiveRecordSchema,
    overrideDueDateSchema,
    assignRecordSchema,
    listRecordsSchema,
    manualCreateSchema,
    subscribeSchema,
    createTemplateSchema,
    updateTemplateSchema,
    stripProtectedFields,
} from '../validators/compliance.validator.js';

export class ComplianceController {
    // ── Templates ────────────────────────────────────────────────────────────

    public async listTemplates(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const templates = await complianceService.listTemplates(
                req.user!.role,
                req.firmId,
            );
            res.status(200).json({ success: true, data: templates });
        } catch (error) {
            next(error);
        }
    }

    public async getLibrary(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const library = await complianceService.getLibrary(req.firmId!);
            res.status(200).json({ success: true, data: library });
        } catch (error) {
            next(error);
        }
    }

    public async createTemplate(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const validated = createTemplateSchema.parse(req.body);
            const template = await complianceService.createTemplate(validated, req.user!.email);
            res.status(201).json({ success: true, data: template });
        } catch (error) {
            next(error);
        }
    }

    public async updateTemplate(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const validated = updateTemplateSchema.parse(req.body);
            const updated = await complianceService.updateTemplate(req.params.id, validated, req.user!.email);
            res.status(200).json({ success: true, data: updated });
        } catch (error) {
            next(error);
        }
    }

    public async getPlatformSummary(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const summary = await complianceService.getPlatformSummary();
            res.status(200).json({ success: true, data: summary });
        } catch (error) {
            next(error);
        }
    }

    // ── Records ──────────────────────────────────────────────────────────────

    public async listRecords(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const filters = listRecordsSchema.parse(req.query);
            const result = await complianceService.listRecords(
                req.firmId!,
                filters,
                { page: filters.page, limit: filters.limit },
            );
            res.status(200).json({ success: true, ...result });
        } catch (error) {
            next(error);
        }
    }

    public async listByClient(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const { clientId } = req.params;
            const filters = listRecordsSchema.parse(req.query);
            const result = await complianceService.listByClient(
                req.firmId!,
                clientId,
                filters,
                { page: filters.page, limit: filters.limit },
            );
            res.status(200).json({ success: true, ...result });
        } catch (error) {
            next(error);
        }
    }

    public async getRecord(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const record = await complianceService.getRecord(req.firmId!, req.params.id);
            res.status(200).json({ success: true, data: record });
        } catch (error) {
            next(error);
        }
    }

    public async createManual(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const data = manualCreateSchema.parse(stripProtectedFields(req.body));
            const record = await complianceService.createManualRecord(
                req.firmId!,
                data,
                req.user!.id,
            );
            res.status(201).json({ success: true, data: record });
        } catch (error) {
            next(error);
        }
    }

    // ── Status ───────────────────────────────────────────────────────────────

    public async updateStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const body = updateStatusSchema.parse(stripProtectedFields(req.body));
            const record = await complianceService.updateStatus(
                req.firmId!,
                req.params.id,
                body.status as any,
                req.user!.id,
                body.updatedAt,
            );
            res.status(200).json({ success: true, data: record });
        } catch (error) {
            next(error);
        }
    }

    // ── Due Date Override ────────────────────────────────────────────────────

    public async overrideDueDate(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const body = overrideDueDateSchema.parse(stripProtectedFields(req.body));
            const record = await complianceService.overrideDueDate(
                req.firmId!,
                req.params.id,
                new Date(body.due_date),
                body.reason,
                req.user!.id,
            );
            res.status(200).json({ success: true, data: record });
        } catch (error) {
            next(error);
        }
    }

    // ── Assignment ───────────────────────────────────────────────────────────

    public async assignRecord(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const body = assignRecordSchema.parse(stripProtectedFields(req.body));
            const record = await complianceService.assignRecord(
                req.firmId!,
                req.params.id,
                body.assigned_to,
                req.user!.id,
            );
            res.status(200).json({ success: true, data: record });
        } catch (error) {
            next(error);
        }
    }

    // ── Filing ───────────────────────────────────────────────────────────────

    public async fileRecord(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const body = fileRecordSchema.parse(stripProtectedFields(req.body));

            if (!req.file) {
                res.status(422).json({
                    success: false,
                    error: { code: 'VALIDATION_ERROR', message: 'Evidence PDF file is required' },
                });
                return;
            }

            const record = await complianceService.fileRecord(
                req.firmId!,
                req.params.id,
                body,
                req.file.buffer,
                req.file.originalname,
                req.user!.id,
            );
            res.status(200).json({ success: true, data: record });
        } catch (error) {
            next(error);
        }
    }

    // ── Waive ────────────────────────────────────────────────────────────────

    public async waiveRecord(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const body = waiveRecordSchema.parse(stripProtectedFields(req.body));
            const record = await complianceService.waiveRecord(
                req.firmId!,
                req.params.id,
                body.reason,
                req.user!.id,
            );
            res.status(200).json({ success: true, data: record });
        } catch (error) {
            next(error);
        }
    }

    // ── Unlock ───────────────────────────────────────────────────────────────

    public async unlockRecord(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const body = unlockRecordSchema.parse(stripProtectedFields(req.body));
            const record = await complianceService.unlockRecord(
                req.firmId!,
                req.params.id,
                body.reason,
                req.user!.id,
            );
            res.status(200).json({ success: true, data: record });
        } catch (error) {
            next(error);
        }
    }

    // ── Evidence URL ─────────────────────────────────────────────────────────

    public async getEvidenceUrl(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const result = await complianceService.getEvidenceUrl(
                req.firmId!,
                req.params.id,
                req.user!.id,
            );
            res.status(200).json({ success: true, data: result });
        } catch (error) {
            next(error);
        }
    }

    // ── Subscriptions ────────────────────────────────────────────────────────

    public async getSubscriptions(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const subs = await complianceService.getSubscriptions(req.firmId!);
            res.status(200).json({ success: true, data: subs });
        } catch (error) {
            next(error);
        }
    }

    public async subscribe(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const body = subscribeSchema.parse(stripProtectedFields(req.body));
            const sub = await complianceService.subscribe(
                req.firmId!,
                body.template_id,
                req.user!.id,
            );
            res.status(201).json({ success: true, data: sub });
        } catch (error) {
            next(error);
        }
    }

    public async unsubscribe(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            await complianceService.unsubscribe(req.firmId!, req.params.templateId);
            res.status(200).json({ success: true, message: 'Unsubscribed successfully' });
        } catch (error) {
            next(error);
        }
    }

    // ── Dashboard ────────────────────────────────────────────────────────────

    public async getDashboardSummary(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const summary = await complianceService.getDashboardSummary(req.firmId!);
            res.status(200).json({ success: true, data: summary });
        } catch (error) {
            next(error);
        }
    }

    public async getOverdueList(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const page = parseInt(req.query.page as string) || 1;
            const limit = parseInt(req.query.limit as string) || 20;
            const { findByFirmId } = await import('../repositories/compliance.repository.js');
            const result = await findByFirmId(req.firmId!, { overdue: true }, { page, limit });
            res.status(200).json({ success: true, ...result });
        } catch (error) {
            next(error);
        }
    }
}

export const complianceController = new ComplianceController();
