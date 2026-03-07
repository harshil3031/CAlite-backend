import { AsyncLocalStorage } from 'async_hooks';
import { Request, Response, NextFunction } from 'express';

// Context structure that will be propagated through async operations
export interface RequestContext {
    correlationId: string;
    firmId: string | null;
    userId: string | null;
}

// AsyncLocalStorage instance for request context
export const requestContext = new AsyncLocalStorage<RequestContext>();

/**
 * Middleware that establishes AsyncLocalStorage context for the request.
 * Captures correlation_id, firm_id, and user_id for automatic injection
 * into all log entries during the request lifecycle.
 * 
 * FR-LOG-001, FR-LOG-004 — Structured logging with context propagation
 */
export function requestContextMiddleware(
    req: Request,
    res: Response,
    next: NextFunction
): void {
    const context: RequestContext = {
        correlationId: req.correlationId,
        firmId: req.user?.firm_id ?? null,
        userId: req.user?.id ?? null,
    };

    // Run the rest of the request lifecycle within this context
    // This will propagate through all async operations including:
    // - async/await chains ✅
    // - Promise.then() chains ✅
    // - Prisma query callbacks ✅
    requestContext.run(context, next);
}
