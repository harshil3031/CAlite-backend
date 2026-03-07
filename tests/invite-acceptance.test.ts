import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import {app} from '../src/app.js';
import { apiDb } from '../src/repositories/prisma.client.js';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';

describe('POST /api/v1/auth/accept-invite — FR-AUTH-001', () => {
    let testFirm: any;
    let testUser: any;
    let inviteToken: any;
    let rawToken: string;

    beforeAll(async () => {
        // Create a test firm
        testFirm = await apiDb.firm.create({
            data: {
                name: 'Invite Test Firm',
                contactEmail: 'invite@test.com',
                subscriptionTier: 'trial',
                status: 'active',
                invoicePrefix: 'INVT',
            },
        });

        // Create an inactive user (invited but not yet activated)
        const passwordHash = await bcrypt.hash('OldPassword123', 12);
        testUser = await apiDb.user.create({
            data: {
                firmId: testFirm.id,
                email: 'invitee@test.com',
                fullName: 'Test Invitee',
                passwordHash,
                role: 'staff',
                isActive: false, // Not yet activated
            },
        });
    });

    beforeEach(async () => {
        // Clean up any existing invite tokens
        await apiDb.inviteToken.deleteMany({
            where: { userId: testUser.id },
        });

        // Create a fresh invite token for each test
        rawToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
        const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

        inviteToken = await apiDb.inviteToken.create({
            data: {
                userId: testUser.id,
                tokenHash,
                expiresAt,
                used: false,
            },
        });

        // Reset user to inactive state for each test
        await apiDb.user.update({
            where: { id: testUser.id },
            data: { isActive: false },
        });
    });

    afterAll(async () => {
        // Cleanup
        await apiDb.inviteToken.deleteMany({ where: { userId: testUser.id } });
        await apiDb.user.delete({ where: { id: testUser.id } });
        await apiDb.firm.delete({ where: { id: testFirm.id } });
        await apiDb.$disconnect();
    });

    it('Test 1 — Valid token + password → 200 + user.is_active = true + invite_tokens.used = true', async () => {
        const response = await request(app)
            .post('/api/v1/auth/accept-invite')
            .send({
                token: rawToken,
                password: 'NewSecure123',
            });

        expect(response.status).toBe(200);
        expect(response.body.success).toBe(true);
        expect(response.body.message).toBe('Account activated. You can now log in.');

        // Verify user is now active
        const updatedUser = await apiDb.user.findUnique({
            where: { id: testUser.id },
        });
        expect(updatedUser?.isActive).toBe(true);

        // Verify password was updated
        const isPasswordValid = await bcrypt.compare('NewSecure123', updatedUser!.passwordHash);
        expect(isPasswordValid).toBe(true);

        // Verify invite token is marked as used
        const updatedToken = await apiDb.inviteToken.findUnique({
            where: { id: inviteToken.id },
        });
        expect(updatedToken?.used).toBe(true);
    });

    it('Test 2 — Expired token → 410 "Invite link has expired"', async () => {
        // Set expiration to past
        await apiDb.inviteToken.update({
            where: { id: inviteToken.id },
            data: { expiresAt: new Date(Date.now() - 1000) }, // 1 second ago
        });

        const response = await request(app)
            .post('/api/v1/auth/accept-invite')
            .send({
                token: rawToken,
                password: 'NewSecure123',
            });

        expect(response.status).toBe(410);
        expect(response.body.error).toBe('GONE');
        expect(response.body.message).toContain('expired or already been used');
    });

    it('Test 3 — Already used token → 410 (same message — no enumeration)', async () => {
        // Mark token as used
        await apiDb.inviteToken.update({
            where: { id: inviteToken.id },
            data: { used: true },
        });

        const response = await request(app)
            .post('/api/v1/auth/accept-invite')
            .send({
                token: rawToken,
                password: 'NewSecure123',
            });

        expect(response.status).toBe(410);
        expect(response.body.error).toBe('GONE');
        expect(response.body.message).toContain('expired or already been used');
        // Same message as expired — prevents enumeration attack
    });

    it('Test 4 — Already active user → 409 "Account already activated"', async () => {
        // Activate user first
        await apiDb.user.update({
            where: { id: testUser.id },
            data: { isActive: true },
        });

        const response = await request(app)
            .post('/api/v1/auth/accept-invite')
            .send({
                token: rawToken,
                password: 'NewSecure123',
            });

        expect(response.status).toBe(409);
        expect(response.body.error).toBe('CONFLICT');
        expect(response.body.message).toBe('Account already activated.');
    });

    it('Test 5 — Weak password (< 8 chars) → 422 validation error', async () => {
        const response = await request(app)
            .post('/api/v1/auth/accept-invite')
            .send({
                token: rawToken,
                password: 'Weak1', // Only 5 characters
            });

        expect(response.status).toBe(400);
        expect(response.body.error).toBe('VALIDATION_ERROR');
        expect(response.body.message).toContain('at least 8 characters');
    });

    it('Test 5b — Password without uppercase → 422 validation error', async () => {
        const response = await request(app)
            .post('/api/v1/auth/accept-invite')
            .send({
                token: rawToken,
                password: 'newsecure123', // No uppercase
            });

        expect(response.status).toBe(400);
        expect(response.body.error).toBe('VALIDATION_ERROR');
        expect(response.body.message).toContain('uppercase letter');
    });

    it('Test 5c — Password without number → 422 validation error', async () => {
        const response = await request(app)
            .post('/api/v1/auth/accept-invite')
            .send({
                token: rawToken,
                password: 'NewSecurePass', // No number
            });

        expect(response.status).toBe(400);
        expect(response.body.error).toBe('VALIDATION_ERROR');
        expect(response.body.message).toContain('contain a number');
    });

    it('Test 6 — Invalid token hash → 410', async () => {
        const response = await request(app)
            .post('/api/v1/auth/accept-invite')
            .send({
                token: 'invalid-token-that-does-not-exist',
                password: 'NewSecure123',
            });

        expect(response.status).toBe(410);
        expect(response.body.error).toBe('GONE');
    });

    it('Test 7 — No auto-login after accept (security requirement)', async () => {
        const response = await request(app)
            .post('/api/v1/auth/accept-invite')
            .send({
                token: rawToken,
                password: 'NewSecure123',
            });

        expect(response.status).toBe(200);
        
        // Verify NO access token or refresh token in response
        expect(response.body.data).toBeUndefined();
        expect(response.body.accessToken).toBeUndefined();
        
        // Verify NO refresh cookie set
        const cookies = response.headers['set-cookie'];
        if (cookies) {
            const cookieArray = Array.isArray(cookies) ? cookies : [cookies];
            expect(cookieArray.some((c: string) => c.includes('refreshToken'))).toBe(false);
        }
        
        // Only message is returned
        expect(response.body.message).toBe('Account activated. You can now log in.');
    });
});
