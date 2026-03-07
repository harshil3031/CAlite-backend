// ─────────────────────────────────────────────────────────────────────────────
// Record Locked Check Middleware — FR-EVID-004
// Applied to routes that modify records (PATCH /:id, POST /:id/status, etc.)
// NOT applied to POST /:id/unlock or POST /:id/file (handled in service)
// ─────────────────────────────────────────────────────────────────────────────

import { Request, Response, NextFunction } from 'express';
import { apiDb } from '../repositories/prisma.client.js';
import { AppError } from '../utils/appError.js';

/**
 * Middleware that checks if a compliance record is locked.
 * If locked, returns 403 RECORD_LOCKED before the handler executes.
 */
export const checkRecordLocked = async (
    req: Request,
    _res: Response,
    next: NextFunction,
): Promise<void> => {
    try {
        const recordId = req.params.id;
        const firmId = req.firmId;

        if (!recordId || !firmId) {
            return next(new AppError('VALIDATION_ERROR', 'Record ID and Firm ID are required', 400));
        }

        const record = await apiDb.complianceRecord.findFirst({
            where: {
                id: recordId,
                firmId,
                isDeleted: false,
            },
            select: {
                id: true,
                isLocked: true,
            },
        });

        if (!record) {
            return next(new AppError('NOT_FOUND', 'Compliance record not found', 404));
        }

        if (record.isLocked) {
            return next(
                new AppError(
                    'RECORD_LOCKED',
                    'This record is locked. Unlock the record before making changes.',
                    403,
                ),
            );
        }

        next();
    } catch (error) {
        next(error);
    }
};
