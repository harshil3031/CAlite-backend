import express, { Application } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import { correlationIdMiddleware } from './middlewares/correlation.middleware.js';
import { requestContextMiddleware } from './middlewares/requestContext.middleware.js';
import { requestLogger } from './middlewares/requestLogger.middleware.js';
import { globalErrorHandler } from './middlewares/error.middleware.js';
import { perFirmLimiter, perUserLimiter } from './middlewares/rateLimiter.js';
import { scheduleRiskRecompute } from './jobs/riskRecompute.job.js';
import { scheduleComplianceGeneration } from './jobs/complianceGeneration.job.js';
import { logger } from './utils/logger.js';
import healthRoutes from './routes/health.route.js';
import authRoutes from './routes/auth.routes.js';
import clientRoutes from './routes/client.routes.js';
import importRoutes from './routes/import.routes.js';
import dashboardRoutes from './routes/dashboard.routes.js';
import userRoutes from './routes/user.routes.js';
import firmRoutes from './routes/firm.routes.js';
import complianceRoutes from './routes/compliance.routes.js';
import firmSubscriptionRoutes from './routes/firmSubscriptions.routes.js';
const app: Application = express();

// Security & Middlewares
app.use(helmet());

// CORS Configuration - Whitelist from environment with validation
const ALLOWED_ORIGINS: string[] = [
    process.env.WEB_APP_URL || 'http://localhost:3000',
    process.env.MOBILE_APP_SCHEME || 'exp://localhost:8081',
    ...(process.env.NODE_ENV !== 'production'
        ? ['http://localhost:3000', 'http://localhost:8081', 'http://localhost:5173']
        : []
    )
].filter(Boolean);

app.use(
    cors({
        origin: (origin, callback) => {
            // Allow requests with no origin (mobile apps, Postman, curl)
            if (!origin) {
                return callback(null, true);
            }

            if (ALLOWED_ORIGINS.includes(origin)) {
                callback(null, true);
            } else {
                logger.warn({
                    message: 'CORS blocked request from unauthorized origin',
                    origin,
                });
                callback(new Error(`CORS: ${origin} not allowed`));
            }
        },
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'X-Correlation-ID'],
        exposedHeaders: ['X-Correlation-ID'],
    })
);

// Body Parsing
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Logging & Correlation ID
app.use(morgan('dev'));
app.use(correlationIdMiddleware);
app.use(requestContextMiddleware); // Must be after correlationId, before routes
app.use(requestLogger);

// Routes
// Note: As per V1 architectural decisions, versioning at /api/v1/
app.use(cookieParser());
app.use('/health', healthRoutes);
app.use('/api/v1/auth', authRoutes);

// Apply global rate limiters to authenticated routes (FR-RATE-003, FR-RATE-009)
// perFirmLimiter checks first, then perUserLimiter
app.use('/api/v1/', perFirmLimiter);
app.use('/api/v1/', perUserLimiter);

app.use('/api/v1/clients', clientRoutes);
app.use('/api/v1/import', importRoutes);
app.use('/api/v1/dashboard', dashboardRoutes);
app.use('/api/v1/users', userRoutes);
app.use('/api/v1/firms', firmRoutes);
app.use('/api/v1/compliance', complianceRoutes);
app.use('/api/v1/firms', firmSubscriptionRoutes);

// Global Error Handler must be the last middleware
app.use(globalErrorHandler);

/**
 * Register all cron jobs on server startup.
 * Called once during app initialization in index.ts.
 */
function registerCronJobs(): void {
    logger.info({
        message: 'Registering cron jobs on server startup',
    });

    // W-001: Nightly risk recompute
    // 00:15 IST every day (DL-003)
    scheduleRiskRecompute();

    // W-002: Monthly compliance generation
    // 06:00 IST on 1st of every month (DL-003)
    scheduleComplianceGeneration();

    logger.info({
        message: 'Cron jobs registered',
        jobs: [
            'scheduleRiskRecompute — 00:15 IST daily',
            'scheduleComplianceGeneration — 06:00 IST 1st of month',
        ],
    });
}

export { app, registerCronJobs };

