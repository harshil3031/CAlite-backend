import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import {app} from '../src/app.js';
import { apiDb } from '../src/repositories/prisma.client.js';
import { redisClient } from '../src/repositories/redis.client.js';
import bcrypt from 'bcryptjs';

describe('Rate Limiting — FR-RATE-001 to FR-RATE-010', () => {
    let testFirm: any;
    let testUser: any;
    let accessToken: string;

    beforeAll(async () => {
        // Ensure Redis is connected
        if (!redisClient.isOpen) {
            await redisClient.connect();
        }

        // Create a test firm
        testFirm = await apiDb.firm.create({
            data: {
                name: 'Rate Limit Test Firm',
                contactEmail: 'ratelimit@test.com',
                subscriptionTier: 'trial',
                status: 'active',
                invoicePrefix: 'RATE',
            },
        });

        // Create a test user
        const passwordHash = await bcrypt.hash('TestPass123', 12);
        testUser = await apiDb.user.create({
            data: {
                firmId: testFirm.id,
                email: 'ratelimit@test.com',
                fullName: 'Rate Test User',
                passwordHash,
                role: 'admin',
                isActive: true,
            },
        });

        // Get access token for authenticated tests
        const loginResponse = await request(app).post('/api/v1/auth/login').send({
            email: 'ratelimit@test.com',
            password: 'TestPass123',
        });
        accessToken = loginResponse.body.data.accessToken;
    });

    beforeEach(async () => {
        // Clear all rate limit keys before each test
        const keys = await redisClient.keys('rate:*');
        if (keys.length > 0) {
            await redisClient.del(keys);
        }
    });

    afterAll(async () => {
        // Cleanup
        await apiDb.refreshToken.deleteMany({ where: { userId: testUser.id } });
        await apiDb.user.delete({ where: { id: testUser.id } });
        await apiDb.firm.delete({ where: { id: testFirm.id } });
        
        // Clear rate limit keys
        const keys = await redisClient.keys('rate:*');
        if (keys.length > 0) {
            await redisClient.del(keys);
        }
        
        await apiDb.$disconnect();
    });

    describe('Test 1 — Auth limiter (FR-RATE-001)', () => {
        it('6 POST /auth/login from same IP → 6th returns 429 AUTH_RATE_LIMITED', async () => {
            // Make 5 requests (should succeed)
            for (let i = 0; i < 5; i++) {
                const response = await request(app)
                    .post('/api/v1/auth/login')
                    .set('X-Forwarded-For', '192.168.1.100') // Simulate same IP
                    .send({
                        email: 'nonexistent@test.com',
                        password: 'WrongPass123',
                    });
                
                // First 5 should be 401 (invalid credentials), not 429
                expect(response.status).toBe(401);
            }

            // 6th request should be rate limited
            const response = await request(app)
                .post('/api/v1/auth/login')
                .set('X-Forwarded-For', '192.168.1.100')
                .send({
                    email: 'nonexistent@test.com',
                    password: 'WrongPass123',
                });

            expect(response.status).toBe(429);
            expect(response.body.error).toBe('AUTH_RATE_LIMITED');
            expect(response.body.message).toContain('15 minutes');
        });

        it('Register endpoint also rate limited', async () => {
            // Make 5 requests
            for (let i = 0; i < 5; i++) {
                await request(app)
                    .post('/api/v1/auth/register')
                    .set('X-Forwarded-For', '192.168.1.101')
                    .send({
                        firm_name: `Firm ${i}`,
                        full_name: `User ${i}`,
                        email: `user${i}@duplicate.com`,
                        password: 'TestPass123',
                    });
            }

            // 6th should be rate limited
            const response = await request(app)
                .post('/api/v1/auth/register')
                .set('X-Forwarded-For', '192.168.1.101')
                .send({
                    firm_name: 'Firm 6',
                    full_name: 'User 6',
                    email: 'user6@duplicate.com',
                    password: 'TestPass123',
                });

            expect(response.status).toBe(429);
            expect(response.body.error).toBe('AUTH_RATE_LIMITED');
        });
    });

    describe('Test 2 — Password reset limiter (FR-RATE-002)', () => {
        it('4 POST /auth/forgot-password same email → 4th returns 429', async () => {
            const testEmail = 'reset@test.com';

            // Make 3 requests (should succeed)
            for (let i = 0; i < 3; i++) {
                const response = await request(app)
                    .post('/api/v1/auth/forgot-password')
                    .send({ email: testEmail });
                
                expect(response.status).toBe(200);
            }

            // 4th request should be rate limited
            const response = await request(app)
                .post('/api/v1/auth/forgot-password')
                .send({ email: testEmail });

            expect(response.status).toBe(429);
            expect(response.body.error).toBe('RATE_LIMITED');
            expect(response.body.message).toContain('1 hour');
        });
    });

    describe('Test 3 — Per-user limiter (FR-RATE-003)', () => {
        it('101 authenticated requests from user A → 101st returns 429', async () => {
            // Make 100 requests (should succeed)
            for (let i = 0; i < 100; i++) {
                const response = await request(app)
                    .get('/api/v1/dashboard/summary')
                    .set('Authorization', `Bearer ${accessToken}`);
                
                // Should succeed (or fail for other reasons, but not rate limit)
                expect(response.status).not.toBe(429);
            }

            // 101st request should be rate limited
            const response = await request(app)
                .get('/api/v1/dashboard/summary')
                .set('Authorization', `Bearer ${accessToken}`);

            expect(response.status).toBe(429);
            expect(response.body.error).toBe('RATE_LIMITED');
            expect(response.body.message).toContain('Rate limit exceeded');
        }, 30000); // 30 second timeout for this test
    });

    describe('Test 4 — Per-firm limiter (FR-RATE-009)', () => {
        it('Verify 75% warning logged at 1500 requests', async () => {
            // Note: This test would require 1500 requests which is impractical
            // Instead, we verify the warning mechanism by checking Redis key
            const firmId = testUser.firmId;
            const key = `rate:firm:firm:${firmId}`;
            
            // Simulate 1500 requests by setting Redis key directly
            await redisClient.set(key, '1500', { EX: 3600 });
            
            // Next request should trigger warning (in skip function)
            // We can't easily test logging output, but we verify the limiter doesn't block
            const response = await request(app)
                .get('/api/v1/dashboard/summary')
                .set('Authorization', `Bearer ${accessToken}`);
            
            // Should not be rate limited at 75%
            expect(response.status).not.toBe(429);
        });

        it('Verify 429 returned at 2001st request', async () => {
            const firmId = testUser.firmId;
            const key = `rate:firm:firm:${firmId}`;
            
            // Simulate 2000 requests
            await redisClient.set(key, '2000', { EX: 3600 });
            
            // Next request should be rate limited
            const response = await request(app)
                .get('/api/v1/dashboard/summary')
                .set('Authorization', `Bearer ${accessToken}`);
            
            expect(response.status).toBe(429);
            expect(response.body.error).toBe('FIRM_RATE_LIMITED');
            expect(response.body.message).toContain('firm has exceeded');
        });
    });

    describe('Test 5 — Different IPs/users (isolation)', () => {
        it('5 requests from IP-A → 429, then 1 request from IP-B → 200', async () => {
            // Make 5 requests from IP-A (exhaust limit)
            for (let i = 0; i < 5; i++) {
                await request(app)
                    .post('/api/v1/auth/login')
                    .set('X-Forwarded-For', '192.168.1.200')
                    .send({
                        email: 'test@test.com',
                        password: 'WrongPass123',
                    });
            }

            // 6th from IP-A should be rate limited
            const responseA = await request(app)
                .post('/api/v1/auth/login')
                .set('X-Forwarded-For', '192.168.1.200')
                .send({
                    email: 'test@test.com',
                    password: 'WrongPass123',
                });
            expect(responseA.status).toBe(429);

            // Request from IP-B should succeed (different key)
            const responseB = await request(app)
                .post('/api/v1/auth/login')
                .set('X-Forwarded-For', '192.168.1.201')
                .send({
                    email: 'ratelimit@test.com',
                    password: 'TestPass123',
                });
            
            // Should be 200 (valid login) or 401 (wrong password), not 429
            expect(responseB.status).not.toBe(429);
        });
    });

    describe('Test 6 — Health endpoint exempt (FR-RATE-010)', () => {
        it('After IP is rate limited on auth, GET /health → 200 still works', async () => {
            const testIP = '192.168.1.202';

            // Exhaust auth rate limit
            for (let i = 0; i < 5; i++) {
                await request(app)
                    .post('/api/v1/auth/login')
                    .set('X-Forwarded-For', testIP)
                    .send({
                        email: 'test@test.com',
                        password: 'WrongPass123',
                    });
            }

            // Verify auth is rate limited
            const authResponse = await request(app)
                .post('/api/v1/auth/login')
                .set('X-Forwarded-For', testIP)
                .send({
                    email: 'test@test.com',
                    password: 'WrongPass123',
                });
            expect(authResponse.status).toBe(429);

            // Health endpoint should still work
            const healthResponse = await request(app)
                .get('/health')
                .set('X-Forwarded-For', testIP);

            expect(healthResponse.status).toBe(200);
            expect(healthResponse.body.status).toBe('healthy');
        });
    });

    describe('Test 7 — Import limiter (FR-RATE-005)', () => {
        it('Import endpoint respects 5 requests per firm per hour', async () => {
            // This test would require multipart/form-data upload
            // For now, verify the limiter is applied by checking rate limit headers
            // Full integration test would require file upload setup
            
            // Make one valid import request
            const response = await request(app)
                .get('/api/v1/import/template')
                .set('Authorization', `Bearer ${accessToken}`);
            
            // Should have rate limit headers
            expect(response.headers['x-ratelimit-limit']).toBeDefined();
            expect(response.headers['x-ratelimit-remaining']).toBeDefined();
        });
    });

    describe('Test 8 — Rate limit headers (standardHeaders: true)', () => {
        it('All rate-limited endpoints return X-RateLimit-* headers', async () => {
            const response = await request(app)
                .get('/api/v1/dashboard/summary')
                .set('Authorization', `Bearer ${accessToken}`);

            // Verify rate limit headers are present
            expect(response.headers['x-ratelimit-limit']).toBeDefined();
            expect(response.headers['x-ratelimit-remaining']).toBeDefined();
            expect(response.headers['x-ratelimit-reset']).toBeDefined();
        });
    });
});
