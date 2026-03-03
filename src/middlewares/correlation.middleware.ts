import { Request, Response, NextFunction } from 'express';
import { v4 as uuidv4 } from 'uuid';

declare global {
    namespace Express {
        interface Request {
            correlationId: string;
        }
    }
}

export const correlationIdMiddleware = (req: Request, res: Response, next: NextFunction) => {
    const correlationId = req.header('X-Correlation-ID') || uuidv4();
    req.correlationId = correlationId;
    res.setHeader('X-Correlation-ID', correlationId);
    next();
};
