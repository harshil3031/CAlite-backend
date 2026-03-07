import { importRepository } from '../repositories/import.repository.js';
import { parseCsv } from '../utils/csvParser.js';
import { csvRowSchema } from '../validators/import.validator.js';
import { redisClient } from '../repositories/redis.client.js';
import { AppError } from '../utils/appError.js';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../utils/logger.js';
import { importQueue } from '../jobs/csvImport.job.js';
import { withTenant } from '../lib/tenantDb.js';

// Ensure redis is connected before each operation
// ioredis handles connection automatically. 
const ensureRedis = async () => {
    // No-op for ioredis in most cases, or check status
    if (redisClient.status !== 'ready' && redisClient.status !== 'connecting') {
        await redisClient.connect();
    }
};

export class ImportService {
    getTemplate(): string {
        return `client_name,pan,entity_type,mobile,email,gstin,address\nRamesh Shah,ABCDE1234F,Individual,9876543210,ramesh@email.com,,`;
    }

    async validateImport(firmId: string, fileBuffer: Buffer, correlationId?: string) {
        const rows = parseCsv(fileBuffer);

        if (rows.length === 0) {
            throw new AppError('VALIDATION_ERROR', 'CSV file is empty.', 400);
        }

        if (rows.length > 1000) {
            throw new AppError('UNPROCESSABLE_ENTITY', 'Import cannot exceed 1000 rows.', 422);
        }

        // We fetch early to optimize DB hit since we process up to 1000 max, 
        // we can fetch ALL pans existing in the db for this firm.
        // Or we can just extract pans from rows and use `findExistingPANs`
        const pansInFile = rows.map(r => typeof r.pan === 'string' ? r.pan.toUpperCase() : null).filter(Boolean) as string[];
        const existingPANs = await withTenant(firmId, async () => {
            return importRepository.findExistingPANs(firmId, pansInFile);
        });

        const valid_rows: any[] = [];
        const warning_rows: any[] = [];
        const error_rows: any[] = [];
        const errors: { row: number, field: string, message: string }[] = [];

        const filePanSet = new Set<string>();

        let rowNumber = 1; // Starting from 1 for data rows

        for (const rawRow of rows) {
            const rawPan = rawRow.pan ? String(rawRow.pan).trim().toUpperCase() : '';
            const rowErrors: { field: string, message: string }[] = [];

            const validation = csvRowSchema.safeParse(rawRow);

            if (!validation.success) {
                validation.error.errors.forEach(e => {
                    rowErrors.push({
                        field: e.path.join('.'),
                        message: e.message
                    });
                    errors.push({ row: rowNumber, field: e.path.join('.'), message: e.message });
                });
            } else {
                // Manually replace for correct object shape
                Object.assign(rawRow, validation.data);
            }

            // Check Duplicate PANs
            if (rawPan && !rowErrors.some(e => e.field === 'pan')) {
                if (filePanSet.has(rawPan)) {
                    const msg = "Duplicate PAN within file";
                    rowErrors.push({ field: 'pan', message: msg });
                    errors.push({ row: rowNumber, field: 'pan', message: msg });
                } else if (existingPANs.has(rawPan)) {
                    const msg = "A client with this PAN already exists in your firm.";
                    rowErrors.push({ field: 'pan', message: msg });
                    errors.push({ row: rowNumber, field: 'pan', message: msg });
                }

                if (validation.success && rowErrors.length === 0) {
                    filePanSet.add(rawPan);
                }
            }

            if (rowErrors.length > 0) {
                error_rows.push({ row: rowNumber, errors: rowErrors });
            } else {
                // If warning logic comes in the future it could go here. For now, they are valid.
                valid_rows.push({ ...rawRow });
            }

            rowNumber++;
        }

        const sessionId = uuidv4();
        const sessionPayload = {
            firmId,
            sessionId,
            valid_rows,
            warning_rows,
            error_rows,
            total: rows.length,
            created_at: new Date().toISOString()
        };

        const sessionKey = `import_session:${firmId}:${sessionId}`;
        // TTL 30 minutes = 1800 seconds
        await ensureRedis();
        await redisClient.set(sessionKey, JSON.stringify(sessionPayload), 'EX', 1800);

        logger.info('CSV import validated', {
            firmId,
            sessionId,
            total: rows.length,
            valid: valid_rows.length,
            errors: errors.length,
            correlationId
        });

        return {
            import_session_id: sessionId,
            total_rows: rows.length,
            valid_rows: valid_rows.length,
            skipped_rows: error_rows.length + warning_rows.length,
            errors: errors,
            warnings: [],
            expires_in: "30 minutes"
        };
    }

    async confirmImport(firmId: string, sessionId: string, userId: string, correlationId?: string) {
        const sessionKey = `import_session:${firmId}:${sessionId}`;
        await ensureRedis();
        const rawSession = await redisClient.get(sessionKey);

        if (!rawSession) {
            throw new AppError('NOT_FOUND', 'Import session not found or expired. Please re-upload your file.', 404);
        }

        const session = JSON.parse(rawSession);

        if (session.firmId !== firmId) {
            throw new AppError('NOT_FOUND', 'Import session not found or expired. Please re-upload your file.', 404); // Using 404 for tenant isolation as per instructions
        }

        const validRows = session.valid_rows || [];

        if (validRows.length === 0) {
            throw new AppError('UNPROCESSABLE_ENTITY', 'No valid rows to import.', 422);
        }

        const importBatchId = uuidv4();

        if (validRows.length <= 100) {
            // Synchronous commit
            await withTenant(firmId, async () => {
                return importRepository.bulkCreateClients(firmId, validRows, importBatchId, userId);
            });
            await ensureRedis();
            await redisClient.del(sessionKey);

            logger.info('Import confirmed', { firmId, batchId: importBatchId, imported: validRows.length, correlationId });

            return {
                status: 201,
                data: {
                    imported: validRows.length,
                    skipped: session.error_rows ? session.error_rows.length : 0,
                    import_batch_id: importBatchId,
                    warning_rows: session.warning_rows ? session.warning_rows.length : 0
                }
            };
        } else {
            // Background enqueue for > 100 rows
            await importQueue.add('csv-import', {
                firmId,
                sessionId,
                userId,
                import_batch_id: importBatchId,
                rows: validRows,
                correlationId
            });

            await ensureRedis();
            await redisClient.del(sessionKey);

            return {
                status: 202,
                data: {
                    message: "Import is being processed.",
                    import_batch_id: importBatchId,
                    total_rows: validRows.length
                }
            };
        }
    }
}

export const importService = new ImportService();
