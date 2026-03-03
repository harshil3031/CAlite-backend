import { PrismaClient } from '@prisma/client';
import { logger } from '../utils/logger.js';

export const apiDb = new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['query', 'info', 'warn', 'error'] : ['error'],
});

export const connectDb = async () => {
    try {
        await apiDb.$connect();
        logger.info('Connected to PostgreSQL (apiDb instance)');
    } catch (error) {
        logger.error('Failed to connect to PostgreSQL', { error });
        process.exit(1);
    }
};
