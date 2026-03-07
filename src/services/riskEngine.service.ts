// ─────────────────────────────────────────────────────────────────────────────
// Risk Engine — Pure computation, no HTTP, no side effects
// FR-RISK-002, FR-RISK-004 (no blind writes)
// ─────────────────────────────────────────────────────────────────────────────

import { Prisma } from '@prisma/client';
import { apiDb } from '../repositories/prisma.client.js';
import {
    computeRiskLevel,
    computeDaysRemaining,
    ComplianceStatus,
    RiskLevel,
} from '../utils/complianceDates.js';
import { logger } from '../utils/logger.js';
import { AppError } from '../utils/appError.js';

interface ComplianceRecordLike {
    id: string;
    dueDate: Date;
    status: string;
    riskLevel: string;
    daysRemaining: number | null;
    updatedAt: Date;
    isBackfilled?: boolean;
}

const MAX_OPTIMISTIC_RETRIES = 3;

/**
 * Compute risk level and days_remaining for a single record.
 * FR-RISK-004: Only writes to DB if computed value ≠ stored value.
 * Uses optimistic locking (updated_at) with retry.
 */
export async function computeAndUpdateRisk(
    record: ComplianceRecordLike,
    tx?: Prisma.TransactionClient,
): Promise<ComplianceRecordLike> {
    const status = record.status as ComplianceStatus;
    const newRiskLevel = computeRiskLevel(record.dueDate, status);
    const newDaysRemaining = computeDaysRemaining(record.dueDate, status);

    // FR-RISK-004 — No blind writes: skip if values unchanged
    if (newRiskLevel === record.riskLevel && newDaysRemaining === record.daysRemaining) {
        return record;
    }

    const db = tx ?? apiDb;
    let retries = 0;
    let currentUpdatedAt = record.updatedAt;

    while (retries < MAX_OPTIMISTIC_RETRIES) {
        const result = await (db as typeof apiDb).$executeRaw`
            UPDATE compliance_records
            SET risk_level = ${newRiskLevel},
                days_remaining = ${newDaysRemaining},
                updated_at = NOW()
            WHERE id = ${record.id}::uuid
              AND updated_at = ${currentUpdatedAt}
        `;

        if (result > 0) {
            return {
                ...record,
                riskLevel: newRiskLevel,
                daysRemaining: newDaysRemaining,
                updatedAt: new Date(),
            };
        }

        // Row was changed concurrently — re-read and retry
        retries++;
        if (retries < MAX_OPTIMISTIC_RETRIES) {
            const fresh = await apiDb.complianceRecord.findUnique({
                where: { id: record.id },
            });
            if (!fresh) {
                throw new AppError('NOT_FOUND', 'Record not found during risk update', 404);
            }
            currentUpdatedAt = fresh.updatedAt;
            // Re-check if update still needed after re-read
            const freshRisk = computeRiskLevel(fresh.dueDate, fresh.status as ComplianceStatus);
            const freshDays = computeDaysRemaining(fresh.dueDate, fresh.status as ComplianceStatus);
            if (freshRisk === fresh.riskLevel && freshDays === fresh.daysRemaining) {
                return {
                    ...record,
                    riskLevel: fresh.riskLevel,
                    daysRemaining: fresh.daysRemaining,
                    updatedAt: fresh.updatedAt,
                };
            }
        }
    }

    throw new AppError('CONFLICT', 'Failed to update risk level after retries — concurrent modification', 409);
}

/**
 * Batch risk recompute for nightly cron.
 * Processes each record individually.
 * Skips: is_backfilled=true, status IN ('filed','waived') — FR-CMP-016
 */
export async function computeAndUpdateRiskBatch(
    records: ComplianceRecordLike[],
): Promise<{ evaluated: number; updated: number; unchanged: number }> {
    let evaluated = 0;
    let updated = 0;
    let unchanged = 0;

    for (const record of records) {
        // Skip backfilled records
        if (record.isBackfilled) {
            continue;
        }

        // Skip terminal statuses
        const status = record.status as ComplianceStatus;
        if (status === 'filed' || status === 'waived') {
            continue;
        }

        evaluated++;
        const newRiskLevel = computeRiskLevel(record.dueDate, status);
        const newDaysRemaining = computeDaysRemaining(record.dueDate, status);

        if (newRiskLevel === record.riskLevel && newDaysRemaining === record.daysRemaining) {
            unchanged++;
            continue;
        }

        try {
            await computeAndUpdateRisk(record);
            updated++;
        } catch (err) {
            // Log and continue — cron does not abort on individual failures
            logger.error('Risk recompute failed for record', {
                recordId: record.id,
                error: (err as Error).message,
            });
            unchanged++;
        }
    }

    return { evaluated, updated, unchanged };
}
