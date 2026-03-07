// ─────────────────────────────────────────────────────────────────────────────
// Nightly Risk Recompute Cron Job
// Schedule: 00:15 IST nightly (frozen per DL-003 FA-005)
// ─────────────────────────────────────────────────────────────────────────────

import cron from 'node-cron';
import { apiDb } from '../repositories/prisma.client.js';
import { redisClient } from '../repositories/redis.client.js';
import { withTenant } from '../lib/tenantDb.js';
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
            // Load all non-terminal, non-backfilled, non-deleted records with firmId
            const records = await apiDb.complianceRecord.findMany({
                where: {
                    status: { notIn: ['filed', 'waived'] },
                    isBackfilled: false,
                    isDeleted: false,
                },
                select: {
                    id: true,
                    firmId: true,
                    dueDate: true,
                    status: true,
                    riskLevel: true,
                    daysRemaining: true,
                    updatedAt: true,
                    isBackfilled: true,
                },
            });

            // Group records by firmId for tenant context isolation
            const recordsByFirm = new Map<string, typeof records>();
            for (const record of records) {
                if (!recordsByFirm.has(record.firmId)) {
                    recordsByFirm.set(record.firmId, []);
                }
                recordsByFirm.get(record.firmId)!.push(record);
            }

            let totalEvaluated = 0;
            let totalUpdated = 0;
            let totalUnchanged = 0;

            // Process each firm's records in its own tenant context
            for (const [firmId, firmRecords] of recordsByFirm) {
                try {
                    await withTenant(firmId, async () => {
                        const stats = await computeAndUpdateRiskBatch(firmRecords);
                        totalEvaluated += stats.evaluated;
                        totalUpdated += stats.updated;
                        totalUnchanged += stats.unchanged;
                        
                        logger.info('Risk recompute completed for firm', {
                            firmId,
                            ...stats,
                            job: 'risk-recompute',
                        });
                    });
                } catch (err) {
                    // Log firm-specific error but continue processing other firms
                    logger.error('Risk recompute failed for firm', {
                        firmId,
                        error: (err as Error).message,
                        job: 'risk-recompute',
                    });
                }
            }

            const duration = Date.now() - startTime;

            logger.info('Risk recompute cron completed', {
                evaluated: totalEvaluated,
                updated: totalUpdated,
                unchanged: totalUnchanged,
                firmsProcessed: recordsByFirm.size,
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
