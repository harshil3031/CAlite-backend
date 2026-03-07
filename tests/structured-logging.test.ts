import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import {app} from '../src/app.js';
import { apiDb } from '../src/repositories/prisma.client.js';
import { logger } from '../src/utils/logger.js';
import bcrypt from 'bcryptjs';

describe('Structured Logging — FR-LOG-001, FR-LOG-004', () => {
    let testFirm: any;
    let testUser: any;
    let accessToken: string;
    let logSpy: any;
    const capturedLogs: any[] = [];

    beforeAll(async () => {
        // Spy on logger to capture log entries
        logSpy = vi.spyOn(logger, 'info').mockImplementation((message: string | object, meta?: object) => {
            // Capture the log entry
            if (typeof message === 'object') {
                capturedLogs.push(message);
            } else {
                capturedLogs.push({ message, ...meta });
            }
            return logger; // Return logger for chaining
        });

        // Also spy on error logs
        vi.spyOn(logger, 'error').mockImplementation((message: string | object, meta?: object) => {
            if (typeof message === 'object') {
                capturedLogs.push(message);
            } else {
                capturedLogs.push({ message, ...meta });
            }
            return logger;
        });

        // Create test firm and user
        testFirm = await apiDb.firm.create({
            data: {
                name: 'Logging Test Firm',
                contactEmail: 'logging@test.com',
                subscriptionTier: 'trial',
                status: 'active',
                invoicePrefix: 'LOG',
            },
        });

        const passwordHash = await bcrypt.hash('TestPass123', 12);
        testUser = await apiDb.user.create({
            data: {
                firmId: testFirm.id,
                email: 'logging@test.com',
                fullName: 'Logging Test User',
                passwordHash,
                role: 'admin',
                isActive: true,
            },
        });

        // Get access token
        const loginResponse = await request(app).post('/api/v1/auth/login').send({
            email: 'logging@test.com',
            password: 'TestPass123',
        });
        accessToken = loginResponse.body.data.accessToken;
    });

    afterAll(async () => {
        // Restore logger
        logSpy.mockRestore();

        // Cleanup
        await apiDb.refreshToken.deleteMany({ where: { userId: testUser.id } });
        await apiDb.user.delete({ where: { id: testUser.id } });
        await apiDb.firm.delete({ where: { id: testFirm.id } });
        await apiDb.$disconnect();
    });

    describe('Test 1 — Single request trace (correlation_id)', () => {
        it('POST /api/v1/clients → All log entries share same correlation_id', async () => {
            capturedLogs.length = 0; // Clear previous logs

            const response = await request(app)
                .post('/api/v1/clients')
                .set('Authorization', `Bearer ${accessToken}`)
                .send({
                    pan: 'ABCDE1234F',
                    entityType: 'individual',
                    fullName: 'Test Client',
                    email: 'client@test.com',
                });

            // Extract correlation_id from response header
            const correlationId = response.headers['x-correlation-id'];
            expect(correlationId).toBeDefined();

            // Filter logs for this request (by correlation_id)
            const requestLogs = capturedLogs.filter(
                (log) => log.correlation_id === correlationId
            );

            // Should have multiple log entries for this request
            expect(requestLogs.length).toBeGreaterThan(0);

            // All should have the same correlation_id
            requestLogs.forEach((log) => {
                expect(log.correlation_id).toBe(correlationId);
            });
        });
    });

    describe('Test 2 — firm_id in every log', () => {
        it('Any authenticated request → Every log entry has firm_id', async () => {
            capturedLogs.length = 0;

            const response = await request(app)
                .get('/api/v1/dashboard/summary')
                .set('Authorization', `Bearer ${accessToken}`);

            const correlationId = response.headers['x-correlation-id'];
            const requestLogs = capturedLogs.filter(
                (log) => log.correlation_id === correlationId
            );

            // Should have logs
            expect(requestLogs.length).toBeGreaterThan(0);

            // All logs should have firm_id matching the test firm
            requestLogs.forEach((log) => {
                expect(log.firm_id).toBe(testFirm.id);
            });
        });
    });

    describe('Test 3 — user_id in every log', () => {
        it('Any authenticated request → Every log entry has user_id', async () => {
            capturedLogs.length = 0;

            const response = await request(app)
                .get('/api/v1/dashboard/summary')
                .set('Authorization', `Bearer ${accessToken}`);

            const correlationId = response.headers['x-correlation-id'];
            const requestLogs = capturedLogs.filter(
                (log) => log.correlation_id === correlationId
            );

            // Should have logs
            expect(requestLogs.length).toBeGreaterThan(0);

            // All logs should have user_id matching the test user
            requestLogs.forEach((log) => {
                expect(log.user_id).toBe(testUser.id);
            });
        });
    });

    describe('Test 4 — No PII despite context', () => {
        it('firm_id, user_id, correlation_id are UUIDs (not PII) → safe to log', async () => {
            capturedLogs.length = 0;

            const response = await request(app)
                .get('/api/v1/dashboard/summary')
                .set('Authorization', `Bearer ${accessToken}`);

            const correlationId = response.headers['x-correlation-id'];
            const requestLogs = capturedLogs.filter(
                (log) => log.correlation_id === correlationId
            );

            expect(requestLogs.length).toBeGreaterThan(0);

            requestLogs.forEach((log) => {
                // Verify all three fields are present
                expect(log.correlation_id).toBeDefined();
                expect(log.firm_id).toBeDefined();
                expect(log.user_id).toBeDefined();

                // Verify they are UUIDs (v4 format with hyphens)
                const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
                expect(log.firm_id).toMatch(uuidRegex);
                expect(log.user_id).toMatch(uuidRegex);

                // correlation_id may start with "req_" prefix or be UUID
                expect(
                    log.correlation_id.match(uuidRegex) || 
                    log.correlation_id.startsWith('req_')
                ).toBeTruthy();
            });
        });
    });

    describe('Test 5 — Context propagates through async operations', () => {
        it('Service layer logs inherit request context', async () => {
            capturedLogs.length = 0;

            const response = await request(app)
                .post('/api/v1/clients')
                .set('Authorization', `Bearer ${accessToken}`)
                .send({
                    pan: 'XYZAB5678C',
                    entityType: 'individual',
                    fullName: 'Async Test Client',
                    email: 'async@test.com',
                });

            const correlationId = response.headers['x-correlation-id'];
            const requestLogs = capturedLogs.filter(
                (log) => log.correlation_id === correlationId
            );

            // Should have multiple logs from different layers
            // (controller, service, repository all within same request context)
            expect(requestLogs.length).toBeGreaterThan(1);

            // All should have consistent context
            requestLogs.forEach((log) => {
                expect(log.correlation_id).toBe(correlationId);
                expect(log.firm_id).toBe(testFirm.id);
                expect(log.user_id).toBe(testUser.id);
            });
        });
    });

    describe('Test 6 — Unauthenticated requests (no firm/user)', () => {
        it('Public endpoints → correlation_id present, firm_id/user_id null', async () => {
            capturedLogs.length = 0;

            const response = await request(app)
                .post('/api/v1/auth/login')
                .send({
                    email: 'nonexistent@test.com',
                    password: 'WrongPass123',
                });

            const correlationId = response.headers['x-correlation-id'];
            const requestLogs = capturedLogs.filter(
                (log) => log.correlation_id === correlationId
            );

            expect(requestLogs.length).toBeGreaterThan(0);

            requestLogs.forEach((log) => {
                // correlation_id should always be present
                expect(log.correlation_id).toBe(correlationId);
                
                // firm_id and user_id should be null (unauthenticated)
                expect(log.firm_id).toBeNull();
                expect(log.user_id).toBeNull();
            });
        });
    });

    describe('Test 7 — Health endpoint (no authentication required)', () => {
        it('GET /health → correlation_id present, no firm/user context', async () => {
            capturedLogs.length = 0;

            const response = await request(app).get('/health');

            const correlationId = response.headers['x-correlation-id'];
            
            // Health endpoint may not log much, but if it does, check context
            const requestLogs = capturedLogs.filter(
                (log) => log.correlation_id === correlationId
            );

            if (requestLogs.length > 0) {
                requestLogs.forEach((log) => {
                    expect(log.correlation_id).toBe(correlationId);
                    // No auth on health endpoint
                    expect(log.firm_id).toBeNull();
                    expect(log.user_id).toBeNull();
                });
            }

            expect(response.status).toBe(200);
        });
    });
});
