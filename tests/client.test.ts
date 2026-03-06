import test from 'node:test';
import assert from 'node:assert';
import request from 'supertest';
import { apiDb } from '../src/repositories/prisma.client.js';
import app from '../src/app.js';

test('Client Module E2E Test Suite', async (t) => {
    // Clear any past data to avoid conflict
    await apiDb.client.deleteMany();
    await apiDb.refreshToken.deleteMany();
    await apiDb.user.deleteMany();
    await apiDb.firm.deleteMany();

    let adminToken: string;
    let staffToken: string;
    let otherFirmToken: string;

    let adminFirmId: string;
    let otherFirmId: string;

    const testPassword = 'StrongPassword123!';

    // Setup helper: register firms, create users, acquire tokens
    await t.test('Setup Users & Firms', async () => {
        // Register Firm A Admin
        const adminRes = await request(app).post('/api/v1/auth/register').send({
            firm_name: 'Firm A',
            full_name: 'Firm A Admin',
            email: 'admin@firma.com',
            password: testPassword,
        });

        assert.strictEqual(adminRes.status, 201);
        adminToken = adminRes.body.data.accessToken;

        // Fetch firm id
        const userA = await apiDb.user.findFirst({ where: { email: 'admin@firma.com' } });
        adminFirmId = userA!.firmId!;

        // Add Staff to Firm A using DB directly
        const staffUser = await apiDb.user.create({
            data: {
                firmId: adminFirmId,
                email: 'staff@firma.com',
                fullName: 'Firm A Staff',
                role: 'staff',
                isActive: true,
                passwordHash: userA!.passwordHash, // Just copy hash for test
                tokenVersion: 0
            }
        });

        const staffLoginRes = await request(app).post('/api/v1/auth/login').send({
            email: 'staff@firma.com',
            password: testPassword, // The hook won't trigger, but login does checking against the copied hash
        });

        // Since register hashes password, the hash we copied is valid for testPassword
        assert.strictEqual(staffLoginRes.status, 200);
        staffToken = staffLoginRes.body.data.accessToken;

        // Register Firm B Admin
        const otherRes = await request(app).post('/api/v1/auth/register').send({
            firm_name: 'Firm B',
            full_name: 'Firm B Admin',
            email: 'admin@firmb.com',
            password: testPassword,
        });

        assert.strictEqual(otherRes.status, 201);
        otherFirmToken = otherRes.body.data.accessToken;

        const userB = await apiDb.user.findFirst({ where: { email: 'admin@firmb.com' } });
        otherFirmId = userB!.firmId!;
    });

    let defaultClientId: string;

    await t.test('POST /api/v1/clients - Happy Path', async () => {
        const res = await request(app)
            .post('/api/v1/clients')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
                full_name: 'Test Client Ltd',
                pan: 'abcde1234f', // lower case to test auto-uppercase
                entity_type: 'Pvt Ltd',
                mobile: '9876543210',
                email: 'client@test.com',
            });

        assert.strictEqual(res.status, 201);
        assert.strictEqual(res.body.data.pan, 'ABCDE1234F'); // Should be uppercased in response (DTO)
        assert.ok(res.body.data.id);

        defaultClientId = res.body.data.id;

        // Validate DB State
        const client = await apiDb.client.findUnique({ where: { id: defaultClientId } });
        assert.strictEqual(client!.pan, 'ABCDE1234F'); // Should be uppercased in DB too
        assert.strictEqual(client!.firmId, adminFirmId);
    });

    await t.test('POST /api/v1/clients - Duplicate PAN same firm', async () => {
        const res = await request(app)
            .post('/api/v1/clients')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
                full_name: 'Another Client Ltd',
                pan: 'ABCDE1234F',
                entity_type: 'Pvt Ltd',
            });

        assert.strictEqual(res.status, 409);
        assert.strictEqual(res.body.error.code, 'DUPLICATE_ENTRY');
    });

    await t.test('POST /api/v1/clients - Same PAN different firm', async () => {
        const res = await request(app)
            .post('/api/v1/clients')
            .set('Authorization', `Bearer ${otherFirmToken}`)
            .send({
                full_name: 'Our Client Ltd',
                pan: 'ABCDE1234F',
                entity_type: 'Pvt Ltd',
            });

        assert.strictEqual(res.status, 201);
        assert.strictEqual(res.body.data.pan, 'ABCDE1234F');
    });

    await t.test('POST /api/v1/clients - Invalid PAN format', async () => {
        const res = await request(app)
            .post('/api/v1/clients')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
                full_name: 'Bad PAN Client',
                pan: 'invalidpan',
                entity_type: 'Individual',
            });

        assert.strictEqual(res.status, 400);
        assert.strictEqual(res.body.error.code, 'VALIDATION_ERROR');
        assert.ok(res.body.error.message.includes('Invalid PAN format'));
    });

    await t.test('POST /api/v1/clients - Invalid GSTIN mismatch with PAN', async () => {
        const res = await request(app)
            .post('/api/v1/clients')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
                full_name: 'GSTIN Mismatch Client',
                pan: 'XBCDE1234F',
                entity_type: 'Pvt Ltd',
                gstin: '27ABCDE1234F1Z0', // This mismatches characters 3-12 (ABCDE1234F != XBCDE1234F)
            });

        assert.strictEqual(res.status, 400);
        assert.ok(res.body.error.message.includes('GSTIN must match PAN'));
    });

    await t.test('GET /api/v1/clients - List clients and filter by firmId', async () => {
        const res = await request(app)
            .get('/api/v1/clients')
            .set('Authorization', `Bearer ${adminToken}`);

        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.body.data.total, 1); // Only 1 created in Firm A
        assert.strictEqual(res.body.data.clients[0].id, defaultClientId);
    });

    await t.test('GET /api/v1/clients - Pagination', async () => {
        const res = await request(app)
            .get('/api/v1/clients?page=1&limit=10')
            .set('Authorization', `Bearer ${adminToken}`);

        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.body.data.page, 1);
        assert.strictEqual(res.body.data.limit, 10);
        assert.strictEqual(res.body.data.total, 1);
    });

    await t.test('GET /api/v1/clients - Search by partial name', async () => {
        const res = await request(app)
            .get('/api/v1/clients?search=Test')
            .set('Authorization', `Bearer ${adminToken}`);

        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.body.data.total, 1);
        assert.strictEqual(res.body.data.clients[0].full_name, 'Test Client Ltd');
    });

    await t.test('GET /api/v1/clients - Filter by entity_type', async () => {
        const res = await request(app)
            .get('/api/v1/clients?entity_type=Individual')
            .set('Authorization', `Bearer ${adminToken}`);

        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.body.data.total, 0); // We didn't create an Individual
    });

    await t.test('GET /api/v1/clients/:id - Wrong firm cross-tenant access -> 404', async () => {
        const res = await request(app)
            .get(`/api/v1/clients/${defaultClientId}`)
            .set('Authorization', `Bearer ${otherFirmToken}`); // Other firm tries to get Firm A's client

        assert.strictEqual(res.status, 404);
        assert.strictEqual(res.body.error.code, 'NOT_FOUND');
    });

    await t.test('PATCH /api/v1/clients/:id - Update PAN field not allowed', async () => {
        const res = await request(app)
            .patch(`/api/v1/clients/${defaultClientId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
                pan: 'NEWPAN1234',
            });

        assert.strictEqual(res.status, 400); // 400 because of strict validation
        assert.ok(res.body.error.message.includes('immutable'));
    });

    await t.test('PATCH /api/v1/clients/:id - Update contact fields', async () => {
        const res = await request(app)
            .patch(`/api/v1/clients/${defaultClientId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
                mobile: '9876543210',
            });

        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.body.data.mobile, '9876543210');
    });

    await t.test('DELETE /api/v1/clients/:id - Staff cannot deactivate -> 403', async () => {
        const res = await request(app)
            .delete(`/api/v1/clients/${defaultClientId}`)
            .set('Authorization', `Bearer ${staffToken}`);

        assert.strictEqual(res.status, 403);
    });

    await t.test('DELETE /api/v1/clients/:id - Deactivate happy path', async () => {
        const res = await request(app)
            .delete(`/api/v1/clients/${defaultClientId}`)
            .set('Authorization', `Bearer ${adminToken}`);

        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.body.data.is_active, false);

        // Verify DB
        const client = await apiDb.client.findUnique({ where: { id: defaultClientId } });
        assert.strictEqual(client!.isActive, false);
    });

    await t.test('DELETE /api/v1/clients/:id - Deactivate already inactive -> 409', async () => {
        const res = await request(app)
            .delete(`/api/v1/clients/${defaultClientId}`)
            .set('Authorization', `Bearer ${adminToken}`);

        assert.strictEqual(res.status, 409);
        assert.ok(res.body.error.message.includes('already deactivated'));
    });

    await t.test('POST /api/v1/clients/:id/reactivate - Reactivate happy path', async () => {
        const res = await request(app)
            .post(`/api/v1/clients/${defaultClientId}/reactivate`)
            .set('Authorization', `Bearer ${adminToken}`);

        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.body.data.is_active, true);
    });

});
