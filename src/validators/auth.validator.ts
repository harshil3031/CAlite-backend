import { z } from 'zod';

export const registerSchema = z.object({
    body: z.object({
        firm_name: z.string().min(1, 'Firm name is required').max(200, 'Firm name is too long'),
        full_name: z.string().min(1, 'Full name is required').max(200, 'Full name is too long'),
        email: z.string().email('Invalid email format').max(255),
        password: z.string().min(8, 'Password must be at least 8 characters long').max(100),
    }),
});

export const loginSchema = z.object({
    body: z.object({
        email: z.string().email('Invalid email format'),
        password: z.string().min(1, 'Password is required'),
    }),
});
