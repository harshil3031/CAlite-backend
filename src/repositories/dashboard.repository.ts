import { apiDb } from './prisma.client.js';
import { EntityTypeBreakdown } from '../types/dashboard.types.js';

// All 8 known entity types — always present even if count = 0
const ALL_ENTITY_TYPES: (keyof EntityTypeBreakdown)[] = [
    'Individual',
    'Proprietorship',
    'Partnership',
    'LLP',
    'Pvt Ltd',
    'Public Ltd',
    'Trust',
    'HUF',
];

export class DashboardRepository {
    async getClientStats(firmId: string | null) {
        if (!firmId) {
            return {
                total: 0,
                active: 0,
                inactive: 0,
                by_entity_type: ALL_ENTITY_TYPES.reduce<Record<string, number>>((acc, type) => {
                    acc[type] = 0;
                    return acc;
                }, {}) as unknown as EntityTypeBreakdown,
            };
        }

        // Run both queries in parallel — never sequential (performance constraint)
        const [countResult, entityTypeResult] = await Promise.all([
            // Query 1 — total / active / inactive counts via raw SQL for conditional aggregation
            apiDb.$queryRaw<{ total: bigint; active: bigint; inactive: bigint }[]>`
                SELECT
                    COUNT(*)                                    AS total,
                    COUNT(*) FILTER (WHERE is_active = true)   AS active,
                    COUNT(*) FILTER (WHERE is_active = false)  AS inactive
                FROM clients
                WHERE firm_id = ${firmId}::uuid
                AND is_deleted = false
            `,
            // Query 2 — entity type breakdown via Prisma groupBy
            apiDb.client.groupBy({
                by: ['entityType'],
                where: {
                    firmId,
                    isDeleted: false,
                },
                _count: {
                    id: true,
                },
            }),
        ]);

        // Parse bigint → number from raw query result
        const counts = countResult[0] ?? { total: 0n, active: 0n, inactive: 0n };

        // Seed all 8 types at 0, then override with actual DB counts
        const by_entity_type = ALL_ENTITY_TYPES.reduce<Record<string, number>>((acc, type) => {
            acc[type] = 0;
            return acc;
        }, {});

        for (const row of entityTypeResult) {
            const type = row.entityType as string;
            if (type in by_entity_type) {
                by_entity_type[type] = row._count.id;
            }
        }

        return {
            total: Number(counts.total),
            active: Number(counts.active),
            inactive: Number(counts.inactive),
            by_entity_type: by_entity_type as unknown as EntityTypeBreakdown,
        };
    }
}

export const dashboardRepository = new DashboardRepository();
