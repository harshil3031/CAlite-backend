import { apiDb } from './prisma.client.js';
import { Prisma } from '@prisma/client';

export class ImportRepository {
    async findExistingPANs(firmId: string, pans: string[]): Promise<Set<string>> {
        const existingClients = await apiDb.client.findMany({
            where: {
                firmId,
                pan: { in: pans },
                isDeleted: false,
            },
            select: { pan: true },
        });

        return new Set(existingClients.map(c => c.pan));
    }

    async bulkCreateClients(firmId: string, rows: any[], batchId: string, userId: string) {
        const createData = rows.map((row) => ({
            firmId,
            pan: row.pan,
            entityType: row.entity_type,
            gstin: row.gstin || null,
            fullName: row.client_name,
            mobile: row.mobile || null,
            email: row.email || null,
            address: row.address || null,
            createdById: userId,
            importBatchId: batchId,
        }));

        const result = await apiDb.$transaction(async (tx) => {
            return await tx.client.createMany({
                data: createData,
                skipDuplicates: true, // Just in case concurrency happens
            });
        });

        return result;
    }
}

export const importRepository = new ImportRepository();
