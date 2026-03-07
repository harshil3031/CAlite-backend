import { Prisma } from '@prisma/client';
import { withTenant } from '../lib/tenantDb.js';

export class ClientRepository {
    async create(firmId: string, data: Prisma.ClientUncheckedCreateInput) {
        return withTenant(firmId, async (tx) => {
            return tx.client.create({
                data: {
                    ...data,
                    firmId,
                },
            });
        });
    }

    async findAll(
        firmId: string,
        filters: { search?: string; entity_type?: string; is_active?: boolean },
        page: number = 1,
        limit: number = 20
    ) {
        const skip = (page - 1) * limit;

        const where: Prisma.ClientWhereInput = {
            firmId,
            isDeleted: false,
        };

        if (filters.is_active !== undefined) {
            where.isActive = filters.is_active;
        }

        if (filters.entity_type) {
            where.entityType = filters.entity_type;
        }

        if (filters.search) {
            where.OR = [
                { fullName: { contains: filters.search, mode: 'insensitive' } },
                { pan: { contains: filters.search, mode: 'insensitive' } },
                { email: { contains: filters.search, mode: 'insensitive' } },
            ];
        }

        const [clients, total] = await withTenant(firmId, async (tx) => {
            return Promise.all([
                tx.client.findMany({
                    where,
                    skip,
                    take: limit,
                    orderBy: { createdAt: 'desc' },
                }),
                tx.client.count({ where }),
            ]);
        });

        return { clients, total, page, limit };
    }

    async findById(firmId: string, clientId: string) {
        return withTenant(firmId, async (tx) => {
            return tx.client.findFirst({
                where: {
                    id: clientId,
                    firmId,
                    isDeleted: false,
                },
            });
        });
    }

    async findByPan(firmId: string, pan: string) {
        return withTenant(firmId, async (tx) => {
            return tx.client.findFirst({
                where: {
                    firmId,
                    pan,
                    isDeleted: false,
                },
            });
        });
    }

    async update(firmId: string, clientId: string, data: Partial<Prisma.ClientUpdateInput>) {
        return withTenant(firmId, async (tx) => {
            return tx.client.updateMany({
                where: {
                    id: clientId,
                    firmId,
                    isDeleted: false,
                },
                data,
            });
        });
    }

    async deactivate(firmId: string, clientId: string, deactivatedById: string) {
        return withTenant(firmId, async (tx) => {
            return tx.client.updateMany({
                where: { id: clientId, firmId, isDeleted: false },
                data: {
                    isActive: false,
                    deactivatedAt: new Date(),
                    deactivatedById,
                },
            });
        });
    }

    async reactivate(firmId: string, clientId: string) {
        return withTenant(firmId, async (tx) => {
            return tx.client.updateMany({
                where: { id: clientId, firmId, isDeleted: false },
                data: {
                    isActive: true,
                    deactivatedAt: null,
                    deactivatedById: null,
                },
            });
        });
    }
}

export const clientRepository = new ClientRepository();
