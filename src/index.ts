import app from './app.js';
import { env } from './config/env.js';
import { connectDb } from './repositories/prisma.client.js';
import { connectRedis } from './repositories/redis.client.js';
import { logger } from './utils/logger.js';
import { initImportWorker } from './jobs/csvImport.job.js';

const startServer = async () => {
    try {
        // 1. Connect to Database
        await connectDb();

        // 2. Connect to Redis
        await connectRedis();

        // 3. Start Bull Queue Workers
        initImportWorker();
        logger.info('Background workers initialized');

        // 4. Start Express server
        const port = env.PORT || 4000;
        app.listen(port, () => {
            logger.info(`Server is running in ${env.NODE_ENV} mode on port ${port}`);
        });

    } catch (error) {
        logger.error('Error during startup', { error });
        process.exit(1);
    }
};

// Handle Uncaught Exceptions & Rejections
process.on('uncaughtException', (err) => {
    logger.error('Uncaught Exception', { message: err.message, stack: err.stack });
    process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
    logger.error('Unhandled Rejection', { reason });
    process.exit(1);
});

startServer();
