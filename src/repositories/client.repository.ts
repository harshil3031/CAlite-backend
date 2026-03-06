import { apiDb } from './prisma.client.js';
import { Prisma } from '@prisma/client';

export class ClientRepository {
    async create(firmId: string, data: Prisma.ClientUncheckedCreateInput) {
        return apiDb.client.create({
            data: {
                ...data,
                firmId,
            },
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

        const [clients, total] = await apiDb.$transaction([
            apiDb.client.findMany({
                where,
                skip,
                take: limit,
                orderBy: { createdAt: 'desc' },
            }),
            apiDb.client.count({ where }),
        ]);

        return { clients, total, page, limit };
    }

    async findById(firmId: string, clientId: string) {
        return apiDb.client.findFirst({
            where: {
                id: clientId,
                firmId,
                isDeleted: false,
            },
        });
    }

    async findByPan(firmId: string, pan: string) {
        return apiDb.client.findFirst({
            where: {
                firmId,
                pan,
                isDeleted: false,
            },
        });
    }

    async update(firmId: string, clientId: string, data: Partial<Prisma.ClientUpdateInput>) {
        return apiDb.client.update({
            where: {
                id: clientId,
            },
            data,
        });
    }

    async deactivate(firmId: string, clientId: string, deactivatedById: string) {
        return apiDb.client.update({
            where: { id: clientId },
            data: {
                isActive: false,
                deactivatedAt: new Date(),
                deactivatedBy: { connect: { id: deactivatedById } },
            },
        });
    }

    async reactivate(firmId: string, clientId: string) {
        return apiDb.client.update({
            where: { id: clientId },
            data: {
                isActive: true,
                deactivatedAt: null,
                deactivatedBy: { disconnect: true },
            },
        });
    }
}

export const clientRepository = new ClientRepository();
