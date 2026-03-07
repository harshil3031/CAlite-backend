// ─────────────────────────────────────────────────────────────────────────────
// Compliance Validator Unit Tests
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect } from 'vitest';
import {
    updateStatusSchema,
    fileRecordSchema,
    unlockRecordSchema,
    waiveRecordSchema,
    overrideDueDateSchema,
    assignRecordSchema,
    listRecordsSchema,
    manualCreateSchema,
    subscribeSchema,
    stripProtectedFields,
} from '../src/validators/compliance.validator';

describe('stripProtectedFields', () => {
    it('removes risk_level from body', () => {
        const body = { status: 'in_progress', risk_level: 'critical', name: 'test' };
        const result = stripProtectedFields(body);
        expect(result).not.toHaveProperty('risk_level');
        expect(result.status).toBe('in_progress');
        expect(result.name).toBe('test');
    });

    it('removes firm_id from body', () => {
        const body = { firm_id: 'some-id', status: 'in_progress' };
        const result = stripProtectedFields(body);
        expect(result).not.toHaveProperty('firm_id');
    });

    it('removes firmId from body', () => {
        const body = { firmId: 'some-id', status: 'in_progress' };
        const result = stripProtectedFields(body);
        expect(result).not.toHaveProperty('firmId');
    });

    it('returns original fields when no protected fields present', () => {
        const body = { status: 'in_progress', notes: 'hello' };
        const result = stripProtectedFields(body);
        expect(result).toEqual(body);
    });
});

describe('updateStatusSchema', () => {
    it('accepts valid status transition', () => {
        const result = updateStatusSchema.safeParse({
            status: 'in_progress',
            updatedAt: '2026-03-07T12:00:00.000Z',
        });
        expect(result.success).toBe(true);
    });

    it('rejects invalid status', () => {
        const result = updateStatusSchema.safeParse({
            status: 'invalid_status',
            updatedAt: '2026-03-07T12:00:00.000Z',
        });
        expect(result.success).toBe(false);
    });

    it('rejects missing updatedAt (optimistic lock)', () => {
        const result = updateStatusSchema.safeParse({
            status: 'in_progress',
        });
        expect(result.success).toBe(false);
    });
});

describe('fileRecordSchema', () => {
    it('accepts valid filing data', () => {
        const result = fileRecordSchema.safeParse({
            filed_on_date: '2026-03-07',
            ack_number: 'ACK12345678',
        });
        expect(result.success).toBe(true);
    });

    it('rejects short ack_number', () => {
        const result = fileRecordSchema.safeParse({
            filed_on_date: '2026-03-07',
            ack_number: '123',
        });
        expect(result.success).toBe(false);
    });

    it('rejects missing filed_on_date', () => {
        const result = fileRecordSchema.safeParse({
            ack_number: 'ACK12345678',
        });
        expect(result.success).toBe(false);
    });
});

describe('unlockRecordSchema', () => {
    it('accepts valid reason', () => {
        const result = unlockRecordSchema.safeParse({
            reason: 'Incorrect filing data, need to re-upload',
        });
        expect(result.success).toBe(true);
    });

    it('rejects short reason (< 10 chars)', () => {
        const result = unlockRecordSchema.safeParse({
            reason: 'short',
        });
        expect(result.success).toBe(false);
    });
});

describe('overrideDueDateSchema', () => {
    it('accepts ISO date', () => {
        const result = overrideDueDateSchema.safeParse({
            due_date: '2026-06-15T00:00:00.000Z',
        });
        expect(result.success).toBe(true);
    });

    it('accepts YYYY-MM-DD format', () => {
        const result = overrideDueDateSchema.safeParse({
            due_date: '2026-06-15',
        });
        expect(result.success).toBe(true);
    });
});

describe('assignRecordSchema', () => {
    it('accepts valid UUID', () => {
        const result = assignRecordSchema.safeParse({
            assigned_to: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
        });
        expect(result.success).toBe(true);
    });

    it('rejects non-UUID', () => {
        const result = assignRecordSchema.safeParse({
            assigned_to: 'not-a-uuid',
        });
        expect(result.success).toBe(false);
    });
});

describe('listRecordsSchema', () => {
    it('applies defaults for page and limit', () => {
        const result = listRecordsSchema.safeParse({});
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.page).toBe(1);
            expect(result.data.limit).toBe(20);
        }
    });

    it('coerces string page/limit to numbers', () => {
        const result = listRecordsSchema.safeParse({ page: '3', limit: '50' });
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.page).toBe(3);
            expect(result.data.limit).toBe(50);
        }
    });

    it('rejects limit > 100', () => {
        const result = listRecordsSchema.safeParse({ limit: '150' });
        expect(result.success).toBe(false);
    });

    it('rejects ack_number filter < 3 chars', () => {
        const result = listRecordsSchema.safeParse({ ack_number: 'AB' });
        expect(result.success).toBe(false);
    });
});

describe('manualCreateSchema', () => {
    it('accepts valid manual record creation', () => {
        const result = manualCreateSchema.safeParse({
            client_id: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
            template_id: 'b2c3d4e5-f6a7-8901-bcde-f12345678901',
            period_label: 'Apr 2026',
            period_start: '2026-04-01',
            period_end: '2026-04-30',
        });
        expect(result.success).toBe(true);
    });

    it('rejects missing client_id', () => {
        const result = manualCreateSchema.safeParse({
            template_id: 'b2c3d4e5-f6a7-8901-bcde-f12345678901',
            period_label: 'Apr 2026',
            period_start: '2026-04-01',
            period_end: '2026-04-30',
        });
        expect(result.success).toBe(false);
    });
});

describe('subscribeSchema', () => {
    it('accepts valid template_id UUID', () => {
        const result = subscribeSchema.safeParse({
            template_id: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
        });
        expect(result.success).toBe(true);
    });

    it('rejects invalid UUID', () => {
        const result = subscribeSchema.safeParse({
            template_id: 'invalid',
        });
        expect(result.success).toBe(false);
    });
});
