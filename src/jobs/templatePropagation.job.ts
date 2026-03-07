// ─────────────────────────────────────────────────────────────────────────────
// Template Due Date Propagation — Bull Queue Job
// DL-002: Process in batches of 500 rows per transaction
// ─────────────────────────────────────────────────────────────────────────────

import { Queue, Worker, Job } from 'bullmq';
import { bullConnection } from './csvImport.job.js';
import { apiDb } from '../repositories/prisma.client.js';
import { calculateDueDate } from '../utils/complianceDates.js';
import { logger } from '../utils/logger.js';

const QUEUE_NAME = 'template-propagation';
const BATCH_SIZE = 500;

export const templatePropagationQueue = new Queue(QUEUE_NAME, {
    connection: bullConnection,
});

let worker: Worker | null = null;

interface PropagationJobData {
    templateId: string;
    newDueDay: number | null;
    newDueMonthOffset: number | null;
}

export function initTemplatePropagationWorker(): Worker {
    worker = new Worker(QUEUE_NAME, async (job: Job<PropagationJobData>) => {
        const { templateId, newDueDay, newDueMonthOffset } = job.data;
        const startTime = Date.now();

        logger.info('Template propagation job started', { templateId, newDueDay });

        // Load template for frequency info
        const template = await apiDb.complianceTemplate.findUnique({
            where: { id: templateId },
        });

        if (!template) {
            logger.error('Template not found for propagation', { templateId });
            return;
        }

        let totalAffected = 0;
        let batchCount = 0;
        let offset = 0;
        let hasMore = true;

        while (hasMore) {
            // Find affected records in batches, ordered by id for stable batching
            const records = await apiDb.complianceRecord.findMany({
                where: {
                    templateId,
                    status: { notIn: ['filed', 'waived'] },
                    dueDateOverridden: false,
                    isDeleted: false,
                },
                select: {
                    id: true,
                    periodEnd: true,
                    dueDate: true,
                },
                orderBy: { id: 'asc' },
                skip: offset,
                take: BATCH_SIZE,
            });

            if (records.length === 0) {
                hasMore = false;
                break;
            }

            const batchStart = Date.now();

            // Process batch in a transaction
            await apiDb.$transaction(async (tx) => {
                for (const record of records) {
                    const newDueDate = calculateDueDate(
                        {
                            frequency: template.frequency,
                            dueDay: newDueDay,
                            dueMonthOffset: newDueMonthOffset,
                        },
                        record.periodEnd,
                    );

                    if (newDueDate) {
                        await tx.complianceRecord.update({
                            where: { id: record.id },
                            data: {
                                dueDate: newDueDate,
                                updatedAt: new Date(),
                            },
                        });
                    }
                }
            });

            totalAffected += records.length;
            batchCount++;

            logger.info('Template propagation batch completed', {
                templateId,
                batchIndex: batchCount,
                rowsUpdated: records.length,
                duration_ms: Date.now() - batchStart,
            });

            // If we got fewer than BATCH_SIZE, we're done
            if (records.length < BATCH_SIZE) {
                hasMore = false;
            } else {
                offset += BATCH_SIZE;
            }
        }

        const totalDuration = Date.now() - startTime;
        logger.info('Template propagation job completed', {
            templateId,
            totalAffected,
            batchCount,
            totalDuration_ms: totalDuration,
        });

    }, { connection: bullConnection });

    worker.on('failed', (job, err) => {
        if (job) {
            logger.error(`Template propagation job ${job.id} failed`, {
                error: err.message,
                templateId: job.data?.templateId,
            });
            // Sentry alert would go here in production
        }
    });

    logger.info('Template propagation worker initialized');
    return worker;
}

export async function closeTemplatePropagationWorker(): Promise<void> {
    if (worker) {
        await worker.close();
        worker = null;
    }
    await templatePropagationQueue.close();
}
