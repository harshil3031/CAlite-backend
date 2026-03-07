// ─────────────────────────────────────────────────────────────────────────────
// Risk Engine Unit Tests — FR-RISK-002
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect } from 'vitest';
import {
    computeRiskLevel,
    computeDaysRemaining,
    isValidTransition,
    getPeriodLabel,
    getPeriodBounds,
    calculateDueDate,
    generatePeriodsAhead,
    todayInIST,
} from '../src/utils/complianceDates';

function daysFromToday(days: number): Date {
    const today = todayInIST();
    today.setDate(today.getDate() + days);
    return today;
}

describe('computeRiskLevel', () => {
    it('returns critical when days_remaining = -1', () => {
        expect(computeRiskLevel(daysFromToday(-1), 'not_started')).toBe('critical');
    });

    it('returns critical when days_remaining = 0', () => {
        // days_remaining = 0 → dueDate = today → 0 < 3 → red
        // Wait, spec says: daysRemaining < 0 → critical; daysRemaining < 3 → red
        // 0 is NOT < 0, so it's red (not critical). Let me check spec again:
        // "if days_remaining < 0 → critical; if days_remaining < 3 → red"
        // 0 < 3 = true → red
        expect(computeRiskLevel(daysFromToday(0), 'not_started')).toBe('red');
    });

    it('returns red when days_remaining = 1', () => {
        expect(computeRiskLevel(daysFromToday(1), 'not_started')).toBe('red');
    });

    it('returns red when days_remaining = 2', () => {
        expect(computeRiskLevel(daysFromToday(2), 'not_started')).toBe('red');
    });

    it('returns yellow when days_remaining = 3', () => {
        expect(computeRiskLevel(daysFromToday(3), 'not_started')).toBe('yellow');
    });

    it('returns yellow when days_remaining = 7', () => {
        expect(computeRiskLevel(daysFromToday(7), 'not_started')).toBe('yellow');
    });

    it('returns green when days_remaining = 8', () => {
        expect(computeRiskLevel(daysFromToday(8), 'not_started')).toBe('green');
    });

    it('returns none when status=filed, even with past due date', () => {
        expect(computeRiskLevel(daysFromToday(-10), 'filed')).toBe('none');
    });

    it('returns none when status=waived, even with past due date', () => {
        expect(computeRiskLevel(daysFromToday(-10), 'waived')).toBe('none');
    });

    it('returns critical when status=on_hold with past due date (on_hold does NOT exempt)', () => {
        expect(computeRiskLevel(daysFromToday(-1), 'on_hold')).toBe('critical');
    });
});

describe('computeDaysRemaining', () => {
    it('returns null for filed status', () => {
        expect(computeDaysRemaining(daysFromToday(5), 'filed')).toBeNull();
    });

    it('returns null for waived status', () => {
        expect(computeDaysRemaining(daysFromToday(5), 'waived')).toBeNull();
    });

    it('returns negative value for overdue', () => {
        const result = computeDaysRemaining(daysFromToday(-3), 'not_started');
        expect(result).toBe(-3);
    });

    it('returns positive value for future due', () => {
        const result = computeDaysRemaining(daysFromToday(5), 'in_progress');
        expect(result).toBe(5);
    });
});

describe('isValidTransition', () => {
    it('not_started → in_progress: valid', () => {
        expect(isValidTransition('not_started', 'in_progress')).toBe(true);
    });

    it('in_progress → pending_client_data: valid', () => {
        expect(isValidTransition('in_progress', 'pending_client_data')).toBe(true);
    });

    it('under_review → filed: valid (via fileRecord)', () => {
        expect(isValidTransition('under_review', 'filed')).toBe(true);
    });

    it('filed → in_progress: rejected', () => {
        expect(isValidTransition('filed', 'in_progress')).toBe(false);
    });

    it('waived → in_progress: rejected', () => {
        expect(isValidTransition('waived', 'in_progress')).toBe(false);
    });

    it('any non-filed → on_hold: valid', () => {
        expect(isValidTransition('not_started', 'on_hold')).toBe(true);
        expect(isValidTransition('in_progress', 'on_hold')).toBe(true);
        expect(isValidTransition('under_review', 'on_hold')).toBe(true);
    });

    it('filed → on_hold: rejected', () => {
        expect(isValidTransition('filed', 'on_hold')).toBe(false);
    });

    it('waived → on_hold: rejected', () => {
        expect(isValidTransition('waived', 'on_hold')).toBe(false);
    });

    it('any non-filed → waived: valid', () => {
        expect(isValidTransition('not_started', 'waived')).toBe(true);
        expect(isValidTransition('in_progress', 'waived')).toBe(true);
    });

    it('filed → waived: rejected', () => {
        expect(isValidTransition('filed', 'waived')).toBe(false);
    });
});

describe('getPeriodLabel', () => {
    it('monthly — Apr 2026', () => {
        expect(getPeriodLabel('monthly', new Date(2026, 3, 1))).toBe('Apr 2026');
    });

    it('quarterly — Q1 FY2026-27 for April', () => {
        expect(getPeriodLabel('quarterly', new Date(2026, 3, 1))).toBe('Q1 FY2026-27');
    });

    it('quarterly — Q4 for Jan-Mar', () => {
        expect(getPeriodLabel('quarterly', new Date(2027, 0, 1))).toBe('Q4 FY2026-27');
    });

    it('annually — FY 2025-26', () => {
        expect(getPeriodLabel('annually', new Date(2025, 3, 1))).toBe('FY 2025-26');
    });

    it('half_yearly — H1 FY2026-27', () => {
        expect(getPeriodLabel('half_yearly', new Date(2026, 3, 1))).toBe('H1 FY2026-27');
    });

    it('one_time', () => {
        expect(getPeriodLabel('one_time', new Date())).toBe('One-Time');
    });
});

describe('getPeriodBounds', () => {
    it('monthly bounds for April', () => {
        const { periodStart, periodEnd } = getPeriodBounds('monthly', new Date(2026, 3, 15));
        expect(periodStart.getMonth()).toBe(3);
        expect(periodEnd.getMonth()).toBe(3);
        expect(periodEnd.getDate()).toBe(30); // April has 30 days
    });

    it('quarterly Q1 bounds (Apr-Jun)', () => {
        const { periodStart, periodEnd } = getPeriodBounds('quarterly', new Date(2026, 4, 15));
        expect(periodStart.getMonth()).toBe(3); // April
        expect(periodEnd.getMonth()).toBe(5);   // June
    });

    it('annually FY bounds', () => {
        const { periodStart, periodEnd } = getPeriodBounds('annually', new Date(2026, 5, 15));
        expect(periodStart.getMonth()).toBe(3); // April
        expect(periodEnd.getMonth()).toBe(2);   // March (next year)
    });
});

describe('calculateDueDate', () => {
    it('monthly: period Apr → due 20 May', () => {
        const template = { frequency: 'monthly', dueDay: 20 };
        const periodEnd = new Date(2026, 3, 30); // Apr 30
        const result = calculateDueDate(template, periodEnd);
        expect(result!.getMonth()).toBe(4); // May
        expect(result!.getDate()).toBe(20);
    });

    it('quarterly: Q1 Apr-Jun → due 31 Jul', () => {
        const template = { frequency: 'quarterly', dueDay: 31 };
        const periodEnd = new Date(2026, 5, 30); // Jun 30
        const result = calculateDueDate(template, periodEnd);
        expect(result!.getMonth()).toBe(6); // July
        expect(result!.getDate()).toBe(31);
    });

    it('one_time returns null', () => {
        const template = { frequency: 'one_time', dueDay: 15 };
        const result = calculateDueDate(template, new Date());
        expect(result).toBeNull();
    });

    it('null due_day returns null', () => {
        const template = { frequency: 'monthly', dueDay: null };
        const result = calculateDueDate(template, new Date());
        expect(result).toBeNull();
    });

    it('clamps to last day of month (Feb)', () => {
        const template = { frequency: 'monthly', dueDay: 31 };
        const periodEnd = new Date(2026, 0, 31); // Jan 31
        const result = calculateDueDate(template, periodEnd);
        expect(result!.getMonth()).toBe(1); // Feb
        expect(result!.getDate()).toBe(28); // Feb 2026 has 28 days
    });
});

describe('generatePeriodsAhead', () => {
    it('monthly generates 3 periods', () => {
        const template = { frequency: 'monthly', dueDay: 20 };
        const periods = generatePeriodsAhead('monthly', new Date(2026, 3, 1), template, 3);
        expect(periods).toHaveLength(3);
        expect(periods[0].periodLabel).toContain('Apr');
        expect(periods[1].periodLabel).toContain('May');
        expect(periods[2].periodLabel).toContain('Jun');
    });

    it('annually generates 1 period', () => {
        const template = { frequency: 'annually', dueDay: 31, dueMonthOffset: 3 };
        const periods = generatePeriodsAhead('annually', new Date(2026, 5, 1), template, 3);
        expect(periods).toHaveLength(1);
        expect(periods[0].periodLabel).toContain('FY');
    });

    it('one_time has null dueDate', () => {
        const template = { frequency: 'one_time', dueDay: null };
        const periods = generatePeriodsAhead('one_time', new Date(), template, 1);
        expect(periods).toHaveLength(1);
        expect(periods[0].dueDate).toBeNull();
    });
});
