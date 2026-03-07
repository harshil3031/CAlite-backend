// ─────────────────────────────────────────────────────────────────────────────
// Nightly Risk Recompute Cron Job
// Schedule: 00:15 IST nightly (frozen per DL-003 FA-005)
// ─────────────────────────────────────────────────────────────────────────────

import cron from 'node-cron';
import { apiDb } from '../repositories/prisma.client.js';
import { redisClient } from '../repositories/redis.client.js';
import { computeAndUpdateRiskBatch } from '../services/riskEngine.service.js';
import { logger } from '../utils/logger.js';

const HEARTBEAT_KEY = 'cron:heartbeat:risk-recompute';
const HEARTBEAT_TTL = 28 * 3600; // 26hr gap + 2hr buffer (BUG-01 fix)

/**
 * Schedules the risk recompute job to run nightly at 00:15 IST.
 * Exported for use in app.ts server startup.
 * W-001 workflow job — critical for daily risk level updates.
 */
export function scheduleRiskRecompute(): void {
    // '15 0 * * *' in IST = 00:15 IST every night
    cron.schedule('15 0 * * *', async () => {
        const startTime = Date.now();
        logger.info('Risk recompute cron started', { job: 'risk-recompute' });

        try {
            // Load all non-terminal, non-backfilled, non-deleted records
            const records = await apiDb.complianceRecord.findMany({
                where: {
                    status: { notIn: ['filed', 'waived'] },
                    isBackfilled: false,
                    isDeleted: false,
                },
                select: {
                    id: true,
                    dueDate: true,
                    status: true,
                    riskLevel: true,
                    daysRemaining: true,
                    updatedAt: true,
                    isBackfilled: true,
                },
            });

            const stats = await computeAndUpdateRiskBatch(records);
            const duration = Date.now() - startTime;

            logger.info('Risk recompute cron completed', {
                ...stats,
                duration_ms: duration,
                job: 'risk-recompute',
            });

            // Heartbeat to Redis
            try {
                await redisClient.setEx(
                    HEARTBEAT_KEY,
                    HEARTBEAT_TTL,
                    new Date().toISOString(),
                );
            } catch {
                logger.warn('Failed to write heartbeat to Redis', { job: 'risk-recompute' });
            }
        } catch (error) {
            logger.error('Risk recompute cron FAILED', {
                error: (error as Error).message,
                job: 'risk-recompute',
            });
            // Sentry alert would go here in production
        }
    }, {
        timezone: 'Asia/Kolkata',
    });

    logger.info('Risk recompute cron registered — 00:15 IST daily');
}
