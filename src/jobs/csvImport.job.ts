import { Queue, Worker, Job } from 'bullmq';
import { env } from '../config/env.js';
import { importRepository } from '../repositories/import.repository.js';
import { logger } from '../utils/logger.js';

// BullMQ requires ioredis-compatible connection (maxRetriesPerRequest: null)
// We supply host/port directly parsed from REDIS_URL so no ioredis import needed
const redisUrlObj = new URL(env.REDIS_URL);

export const bullConnection = {
    host: redisUrlObj.hostname,
    port: parseInt(redisUrlObj.port || '6379', 10),
    maxRetriesPerRequest: null as null,
};

// Export queue for enqueueing jobs (used in import.service.ts)
export const importQueue = new Queue('csv-import', { connection: bullConnection });

let worker: Worker | null = null;

// initWorker is called by the app startup (index.ts) — NOT at module import time.
// This prevents the Worker from holding the process open during test runs.
export const initImportWorker = () => {
    worker = new Worker('csv-import', async (job: Job) => {
        const { firmId, rows, import_batch_id, userId, correlationId } = job.data;

        logger.info('Starting background CSV import job', { firmId, batchId: import_batch_id, correlationId });

        const batchSize = 50;
        let imported = 0;

        for (let i = 0; i < rows.length; i += batchSize) {
            const batch = rows.slice(i, i + batchSize);
            await importRepository.bulkCreateClients(firmId, batch, import_batch_id, userId);
            imported += batch.length;
        }

        logger.info('Background CSV import job completed', { firmId, batchId: import_batch_id, imported, correlationId });

    }, { connection: bullConnection });

    worker.on('failed', (job, err) => {
        if (job) {
            logger.error(`CSV import job ${job.id} failed`, { error: err.message });
        }
    });

    return worker;
};

export const closeImportWorker = async () => {
    if (worker) {
        await worker.close();
        worker = null;
    }
    await importQueue.close();
};
