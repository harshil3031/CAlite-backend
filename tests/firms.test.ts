import test from 'node:test';
import assert from 'node:assert';
import request from 'supertest';
import { apiDb } from '../src/repositories/prisma.client.js';
import app from '../src/app.js';

test('Firms API Test Suite', async (t) => {
    await apiDb.client.deleteMany();
    await apiDb.user.deleteMany();
    await apiDb.firm.deleteMany();

    const testPassword = 'StrongPassword123!';
    let adminToken: string;
    let staffToken: string;
    let adminUser: any;
    let firmId: string;

    await t.test('Setup: Create firm and admin', async () => {
        const res = await request(app).post('/api/v1/auth/register').send({
            firm_name: 'Firms Firm A',
            full_name: 'Firms Admin A',
            email: 'adminfirms@firma.com',
            password: testPassword,
        });
        adminToken = res.body.data.accessToken;
        adminUser = res.body.data.user;
        firmId = adminUser.firmId;
    });

    await t.test('Setup: Create staff', async () => {
        const staffRes = await apiDb.user.create({
            data: {
                firmId,
                email: 'stafffirms@firma.com',
                fullName: 'Staff Firms',
                role: 'staff',
                isActive: true,
                passwordHash: 'dummy',
                tokenVersion: 0,
            }
        });

        // Login staff to get token
        const crypto = await import('crypto');
        const tokenUtils = await import('../src/utils/token.utils.js');
        staffToken = tokenUtils.generateAccessToken({
            sub: staffRes.id,
            firmId: staffRes.firmId!,
            role: staffRes.role,
            tokenVersion: staffRes.tokenVersion.toString(),
        });
    });

    await t.test('GET /me → Returns firm details (admin)', async () => {
        const res = await request(app).get('/api/v1/firms/me').set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(res.status, 200);
        const firm = res.body.data.firm;
        assert.strictEqual(firm.id, firmId);
        assert.strictEqual(firm.name, 'Firms Firm A');
        assert.strictEqual(firm.contactEmail, 'adminfirms@firma.com'); // default mapped during register
        assert.ok(!firm.hasOwnProperty('nameLower'), 'Should not expose internal fields');
    });

    await t.test('GET /me → Returns firm details (staff)', async () => {
        const res = await request(app).get('/api/v1/firms/me').set('Authorization', `Bearer ${staffToken}`);
        assert.strictEqual(res.status, 200);
        const firm = res.body.data.firm;
        assert.strictEqual(firm.id, firmId);
    });

    await t.test('PATCH /me → Updates contact_email + phone (admin)', async () => {
        const res = await request(app).patch('/api/v1/firms/me').set('Authorization', `Bearer ${adminToken}`).send({
            contact_email: 'newemail@firma.com',
            phone: '1234567890',
            name: 'Attempted Name Change' // Should be ignored
        });
        assert.strictEqual(res.status, 200);

        const firm = res.body.data.firm;
        assert.strictEqual(firm.contactEmail, 'newemail@firma.com');
        assert.strictEqual(firm.phone, '1234567890');
        assert.strictEqual(firm.name, 'Firms Firm A', 'Name should remain unchanged');
    });

    await t.test('PATCH /me → Staff → 403', async () => {
        const res = await request(app).patch('/api/v1/firms/me').set('Authorization', `Bearer ${staffToken}`).send({
            phone: '0987654321',
        });
        assert.strictEqual(res.status, 403);
    });
});
