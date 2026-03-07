import { Request, Response, NextFunction } from 'express';
import { logger, safeBody } from '../utils/logger.js';

/**
 * Request logging middleware (FR-LOG-002).
 * Logs incoming requests while redacting PII.
 * Never logs raw request body — only metadata and safe fields.
 */
export const requestLogger = (
    req: Request,
    res: Response,
    next: NextFunction
): void => {
    // Log only safe request metadata
    logger.info({
        message: 'Incoming request',
        method: req.method,
        path: req.path,
        correlationId: req.correlationId,
        userId: (req as any).user?.id,
        firmId: (req as any).firmId,
    });

    // Capture original send function to log response
    const originalSend = res.send;
    res.send = function (data: any) {
        logger.info({
            message: 'Response sent',
            method: req.method,
            path: req.path,
            statusCode: res.statusCode,
            correlationId: req.correlationId,
        });
        return originalSend.call(this, data);
    };

    next();
};

/**
 * Validates request body for sensitive fields.
 * Returns a safe copy with PII redacted for logging.
 * Use only when body logging is absolutely necessary (e.g., validation error context).
 * 
 * @param body - Request body to sanitize
 * @returns Safe copy with sensitive fields redacted
 */
export { safeBody };
