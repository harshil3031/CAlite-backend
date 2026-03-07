import { z } from 'zod';

const entityTypes = [
    'Individual',
    'Proprietorship',
    'Partnership',
    'LLP',
    'Pvt Ltd',
    'Public Ltd',
    'Trust',
    'HUF',
] as const;

export const createClientSchema = z.object({
    full_name: z.string().min(2, "Full name must be at least 2 characters long"),
    pan: z.string().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/, "Invalid PAN format"),
    entity_type: z.enum(entityTypes, { errorMap: () => ({ message: "Invalid entity type" }) }),
    gstin: z.string().length(15, "GSTIN must be exactly 15 characters").toUpperCase().regex(/^[A-Z0-9]{15}$/, "Invalid GSTIN format").optional(),
    mobile: z.string().regex(/^[6-9]\d{9}$/, "Invalid Indian mobile number").optional().or(z.literal('')),
    email: z.string().email("Invalid email format").optional().or(z.literal('')),
    address: z.string().optional().or(z.literal('')),
}).superRefine((data, ctx) => {
    if (data.gstin && data.gstin.trim() !== "") {
        const panFromGstin = data.gstin.substring(2, 12);
        if (panFromGstin !== data.pan) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "GSTIN must match PAN (characters 3-12 must equal PAN)",
                path: ["gstin"],
            });
        }
    }
});

export const updateClientSchema = z.object({
    full_name: z.string().min(2, "Full name must be at least 2 characters long").optional(),
    mobile: z.string().regex(/^[6-9]\d{9}$/, "Invalid Indian mobile number").optional().or(z.literal('')),
    email: z.string().email("Invalid email format").optional().or(z.literal('')),
    address: z.string().optional().or(z.literal('')),
}).strict("PAN, Entity Type, and GSTIN are immutable and cannot be updated");

export const listClientsSchema = z.object({
    search: z.string().optional(),
    entity_type: z.enum(entityTypes).optional(),
    is_active: z.enum(['true', 'false']).optional().transform(v => v === 'true' ? true : v === 'false' ? false : undefined),
    page: z.coerce.number().min(1).default(1),
    limit: z.coerce.number().min(1).max(100).default(20),
});
