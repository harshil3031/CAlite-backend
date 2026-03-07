// ─────────────────────────────────────────────────────────────────────────────
// Compliance Repository — All DB queries for M03
// RLS enforced: firmId always from JWT, never from request body
// ─────────────────────────────────────────────────────────────────────────────

import { Prisma } from '@prisma/client';
import { apiDb } from './prisma.client.js';
import { redisClient } from './redis.client.js';
import { todayInIST } from '../utils/complianceDates.js';
import { logger } from '../utils/logger.js';
import crypto from 'crypto';
import { withTenant } from '../lib/tenantDb.js';

// ── Template Queries ─────────────────────────────────────────────────────────

/**
 * List templates — Super Admin sees all, CA admin/staff see only subscribed templates.
 * BUG-05: compliance_templates has NO RLS — global library.
 */
export async function findAllTemplates(forSuperAdmin: boolean, firmId?: string) {
    if (forSuperAdmin) {
        return apiDb.complianceTemplate.findMany({
            orderBy: { name: 'asc' },
        });
    }

    // For CA admin/staff: only templates with active subscription
    return withTenant(firmId!, async (tx) => {
        return tx.complianceTemplate.findMany({
            where: {
                subscriptions: {
                    some: {
                        firmId: firmId!,
                        isActive: true,
                    },
                },
                isActive: true,
            },
            orderBy: { name: 'asc' },
        });
    });
}

/**
 * List ALL active templates and join with firm's subscription if exists.
 */
export async function getGlobalTemplateLibrary(firmId: string) {
    const templates = await withTenant(firmId, async (tx) => {
        return tx.complianceTemplate.findMany({
            where: { isActive: true },
            include: {
                subscriptions: {
                    where: { firmId },
                    select: { isActive: true },
                },
            },
            orderBy: { name: 'asc' },
        });
    });

    return templates.map((t: any) => ({
        ...t,
        isSubscribed: t.subscriptions.length > 0 && t.subscriptions[0].isActive,
    }));
}

export async function findTemplateById(id: string) {
    return apiDb.complianceTemplate.findUnique({ where: { id } });
}

export async function createTemplateVersion(
    templateId: string,
    data: {
        version: number;
        changeDescription: string;
        changedBy: string;
        oldDueDay: number | null;
        newDueDay: number | null;
        snapshot: object;
    },
    tx?: Prisma.TransactionClient,
) {
    const db = tx ?? apiDb;
    return db.complianceTemplateVersion.create({
        data: {
            templateId,
            version: data.version,
            changeDescription: data.changeDescription,
            changedBy: data.changedBy,
            oldDueDay: data.oldDueDay,
            newDueDay: data.newDueDay,
            snapshot: data.snapshot as Prisma.InputJsonValue,
        },
    });
}

// ── Subscription Queries ─────────────────────────────────────────────────────

export async function getSubscriptions(firmId: string) {
    return withTenant(firmId, async (tx) => {
        return tx.firmComplianceSubscription.findMany({
            where: { firmId },
            include: {
                template: {
                    select: {
                        id: true,
                        name: true,
                        shortCode: true,
                        authority: true,
                        frequency: true,
                        isActive: true,
                    },
                },
            },
            orderBy: { activatedAt: 'desc' },
        });
    });
}

export async function upsertSubscription(
    firmId: string,
    templateId: string,
    isActive: boolean,
    userId: string,
) {
    return withTenant(firmId, async (tx) => {
        return tx.firmComplianceSubscription.upsert({
            where: {
                firmId_templateId: {
                    firmId,
                    templateId,
                },
            },
            create: {
                firmId,
                templateId,
                isActive,
                activatedBy: userId,
            },
            update: {
                isActive,
                activatedAt: new Date(),
                activatedBy: userId,
            },
        });
    });
}

export async function getActiveSubscribedTemplates(firmId: string) {
    const subs = await withTenant(firmId, async (tx) => {
        return tx.firmComplianceSubscription.findMany({
            where: {
                firmId,
                isActive: true,
                template: { isActive: true },
            },
            include: { template: true },
        });
    });
    return subs.map((s: { template: typeof subs[0]['template'] }) => s.template);
}

// ── Record Queries ───────────────────────────────────────────────────────────

export async function bulkCreateRecords(
    records: Prisma.ComplianceRecordCreateManyInput[],
    tx?: Prisma.TransactionClient,
) {
    if (tx) {
        return tx.complianceRecord.createMany({
            data: records,
            skipDuplicates: true, // Idempotent by DB UNIQUE constraint
        });
    }

    // If no tx provided and records exist, use withTenant for first record's firmId
    if (records.length === 0) {
        return { count: 0 };
    }

    const firmId = records[0].firmId as string;
    return withTenant(firmId, async (db) => {
        return db.complianceRecord.createMany({
            data: records,
            skipDuplicates: true,
        });
    });
}

interface RecordFilters {
    client_id?: string;
    template_id?: string;
    status?: string;
    risk_level?: string;
    assigned_to?: string;
    period_label?: string;
    overdue?: boolean;
    ack_number?: string;
    from_date?: string;
    to_date?: string;
}

interface Pagination {
    page: number;
    limit: number;
}

/**
 * List compliance records for a firm with filters, pagination.
 * Default sort: risk_level priority (FR-RISK-006), then due_date ASC.
 */
export async function findByFirmId(
    firmId: string,
    filters: RecordFilters,
    pagination: Pagination,
) {
    const where: Prisma.ComplianceRecordWhereInput = {
        firmId,
        isDeleted: false,
    };

    if (filters.client_id) where.clientId = filters.client_id;
    if (filters.template_id) where.templateId = filters.template_id;
    if (filters.status) where.status = filters.status;
    if (filters.risk_level) where.riskLevel = filters.risk_level;
    if (filters.assigned_to) where.assignedTo = filters.assigned_to;
    if (filters.period_label) where.periodLabel = filters.period_label;

    if (filters.overdue) {
        const today = todayInIST();
        where.status = { notIn: ['filed', 'waived'] };
        where.dueDate = { lt: today };
    }

    if (filters.ack_number && filters.ack_number.length >= 3) {
        where.ackNumber = { contains: filters.ack_number, mode: 'insensitive' };
    }

    if (filters.from_date || filters.to_date) {
        where.dueDate = {
            ...(typeof where.dueDate === 'object' ? where.dueDate as object : {}),
            ...(filters.from_date ? { gte: new Date(filters.from_date) } : {}),
            ...(filters.to_date ? { lte: new Date(filters.to_date) } : {}),
        };
    }

    const skip = (pagination.page - 1) * pagination.limit;

    const [data, total] = await withTenant(firmId, async (tx) => {
        return Promise.all([
            tx.complianceRecord.findMany({
                where,
                include: {
                    template: { select: { name: true, shortCode: true } },
                    client: { select: { fullName: true } },
                },
                orderBy: [
                    // FR-RISK-006: risk-level priority sort
                    // Prisma doesn't support CASE — we use raw for complex sort later if needed
                    // For now, use dueDate ASC as primary sort
                    { dueDate: 'asc' },
                ],
                skip,
                take: pagination.limit,
            }),
            tx.complianceRecord.count({ where }),
        ]);
    });

    return {
        data,
        meta: {
            total,
            page: pagination.page,
            limit: pagination.limit,
            totalPages: Math.ceil(total / pagination.limit),
        },
    };
}

export async function findByClientId(
    firmId: string,
    clientId: string,
    filters: RecordFilters,
    pagination: Pagination,
) {
    return findByFirmId(firmId, { ...filters, client_id: clientId }, pagination);
}

export async function findById(firmId: string, recordId: string) {
    return withTenant(firmId, async (tx) => {
        return tx.complianceRecord.findFirst({
            where: {
                id: recordId,
                firmId,
                isDeleted: false,
            },
            include: {
                template: { select: { name: true, shortCode: true, authority: true } },
                client: { select: { fullName: true, pan: true } },
            },
        });
    });
}

export async function updateRecord(
    firmId: string,
    recordId: string,
    data: Prisma.ComplianceRecordUpdateInput,
    tx?: Prisma.TransactionClient,
) {
    if (tx) {
        return tx.complianceRecord.updateMany({
            where: { id: recordId, firmId },
            data: {
                ...data,
                updatedAt: new Date(),
            },
        });
    }
    return withTenant(firmId, async (db) => {
        return db.complianceRecord.updateMany({
            where: { id: recordId, firmId },
            data: {
                ...data,
                updatedAt: new Date(),
            },
        });
    });
}

export async function lockRecord(
    firmId: string,
    recordId: string,
    evidenceData: {
        filed_on_date: Date;
        ack_number: string;
        portal_reference?: string;
        evidence_url: string;
    },
    userId: string,
    tx?: Prisma.TransactionClient,
) {
    if (tx) {
        return tx.complianceRecord.updateMany({
            where: { id: recordId, firmId },
            data: {
                status: 'filed',
                isLocked: true,
                riskLevel: 'none',
                daysRemaining: null,
                filedAt: new Date(),
                filedBy: userId,
                filedOnDate: evidenceData.filed_on_date,
                ackNumber: evidenceData.ack_number,
                portalReference: evidenceData.portal_reference || null,
                evidenceUrl: evidenceData.evidence_url,
                updatedAt: new Date(),
            },
        });
    }
    return withTenant(firmId, async (db) => {
        return db.complianceRecord.updateMany({
            where: { id: recordId, firmId },
            data: {
                status: 'filed',
                isLocked: true,
                riskLevel: 'none',
                daysRemaining: null,
                filedAt: new Date(),
                filedBy: userId,
                filedOnDate: evidenceData.filed_on_date,
                ackNumber: evidenceData.ack_number,
                portalReference: evidenceData.portal_reference || null,
                evidenceUrl: evidenceData.evidence_url,
                updatedAt: new Date(),
            },
        });
    });
}

export async function unlockRecord(
    firmId: string,
    recordId: string,
    reason: string,
    userId: string,
    tx?: Prisma.TransactionClient,
) {
    if (tx) {
        return tx.complianceRecord.updateMany({
            where: { id: recordId, firmId },
            data: {
                isLocked: false,
                status: 'under_review',
                filedAt: null,
                filedBy: null,
                filedOnDate: null,
                ackNumber: null,
                portalReference: null,
                evidenceUrl: null,
                lastUnlockedAt: new Date(),
                lastUnlockedBy: userId,
                lastUnlockReason: reason,
                updatedAt: new Date(),
            },
        });
    }
    return withTenant(firmId, async (db) => {
        return db.complianceRecord.updateMany({
            where: { id: recordId, firmId },
            data: {
                isLocked: false,
                status: 'under_review',
                filedAt: null,
                filedBy: null,
                filedOnDate: null,
                ackNumber: null,
                portalReference: null,
                evidenceUrl: null,
                lastUnlockedAt: new Date(),
                lastUnlockedBy: userId,
                lastUnlockReason: reason,
                updatedAt: new Date(),
            },
        });
    });
}

// ── Dashboard Queries ────────────────────────────────────────────────────────

const DASHBOARD_CACHE_TTL = 300; // 5 minutes

export async function getDashboardRiskSummary(firmId: string) {
    const cacheKey = `dashboard:summary:${firmId}`;

    // Try Redis cache first
    try {
        const cached = await redisClient.get(cacheKey);
        if (cached) {
            return JSON.parse(cached);
        }
    } catch {
        // Redis down — proceed with DB query
    }

    const result = await withTenant(firmId, async (tx) => {
        return tx.$queryRaw<
            { risk_level: string; count: bigint }[]
        >`
            SELECT risk_level, COUNT(*) as count
            FROM compliance_records
            WHERE firm_id = ${firmId}::uuid
              AND is_deleted = false
              AND status NOT IN ('waived')
              AND is_backfilled = false
            GROUP BY risk_level
        `;
    });

    const summary: Record<string, number> = {
        critical: 0,
        red: 0,
        yellow: 0,
        green: 0,
        none: 0,
    };

    for (const row of result) {
        if (row.risk_level in summary) {
            summary[row.risk_level] = Number(row.count);
        }
    }

    // Cache in Redis
    try {
        await redisClient.setEx(cacheKey, DASHBOARD_CACHE_TTL, JSON.stringify(summary));
    } catch {
        // Redis down — non-critical
    }

    return summary;
}

export async function invalidateDashboardCache(firmId: string) {
    try {
        await redisClient.del(`dashboard:summary:${firmId}`);
    } catch {
        // Redis down — non-critical
    }
}

export async function getOverdueList(firmId: string, pagination: Pagination) {
    const where: Prisma.ComplianceRecordWhereInput = {
        firmId,
        isDeleted: false,
        isBackfilled: false,
        riskLevel: 'critical',
    };

    const [data, total] = await withTenant(firmId, async (tx) => {
        return Promise.all([
            tx.complianceRecord.findMany({
                where,
                include: {
                    client: { select: { fullName: true } },
                    template: { select: { name: true } },
                },
                orderBy: { daysRemaining: 'asc' },
                skip: (pagination.page - 1) * pagination.limit,
                take: pagination.limit,
            }),
            tx.complianceRecord.count({ where }),
        ]);
    });

    return { data, total };
}

// ── Timeline Event Helper ────────────────────────────────────────────────────

export async function createTimelineEvent(
    data: {
        firmId: string;
        clientId?: string;
        eventType: string;
        entityType: string;
        entityId: string;
        payload: object;
    },
    tx?: Prisma.TransactionClient,
) {
    const payloadStr = JSON.stringify(data.payload);
    const integrityHash = crypto.createHash('sha256').update(payloadStr).digest('hex');

    if (tx) {
        return tx.timelineEvent.create({
            data: {
                firmId: data.firmId,
                clientId: data.clientId || null,
                eventType: data.eventType,
                entityType: data.entityType,
                entityId: data.entityId,
                payload: data.payload as Prisma.InputJsonValue,
                integrityHash,
            },
        });
    }

    return withTenant(data.firmId, async (db) => {
        return db.timelineEvent.create({
            data: {
                firmId: data.firmId,
                clientId: data.clientId || null,
                eventType: data.eventType,
                entityType: data.entityType,
                entityId: data.entityId,
                payload: data.payload as Prisma.InputJsonValue,
                integrityHash,
            },
        });
    });
}

// ── Eligible Clients (for cron job) ──────────────────────────────────────────

export async function getEligibleClients(firmId: string, applicableEntityTypes: string[]) {
    return withTenant(firmId, async (tx) => {
        return tx.client.findMany({
            where: {
                firmId,
                isActive: true,
                isDeleted: false,
                entityType: { in: applicableEntityTypes },
            },
            select: { id: true, entityType: true },
        });
    });
}
