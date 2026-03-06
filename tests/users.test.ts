import test from 'node:test';
import assert from 'node:assert';
import request from 'supertest';
import { apiDb } from '../src/repositories/prisma.client.js';
import app from '../src/app.js';

test('Users API Test Suite', async (t) => {
    await apiDb.client.deleteMany();
    await apiDb.inviteToken.deleteMany();
    await apiDb.user.deleteMany();
    await apiDb.firm.deleteMany();

    const testPassword = 'StrongPassword123!';
    let adminToken: string;
    let staffToken: string;
    let adminUser: any;
    let firmId: string;

    await t.test('Setup: Create firm and admin', async () => {
        const res = await request(app).post('/api/v1/auth/register').send({
            firm_name: 'Users Firm A',
            full_name: 'Users Admin A',
            email: 'adminusers@firma.com',
            password: testPassword,
        });
        adminToken = res.body.data.accessToken;
        adminUser = res.body.data.user;
        firmId = adminUser.firmId;
    });

    let inviteTokenRaw: string;

    await t.test('Invite staff: valid → 201, user is created but inactive', async () => {
        const res = await request(app).post('/api/v1/users/invite').set('Authorization', `Bearer ${adminToken}`).send({
            email: 'staff@firma.com',
            full_name: 'Staff Member',
            role: 'staff',
        });
        assert.strictEqual(res.status, 201);
        assert.strictEqual(res.body.message, 'Invitation sent.');
        assert.strictEqual(res.body.data.user.isActive, false);

        const inviteTokenRecord = await apiDb.inviteToken.findFirst({
            where: { userId: res.body.data.user.id }
        });
        assert.ok(inviteTokenRecord, 'Invite token stored in DB');

        // We can't read the raw token from response or DB (it's hashed), 
        // but for test we'll mock the invite sequence directly 
    });

    await t.test('Invite duplicate email → 409', async () => {
        const res = await request(app).post('/api/v1/users/invite').set('Authorization', `Bearer ${adminToken}`).send({
            email: 'staff@firma.com',
            full_name: 'Staff Member Dup',
            role: 'staff',
        });
        assert.strictEqual(res.status, 409);
    });

    await t.test('Invite admin → 403', async () => {
        const res = await request(app).post('/api/v1/users/invite').set('Authorization', `Bearer ${adminToken}`).send({
            email: 'anotheradmin@firma.com',
            full_name: 'Another Admin',
            role: 'admin',
        });
        // 400 because schema only allows 'staff' or 'client'
        assert.strictEqual(res.status, 400);
    });

    await t.test('Accept invite: valid', async () => {
        // Since we don't have the raw token from the previous test (it only went to email), 
        // we'll create a token manually for a user to test `accept-invite`
        const crypto = await import('crypto');
        const rawToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

        const invitedUser = await apiDb.user.create({
            data: {
                email: 'invited@firma.com',
                fullName: 'Invited Staff',
                role: 'staff',
                firmId,
                isActive: false,
                passwordHash: 'dummy',
                tokenVersion: 0,
            }
        });

        await apiDb.inviteToken.create({
            data: {
                userId: invitedUser.id,
                tokenHash,
                expiresAt: new Date(Date.now() + 100000),
                used: false,
            }
        });

        const res = await request(app).post('/api/v1/users/accept-invite').send({
            token: rawToken,
            password: 'NewValidPassword1!'
        });

        assert.strictEqual(res.status, 200);
        assert.ok(res.body.data.accessToken, 'Access token should be returned');
        assert.strictEqual(res.body.data.user.isActive, true, 'User should be activated');

        staffToken = res.body.data.accessToken;

        // Verify token used
        const inviteRecord = await apiDb.inviteToken.findFirst({ where: { tokenHash } });
        assert.strictEqual(inviteRecord!.used, true);
    });

    await t.test('Accept invite: expired token → 400', async () => {
        const crypto = await import('crypto');
        const rawToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

        const invitedUser = await apiDb.user.create({
            data: {
                email: 'expired@firma.com',
                fullName: 'Expired Staff',
                role: 'staff',
                firmId,
                isActive: false,
                passwordHash: 'dummy',
                tokenVersion: 0,
            }
        });

        await apiDb.inviteToken.create({
            data: {
                userId: invitedUser.id,
                tokenHash,
                expiresAt: new Date(Date.now() - 100000), // expired
                used: false,
            }
        });

        const res = await request(app).post('/api/v1/users/accept-invite').send({
            token: rawToken,
            password: 'NewValidPassword1!'
        });
        assert.strictEqual(res.status, 400);
        assert.ok(res.body.error.message.includes('expired'));
    });

    let targetUserId: string;

    await t.test('GET /api/v1/users → returns firm users', async () => {
        const res = await request(app).get('/api/v1/users').set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(res.status, 200);
        assert.ok(res.body.data.users.length >= 2, 'Should return at least admin and the accepted staff');
        targetUserId = res.body.data.users.find((u: any) => u.email === 'invited@firma.com').id;
    });

    await t.test('PATCH /api/v1/users/:id/deactivate → works', async () => {
        const res = await request(app).patch(`/api/v1/users/${targetUserId}/deactivate`).set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(res.status, 200);

        const checkUser = await apiDb.user.findFirst({ where: { id: targetUserId } });
        assert.strictEqual(checkUser!.isActive, false);
    });

    await t.test('PATCH /api/v1/users/:id/deactivate on self → 403', async () => {
        const res = await request(app).patch(`/api/v1/users/${adminUser.id}/deactivate`).set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(res.status, 403);
    });

    await t.test('PATCH /api/v1/users/:id/reactivate → works', async () => {
        const res = await request(app).patch(`/api/v1/users/${targetUserId}/reactivate`).set('Authorization', `Bearer ${adminToken}`);
        assert.strictEqual(res.status, 200);

        const checkUser = await apiDb.user.findFirst({ where: { id: targetUserId } });
        assert.strictEqual(checkUser!.isActive, true);
    });

});
