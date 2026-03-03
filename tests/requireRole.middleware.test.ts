import '../src/types/express.d.ts';
import test from 'node:test';
import assert from 'node:assert';
import request from 'supertest';
import express, { Request, Response, NextFunction } from 'express';
import { requireRole } from '../src/middlewares/requireRole.js';
import { ROLES } from '../src/types/roles.js';
import { globalErrorHandler } from '../src/middlewares/error.middleware.js';
import { correlationIdMiddleware } from '../src/middlewares/correlation.middleware.js';

test('RequireRole Middleware Test Suite', async (t) => {
    const app = express();
    app.use(express.json());
    app.use(correlationIdMiddleware);

    // Mock authenticate middleware specifically to inject roles
    const mockAuthenticate = (roleToInject?: string) => {
        return (req: Request, res: Response, next: NextFunction) => {
            if (roleToInject) {
                req.user = {
                    id: 'fake',
                    email: 'fake@auth.com',
                    full_name: 'Fake',
                    role: roleToInject,
                    firm_id: 'fake_firm',
                    token_version: 1
                };
            }
            next();
        };
    };

    // Admin protected
    app.get('/api/admin-only', mockAuthenticate(ROLES.ADMIN), requireRole(ROLES.ADMIN), (req, res) => {
        res.status(200).json({ success: true, message: 'Admin Area' });
    });

    // Failing attempt routes
    app.get('/api/admin-only-fail', mockAuthenticate(ROLES.STAFF), requireRole(ROLES.ADMIN), (req, res) => {
        res.status(200).json({ success: true });
    });

    app.get('/api/admin-staff-fail', mockAuthenticate(ROLES.CLIENT), requireRole(ROLES.ADMIN, ROLES.STAFF), (req, res) => {
        res.status(200).json({ success: true });
    });

    // Multi permission routes
    app.get('/api/admin-staff-admin-test', mockAuthenticate(ROLES.ADMIN), requireRole(ROLES.ADMIN, ROLES.STAFF), (req, res) => {
        res.status(200).json({ success: true, message: 'Shared Area' });
    });

    app.get('/api/admin-staff-staff-test', mockAuthenticate(ROLES.STAFF), requireRole(ROLES.ADMIN, ROLES.STAFF), (req, res) => {
        res.status(200).json({ success: true, message: 'Shared Area' });
    });

    // Missing authentication route
    app.get('/api/unauthenticated', mockAuthenticate(), requireRole(ROLES.CLIENT), (req, res) => {
        res.status(200).json({ success: true });
    });

    app.use(globalErrorHandler);

    await t.test('Admin accesses admin-only route -> next() called', async () => {
        const res = await request(app).get('/api/admin-only');
        assert.strictEqual(res.status, 200);
        assert.ok(res.body.success);
    });

    await t.test('Staff accesses admin-only route -> 403', async () => {
        const res = await request(app).get('/api/admin-only-fail');
        assert.strictEqual(res.status, 403);
        assert.strictEqual(res.body.error.code, 'FORBIDDEN');
    });

    await t.test('Client accesses admin+staff route -> 403', async () => {
        const res = await request(app).get('/api/admin-staff-fail');
        assert.strictEqual(res.status, 403);
        assert.strictEqual(res.body.error.code, 'FORBIDDEN');
    });

    await t.test('Admin accesses admin+staff route -> next() called', async () => {
        const res = await request(app).get('/api/admin-staff-admin-test');
        assert.strictEqual(res.status, 200);
        assert.ok(res.body.success);
    });

    await t.test('Staff accesses admin+staff route -> next() called', async () => {
        const res = await request(app).get('/api/admin-staff-staff-test');
        assert.strictEqual(res.status, 200);
        assert.ok(res.body.success);
    });

    await t.test('Missing req.user (authenticate skipped) -> 401', async () => {
        const res = await request(app).get('/api/unauthenticated');
        assert.strictEqual(res.status, 401);
        assert.strictEqual(res.body.error.code, 'UNAUTHORIZED');
        assert.ok(res.body.error.message.includes('Authentication required'));
    });
});
