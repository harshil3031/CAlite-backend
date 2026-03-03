import test from 'node:test';
import assert from 'node:assert';
import request from 'supertest';
import { apiDb } from '../src/repositories/prisma.client.js';
import app from '../src/app.js';

test('Auth Module E2E Test Suite', async (t) => {
    // Clear any past data to avoid conflict
    await apiDb.refreshToken.deleteMany();
    await apiDb.user.deleteMany();
    await apiDb.firm.deleteMany();

    let accessToken: string;
    let rawRefreshToken: string;
    const testEmail = 'testadmin@newfirm.com';
    const testPassword = 'StrongPassword123!';

    await t.test('POST /register - Happy Path', async () => {
        const res = await request(app).post('/api/v1/auth/register').send({
            firm_name: 'Test Setup Firm',
            full_name: 'Test Setup Admin',
            email: testEmail,
            password: testPassword,
        });

        assert.strictEqual(res.status, 201);
        assert.strictEqual(res.body.success, true);
        assert.ok(res.body.data.accessToken);

        const cookies = res.headers['set-cookie'];
        assert.ok(cookies, 'Cookie should be set');
        assert.ok(cookies[0].includes('refreshToken='), 'Refresh token should be present in HTTPOnly cookie');

        // Validate DB State
        const firm = await apiDb.firm.findFirst({ where: { nameLower: 'test setup firm' } });
        assert.ok(firm, 'Firm should exist in db');

        const user = await apiDb.user.findFirst({ where: { email: testEmail } });
        assert.ok(user, 'User should exist in db');
        assert.strictEqual(user?.firmId, firm?.id, 'User firmId matches firm id');
    });

    await t.test('POST /register - Duplicate Email', async () => {
        const res = await request(app).post('/api/v1/auth/register').send({
            firm_name: 'Another Firm 22',
            full_name: 'Imposter',
            email: testEmail,
            password: 'SomePassword123',
        });

        assert.strictEqual(res.status, 409);
        assert.strictEqual(res.body.success, false);
        assert.strictEqual(res.body.error.code, 'DUPLICATE_ENTRY');
    });

    await t.test('POST /register - Duplicate Firm Name', async () => {
        const res = await request(app).post('/api/v1/auth/register').send({
            firm_name: 'Test Setup FIRM', // Checks case insensitivity
            full_name: 'Bob',
            email: 'bob@anotherfirm.com',
            password: 'SomePassword123',
        });

        assert.strictEqual(res.status, 409);
        assert.strictEqual(res.body.success, false);
        assert.strictEqual(res.body.error.code, 'DUPLICATE_ENTRY');
    });

    await t.test('POST /login - Happy Path', async () => {
        const res = await request(app).post('/api/v1/auth/login').send({
            email: testEmail,
            password: testPassword,
        });

        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.body.success, true);
        assert.ok(res.body.data.accessToken);

        accessToken = res.body.data.accessToken;

        const cookies = res.headers['set-cookie'] as unknown as string[];
        const refreshTokenCookie = cookies?.find((c: string) => c.startsWith('refreshToken='));
        assert.ok(refreshTokenCookie, 'Refresh token cookie should be set');

        // Extract raw string
        rawRefreshToken = refreshTokenCookie.split('refreshToken=')[1].split(';')[0];
    });

    await t.test('POST /login - Wrong Password (Increment Attempts)', async () => {
        const res = await request(app).post('/api/v1/auth/login').send({
            email: testEmail,
            password: 'WrongPassword!',
        });

        assert.strictEqual(res.status, 401);

        const user = await apiDb.user.findFirst({ where: { email: testEmail } });
        assert.strictEqual(user?.failedLoginAttempts, 1);
    });

    await t.test('POST /login - Lock After 5 Failures', async () => {
        // 4 more incorrect attempts
        for (let i = 0; i < 4; i++) {
            await request(app).post('/api/v1/auth/login').send({ email: testEmail, password: 'WrongPassword!' });
        }

        const res = await request(app).post('/api/v1/auth/login').send({
            email: testEmail,
            password: testPassword, // even a correct password won't work now
        });

        assert.strictEqual(res.status, 401);
        assert.ok(res.body.error.message.includes('Account locked'), 'Message should indicate lock');

        const user = await apiDb.user.findFirst({ where: { email: testEmail } });
        assert.ok(user?.lockedUntil, 'lockedUntil should be set');
    });

    await t.test('POST /refresh - Happy Path (Valid Cookie)', async () => {
        // We will bypass the lock manually in DB since testing the lock took precedence
        await apiDb.user.updateMany({ where: { email: testEmail }, data: { lockedUntil: null, failedLoginAttempts: 0 } });

        const res = await request(app)
            .post('/api/v1/auth/refresh')
            .set('Cookie', [`refreshToken=${rawRefreshToken}`]);

        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.body.success, true);
        assert.ok(res.body.data.accessToken);

        const cookies = res.headers['set-cookie'] as unknown as string[];
        const newRefreshTokenCookie = cookies?.find((c: string) => c.startsWith('refreshToken='));
        const newRawRefreshToken = newRefreshTokenCookie!.split('refreshToken=')[1].split(';')[0];

        assert.notStrictEqual(rawRefreshToken, newRawRefreshToken, 'Refresh token should be heavily rotated');

        const originalTokenMetadata = await apiDb.refreshToken.findFirst({
            where: { createdAt: { lt: new Date() } },
            orderBy: { createdAt: 'desc' },
            skip: 1 // Look at older rotated token
        });

        assert.strictEqual(originalTokenMetadata?.revoked, true, 'Old token should be revoked');

        // Attempting to reuse the revoked token
        const reuseRes = await request(app)
            .post('/api/v1/auth/refresh')
            .set('Cookie', [`refreshToken=${rawRefreshToken}`]);

        assert.strictEqual(reuseRes.status, 401);
    });

    await t.test('POST /logout - Without cookie (Idempotent)', async () => {
        // First log in to get a fresh valid token
        const loginRes = await request(app).post('/api/v1/auth/login').send({
            email: testEmail,
            password: testPassword,
        });
        const localAccessToken = loginRes.body.data.accessToken;

        const res = await request(app)
            .post('/api/v1/auth/logout')
            .set('Authorization', `Bearer ${localAccessToken}`);

        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.body.success, true);
        assert.ok(res.body.message.includes('Logged out'));

        // Try using it again (tokenVersion increment verification)
        const reuseRes = await request(app)
            .post('/api/v1/auth/logout')
            .set('Authorization', `Bearer ${localAccessToken}`);

        assert.strictEqual(reuseRes.status, 401);
        assert.strictEqual(reuseRes.body.error.code, 'INVALID_TOKEN');
    });

    await t.test('POST /logout - Happy Path with Cookie', async () => {
        const loginRes = await request(app).post('/api/v1/auth/login').send({ email: testEmail, password: testPassword });
        const localAccessToken = loginRes.body.data.accessToken;
        const localCookies = loginRes.headers['set-cookie'] as unknown as string[];
        const rtCookie = localCookies?.find((c: string) => c.startsWith('refreshToken='));
        const rtValue = rtCookie!.split('refreshToken=')[1].split(';')[0];

        const logoutRes = await request(app)
            .post('/api/v1/auth/logout')
            .set('Authorization', `Bearer ${localAccessToken}`)
            .set('Cookie', [`refreshToken=${rtValue}`]);

        assert.strictEqual(logoutRes.status, 200);

        const clearCookies = logoutRes.headers['set-cookie'] as unknown as string[];
        assert.ok(clearCookies?.some((c: string) => c.includes('refreshToken=;')), 'Cookie should be cleared');

        const { hashToken } = await import('../src/utils/token.utils.js');
        const tokenHash = hashToken(rtValue);
        const rtTokens = await apiDb.refreshToken.findMany({ where: { tokenHash: tokenHash } });
        const allRevoked = rtTokens.every((t: any) => t.revoked);
        assert.ok(allRevoked, 'Specific Token should be revoked');

        const refreshFailRes = await request(app)
            .post('/api/v1/auth/refresh')
            .set('Cookie', [`refreshToken=${rtValue}`]);

        assert.strictEqual(refreshFailRes.status, 401);
    });

    await t.test('POST /logout-all - All sessions revoked', async () => {
        await request(app).post('/api/v1/auth/login').send({ email: testEmail, password: testPassword });
        const loginRes = await request(app).post('/api/v1/auth/login').send({ email: testEmail, password: testPassword });

        const localAccessToken = loginRes.body.data.accessToken;

        const logoutAllRes = await request(app)
            .post('/api/v1/auth/logout-all')
            .set('Authorization', `Bearer ${localAccessToken}`);

        assert.strictEqual(logoutAllRes.status, 200);

        const rtTokens = await apiDb.refreshToken.findMany({ where: { user: { email: testEmail } } });
        const allRevoked = rtTokens.every((t: any) => t.revoked);
        assert.ok(allRevoked, 'ALL tokens should be revoked');
    });

    await t.test('Unauthenticated logout attempt -> 401', async () => {
        const res = await request(app).post('/api/v1/auth/logout');
        assert.strictEqual(res.status, 401);
    });

});
