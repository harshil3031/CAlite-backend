// ─────────────────────────────────────────────────────────────────────────────
// Dashboard Types — LOCKED SHAPE (AD-11 backward compatibility)
// Future layers populate null fields. NEVER change structure, only null → real.
// ─────────────────────────────────────────────────────────────────────────────

export interface EntityTypeBreakdown {
    Individual: number;
    Proprietorship: number;
    Partnership: number;
    LLP: number;
    'Pvt Ltd': number;
    'Public Ltd': number;
    Trust: number;
    HUF: number;
}

// Layer 2 — real data
export interface ClientStats {
    total: number;
    active: number;
    inactive: number;
    by_entity_type: EntityTypeBreakdown;
}

// Layer 3 — compliance (null until Layer 3)
export interface ComplianceStats {
    due_this_week: number | null;
    overdue: number | null;
    filed_this_month: number | null;
    risk_summary: {
        critical: number | null;
        red: number | null;
        yellow: number | null;
        green: number | null;
    };
}

// Layer 5 — tasks (null until Layer 5)
export interface TaskStats {
    pending: number | null;
    overdue: number | null;
    due_today: number | null;
}

// Full locked shape — never change keys, only populate nulls in future layers
export interface DashboardSummaryDTO {
    clients: ClientStats;
    compliance: ComplianceStats;
    recent_activity: null; // Layer 4
    tasks: TaskStats;
    generated_at: string;
    firm_id: string | null;
}
