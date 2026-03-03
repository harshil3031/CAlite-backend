import '../src/types/express.d.ts';
import test from 'node:test';
import assert from 'node:assert';
import request from 'supertest';
import express, { Request, Response } from 'express';
import { authenticate } from '../src/middlewares/authenticate.js';
import { generateAccessToken } from '../src/utils/token.utils.js';
import { apiDb } from '../src/repositories/prisma.client.js';
import { globalErrorHandler } from '../src/middlewares/error.middleware.js';
import { correlationIdMiddleware } from '../src/middlewares/correlation.middleware.js';

test('Authenticate Middleware Test Suite', async (t) => {
    const app = express();
    app.use(express.json());
    app.use(correlationIdMiddleware);

    // Dummy route enforcing the requested structure
    app.get('/protected', authenticate, (req: Request, res: Response) => {
        res.status(200).json({
            success: true,
            user: req.user,
            firmId: req.firmId
        });
    });

    app.use(globalErrorHandler);

    await apiDb.refreshToken.deleteMany();
    await apiDb.user.deleteMany();
    await apiDb.firm.deleteMany();

    const trialEndsAt = new Date();
    trialEndsAt.setDate(trialEndsAt.getDate() + 14);

    const firm = await apiDb.firm.create({
        data: {
            name: 'Mid Firma',
            subscriptionTier: 'trial',
            status: 'active',
            trialEndsAt: trialEndsAt,
            invoicePrefix: 'MIDFA',
            contactEmail: 'admin@mid.com',
        },
    });

    const user = await apiDb.user.create({
        data: {
            firmId: firm.id,
            email: 'admin@mid.com',
            fullName: 'Middle Admin',
            passwordHash: 'not_needed_here',
            role: 'admin',
            isActive: true,
            tokenVersion: 1,
        }
    });

    const validPayload = {
        sub: user.id,
        firmId: firm.id,
        role: user.role,
        tokenVersion: '1'
    };

    const validToken = generateAccessToken(validPayload);

    await t.test('Missing Authorization Header -> 401', async () => {
        const res = await request(app).get('/protected');
        assert.strictEqual(res.status, 401);
        assert.strictEqual(res.body.error.code, 'UNAUTHORIZED');
    });

    await t.test('Malformed Token -> 401', async () => {
        const res = await request(app).get('/protected').set('Authorization', 'Bearer fake.token.here');
        assert.strictEqual(res.status, 401);
        assert.strictEqual(res.body.error.code, 'INVALID_TOKEN');
    });

    await t.test('Missing Bearer prefix -> 401', async () => {
        const res = await request(app).get('/protected').set('Authorization', validToken);
        assert.strictEqual(res.status, 401);
    });

    await t.test('Valid Token -> 200 & injects req.user and req.firmId', async () => {
        const res = await request(app).get('/protected').set('Authorization', `Bearer ${validToken}`);
        assert.strictEqual(res.status, 200, res.body.error ? res.body.error.message : '');
        assert.ok(res.body.user);
        assert.strictEqual(res.body.firmId, firm.id);
        assert.strictEqual(res.body.user.email, user.email);
    });

    await t.test('Mismatched Token Version -> 401', async () => {
        const mismatchedToken = generateAccessToken({ ...validPayload, tokenVersion: '0' });
        const res = await request(app).get('/protected').set('Authorization', `Bearer ${mismatchedToken}`);
        assert.strictEqual(res.status, 401);
        assert.strictEqual(res.body.error.code, 'INVALID_TOKEN');
        assert.ok(res.body.error.message.includes('Session invalidated'));
    });

    await t.test('Valid Token but User Inactive -> 401', async () => {
        await apiDb.user.update({ where: { id: user.id }, data: { isActive: false } });
        const res = await request(app).get('/protected').set('Authorization', `Bearer ${validToken}`);
        assert.strictEqual(res.status, 401);
        assert.ok(res.body.error.message.includes('deactivated'));

        await apiDb.user.update({ where: { id: user.id }, data: { isActive: true } });
    });

    await t.test('Valid Token but Firm Suspended -> 403', async () => {
        await apiDb.firm.update({ where: { id: firm.id }, data: { status: 'suspended' } });
        const res = await request(app).get('/protected').set('Authorization', `Bearer ${validToken}`);
        assert.strictEqual(res.status, 403);
        assert.strictEqual(res.body.error.code, 'FORBIDDEN');
        assert.ok(res.body.error.message.includes('suspended'));

        await apiDb.firm.update({ where: { id: firm.id }, data: { status: 'active' } });
    });

    await t.test('Valid Token but Trial Expired -> 403', async () => {
        const expiredDate = new Date();
        expiredDate.setDate(expiredDate.getDate() - 1); // yesterday
        await apiDb.firm.update({ where: { id: firm.id }, data: { trialEndsAt: expiredDate } });
        const res = await request(app).get('/protected').set('Authorization', `Bearer ${validToken}`);
        assert.strictEqual(res.status, 403);
        assert.ok(res.body.error.message.includes('expired'));
    });
});
