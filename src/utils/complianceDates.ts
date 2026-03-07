// ─────────────────────────────────────────────────────────────────────────────
// Compliance Date Utilities — FR-RISK-002, FR-CMP
// All date logic uses IST (Asia/Kolkata) per AD-11
// ─────────────────────────────────────────────────────────────────────────────

export type ComplianceStatus =
    | 'not_started'
    | 'in_progress'
    | 'pending_client_data'
    | 'under_review'
    | 'filed'
    | 'on_hold'
    | 'waived';

export type RiskLevel = 'green' | 'yellow' | 'red' | 'critical' | 'none';

export type Frequency = 'monthly' | 'quarterly' | 'half_yearly' | 'annually' | 'one_time';

// ── IST Date Helper ──────────────────────────────────────────────────────────

/**
 * Returns startOfDay in IST (Asia/Kolkata) timezone.
 * All compliance date logic operates in IST per AD-11.
 */
export function todayInIST(): Date {
    const istDateStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    return new Date(istDateStr);
}

// ── Risk Level Computation (FR-RISK-002) ─────────────────────────────────────

/**
 * Exact logic from FR-RISK-002.
 * on_hold does NOT exempt from overdue risk.
 */
export function computeRiskLevel(dueDate: Date, status: ComplianceStatus): RiskLevel {
    // Step 1: terminal statuses → 'none'
    if (status === 'filed' || status === 'waived') {
        return 'none';
    }

    // Step 2: compute days remaining from IST today
    const today = todayInIST();
    const dueDateStart = new Date(new Date(dueDate).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }));
    const diffMs = dueDateStart.getTime() - today.getTime();
    const daysRemaining = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    // Step 3-6: risk thresholds in exact order
    if (daysRemaining < 0) return 'critical';
    if (daysRemaining < 3) return 'red';
    if (daysRemaining <= 7) return 'yellow';
    return 'green';
}

/**
 * Compute days_remaining from a due date in IST.
 * Negative = overdue, null when filed/waived.
 */
export function computeDaysRemaining(dueDate: Date, status: ComplianceStatus): number | null {
    if (status === 'filed' || status === 'waived') {
        return null;
    }
    const today = todayInIST();
    const dueDateStart = new Date(new Date(dueDate).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }));
    const diffMs = dueDateStart.getTime() - today.getTime();
    return Math.floor(diffMs / (1000 * 60 * 60 * 24));
}

// ── Due Date Calculator ──────────────────────────────────────────────────────

interface TemplateLike {
    frequency: string;
    dueDay: number | null;
    dueMonthOffset?: number | null;
}

/**
 * Calculate due date from template config and period end.
 * Returns null for one_time or when due_day is null.
 */
export function calculateDueDate(template: TemplateLike, periodEnd: Date): Date | null {
    if (template.dueDay === null || template.dueDay === undefined) {
        return null;
    }

    const freq = template.frequency as Frequency;
    const pe = new Date(periodEnd);

    if (freq === 'one_time') {
        return null;
    }

    if (freq === 'monthly') {
        // Due = due_day of MONTH AFTER periodEnd
        const month = pe.getMonth() + 1; // next month
        const year = pe.getFullYear() + (month > 11 ? 1 : 0);
        const adjustedMonth = month > 11 ? month - 12 : month;
        return safeDate(year, adjustedMonth, template.dueDay);
    }

    if (freq === 'quarterly') {
        // Due = due_day of MONTH AFTER quarter end
        const month = pe.getMonth() + 1;
        const year = pe.getFullYear() + (month > 11 ? 1 : 0);
        const adjustedMonth = month > 11 ? month - 12 : month;
        return safeDate(year, adjustedMonth, template.dueDay);
    }

    if (freq === 'half_yearly') {
        // H1(Apr-Sep) → due_day of Oct, H2(Oct-Mar) → due_day of Apr
        const month = pe.getMonth() + 1; // next month after period end
        const year = pe.getFullYear() + (month > 11 ? 1 : 0);
        const adjustedMonth = month > 11 ? month - 12 : month;
        return safeDate(year, adjustedMonth, template.dueDay);
    }

    if (freq === 'annually') {
        // due = due_day of (FY start month + due_month_offset) — same calendar year
        // FY starts in April (month 3 in 0-indexed). due_month_offset=3 → July
        const fyStartMonth = 3; // April (0-indexed)
        const offset = template.dueMonthOffset ?? 0;
        const targetMonth = fyStartMonth + offset;
        // Use the year of the period end's FY
        const peMonth = pe.getMonth();
        const peYear = pe.getFullYear();
        // For Indian FY, if period ends in Jan-Mar, FY started previous year
        const fyStartYear = peMonth < 3 ? peYear - 1 : peYear;
        const actualMonth = targetMonth > 11 ? targetMonth - 12 : targetMonth;
        const actualYear = targetMonth > 11 ? fyStartYear + 1 : fyStartYear;
        return safeDate(actualYear, actualMonth, template.dueDay);
    }

    return null;
}

/**
 * Create a Date clamping the day to the last valid day of the month.
 * Handles months with 28/29/30/31 days.
 */
function safeDate(year: number, month: number, day: number): Date {
    // Get the last day of the target month
    const lastDay = new Date(year, month + 1, 0).getDate();
    const clampedDay = Math.min(day, lastDay);
    return new Date(year, month, clampedDay);
}

// ── Period Label Generation ──────────────────────────────────────────────────

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Generate human-readable period label.
 * Indian FY: Apr-Mar, Q1=Apr-Jun, Q2=Jul-Sep, Q3=Oct-Dec, Q4=Jan-Mar
 */
export function getPeriodLabel(frequency: string, periodStart: Date): string {
    const ps = new Date(periodStart);
    const month = ps.getMonth(); // 0-indexed
    const year = ps.getFullYear();

    if (frequency === 'monthly') {
        return `${MONTH_NAMES[month]} ${year}`;
    }

    if (frequency === 'quarterly') {
        // Indian FY quarters: Q1=Apr(3)-Jun, Q2=Jul(6)-Sep, Q3=Oct(9)-Dec, Q4=Jan(0)-Mar
        const fyYear = month >= 3 ? year : year - 1;
        const fyLabel = `FY${fyYear}-${String(fyYear + 1).slice(2)}`;
        let quarter: number;
        if (month >= 3 && month <= 5) quarter = 1;
        else if (month >= 6 && month <= 8) quarter = 2;
        else if (month >= 9 && month <= 11) quarter = 3;
        else quarter = 4; // Jan-Mar
        return `Q${quarter} ${fyLabel}`;
    }

    if (frequency === 'annually') {
        const fyYear = month >= 3 ? year : year - 1;
        return `FY ${fyYear}-${String(fyYear + 1).slice(2)}`;
    }

    if (frequency === 'half_yearly') {
        const fyYear = month >= 3 ? year : year - 1;
        const fyLabel = `FY${fyYear}-${String(fyYear + 1).slice(2)}`;
        // H1=Apr-Sep, H2=Oct-Mar
        const half = (month >= 3 && month <= 8) ? 1 : 2;
        return `H${half} ${fyLabel}`;
    }

    if (frequency === 'one_time') {
        return 'One-Time';
    }

    return `${MONTH_NAMES[month]} ${year}`;
}

// ── Period Bounds ────────────────────────────────────────────────────────────

export interface PeriodBounds {
    periodStart: Date;
    periodEnd: Date;
}

/**
 * Get period start/end for a given frequency and reference date.
 * Indian FY: Apr 1 to Mar 31.
 */
export function getPeriodBounds(frequency: string, referenceDate: Date): PeriodBounds {
    const ref = new Date(referenceDate);
    const month = ref.getMonth();
    const year = ref.getFullYear();

    if (frequency === 'monthly') {
        const start = new Date(year, month, 1);
        const end = new Date(year, month + 1, 0); // last day of month
        return { periodStart: start, periodEnd: end };
    }

    if (frequency === 'quarterly') {
        // Indian FY quarters
        let qStart: number;
        if (month >= 3 && month <= 5) qStart = 3;       // Q1: Apr
        else if (month >= 6 && month <= 8) qStart = 6;   // Q2: Jul
        else if (month >= 9 && month <= 11) qStart = 9;  // Q3: Oct
        else qStart = 0;                                  // Q4: Jan
        const qStartYear = qStart === 0 ? year : year;
        const start = new Date(qStartYear, qStart, 1);
        const end = new Date(qStartYear, qStart + 3, 0);
        return { periodStart: start, periodEnd: end };
    }

    if (frequency === 'half_yearly') {
        // H1=Apr-Sep, H2=Oct-Mar
        if (month >= 3 && month <= 8) {
            return {
                periodStart: new Date(year, 3, 1),  // Apr 1
                periodEnd: new Date(year, 9, 0),     // Sep 30
            };
        }
        if (month >= 9) {
            return {
                periodStart: new Date(year, 9, 1),   // Oct 1
                periodEnd: new Date(year + 1, 3, 0),  // Mar 31
            };
        }
        // Jan-Mar — H2 of previous FY
        return {
            periodStart: new Date(year - 1, 9, 1),  // Oct 1 prev year
            periodEnd: new Date(year, 3, 0),          // Mar 31
        };
    }

    if (frequency === 'annually') {
        // Indian FY: Apr 1 to Mar 31
        const fyStart = month >= 3 ? year : year - 1;
        return {
            periodStart: new Date(fyStart, 3, 1),       // Apr 1
            periodEnd: new Date(fyStart + 1, 3, 0),      // Mar 31
        };
    }

    if (frequency === 'one_time') {
        return {
            periodStart: new Date(year, 0, 1),
            periodEnd: new Date(year, 11, 31),
        };
    }

    // Fallback
    return {
        periodStart: new Date(year, month, 1),
        periodEnd: new Date(year, month + 1, 0),
    };
}

// ── Period Generation ────────────────────────────────────────────────────────

export interface GeneratedPeriod {
    periodStart: Date;
    periodEnd: Date;
    periodLabel: string;
    dueDate: Date | null;
    originalDueDate: Date | null;
}

/**
 * Generate upcoming periods for a compliance template.
 * - monthly: 3 monthly periods
 * - quarterly: periods covering next 3 months (1-2 quarters)
 * - annually: current FY period only
 * - half_yearly: current half period only
 * - one_time: single period, dueDate=null
 */
export function generatePeriodsAhead(
    frequency: string,
    fromDate: Date,
    templateLike: TemplateLike,
    count: number = 3,
): GeneratedPeriod[] {
    const periods: GeneratedPeriod[] = [];

    if (frequency === 'monthly') {
        const ref = new Date(fromDate);
        for (let i = 0; i < count; i++) {
            const d = new Date(ref.getFullYear(), ref.getMonth() + i, 1);
            const bounds = getPeriodBounds('monthly', d);
            const label = getPeriodLabel('monthly', bounds.periodStart);
            const due = calculateDueDate(templateLike, bounds.periodEnd);
            periods.push({
                periodStart: bounds.periodStart,
                periodEnd: bounds.periodEnd,
                periodLabel: label,
                dueDate: due,
                originalDueDate: due,
            });
        }
        return periods;
    }

    if (frequency === 'quarterly') {
        // Generate periods covering next 3 months — could be 1-2 quarters
        const ref = new Date(fromDate);
        const covered = new Set<string>();
        for (let i = 0; i < count; i++) {
            const d = new Date(ref.getFullYear(), ref.getMonth() + i, 1);
            const bounds = getPeriodBounds('quarterly', d);
            const key = bounds.periodStart.toISOString();
            if (covered.has(key)) continue;
            covered.add(key);
            const label = getPeriodLabel('quarterly', bounds.periodStart);
            const due = calculateDueDate(templateLike, bounds.periodEnd);
            periods.push({
                periodStart: bounds.periodStart,
                periodEnd: bounds.periodEnd,
                periodLabel: label,
                dueDate: due,
                originalDueDate: due,
            });
        }
        return periods;
    }

    if (frequency === 'annually') {
        const bounds = getPeriodBounds('annually', fromDate);
        const label = getPeriodLabel('annually', bounds.periodStart);
        const due = calculateDueDate(templateLike, bounds.periodEnd);
        periods.push({
            periodStart: bounds.periodStart,
            periodEnd: bounds.periodEnd,
            periodLabel: label,
            dueDate: due,
            originalDueDate: due,
        });
        return periods;
    }

    if (frequency === 'half_yearly') {
        const bounds = getPeriodBounds('half_yearly', fromDate);
        const label = getPeriodLabel('half_yearly', bounds.periodStart);
        const due = calculateDueDate(templateLike, bounds.periodEnd);
        periods.push({
            periodStart: bounds.periodStart,
            periodEnd: bounds.periodEnd,
            periodLabel: label,
            dueDate: due,
            originalDueDate: due,
        });
        return periods;
    }

    if (frequency === 'one_time') {
        const bounds = getPeriodBounds('one_time', fromDate);
        periods.push({
            periodStart: bounds.periodStart,
            periodEnd: bounds.periodEnd,
            periodLabel: 'One-Time',
            dueDate: null,
            originalDueDate: null,
        });
        return periods;
    }

    return periods;
}

// ── Status Transition Validation ─────────────────────────────────────────────

const VALID_TRANSITIONS: Record<ComplianceStatus, ComplianceStatus[]> = {
    not_started: ['in_progress'],
    in_progress: ['pending_client_data', 'under_review'],
    pending_client_data: ['in_progress'],
    under_review: ['in_progress', 'filed'],
    filed: [],          // must unlock first
    on_hold: ['in_progress'],
    waived: [],         // cannot transition out
};

/**
 * Check if a status transition is valid.
 * Special rules:
 * - Any non-filed, non-waived → on_hold
 * - Any non-filed → waived (Admin only — RBAC checked at service level)
 */
export function isValidTransition(from: ComplianceStatus, to: ComplianceStatus): boolean {
    // Special: on_hold allowed from any non-filed, non-waived status
    if (to === 'on_hold') {
        return from !== 'filed' && from !== 'waived';
    }

    // Special: waived allowed from any non-filed status
    if (to === 'waived') {
        return from !== 'filed';
    }

    const allowed = VALID_TRANSITIONS[from];
    if (!allowed) return false;
    return allowed.includes(to);
}
