// ─────────────────────────────────────────────────────────────────────────────
// Compliance Validators — Zod schemas with allowlist approach
// risk_level and firm_id silently stripped from all request bodies
// ─────────────────────────────────────────────────────────────────────────────

import { z } from 'zod';

const COMPLIANCE_STATUSES = [
    'not_started',
    'in_progress',
    'pending_client_data',
    'under_review',
    'filed',
    'on_hold',
    'waived',
] as const;

const RISK_LEVELS = ['green', 'yellow', 'red', 'critical', 'none'] as const;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const updateStatusSchema = z.object({
    status: z.enum(COMPLIANCE_STATUSES, {
        errorMap: () => ({ message: 'Invalid compliance status' }),
    }),
    updatedAt: z.string().datetime({ message: 'updatedAt must be a valid ISO date string' }),
    notes: z.string().max(1000, 'Notes must not exceed 1000 characters').optional(),
});

export const fileRecordSchema = z.object({
    filed_on_date: z.string().min(1, 'Filed date is required'),
    ack_number: z
        .string()
        .min(5, 'Acknowledgement number must be at least 5 characters')
        .max(100, 'Acknowledgement number must not exceed 100 characters'),
    portal_reference: z.string().max(200).optional(),
});

export const unlockRecordSchema = z.object({
    reason: z.string().min(10, 'Unlock reason must be at least 10 characters'),
});

export const waiveRecordSchema = z.object({
    reason: z.string().min(1, 'Waive reason is required'),
});

export const overrideDueDateSchema = z.object({
    due_date: z.string().datetime({ message: 'due_date must be a valid ISO date string' }).or(
        z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'due_date must be a valid date (YYYY-MM-DD)'),
    ),
    reason: z.string().max(500, 'Reason must not exceed 500 characters').optional(),
});

export const assignRecordSchema = z.object({
    assigned_to: z.string().regex(UUID_REGEX, 'assigned_to must be a valid UUID'),
});

export const listRecordsSchema = z.object({
    client_id: z.string().regex(UUID_REGEX).optional(),
    template_id: z.string().regex(UUID_REGEX).optional(),
    status: z.enum(COMPLIANCE_STATUSES).optional(),
    risk_level: z.enum(RISK_LEVELS).optional(),
    assigned_to: z.string().regex(UUID_REGEX).optional(),
    period_label: z.string().optional(),
    overdue: z.coerce.boolean().optional(),
    ack_number: z.string().min(3, 'ack_number filter requires at least 3 characters').optional(),
    from_date: z.string().optional(),
    to_date: z.string().optional(),
    page: z.coerce.number().min(1).default(1),
    limit: z.coerce.number().min(1).max(100).default(20),
});

export const manualCreateSchema = z.object({
    client_id: z.string().regex(UUID_REGEX, 'client_id must be a valid UUID'),
    template_id: z.string().regex(UUID_REGEX, 'template_id must be a valid UUID'),
    period_label: z.string().min(1, 'Period label is required'),
    period_start: z.string().min(1, 'Period start is required'),
    period_end: z.string().min(1, 'Period end is required'),
});

export const subscribeSchema = z.object({
    template_id: z.string().regex(UUID_REGEX, 'template_id must be a valid UUID'),
});

export const createTemplateSchema = z.object({
    name: z.string().min(3, 'Template name is too short').max(255),
    short_code: z.string().min(2).max(50),
    authority: z.string().min(2).max(100),
    frequency: z.enum(['monthly', 'quarterly', 'half-yearly', 'yearly']),
    due_day: z.number().int().min(1).max(31),
    due_month_offset: z.number().int().min(0).max(12).optional(),
    applicable_entity_types: z.array(z.string()).min(1),
    country_code: z.string().length(2).optional(),
    notes: z.string().optional(),
    effective_from: z.string().optional(),
});

export const updateTemplateSchema = z.object({
    name: z.string().min(3).max(255).optional(),
    short_code: z.never({ message: 'short_code cannot be updated' }).optional(),
    frequency: z.never({ message: 'frequency cannot be updated' }).optional(),
    authority: z.string().min(2).max(100).optional(),
    due_day: z.number().int().min(1).max(31).optional(),
    due_month_offset: z.number().int().min(0).max(12).optional(),
    applicable_entity_types: z.array(z.string()).optional(),
    country_code: z.string().length(2).optional(),
    notes: z.string().optional(),
    effective_from: z.string().optional(),
    is_active: z.boolean().optional(),
    change_description: z.string().min(1, 'Change description is required when updating a template'),
});

/**
 * Strip risk_level and firm_id from any object — allowlist enforcement.
 * Never accept these from API input.
 */
export function stripProtectedFields<T extends Record<string, unknown>>(body: T): T {
    const clone = { ...body };
    delete clone.risk_level;
    delete clone.firm_id;
    delete clone.firmId;
    return clone;
}
