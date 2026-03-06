import test from 'node:test';
import assert from 'node:assert';
import request from 'supertest';
import { apiDb } from '../src/repositories/prisma.client.js';
import app from '../src/app.js';
import FormData from 'form-data';

// We'll bring in the bullmq queue to check waiting jobs
import { importQueue, initImportWorker, closeImportWorker } from '../src/jobs/csvImport.job.js';

test('CSV Import Bull Queue Test Suite', async (t) => {
    await apiDb.client.deleteMany();
    await apiDb.user.deleteMany();
    await apiDb.firm.deleteMany();

    const testPassword = 'StrongPassword123!';
    let adminToken: string;
    let firmId: string;
    let sessionId: string;

    await t.test('Setup: Start Worker', async () => {
        initImportWorker();
    });

    await t.test('Setup: Create firm and admin', async () => {
        const res = await request(app).post('/api/v1/auth/register').send({
            firm_name: 'Queue Firm',
            full_name: 'Queue Admin',
            email: 'queue@firm.com',
            password: testPassword,
        });
        adminToken = res.body.data.accessToken;
        firmId = res.body.data.user.firmId;
    });

    await t.test('Upload 150 valid rows → Validate → Confirm → BullMQ job', async () => {
        // 1. Generate 150 rows CSV string
        let csvContent = 'client_name,pan,entity_type,mobile,email,gstin,address\n';
        for (let i = 1; i <= 150; i++) {
            const num = i.toString().padStart(4, '0');
            csvContent += `Valid ${i},BCCCC${num}A,Pvt Ltd,9876543210,,,Address ${i}\n`;
        }

        // 2. Validate
        const validateRes = await request(app)
            .post('/api/v1/import/validate')
            .set('Authorization', `Bearer ${adminToken}`)
            .attach('file', Buffer.from(csvContent), { filename: '150_rows.csv', contentType: 'text/csv' });

        assert.strictEqual(validateRes.status, 200);
        assert.strictEqual(validateRes.body.data.valid_rows, 150);

        sessionId = validateRes.body.data.session_id;

        // 3. Wait for any active jobs to clear (from other tests if sharing redis)
        await importQueue.drain();

        // 4. Confirm -> should return 202
        const confirmRes = await request(app)
            .post('/api/v1/import/confirm')
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ import_session_id: sessionId });

        assert.ok([201, 202].includes(confirmRes.status), 'Should be 202 (or 201 if processed too fast)');

        // Let BullMQ worker process it for a few seconds
        await new Promise(resolve => setTimeout(resolve, 5000));

        // 5. Verify 150 clients created in DB
        const clients = await apiDb.client.findMany({ where: { firmId } });
        assert.strictEqual(clients.length, 150, 'All 150 expected clients should be inserted');

        // 6. Verify all have import_batch_id set
        for (const client of clients) {
            assert.ok(client.importBatchId, `import_batch_id not set for client ${client.id}`);
            // TypeScript complains if we don't 'as any' but we just asserted ok
            assert.strictEqual(typeof (client as any).importBatchId, 'string');
        }
    });

    await t.test('Teardown: Drain queue and stop worker', async () => {
        await importQueue.drain();
        await closeImportWorker();
    });
});
