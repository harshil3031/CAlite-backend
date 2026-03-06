import test from 'node:test';
import assert from 'node:assert';
import request from 'supertest';
import { apiDb } from '../src/repositories/prisma.client.js';
import app from '../src/app.js';

const ALL_ENTITY_TYPES = [
    'Individual', 'Proprietorship', 'Partnership',
    'LLP', 'Pvt Ltd', 'Public Ltd', 'Trust', 'HUF',
] as const;

test('Dashboard Summary API E2E Test Suite', async (t) => {
    // Fresh state
    await apiDb.client.deleteMany();
    await apiDb.refreshToken.deleteMany();
    await apiDb.user.deleteMany();
    await apiDb.firm.deleteMany();

    let adminToken: string;
    let staffToken: string;
    let otherFirmToken: string;
    let adminFirmId: string;

    const testPassword = 'StrongPassword123!';

    // ── Setup ────────────────────────────────────────────
    await t.test('Setup: register firms and users', async () => {
        // Firm A — Admin
        const adminRes = await request(app).post('/api/v1/auth/register').send({
            firm_name: 'Dashboard Firm A',
            full_name: 'Dash Admin A',
            email: 'dashadmin@firma.com',
            password: testPassword,
        });
        assert.strictEqual(adminRes.status, 201);
        adminToken = adminRes.body.data.accessToken;

        const userA = await apiDb.user.findFirst({ where: { email: 'dashadmin@firma.com' } });
        adminFirmId = userA!.firmId!;

        // Staff in Firm A
        await apiDb.user.create({
            data: {
                firmId: adminFirmId,
                email: 'dashstaff@firma.com',
                fullName: 'Dash Staff A',
                role: 'staff',
                isActive: true,
                passwordHash: userA!.passwordHash,
                tokenVersion: 0,
            },
        });
        const staffRes = await request(app).post('/api/v1/auth/login').send({
            email: 'dashstaff@firma.com',
            password: testPassword,
        });
        assert.strictEqual(staffRes.status, 200);
        staffToken = staffRes.body.data.accessToken;

        // Firm B — Admin (cross-tenant isolation test)
        const firmBRes = await request(app).post('/api/v1/auth/register').send({
            firm_name: 'Dashboard Firm B',
            full_name: 'Dash Admin B',
            email: 'dashadmin@firmb.com',
            password: testPassword,
        });
        assert.strictEqual(firmBRes.status, 201);
        otherFirmToken = firmBRes.body.data.accessToken;
    });

    // ── Seed Clients ─────────────────────────────────────
    // Create a multi-type client set for Firm A:
    //   5 Individual (3 active, 2 inactive)
    //   3 Pvt Ltd (all active)
    //   2 LLP (all active)
    // Total: 10 | Active: 8 | Inactive: 2
    await t.test('Seed clients for Firm A', async () => {
        const adminUser = (await apiDb.user.findFirst({ where: { firmId: adminFirmId, role: 'admin' } }))!;
        const createdById = adminUser.id;

        const clients = [
            // 3 active Individuals
            { pan: 'AAAAA1111A', entityType: 'Individual', isActive: true },
            { pan: 'AAAAA2222A', entityType: 'Individual', isActive: true },
            { pan: 'AAAAA3333A', entityType: 'Individual', isActive: true },
            // 2 inactive Individuals
            { pan: 'AAAAA4444A', entityType: 'Individual', isActive: false },
            { pan: 'AAAAA5555A', entityType: 'Individual', isActive: false },
            // 3 active Pvt Ltd
            { pan: 'BBBBB1111B', entityType: 'Pvt Ltd', isActive: true },
            { pan: 'BBBBB2222B', entityType: 'Pvt Ltd', isActive: true },
            { pan: 'BBBBB3333B', entityType: 'Pvt Ltd', isActive: true },
            // 2 active LLP
            { pan: 'CCCCC1111C', entityType: 'LLP', isActive: true },
            { pan: 'CCCCC2222C', entityType: 'LLP', isActive: true },
        ];

        for (const c of clients) {
            await apiDb.client.create({
                data: {
                    firmId: adminFirmId,
                    pan: c.pan,
                    entityType: c.entityType,
                    fullName: `Test Client ${c.pan}`,
                    mobile: '9876543210',
                    isActive: c.isActive,
                    deactivatedAt: c.isActive ? null : new Date(),
                    createdById,
                },
            });
        }
    });

    // ── Happy path — admin ────────────────────────────────
    await t.test('GET /summary → admin → 200, correct total', async () => {
        const res = await request(app)
            .get('/api/v1/dashboard/summary')
            .set('Authorization', `Bearer ${adminToken}`);

        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.body.success, true);

        const d = res.body.data;
        assert.strictEqual(d.clients.total, 10);
    });

    // ── active + inactive = total ─────────────────────────
    await t.test('clients.active + clients.inactive = clients.total', async () => {
        const res = await request(app)
            .get('/api/v1/dashboard/summary')
            .set('Authorization', `Bearer ${adminToken}`);

        const { active, inactive, total } = res.body.data.clients;
        assert.strictEqual(active + inactive, total);
        assert.strictEqual(active, 8);
        assert.strictEqual(inactive, 2);
    });

    // ── All 8 entity types present ────────────────────────
    await t.test('by_entity_type contains all 8 types (even if 0)', async () => {
        const res = await request(app)
            .get('/api/v1/dashboard/summary')
            .set('Authorization', `Bearer ${adminToken}`);

        const byType = res.body.data.clients.by_entity_type;

        for (const type of ALL_ENTITY_TYPES) {
            assert.ok(Object.prototype.hasOwnProperty.call(byType, type),
                `Missing entity type in response: ${type}`);
            assert.strictEqual(typeof byType[type], 'number',
                `${type} count should be a number`);
        }
    });

    // ── Entity type counts match DB ───────────────────────
    await t.test('by_entity_type counts match actual DB records', async () => {
        const res = await request(app)
            .get('/api/v1/dashboard/summary')
            .set('Authorization', `Bearer ${adminToken}`);

        const byType = res.body.data.clients.by_entity_type;

        assert.strictEqual(byType['Individual'], 5);
        assert.strictEqual(byType['Pvt Ltd'], 3);
        assert.strictEqual(byType['LLP'], 2);
        // Unseeded types must be 0
        assert.strictEqual(byType['Proprietorship'], 0);
        assert.strictEqual(byType['Partnership'], 0);
        assert.strictEqual(byType['Public Ltd'], 0);
        assert.strictEqual(byType['Trust'], 0);
        assert.strictEqual(byType['HUF'], 0);
    });

    // ── Null placeholder checks ───────────────────────────
    await t.test('compliance fields are all null (Layer 3 placeholder)', async () => {
        const res = await request(app)
            .get('/api/v1/dashboard/summary')
            .set('Authorization', `Bearer ${adminToken}`);

        const c = res.body.data.compliance;
        assert.strictEqual(c.due_this_week, null);
        assert.strictEqual(c.overdue, null);
        assert.strictEqual(c.filed_this_month, null);
        assert.strictEqual(c.risk_summary.critical, null);
        assert.strictEqual(c.risk_summary.red, null);
        assert.strictEqual(c.risk_summary.yellow, null);
        assert.strictEqual(c.risk_summary.green, null);
    });

    await t.test('tasks fields are all null (Layer 5 placeholder)', async () => {
        const res = await request(app)
            .get('/api/v1/dashboard/summary')
            .set('Authorization', `Bearer ${adminToken}`);

        const tasks = res.body.data.tasks;
        assert.strictEqual(tasks.pending, null);
        assert.strictEqual(tasks.overdue, null);
        assert.strictEqual(tasks.due_today, null);
    });

    await t.test('recent_activity is null (Layer 4 placeholder)', async () => {
        const res = await request(app)
            .get('/api/v1/dashboard/summary')
            .set('Authorization', `Bearer ${adminToken}`);

        assert.strictEqual(res.body.data.recent_activity, null);
    });

    // ── Meta fields present ───────────────────────────────
    await t.test('response has firm_id and generated_at', async () => {
        const res = await request(app)
            .get('/api/v1/dashboard/summary')
            .set('Authorization', `Bearer ${adminToken}`);

        const d = res.body.data;
        assert.strictEqual(d.firm_id, adminFirmId);
        assert.ok(d.generated_at, 'generated_at should be present');
        assert.ok(!isNaN(Date.parse(d.generated_at)), 'generated_at should be a valid ISO date');
    });

    // ── Firm isolation ────────────────────────────────────
    await t.test('firm isolation: Firm B sees 0 clients (not Firm A counts)', async () => {
        const res = await request(app)
            .get('/api/v1/dashboard/summary')
            .set('Authorization', `Bearer ${otherFirmToken}`);

        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.body.data.clients.total, 0);
        assert.strictEqual(res.body.data.clients.active, 0);
        assert.strictEqual(res.body.data.clients.inactive, 0);
    });

    // ── Staff can view ────────────────────────────────────
    await t.test('Staff role → 200 (staff can see dashboard)', async () => {
        const res = await request(app)
            .get('/api/v1/dashboard/summary')
            .set('Authorization', `Bearer ${staffToken}`);

        assert.strictEqual(res.status, 200);
        assert.strictEqual(res.body.data.clients.total, 10);
    });

    // ── Unauthenticated ───────────────────────────────────
    await t.test('Unauthenticated → 401', async () => {
        const res = await request(app)
            .get('/api/v1/dashboard/summary');

        assert.strictEqual(res.status, 401);
    });

    // ── Empty firm (no clients yet) ───────────────────────
    await t.test('Empty firm → 200 with all counts = 0, not 404', async () => {
        // Register a brand-new firm with no clients
        const emptyRes = await request(app).post('/api/v1/auth/register').send({
            firm_name: 'Empty Dashboard Firm',
            full_name: 'Empty Admin',
            email: 'dashadmin@emptyfirm.com',
            password: testPassword,
        });
        assert.strictEqual(emptyRes.status, 201);
        const emptyToken = emptyRes.body.data.accessToken;

        const res = await request(app)
            .get('/api/v1/dashboard/summary')
            .set('Authorization', `Bearer ${emptyToken}`);

        assert.strictEqual(res.status, 200);

        const d = res.body.data;
        assert.strictEqual(d.clients.total, 0);
        assert.strictEqual(d.clients.active, 0);
        assert.strictEqual(d.clients.inactive, 0);

        for (const type of ALL_ENTITY_TYPES) {
            assert.strictEqual(d.clients.by_entity_type[type], 0,
                `${type} should be 0 for empty firm`);
        }
    });
});
