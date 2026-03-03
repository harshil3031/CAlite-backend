import { createClient } from 'redis';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

export const redisClient = createClient({
    url: env.REDIS_URL,
});

redisClient.on('error', (err) => {
    logger.error('Redis Client Error', { error: err.message });
});

redisClient.on('connect', () => {
    logger.info('Connected to Redis');
});

export const connectRedis = async () => {
    try {
        await redisClient.connect();
    } catch (error) {
        logger.error('Failed to connect to Redis', { error });
        // Not failing fast for Redis in scaffold step, but we should verify it works over healthcheck
    }
};
