import express, { Application } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import { correlationIdMiddleware } from './middlewares/correlation.middleware.js';
import { globalErrorHandler } from './middlewares/error.middleware.js';
import healthRoutes from './routes/health.route.js';
import authRoutes from './routes/auth.routes.js';

const app: Application = express();

// Security & Middlewares
app.use(helmet());

// CORS Configuration - whitelist from env
const whitelist = env.CORS_WHITELIST.split(',').map((origin) => origin.trim());
app.use(
    cors({
        origin: (origin, callback) => {
            if (!origin || whitelist.indexOf(origin) !== -1) {
                callback(null, true);
            } else {
                callback(new Error('Not allowed by CORS'));
            }
        },
        credentials: true,
    })
);

// Body Parsing
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Logging & Correlation ID
app.use(morgan('dev'));
app.use(correlationIdMiddleware);

// Routes
// Note: As per V1 architectural decisions, versioning at /api/v1/
app.use(cookieParser());
app.use('/health', healthRoutes);
app.use('/api/v1/auth', authRoutes);

// Global Error Handler must be the last middleware
app.use(globalErrorHandler);

export default app;
