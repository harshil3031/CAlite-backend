import { z } from 'zod';
import dotenv from 'dotenv';
import path from 'path';

// Load .env explicitly if needed
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const envSchema = z.object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    PORT: z.string().default('4000').transform((val) => parseInt(val, 10)),
    DATABASE_URL: z.string().url('DATABASE_URL must be a valid connection string'),
    REDIS_URL: z.string().url('REDIS_URL must be a valid connection string'),
    CORS_WHITELIST: z.string().min(1, 'CORS_WHITELIST is required'),
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
    JWT_EXPIRES_IN: z.string().default('24h'),
    REFRESH_TOKEN_EXPIRES_DAYS: z.string().default('30').transform((val) => parseInt(val, 10)),

    // Email configs
    FRONTEND_URL: z.string().url('FRONTEND_URL must be a valid URL'),
    SENDGRID_API_KEY: z.string().optional(),
    MAILTRAP_HOST: z.string().optional(),
    MAILTRAP_PORT: z.string().optional().transform(v => v ? parseInt(v, 10) : undefined),
    MAILTRAP_USER: z.string().optional(),
    MAILTRAP_PASS: z.string().optional(),
});

type EnvVars = z.infer<typeof envSchema>;

const validateEnv = (): EnvVars => {
    const parsed = envSchema.safeParse(process.env);

    if (!parsed.success) {
        console.error('❌ Invalid environment variables:', JSON.stringify(parsed.error.format(), null, 2));
        process.exit(1); // Fail fast
    }

    return parsed.data;
};

export const env = validateEnv();
