import { dashboardRepository } from '../repositories/dashboard.repository.js';
import { DashboardSummaryDTO } from '../types/dashboard.types.js';
import { logger } from '../utils/logger.js';
import * as complianceService from './compliance.service.js';
import { withTenant } from '../lib/tenantDb.js';

export class DashboardService {
    async getSummary(firmId: string | null, correlationId?: string): Promise<DashboardSummaryDTO> {
        // Layer 2 + Layer 3 in parallel
        const [clientStats, complianceSummary] = await withTenant(firmId, async () => {
            return Promise.all([
                dashboardRepository.getClientStats(firmId),
                firmId ? complianceService.getDashboardSummary(firmId).catch((err) => {
                    logger.warn('Failed to fetch compliance summary for dashboard', {
                        firmId,
                        error: (err as Error).message,
                        correlationId,
                    });
                    // Return nulls if compliance data unavailable
                    return null;
                }) : null,
            ]);
        });

        logger.info('Dashboard summary fetched', { firmId, correlationId });

        const dto: DashboardSummaryDTO = {
            clients: clientStats,

            // Layer 3 — compliance (now real data)
            compliance: complianceSummary
                ? {
                    due_this_week: complianceSummary.due_this_week,
                    overdue: complianceSummary.overdue_count,
                    filed_this_month: complianceSummary.filed_this_month,
                    risk_summary: {
                        critical: complianceSummary.risk_summary.critical ?? 0,
                        red: complianceSummary.risk_summary.red ?? 0,
                        yellow: complianceSummary.risk_summary.yellow ?? 0,
                        green: complianceSummary.risk_summary.green ?? 0,
                    },
                }
                : {
                    due_this_week: null,
                    overdue: null,
                    filed_this_month: null,
                    risk_summary: {
                        critical: null,
                        red: null,
                        yellow: null,
                        green: null,
                    },
                },

            // Layer 4 — activity feed (null until Layer 4)
            recent_activity: null,

            // Layer 5 — tasks (null until Layer 5)
            tasks: {
                pending: null,
                overdue: null,
                due_today: null,
            },

            generated_at: new Date().toISOString(),
            firm_id: firmId || '',
        };

        return dto;
    }
}

export const dashboardService = new DashboardService();
