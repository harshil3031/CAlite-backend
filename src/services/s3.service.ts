// ─────────────────────────────────────────────────────────────────────────────
// S3 Service — Evidence PDF Upload + Signed URL Generation
// FR-EVID-001, FR-EVID-002, FR-EVID-003
// ─────────────────────────────────────────────────────────────────────────────

import {
    S3Client,
    PutObjectCommand,
    GetObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { AppError } from '../utils/appError.js';
import { logger } from '../utils/logger.js';

// PDF magic bytes: %PDF (25 50 44 46)
const PDF_MAGIC_BYTES = Buffer.from([0x25, 0x50, 0x44, 0x46]);
const MAX_PDF_SIZE = 10 * 1024 * 1024; // 10 MB
const SIGNED_URL_EXPIRY = 3600; // 1 hour

const s3Client = new S3Client({
    region: process.env.AWS_REGION || 'ap-south-1',
    credentials: process.env.AWS_ACCESS_KEY_ID
        ? {
            accessKeyId: process.env.AWS_ACCESS_KEY_ID,
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || '',
        }
        : undefined,
});

const BUCKET = process.env.AWS_S3_BUCKET || 'calite-evidence';

/**
 * Validate PDF by magic bytes — NOT file extension.
 * FR-EVID-002: First 4 bytes must be %PDF (25 50 44 46).
 */
export function validatePDF(fileBuffer: Buffer): void {
    if (fileBuffer.length < 4) {
        throw new AppError('VALIDATION_ERROR', 'Filing proof must be a PDF file', 422);
    }

    const header = fileBuffer.subarray(0, 4);
    if (!header.equals(PDF_MAGIC_BYTES)) {
        throw new AppError('VALIDATION_ERROR', 'Filing proof must be a PDF file', 422);
    }

    if (fileBuffer.length > MAX_PDF_SIZE) {
        throw new AppError('VALIDATION_ERROR', 'Filing proof PDF must not exceed 10 MB', 422);
    }
}

/**
 * Upload evidence PDF to S3.
 * Path: /{firmId}/evidence/{recordId}/{timestamp}-{originalName}
 * ACL: private. Returns S3 object key.
 */
export async function uploadEvidencePDF(
    firmId: string,
    recordId: string,
    fileBuffer: Buffer,
    originalName: string,
): Promise<string> {
    const timestamp = Date.now();
    // Sanitize filename: remove special chars, keep extension
    const safeName = originalName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const key = `${firmId}/evidence/${recordId}/${timestamp}-${safeName}`;

    const command = new PutObjectCommand({
        Bucket: BUCKET,
        Key: key,
        Body: fileBuffer,
        ContentType: 'application/pdf',
    });

    await s3Client.send(command);

    logger.info('Evidence PDF uploaded to S3', {
        firmId,
        recordId,
        key,
        size: fileBuffer.length,
    });

    return key;
}

/**
 * Generate a pre-signed URL for downloading evidence.
 * FR-EVID-003: URL valid for 1 hour.
 * Cross-tenant protection: verifies s3Key starts with firmId.
 */
export async function generateSignedUrl(
    s3Key: string,
    firmId: string,
): Promise<string> {
    // Prevent cross-tenant access
    if (!s3Key.startsWith(`${firmId}/`)) {
        throw new AppError('FORBIDDEN', 'Access denied to this evidence file', 403);
    }

    const command = new GetObjectCommand({
        Bucket: BUCKET,
        Key: s3Key,
    });

    const url = await getSignedUrl(s3Client, command, {
        expiresIn: SIGNED_URL_EXPIRY,
    });

    logger.info('Signed URL generated', {
        firmId,
        generatedAt: new Date().toISOString(),
    });

    return url;
}
