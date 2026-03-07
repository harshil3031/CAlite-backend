import { apiDb } from './prisma.client.js';

export class FirmRepository {
    async getFirmById(firmId: string) {
        return await apiDb.firm.findUnique({
            where: { id: firmId },
            select: {
                id: true,
                name: true,
                contactEmail: true,
                phone: true,
                subscriptionTier: true,
                status: true,
                trialEndsAt: true,
                invoicePrefix: true,
                createdAt: true,
            },
        });
    }

    async updateFirmById(firmId: string, data: { contactEmail?: string; phone?: string }) {
        return await apiDb.firm.update({
            where: { id: firmId },
            data,
            select: {
                id: true,
                name: true,
                contactEmail: true,
                phone: true,
                subscriptionTier: true,
                status: true,
                trialEndsAt: true,
                invoicePrefix: true,
                createdAt: true,
            },
        });
    }

    async getAllFirms() {
        return await apiDb.firm.findMany({
            select: {
                id: true,
                name: true,
                contactEmail: true,
                phone: true,
                subscriptionTier: true,
                status: true,
                trialEndsAt: true,
                createdAt: true,
            },
            orderBy: {
                createdAt: 'desc',
            },
        });
    }
}

export const firmRepository = new FirmRepository();
