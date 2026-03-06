import { z } from 'zod';

export const inviteSchema = z.object({
    body: z.object({
        full_name: z.string().min(1, 'Full name is required').max(200, 'Full name is too long'),
        email: z.string().email('Invalid email format').max(255),
        role: z.enum(['staff', 'client'], {
            errorMap: () => ({ message: "Role must be 'staff' or 'client'" })
        })
    }),
});

export const acceptInviteSchema = z.object({
    body: z.object({
        token: z.string().min(1, 'Token is required'),
        password: z.string().min(8, 'Password must be at least 8 characters long').max(100),
    }),
});
