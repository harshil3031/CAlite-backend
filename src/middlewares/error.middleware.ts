import { Request, Response, NextFunction } from 'express';
import { logger } from '../utils/logger.js';

export const globalErrorHandler = (err: any, req: Request, res: Response, next: NextFunction) => {
    const statusCode = err.statusCode || 500;
    const canonicalCode = err.code || 'INTERNAL_ERROR';

    logger.error('Unhandled Exception', {
        correlationId: req.correlationId,
        message: err.message,
        stack: err.stack,
        path: req.path,
        method: req.method,
    });

    const errorResponse = {
        success: false,
        error: {
            code: canonicalCode,
            message: statusCode === 500 && process.env.NODE_ENV === 'production' ? 'Internal Server Error' : err.message,
            detail: err.detail || null,
            field: err.field || null,
            correlation_id: req.correlationId,
            timestamp: new Date().toISOString(),
        },
    };

    res.status(statusCode).json(errorResponse);
};
