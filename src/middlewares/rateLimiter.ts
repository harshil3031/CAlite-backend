import rateLimit from 'express-rate-limit';
import RedisStore from 'rate-limit-redis';
import { redisClient } from '../repositories/redis.client.js';
import { logger } from '../utils/logger.js';

// ─────────────────────────────────────────
// 1. Auth endpoint limiter (FR-RATE-001)
//    POST /auth/login, POST /auth/register
//    5 requests per IP per 15 minutes
// ─────────────────────────────────────────
export const authRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: process.env.NODE_ENV === 'development' ? 100 : 5,
    keyGenerator: (req) => req.ip || 'unknown',
    store: new RedisStore({
        sendCommand: ((...args: string[]) => redisClient.call(args[0], ...args.slice(1))) as any,
        prefix: 'rate:auth:',
    }),
    standardHeaders: true,
    legacyHeaders: false,
    validate: false,
    handler: (req, res) => {
        logger.warn({
            message: 'Auth rate limit exceeded',
            ip: req.ip,
            path: req.path,
        });
        res.status(429).json({
            error: 'AUTH_RATE_LIMITED',
            message: 'Too many login attempts. Please wait 15 minutes.',
        });
    },
});

// ─────────────────────────────────────────
// 2. Password reset limiter (FR-RATE-002)
//    3 requests per email per hour
// ─────────────────────────────────────────
export const passwordResetLimiter = rateLimit({
    windowMs: 60 * 60 * 1000, // 1 hour
    max: 3,
    keyGenerator: (req) => `email:${req.body?.email ?? req.ip}`,
    store: new RedisStore({
        sendCommand: ((...args: string[]) => redisClient.call(args[0], ...args.slice(1))) as any,
        prefix: 'rate:reset:',
    }),
    validate: false,
    handler: (req, res) => {
        res.status(429).json({
            error: 'RATE_LIMITED',
            message: 'Too many reset requests. Try again in 1 hour.',
        });
    },
});

// ─────────────────────────────────────────
// 3. Per-user limiter (FR-RATE-003)
//    100 requests per user per hour
//    Applied to all authenticated routes
// ─────────────────────────────────────────
export const perUserLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 100,
    keyGenerator: (req) => `user:${req.user?.id ?? req.ip}`,
    store: new RedisStore({
        sendCommand: ((...args: string[]) => redisClient.call(args[0], ...args.slice(1))) as any,
        prefix: 'rate:user:',
    }),
    validate: false,
    standardHeaders: true,
    handler: (req, res) => {
        res.status(429).json({
            error: 'RATE_LIMITED',
            message: 'Rate limit exceeded. Try again later.',
        });
    },
});

// ─────────────────────────────────────────
// 4. Per-firm aggregate limiter (FR-RATE-009)
//    2000 requests per firm per hour
//    75% early-warning alert at 1500
//    ⚠️ BUG-08 fix: warning in skip(),
//    not in handler()
// ─────────────────────────────────────────
const FIRM_LIMIT = 2000;
const FIRM_WARN = 1500; // 75% threshold

export const perFirmLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: FIRM_LIMIT,
    keyGenerator: (req) => `firm:${req.user?.firm_id ?? 'unknown'}`,
    store: new RedisStore({
        sendCommand: ((...args: string[]) => redisClient.call(args[0], ...args.slice(1))) as any,
        prefix: 'rate:firm:',
    }),
    validate: false,
    skip: async (req) => {
        if (!req.user?.firm_id) return false;
        const key = `rate:firm:firm:${req.user.firm_id}`;
        const current = parseInt((await redisClient.get(key)) ?? '0');
        // Fire warning ONCE at 75% threshold
        if (current === FIRM_WARN) {
            logger.warn({
                message: 'RATE LIMIT 75% WARNING',
                firmId: req.user.firm_id,
                current,
                limit: FIRM_LIMIT,
            });
            // Alert Sentry / Slack in production
        }
        return false; // Never skip — always count
    },
    handler: async (req, res) => {
        logger.error({
            message: 'FIRM RATE LIMIT BREACHED',
            firmId: req.user?.firm_id,
            limit: FIRM_LIMIT,
        });
        res.status(429).json({
            error: 'FIRM_RATE_LIMITED',
            message: 'Your firm has exceeded the hourly request limit.',
        });
    },
});

// ─────────────────────────────────────────
// 5. Endpoint-specific limiters
// ─────────────────────────────────────────

// FR-RATE-004: Report generation
export const reportLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 10,
    keyGenerator: (req) => `firm:${req.user?.firm_id}`,
    store: new RedisStore({
        sendCommand: ((...args: string[]) => redisClient.call(args[0], ...args.slice(1))) as any,
        prefix: 'rate:report:',
    }),
    validate: false,
    handler: (_, res) =>
        res.status(429).json({
            error: 'RATE_LIMITED',
            message: 'Report generation limit reached.',
        }),
});

// FR-RATE-005: CSV import
export const importLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 5,
    keyGenerator: (req) => `firm:${req.user?.firm_id}`,
    store: new RedisStore({
        sendCommand: ((...args: string[]) => redisClient.call(args[0], ...args.slice(1))) as any,
        prefix: 'rate:import:',
    }),
    validate: false,
    handler: (_, res) =>
        res.status(429).json({
            error: 'RATE_LIMITED',
            message: 'Import limit reached. Try again in 1 hour.',
        }),
});

// FR-RATE-006: Document uploads
export const uploadLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 50,
    keyGenerator: (req) => `firm:${req.user?.firm_id}`,
    store: new RedisStore({
        sendCommand: ((...args: string[]) => redisClient.call(args[0], ...args.slice(1))) as any,
        prefix: 'rate:upload:',
    }),
    validate: false,
    handler: (_, res) =>
        res.status(429).json({
            error: 'RATE_LIMITED',
            message: 'Upload limit reached.',
        }),
});

// FR-RATE-010: Health endpoint exempt
// Applied at route level — no limiter on GET /health
