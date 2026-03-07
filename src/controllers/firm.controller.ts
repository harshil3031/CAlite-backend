import { Request, Response, NextFunction } from 'express';
import { firmService } from '../services/firm.service.js';
import { updateFirmSchema } from '../validators/firm.validator.js';
import { AppError } from '../utils/appError.js';

export class FirmController {
    async getMe(req: Request, res: Response, next: NextFunction) {
        try {
            const firm = await firmService.getFirm(req.firmId!);
            res.status(200).json({
                success: true,
                data: { firm },
            });
        } catch (err) {
            next(err);
        }
    }

    async updateMe(req: Request, res: Response, next: NextFunction) {
        try {
            const parsed = updateFirmSchema.safeParse({ body: req.body });
            if (!parsed.success) {
                const issue = parsed.error.issues[0];
                throw new AppError('VALIDATION_ERROR', issue.message, 400, (issue.path[1] || '').toString());
            }

            const firm = await firmService.updateFirm(req.firmId!, parsed.data.body, req.correlationId);

            res.status(200).json({
                success: true,
                data: { firm },
            });
        } catch (err) {
            next(err);
        }
    }

    async getAllFirms(req: Request, res: Response, next: NextFunction) {
        try {
            const firms = await firmService.getAllFirms();
            res.status(200).json({
                success: true,
                data: { firms },
            });
        } catch (err) {
            next(err);
        }
    }
}

export const firmController = new FirmController();
