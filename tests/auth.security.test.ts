import test from 'node:test';
import assert from 'node:assert';
import request from 'supertest';
import { apiDb } from '../src/repositories/prisma.client.js';
import app from '../src/app.js';

test('Auth Security & Hardening Suite', async (t) => {
    await apiDb.client.deleteMany();
    await apiDb.passwordResetToken.deleteMany();
    await apiDb.refreshToken.deleteMany();
    await apiDb.user.deleteMany();
    await apiDb.firm.deleteMany();

    const testPassword = 'StrongPassword123!';
    let userFirmA: any;
    let userFirmB: any;
    let firmAToken: string;
    let firmBToken: string;
    let firmBId: string;
    let firmAClientId: string;

    await t.test('Setup: Create two firms and users', async () => {
        const resA = await request(app).post('/api/v1/auth/register').send({
            firm_name: 'Sec Firm A',
            full_name: 'Sec Admin A',
            email: 'admina@sec.com',
            password: testPassword,
        });
        firmAToken = resA.body.data.accessToken;
        userFirmA = resA.body.data.user;

        const resB = await request(app).post('/api/v1/auth/register').send({
            firm_name: 'Sec Firm B',
            full_name: 'Sec Admin B',
            email: 'adminb@sec.com',
            password: testPassword,
        });
        firmBToken = resB.body.data.accessToken;
        userFirmB = resB.body.data.user;
        firmBId = userFirmB.firmId;
    });

    // ── Forgot Password ──────────────────────────────────────
    await t.test('Forgot password: unknown email → 200 (no enum)', async () => {
        const res = await request(app).post('/api/v1/auth/forgot-password').send({
            email: 'unknown@sec.com'
        });
        assert.strictEqual(res.status, 200);
        assert.ok(res.body.message.includes('If this email exists'));
    });

    await t.test('Forgot password: known email → 200, token stored in DB', async () => {
        const res = await request(app).post('/api/v1/auth/forgot-password').send({
            email: 'admina@sec.com'
        });
        assert.strictEqual(res.status, 200);

        const tokenRecord = await apiDb.passwordResetToken.findFirst({
            where: { userId: userFirmA.id }
        });
        assert.ok(tokenRecord, 'Reset token should be inserted into database');
        assert.strictEqual(tokenRecord.used, false);
    });

    // We can't actually complete Reset Password purely from HTTP without rawToken from email. 
    // We will simulate the email token or just mock it by setting it up directly.
    await t.test('Reset password: expired token → 400', async () => {
        const crypto = await import('crypto');
        const rawToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

        await apiDb.passwordResetToken.create({
            data: {
                userId: userFirmA.id,
                tokenHash,
                expiresAt: new Date(Date.now() - 10000), // Expired
                used: false
            }
        });

        const res = await request(app).post('/api/v1/auth/reset-password').send({
            token: rawToken,
            new_password: 'NewStrongPassword1!'
        });
        assert.strictEqual(res.status, 400);
        assert.ok(res.body.error.message.includes('expired'));
    });

    await t.test('Reset password: valid token → password updated, token_version incremented', async () => {
        const crypto = await import('crypto');
        const rawToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

        const resetTokenRecord = await apiDb.passwordResetToken.create({
            data: {
                userId: userFirmB.id,
                tokenHash,
                expiresAt: new Date(Date.now() + 1000000), // Valid
                used: false
            }
        });

        const oldUser = await apiDb.user.findFirst({ where: { id: userFirmB.id } });

        const res = await request(app).post('/api/v1/auth/reset-password').send({
            token: rawToken,
            new_password: 'NewStrongPassword1!'
        });
        assert.strictEqual(res.status, 200);
        assert.ok(res.body.message.includes('successfully'));

        const updatedUser = await apiDb.user.findFirst({ where: { id: userFirmB.id } });
        assert.ok(updatedUser!.tokenVersion > oldUser!.tokenVersion, 'tokenVersion should be incremented');

        // Verify token used flag
        const verifyUsed = await apiDb.passwordResetToken.findUnique({ where: { id: resetTokenRecord.id } });
        assert.strictEqual(verifyUsed!.used, true);

        // Login with new password
        const loginRes = await request(app).post('/api/v1/auth/login').send({
            email: 'adminb@sec.com',
            password: 'NewStrongPassword1!'
        });
        assert.strictEqual(loginRes.status, 200);
        firmBToken = loginRes.body.data.accessToken; // update for next tests
    });

    await t.test('Reset password: already used token → 400', async () => {
        const crypto = await import('crypto');
        const rawToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

        await apiDb.passwordResetToken.create({
            data: {
                userId: userFirmB.id,
                tokenHash,
                expiresAt: new Date(Date.now() + 1000000), // Valid
                used: true
            }
        });

        const res = await request(app).post('/api/v1/auth/reset-password').send({
            token: rawToken,
            new_password: 'EvenNewerPassword2!'
        });
        assert.strictEqual(res.status, 400);
        assert.ok(res.body.error.message.includes('Invalid or expired'));
    });

    // ── Old session invalidation ─────────────────────────────
    await t.test('Token version invalidation check: old token → 401', async () => {
        // We know firmAToken is based on tokenVersion 0. 
        // Let's increment tokenVersion for userFirmA
        await apiDb.user.update({
            where: { id: userFirmA.id },
            data: { tokenVersion: { increment: 1 } }
        });

        // Use the old firmAToken to fetch dashboard or something
        const res = await request(app).get('/api/v1/dashboard/summary').set('Authorization', `Bearer ${firmAToken}`);
        // Due to tokenVersion mismatch, authenticate middleware should reject it
        assert.strictEqual(res.status, 401);
    });

    // ── Rate Limiting ────────────────────────────────────────
    await t.test('Rate limiting: 6 failed logins → locked', async () => {
        // 1 to 4 failed attempts should be 401
        for (let i = 0; i < 4; i++) {
            const r = await request(app).post('/api/v1/auth/login').send({
                email: 'admina@sec.com',
                password: 'WrongPassword!!!'
            });
            assert.strictEqual(r.status, 401);
        }

        // 5th attempt locks it
        const r5 = await request(app).post('/api/v1/auth/login').send({
            email: 'admina@sec.com',
            password: 'WrongPassword!!!'
        });
        assert.strictEqual(r5.status, 401);
        assert.ok(r5.body.error.message.includes('locked due to 5 failed attempts'));

        // 6th attempt even with correct password returns locked message
        const r6 = await request(app).post('/api/v1/auth/login').send({
            email: 'admina@sec.com', // User A's password wasn't reset
            password: testPassword
        });
        assert.strictEqual(r6.status, 401);
        assert.ok(r6.body.error.message.includes('Account locked'));
    });

    // ── Cross-tenant Isolation ───────────────────────────────
    await t.test('Cross-tenant isolation: firm B cannot read firm A client', async () => {
        // Fix token for A first
        const userAFresh = await apiDb.user.findFirst({ where: { id: userFirmA.id } });
        const crypto = await import('crypto');
        const tokenUtils = await import('../src/utils/token.utils.js');
        firmAToken = tokenUtils.generateAccessToken({
            sub: userAFresh!.id,
            firmId: userAFresh!.firmId!,
            role: userAFresh!.role,
            tokenVersion: userAFresh!.tokenVersion.toString(),
        });

        // Create client under firm A
        const clientRes = await request(app).post('/api/v1/clients').set('Authorization', `Bearer ${firmAToken}`).send({
            pan: 'AAAAA1111A',
            entity_type: 'Individual',
            full_name: 'Firm A Client',
            mobile: '9876543210'
        });
        if (clientRes.status !== 201) console.error(clientRes.body);
        assert.strictEqual(clientRes.status, 201);
        firmAClientId = clientRes.body.data.id;

        // Try to access with firm B token
        const readRes = await request(app).get(`/api/v1/clients/${firmAClientId}`).set('Authorization', `Bearer ${firmBToken}`);

        // It should be 404 (not found in firm B's scope), not an explicit 403 or 200
        assert.strictEqual(readRes.status, 404);
    });

});
