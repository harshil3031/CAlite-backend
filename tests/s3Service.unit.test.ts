// ─────────────────────────────────────────────────────────────────────────────
// S3 Service Unit Tests — FR-EVID-002 (PDF validation)
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect } from 'vitest';
import { validatePDF } from '../src/services/s3.service';

describe('validatePDF', () => {
    const PDF_HEADER = Buffer.from([0x25, 0x50, 0x44, 0x46]); // %PDF

    it('accepts valid PDF buffer', () => {
        // Create a buffer starting with %PDF
        const validPdf = Buffer.concat([PDF_HEADER, Buffer.alloc(1000)]);
        expect(() => validatePDF(validPdf)).not.toThrow();
    });

    it('rejects buffer too short (< 4 bytes)', () => {
        const tooShort = Buffer.from([0x25, 0x50]);
        expect(() => validatePDF(tooShort)).toThrow('Filing proof must be a PDF file');
    });

    it('rejects buffer with wrong magic bytes', () => {
        const notPdf = Buffer.from('This is not a PDF file');
        expect(() => validatePDF(notPdf)).toThrow('Filing proof must be a PDF file');
    });

    it('rejects PDF exceeding 10MB', () => {
        const tooBig = Buffer.concat([PDF_HEADER, Buffer.alloc(10 * 1024 * 1024 + 1)]);
        expect(() => validatePDF(tooBig)).toThrow('Filing proof PDF must not exceed 10 MB');
    });

    it('accepts PDF exactly at 10MB limit', () => {
        // 10MB total = 10 * 1024 * 1024 bytes
        const exactlyLimit = Buffer.concat([PDF_HEADER, Buffer.alloc(10 * 1024 * 1024 - 4)]);
        expect(() => validatePDF(exactlyLimit)).not.toThrow();
    });

    it('rejects JPEG file (wrong magic bytes)', () => {
        const jpeg = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, ...Array(100).fill(0)]);
        expect(() => validatePDF(jpeg)).toThrow('Filing proof must be a PDF file');
    });

    it('rejects PNG file (wrong magic bytes)', () => {
        const png = Buffer.from([0x89, 0x50, 0x4E, 0x47, ...Array(100).fill(0)]);
        expect(() => validatePDF(png)).toThrow('Filing proof must be a PDF file');
    });
});
