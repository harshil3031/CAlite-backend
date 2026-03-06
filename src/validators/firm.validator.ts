import { z } from 'zod';

export const updateFirmSchema = z.object({
    body: z.object({
        contact_email: z.string().email('Invalid contact email format').max(255).optional(),
        phone: z.string().max(15).optional(),
        name: z.any().optional(), // We'll ignore it, not error out (as non-goal is failing on extra keys, but we just won't update it)
    }),
});
