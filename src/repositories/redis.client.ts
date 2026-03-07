import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

export const redisClient = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null, // Required for BullMQ-compatible connections
});

redisClient.on('error', (err: Error) => {
    logger.error('Redis Client Error', { error: err.message });
});

redisClient.on('connect', () => {
    logger.info('Connected to Redis');
});

/**
 * Ensures Redis is ready before proceeding.
 * ioredis connects automatically, but this allows'await connectRedis()' 
 * in index.ts to function as a health check.
 */
export const connectRedis = async () => {
    try {
        if (redisClient.status !== 'ready') {
            await new Promise((resolve, reject) => {
                const onReady = () => {
                    redisClient.off('error', onError);
                    resolve(true);
                };
                const onError = (err: any) => {
                    redisClient.off('ready', onReady);
                    reject(err);
                };
                redisClient.once('ready', onReady);
                redisClient.once('error', onError);
            });
        }
    } catch (error) {
        logger.error('Failed to connect to Redis', { error });
        throw error; // Let index.ts handle it
    }
};
