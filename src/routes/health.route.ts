import { Router, Request, Response } from 'express';
import { apiDb } from '../repositories/prisma.client.js';
import { redisClient } from '../repositories/redis.client.js';
import { logger } from '../utils/logger.js';

const router = Router();

router.get('/', async (req: Request, res: Response) => {
    try {
        // 1. Check DB (SELECT 1)
        await apiDb.$queryRaw`SELECT 1`;

        // 2. Check Redis (PING)
        await redisClient.ping();

        res.status(200).json({
            success: true,
            message: 'System is healthy',
            data: {
                database: 'connected',
                redis: 'connected',
                timestamp: new Date().toISOString()
            }
        });
    } catch (error: any) {
        logger.error('Health Check Failed', { error: error.message, stack: error.stack });

        res.status(503).json({
            success: false,
            error: {
                code: 'SERVICE_UNAVAILABLE',
                message: 'System is degraded',
                detail: error.message,
                correlation_id: req.correlationId,
                timestamp: new Date().toISOString()
            },
        });
    }
});

export default router;
