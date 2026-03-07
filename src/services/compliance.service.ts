// ─────────────────────────────────────────────────────────────────────────────
// Compliance Service — M03 full compliance workflow
// Templates + Subscriptions + Records + Risk + Filing + Lock/Unlock
// ─────────────────────────────────────────────────────────────────────────────

import { Prisma } from '@prisma/client';
import { apiDb } from '../repositories/prisma.client.js';
import * as compRepo from '../repositories/compliance.repository.js';
import { computeAndUpdateRisk } from './riskEngine.service.js';
import { validatePDF, uploadEvidencePDF, generateSignedUrl } from './s3.service.js';
import {
    computeRiskLevel,
    computeDaysRemaining,
    calculateDueDate,
    generatePeriodsAhead,
    isValidTransition,
    todayInIST,
    ComplianceStatus,
} from '../utils/complianceDates.js';
import { AppError } from '../utils/appError.js';
import { logger } from '../utils/logger.js';
import { templatePropagationQueue } from '../jobs/templatePropagation.job.js';
import { withTenant } from '../lib/tenantDb.js';

// ── Template Management (Super Admin) ────────────────────────────────────────

export async function listTemplates(role: string, firmId?: string) {
    const isSuperAdmin = role === 'super_admin';
    return compRepo.findAllTemplates(isSuperAdmin, firmId);
}

export async function getLibrary(firmId: string) {
    return compRepo.getGlobalTemplateLibrary(firmId);
}

/**
 * Create a new compliance template. Super Admin only.
 */
export async function createTemplate(data: Record<string, unknown>, superAdminEmail: string) {
    // Basic validation is handled by DTO, but we enforce business rules here
    if (!data.name || !data.short_code || !data.authority || !data.frequency || typeof data.due_day !== 'number') {
        throw new AppError('VALIDATION_ERROR', 'Missing required fields for template creation', 422);
    }

    return apiDb.$transaction(async (tx) => {
        // Check short_code uniqueness
        const existing = await tx.complianceTemplate.findUnique({
            where: { shortCode: data.short_code as string },
        });

        if (existing) {
            throw new AppError('CONFLICT', `Template with short_code ${data.short_code} already exists`, 409);
        }

        const template = await tx.complianceTemplate.create({
            data: {
                name: data.name as string,
                shortCode: data.short_code as string,
                authority: data.authority as string,
                frequency: data.frequency as string,
                dueDay: data.due_day as number,
                dueMonthOffset: (data.due_month_offset as number) || 0,
                applicableEntityTypes: (data.applicable_entity_types as string[]) || [],
                isActive: true,
                version: 1,
                countryCode: (data.country_code as string) || 'IN',
                notes: (data.notes as string) || null,
                effectiveFrom: data.effective_from ? new Date(data.effective_from as string) : new Date(),
            },
        });

        // Initialize version record
        await compRepo.createTemplateVersion(
            template.id,
            {
                version: 1,
                changeDescription: 'Initial configuration',
                changedBy: superAdminEmail,
                oldDueDay: null,
                newDueDay: template.dueDay,
                snapshot: template as unknown as object,
            },
            tx,
        );

        return template;
    });
}

/**
 * Update a compliance template. Super Admin only.
 * frequency is IMMUTABLE — reject if included.
 * If due_day changes, enqueue Bull Queue job for background propagation.
 */
export async function updateTemplate(
    templateId: string,
    data: Record<string, unknown>,
    superAdminEmail: string,
) {
    // Reject frequency changes — immutable after creation
    if (data.frequency !== undefined) {
        throw new AppError(
            'VALIDATION_ERROR',
            'Template frequency cannot be changed after creation. Create a new template instead.',
            422,
        );
    }

    if (!data.change_description || (data.change_description as string).trim() === '') {
        throw new AppError('VALIDATION_ERROR', 'change_description is required when updating a template', 422);
    }

    return apiDb.$transaction(async (tx) => {
        const current = await tx.complianceTemplate.findUnique({
            where: { id: templateId },
        });

        if (!current) {
            throw new AppError('NOT_FOUND', 'Template not found', 404);
        }

        const newVersion = current.version + 1;
        const oldDueDay = current.dueDay;
        const newDueDay = data.due_day !== undefined ? (data.due_day as number | null) : current.dueDay;

        // Update template
        const updateData: Record<string, unknown> = { version: newVersion };
        if (data.name !== undefined) updateData.name = data.name;
        if (data.due_day !== undefined) updateData.dueDay = data.due_day;
        if (data.due_month_offset !== undefined) updateData.dueMonthOffset = data.due_month_offset;
        if (data.applicable_entity_types !== undefined) updateData.applicableEntityTypes = data.applicable_entity_types;
        if (data.is_active !== undefined) updateData.isActive = data.is_active;
        if (data.notes !== undefined) updateData.notes = data.notes;

        const updated = await tx.complianceTemplate.update({
            where: { id: templateId },
            data: updateData,
        });

        // Create version record
        await compRepo.createTemplateVersion(
            templateId,
            {
                version: newVersion,
                changeDescription: data.change_description as string,
                changedBy: superAdminEmail,
                oldDueDay,
                newDueDay,
                snapshot: current as unknown as object,
            },
            tx,
        );

        // If due_day changed, enqueue propagation job
        if (data.due_day !== undefined && data.due_day !== oldDueDay) {
            await templatePropagationQueue.add('propagate-due-date', {
                templateId,
                newDueDay,
                newDueMonthOffset: data.due_month_offset !== undefined
                    ? data.due_month_offset
                    : current.dueMonthOffset,
            });
            logger.info('Template due_day change — propagation job enqueued', {
                templateId,
                oldDueDay,
                newDueDay,
            });
        }

        return updated;
    });
}

// ── Subscription Management ──────────────────────────────────────────────────

export async function getSubscriptions(firmId: string) {
    return compRepo.getSubscriptions(firmId);
}

export async function subscribe(firmId: string, templateId: string, userId: string) {
    const template = await compRepo.findTemplateById(templateId);
    if (!template) {
        throw new AppError('NOT_FOUND', 'Template not found', 404);
    }
    if (!template.isActive) {
        throw new AppError('VALIDATION_ERROR', 'Cannot subscribe to an inactive template', 422);
    }

    // Check if already subscribed and active
    const existing = await withTenant(firmId, async (tx) => {
        return tx.firmComplianceSubscription.findUnique({
            where: { firmId_templateId: { firmId, templateId } },
        });
    });

    if (existing && existing.isActive) {
        throw new AppError('CONFLICT', 'Already subscribed to this template', 409);
    }

    return compRepo.upsertSubscription(firmId, templateId, true, userId);
}

export async function unsubscribe(firmId: string, templateId: string) {
    const existing = await withTenant(firmId, async (tx) => {
        return tx.firmComplianceSubscription.findUnique({
            where: { firmId_templateId: { firmId, templateId } },
        });
    });

    if (!existing) {
        throw new AppError('NOT_FOUND', 'Subscription not found', 404);
    }

    return compRepo.upsertSubscription(firmId, templateId, false, existing.activatedBy);
}

// ── Super Admin Insights ─────────────────────────────────────────────────────
export async function getPlatformSummary() {
    const [totalFirms, totalClients, totalTemplates] = await Promise.all([
        apiDb.firm.count({ where: { status: 'active' } }),
        apiDb.client.count({ where: { isDeleted: false, isActive: true } }),
        apiDb.complianceTemplate.count({ where: { isActive: true } }),
    ]);

    return {
        firms: { total: totalFirms },
        clients: { total: totalClients },
        templates: { total: totalTemplates },
        status: 'healthy',
    };
}

// ── Record Generation ────────────────────────────────────────────────────────

/**
 * Generate compliance records for a new client.
 * Called inside createClient transaction (AD-06).
 */
export async function generateRecordsForClient(
    firmId: string,
    clientId: string,
    entityType: string,
    userId: string,
    tx: Prisma.TransactionClient,
) {
    const templates = await compRepo.getActiveSubscribedTemplates(firmId);
    const today = todayInIST();
    const recordsToCreate: Prisma.ComplianceRecordCreateManyInput[] = [];

    for (const template of templates) {
        // Filter by applicable entity types
        if (!template.applicableEntityTypes.includes(entityType)) {
            continue;
        }

        const periods = generatePeriodsAhead(
            template.frequency,
            today,
            {
                frequency: template.frequency,
                dueDay: template.dueDay,
                dueMonthOffset: template.dueMonthOffset,
            },
            3,
        );

        for (const period of periods) {
            if (!period.dueDate) continue; // Skip one_time with null due date

            const riskLevel = computeRiskLevel(period.dueDate, 'not_started');
            const daysRemaining = computeDaysRemaining(period.dueDate, 'not_started');

            recordsToCreate.push({
                firmId,
                clientId,
                templateId: template.id,
                templateVersion: template.version,
                periodLabel: period.periodLabel,
                periodStart: period.periodStart,
                periodEnd: period.periodEnd,
                dueDate: period.dueDate,
                originalDueDate: period.dueDate,
                riskLevel,
                daysRemaining,
                isAutoGenerated: true,
                status: 'not_started',
            });
        }
    }

    if (recordsToCreate.length > 0) {
        await compRepo.bulkCreateRecords(recordsToCreate, tx);
        logger.info('Compliance records auto-generated for client', {
            firmId,
            clientId,
            count: recordsToCreate.length,
        });
    }
}

// ── Record Listing ───────────────────────────────────────────────────────────

export async function listRecords(
    firmId: string,
    filters: Record<string, unknown>,
    pagination: { page: number; limit: number },
) {
    const result = await compRepo.findByFirmId(firmId, filters, pagination);

    // Recompute risk on read — FR-RISK-004 (only writes if changed)
    for (const record of result.data) {
        await computeAndUpdateRisk({
            id: record.id,
            dueDate: record.dueDate,
            status: record.status,
            riskLevel: record.riskLevel,
            daysRemaining: record.daysRemaining,
            updatedAt: record.updatedAt,
        });
    }

    return result;
}

export async function listByClient(
    firmId: string,
    clientId: string,
    filters: Record<string, unknown>,
    pagination: { page: number; limit: number },
) {
    // Verify client belongs to firm
    const client = await withTenant(firmId, async (tx) => {
        return tx.client.findFirst({
            where: { id: clientId, firmId, isDeleted: false },
        });
    });
    if (!client) {
        throw new AppError('NOT_FOUND', 'Client not found', 404);
    }

    const result = await compRepo.findByClientId(firmId, clientId, filters, pagination);

    for (const record of result.data) {
        await computeAndUpdateRisk({
            id: record.id,
            dueDate: record.dueDate,
            status: record.status,
            riskLevel: record.riskLevel,
            daysRemaining: record.daysRemaining,
            updatedAt: record.updatedAt,
        });
    }

    return result;
}

export async function getRecord(firmId: string, recordId: string) {
    const record = await compRepo.findById(firmId, recordId);
    if (!record) {
        throw new AppError('NOT_FOUND', 'Compliance record not found', 404);
    }

    // Recompute risk on read
    await computeAndUpdateRisk({
        id: record.id,
        dueDate: record.dueDate,
        status: record.status,
        riskLevel: record.riskLevel,
        daysRemaining: record.daysRemaining,
        updatedAt: record.updatedAt,
    });

    return record;
}

// ── Status Transitions ───────────────────────────────────────────────────────

export async function updateStatus(
    firmId: string,
    recordId: string,
    newStatus: ComplianceStatus,
    userId: string,
    updatedAt: string,
) {
    const record = await compRepo.findById(firmId, recordId);
    if (!record) {
        throw new AppError('NOT_FOUND', 'Compliance record not found', 404);
    }

    // FR-EVID-004: lock check
    if (record.isLocked) {
        throw new AppError(
            'RECORD_LOCKED',
            'This record is locked. Unlock the record before making changes.',
            403,
        );
    }

    // Validate transition
    const currentStatus = record.status as ComplianceStatus;
    if (!isValidTransition(currentStatus, newStatus)) {
        throw new AppError(
            'VALIDATION_ERROR',
            `Invalid status transition from ${currentStatus} to ${newStatus}`,
            422,
        );
    }

    // filed transition must go through fileRecord, not updateStatus
    if (newStatus === 'filed') {
        throw new AppError(
            'VALIDATION_ERROR',
            'To mark a record as filed, use the file endpoint with evidence',
            422,
        );
    }

    const clientUpdatedAt = new Date(updatedAt);

    // Optimistic lock: try up to 3 times
    let retries = 0;
    while (retries < 3) {
        const result = await withTenant(firmId, async (tx) => {
            const updateResult = await tx.$executeRaw`
                UPDATE compliance_records
                SET status = ${newStatus},
                    updated_at = NOW()
                WHERE id = ${recordId}::uuid
                  AND updated_at = ${retries === 0 ? clientUpdatedAt : new Date()}
                  AND firm_id = ${firmId}::uuid
            `;

            if (updateResult === 0) {
                return null; // Concurrent modification
            }

            // Timeline event
            await compRepo.createTimelineEvent(
                {
                    firmId,
                    clientId: record.clientId,
                    eventType: 'COMPLIANCE_STATUS_CHANGED',
                    entityType: 'compliance_record',
                    entityId: recordId,
                    payload: {
                        from: currentStatus,
                        to: newStatus,
                        changed_by: userId,
                    },
                },
                tx,
            );

            return true;
        });

        if (result) break;
        retries++;
        if (retries >= 3) {
            throw new AppError('CONFLICT', 'Failed to update — record was modified concurrently', 409);
        }
    }

    // Recompute risk after transition
    const updated = await compRepo.findById(firmId, recordId);
    if (updated) {
        await computeAndUpdateRisk({
            id: updated.id,
            dueDate: updated.dueDate,
            status: updated.status,
            riskLevel: updated.riskLevel,
            daysRemaining: updated.daysRemaining,
            updatedAt: updated.updatedAt,
        });
        await compRepo.invalidateDashboardCache(firmId);
    }

    return updated;
}

// ── Due Date Override ────────────────────────────────────────────────────────

export async function overrideDueDate(
    firmId: string,
    recordId: string,
    newDueDate: Date,
    reason: string | undefined,
    userId: string,
) {
    const record = await compRepo.findById(firmId, recordId);
    if (!record) {
        throw new AppError('NOT_FOUND', 'Compliance record not found', 404);
    }

    if (record.isLocked) {
        throw new AppError('RECORD_LOCKED', 'This record is locked. Unlock the record before making changes.', 403);
    }

    if (record.status === 'filed' || record.status === 'waived') {
        throw new AppError('FORBIDDEN', 'Cannot override due date for filed/waived records', 403);
    }

    const oldDueDate = record.dueDate;

    await withTenant(firmId, async (tx) => {
        // original_due_date is immutable after first override
        const updateData: Record<string, unknown> = {
            dueDate: newDueDate,
            dueDateOverridden: true,
            dueDateOverrideReason: reason || null,
            updatedAt: new Date(),
        };

        // Only set original_due_date on FIRST override
        if (!record.dueDateOverridden) {
            updateData.originalDueDate = record.dueDate;
        }

        await tx.complianceRecord.updateMany({
            where: { id: recordId, firmId },
            data: updateData,
        });

        await compRepo.createTimelineEvent(
            {
                firmId,
                clientId: record.clientId,
                eventType: 'DUE_DATE_OVERRIDDEN',
                entityType: 'compliance_record',
                entityId: recordId,
                payload: {
                    from: oldDueDate.toISOString(),
                    to: newDueDate.toISOString(),
                    reason: reason || null,
                    changed_by: userId,
                },
            },
            tx,
        );
    });

    // Recompute risk
    const updated = await compRepo.findById(firmId, recordId);
    if (updated) {
        await computeAndUpdateRisk({
            id: updated.id,
            dueDate: updated.dueDate,
            status: updated.status,
            riskLevel: updated.riskLevel,
            daysRemaining: updated.daysRemaining,
            updatedAt: updated.updatedAt,
        });
        await compRepo.invalidateDashboardCache(firmId);
    }

    return updated;
}

// ── Assignment ───────────────────────────────────────────────────────────────

export async function assignRecord(
    firmId: string,
    recordId: string,
    assignedTo: string,
    userId: string,
) {
    const record = await compRepo.findById(firmId, recordId);
    if (!record) {
        throw new AppError('NOT_FOUND', 'Compliance record not found', 404);
    }

    if (record.isLocked) {
        throw new AppError('RECORD_LOCKED', 'This record is locked. Unlock the record before making changes.', 403);
    }

    // Verify assignee belongs to firm and is active
    const assignee = await withTenant(firmId, async (tx) => {
        return tx.user.findFirst({
            where: { id: assignedTo, firmId, isActive: true, isDeleted: false },
        });
    });
    if (!assignee) {
        throw new AppError('VALIDATION_ERROR', 'Assigned user must be an active member of this firm', 422);
    }

    await withTenant(firmId, async (tx) => {
        await tx.complianceRecord.updateMany({
            where: { id: recordId, firmId },
            data: { assignedTo, updatedAt: new Date() },
        });

        await compRepo.createTimelineEvent(
            {
                firmId,
                clientId: record.clientId,
                eventType: 'COMPLIANCE_RECORD_REASSIGNED',
                entityType: 'compliance_record',
                entityId: recordId,
                payload: {
                    assigned_to: assignedTo,
                    assigned_by: userId,
                },
            },
            tx,
        );
    });

    return compRepo.findById(firmId, recordId);
}

// ── Waive ────────────────────────────────────────────────────────────────────

export async function waiveRecord(
    firmId: string,
    recordId: string,
    reason: string,
    userId: string,
) {
    const record = await compRepo.findById(firmId, recordId);
    if (!record) {
        throw new AppError('NOT_FOUND', 'Compliance record not found', 404);
    }

    if (record.isLocked) {
        throw new AppError('CONFLICT', 'Waiving a locked (filed) record is not allowed', 409);
    }

    if (!reason || reason.trim() === '') {
        throw new AppError('VALIDATION_ERROR', 'Waive reason is required', 422);
    }

    await withTenant(firmId, async (tx) => {
        await tx.complianceRecord.updateMany({
            where: { id: recordId, firmId },
            data: {
                status: 'waived',
                waiveReason: reason,
                riskLevel: 'none',
                daysRemaining: null,
                updatedAt: new Date(),
            },
        });

        await compRepo.createTimelineEvent(
            {
                firmId,
                clientId: record.clientId,
                eventType: 'COMPLIANCE_RECORD_WAIVED',
                entityType: 'compliance_record',
                entityId: recordId,
                payload: {
                    reason,
                    waived_by: userId,
                },
            },
            tx,
        );
    });

    await compRepo.invalidateDashboardCache(firmId);
    return compRepo.findById(firmId, recordId);
}

// ── Filing Evidence ──────────────────────────────────────────────────────────

export async function fileRecord(
    firmId: string,
    recordId: string,
    evidenceData: { filed_on_date: string; ack_number: string; portal_reference?: string },
    fileBuffer: Buffer,
    originalFileName: string,
    userId: string,
) {
    const record = await compRepo.findById(firmId, recordId);
    if (!record) {
        throw new AppError('NOT_FOUND', 'Compliance record not found', 404);
    }

    // Only under_review can be filed
    if (record.status !== 'under_review') {
        throw new AppError(
            'VALIDATION_ERROR',
            `Invalid status transition from ${record.status} to filed`,
            422,
        );
    }

    if (record.isLocked) {
        throw new AppError('CONFLICT', 'Record is already filed and locked', 409);
    }

    // All validations BEFORE any DB write
    const filedOnDate = new Date(evidenceData.filed_on_date);
    const today = todayInIST();

    if (filedOnDate > today) {
        throw new AppError('VALIDATION_ERROR', 'Filed date cannot be in the future', 422);
    }

    if (filedOnDate < record.periodStart) {
        throw new AppError('VALIDATION_ERROR', 'Filed date cannot precede the compliance period start', 422);
    }

    if (evidenceData.ack_number.length < 5) {
        throw new AppError('VALIDATION_ERROR', 'Acknowledgement number must be at least 5 characters', 422);
    }

    // Validate PDF magic bytes
    validatePDF(fileBuffer);

    // Upload to S3 — must succeed before DB lock
    const s3Key = await uploadEvidencePDF(firmId, recordId, fileBuffer, originalFileName);

    // Lock record in transaction
    await withTenant(firmId, async (tx) => {
        await compRepo.lockRecord(
            firmId,
            recordId,
            {
                filed_on_date: filedOnDate,
                ack_number: evidenceData.ack_number,
                portal_reference: evidenceData.portal_reference,
                evidence_url: s3Key,
            },
            userId,
            tx,
        );

        // Timeline event — ack_number redacted in logs
        await compRepo.createTimelineEvent(
            {
                firmId,
                clientId: record.clientId,
                eventType: 'COMPLIANCE_RECORD_FILED',
                entityType: 'compliance_record',
                entityId: recordId,
                payload: {
                    ack_number: '[REDACTED]',
                    filed_on_date: evidenceData.filed_on_date,
                    filed_by: userId,
                },
            },
            tx,
        );
    });

    await compRepo.invalidateDashboardCache(firmId);

    logger.info('Compliance record filed', {
        firmId,
        recordId,
        ack_number: '[REDACTED]',
    });

    return compRepo.findById(firmId, recordId);
}

// ── Unlock ───────────────────────────────────────────────────────────────────

export async function unlockRecord(
    firmId: string,
    recordId: string,
    reason: string,
    userId: string,
) {
    const record = await compRepo.findById(firmId, recordId);
    if (!record) {
        throw new AppError('NOT_FOUND', 'Compliance record not found', 404);
    }

    if (!record.isLocked) {
        throw new AppError('CONFLICT', 'This record is not locked', 409);
    }

    if (!reason || reason.trim() === '') {
        throw new AppError('VALIDATION_ERROR', 'Unlock reason is required', 422);
    }

    await withTenant(firmId, async (tx) => {
        await compRepo.unlockRecord(firmId, recordId, reason, userId, tx);

        // Immutable timeline event — REVOKE UPDATE,DELETE already applied at schema level
        await compRepo.createTimelineEvent(
            {
                firmId,
                clientId: record.clientId,
                eventType: 'COMPLIANCE_RECORD_UNLOCKED',
                entityType: 'compliance_record',
                entityId: recordId,
                payload: {
                    reason,
                    unlocked_by: userId,
                    prior_ack_number: '[REDACTED]',
                    unlocked_at: new Date().toISOString(),
                },
            },
            tx,
        );
    });

    await compRepo.invalidateDashboardCache(firmId);
    return compRepo.findById(firmId, recordId);
}

// ── Evidence URL ─────────────────────────────────────────────────────────────

export async function getEvidenceUrl(
    firmId: string,
    recordId: string,
    userId: string,
) {
    const record = await compRepo.findById(firmId, recordId);
    if (!record) {
        throw new AppError('NOT_FOUND', 'Compliance record not found', 404);
    }

    if (!record.evidenceUrl) {
        throw new AppError('NOT_FOUND', 'No filing evidence attached', 404);
    }

    const signedUrl = await generateSignedUrl(record.evidenceUrl, firmId);

    logger.info('Evidence URL generated', {
        firmId,
        recordId,
        userId,
        generatedAt: new Date().toISOString(),
        action: 'evidence_url',
    });

    return { signed_url: signedUrl, expires_in: 3600 };
}

// ── Manual Record Creation ───────────────────────────────────────────────────

export async function createManualRecord(
    firmId: string,
    data: {
        client_id: string;
        template_id: string;
        period_label: string;
        period_start: string;
        period_end: string;
    },
    userId: string,
) {
    // Verify client belongs to firm
    const client = await withTenant(firmId, async (tx) => {
        return tx.client.findFirst({
            where: { id: data.client_id, firmId, isDeleted: false },
        });
    });
    if (!client) {
        throw new AppError('NOT_FOUND', 'Client not found', 404);
    }

    // Load template
    const template = await compRepo.findTemplateById(data.template_id);
    if (!template) {
        throw new AppError('NOT_FOUND', 'Template not found', 404);
    }

    const periodEnd = new Date(data.period_end);
    const dueDate = calculateDueDate(
        {
            frequency: template.frequency,
            dueDay: template.dueDay,
            dueMonthOffset: template.dueMonthOffset,
        },
        periodEnd,
    );

    const computedDueDate = dueDate || periodEnd; // Fallback for one_time
    const riskLevel = computeRiskLevel(computedDueDate, 'not_started');
    const daysRemaining = computeDaysRemaining(computedDueDate, 'not_started');

    try {
        const created = await withTenant(firmId, async (tx) => {
            const record = await tx.complianceRecord.create({
                data: {
                    firmId,
                    clientId: data.client_id,
                    templateId: data.template_id,
                    templateVersion: template.version,
                    periodLabel: data.period_label,
                    periodStart: new Date(data.period_start),
                    periodEnd: periodEnd,
                    dueDate: computedDueDate,
                    originalDueDate: computedDueDate,
                    status: 'not_started',
                    isAutoGenerated: false,
                    riskLevel,
                    daysRemaining,
                },
            });

            await compRepo.createTimelineEvent(
                {
                    firmId,
                    clientId: data.client_id,
                    eventType: 'COMPLIANCE_RECORD_CREATED',
                    entityType: 'compliance_record',
                    entityId: record.id,
                    payload: {
                        template_id: data.template_id,
                        period_label: data.period_label,
                        created_by: userId,
                    },
                },
                tx,
            );

            return record;
        });

        return created;
    } catch (err: unknown) {
        if (
            err instanceof Prisma.PrismaClientKnownRequestError &&
            err.code === 'P2002'
        ) {
            throw new AppError(
                'CONFLICT',
                'A compliance record already exists for this client, template, and period',
                409,
            );
        }
        throw err;
    }
}

// ── Dashboard ────────────────────────────────────────────────────────────────

export async function getDashboardSummary(firmId: string) {
    const today = todayInIST();
    const weekFromNow = new Date(today);
    weekFromNow.setDate(weekFromNow.getDate() + 7);

    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
    const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0);

    const [riskSummary, overduePreview, dueThisWeek, filedThisMonth] = await withTenant(
        firmId,
        async (tx) => {
            return Promise.all([
                compRepo.getDashboardRiskSummary(firmId),
                compRepo.getOverdueList(firmId, { page: 1, limit: 5 }),
                tx.complianceRecord.count({
                    where: {
                        firmId,
                        isDeleted: false,
                        isBackfilled: false,
                        status: { notIn: ['filed', 'waived'] },
                        dueDate: { gte: today, lte: weekFromNow },
                    },
                }),
                tx.complianceRecord.count({
                    where: {
                        firmId,
                        isDeleted: false,
                        status: 'filed',
                        filedAt: { gte: monthStart, lte: monthEnd },
                    },
                }),
            ]);
        },
    );

    return {
        risk_summary: riskSummary,
        overdue_count: overduePreview.total,
        overdue_preview: overduePreview.data,
        due_this_week: dueThisWeek,
        filed_this_month: filedThisMonth,
    };
}
