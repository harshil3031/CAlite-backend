import winston from 'winston';

const { combine, timestamp, json, colorize, printf } = winston.format;

const consoleFormat = printf(({ level, message, timestamp, correlationId, ...metadata }) => {
    const cid = correlationId ? `[${correlationId}] ` : '';
    const metaString = Object.keys(metadata).length ? JSON.stringify(metadata) : '';
    return `${timestamp} ${level}: ${cid}${message} ${metaString}`;
});

export const logger = winston.createLogger({
    level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
    format: combine(timestamp(), json()),
    defaultMeta: { service: 'calite-api' },
    transports: [
        new winston.transports.Console({
            format:
                process.env.NODE_ENV === 'development'
                    ? combine(colorize(), timestamp({ format: 'HH:mm:ss' }), consoleFormat)
                    : undefined, // uses default json format in production
        }),
    ],
});
