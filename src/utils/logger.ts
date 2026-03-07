import winston from 'winston';
import { requestContext } from '../middlewares/requestContext.middleware.js';

const { combine, timestamp, json, colorize, printf } = winston.format;

/**
 * Redacts personally identifiable information (PII) from log messages.
 * Prevents accidental exposure of sensitive data in logs.
 * 
 * Redacts:
 * - PAN: 5 uppercase letters + 4 digits + 1 uppercase letter
 * - GSTIN: 2 digits + 5 letters + 4 digits + 1 letter + 3 alphanumeric
 * - Indian mobile: 10 digits starting 6-9
 * - Email addresses
 * - Ack numbers in JSON payloads
 * - JWT tokens
 */
function redactPII(input: any): any {
  if (typeof input !== 'string') {
    return input;
  }

  return input
    // PAN: 5 uppercase letters + 4 digits + 1 uppercase letter
    .replace(/[A-Z]{5}[0-9]{4}[A-Z]/g, '[PAN_REDACTED]')
    // GSTIN: 2 digits + 5 letters + 4 digits + 1 letter + 3 alphanumeric
    .replace(
      /\b[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[A-Z0-9]{3}\b/g,
      '[GSTIN_REDACTED]'
    )
    // Indian mobile: 10 digits starting 6-9
    .replace(/\b[6-9]\d{9}\b/g, '[MOBILE_REDACTED]')
    // Email addresses
    .replace(/[\w.-]+@[\w.-]+\.\w+/g, '[EMAIL_REDACTED]')
    // Ack numbers in JSON payloads
    .replace(/"ack_number"\s*:\s*"[^"]+"/g, '"ack_number":"[REDACTED]"')
    // JWT tokens (never log raw tokens)
    .replace(
      /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
      '[JWT_REDACTED]'
    );
}

// Winston format that applies redaction AND context injection
const redactFormat = winston.format((info) => {
  // Inject request context if available (FR-LOG-001, FR-LOG-004)
  const ctx = requestContext.getStore();
  if (ctx) {
    info.correlation_id = ctx.correlationId;
    info.firm_id = ctx.firmId;
    info.user_id = ctx.userId;
  }

  if (typeof info.message === 'string') {
    info.message = redactPII(info.message);
  }
  // Redact inside nested metadata/objects
  if (info.metadata) {
    const metaStr = JSON.stringify(info.metadata);
    const redacted = redactPII(metaStr);
    try {
      info.metadata = JSON.parse(redacted);
    } catch {
      info.metadata = redacted;
    }
  }
  // Redact all other string fields in info object
  for (const key in info) {
    if (typeof info[key] === 'string' && key !== 'level' && key !== 'service') {
      info[key] = redactPII(info[key]);
    }
  }
  return info;
})();

const consoleFormat = printf(({ level, message, timestamp, correlationId, ...metadata }) => {
  const cid = correlationId ? `[${correlationId}] ` : '';
  const metaString = Object.keys(metadata).length ? JSON.stringify(metadata) : '';
  return `${timestamp} ${level}: ${cid}${message} ${metaString}`;
});

export const logger = winston.createLogger({
  level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
  format: combine(
    winston.format.errors({ stack: true }),
    redactFormat,
    timestamp(),
    json()
  ),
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

/**
 * Helper to safely extract body fields for logging.
 * Returns a copy with sensitive fields redacted.
 */
export function safeBody(body: Record<string, unknown>): Record<string, unknown> {
  const REDACTED_FIELDS = [
    'pan', 'gstin', 'password', 'password_hash',
    'ack_number', 'token', 'refreshToken',
    'mobile', 'phone', 'email', 'accountNumber'
  ];
  const safe = { ...body };
  for (const field of REDACTED_FIELDS) {
    if (safe[field]) {
      safe[field] = '[REDACTED]';
    }
  }
  return safe;
}
