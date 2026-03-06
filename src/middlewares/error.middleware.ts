import { Request, Response, NextFunction } from 'express';
import { logger } from '../utils/logger.js';
import { ZodError } from 'zod';

export const globalErrorHandler = (err: any, req: Request, res: Response, next: NextFunction) => {
    let statusCode = err.statusCode || 500;
    let canonicalCode = err.code || 'INTERNAL_ERROR';
    let message = err.message;
    let field = err.field || null;

    if (err instanceof ZodError) {
        statusCode = 400;
        canonicalCode = 'VALIDATION_ERROR';
        message = err.errors.map((e) => e.message).join(', ');
        field = err.errors[0]?.path.join('.') || null;
    }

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
            message: statusCode === 500 && process.env.NODE_ENV === 'production' ? 'Internal Server Error' : message,
            detail: err.detail || null,
            field: field,
            correlation_id: req.correlationId,
            timestamp: new Date().toISOString(),
        },
    };

    res.status(statusCode).json(errorResponse);
};
