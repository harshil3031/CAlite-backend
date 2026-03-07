import { Client } from '@prisma/client';
import { clientRepository } from '../repositories/client.repository.js';
import { AppError } from '../utils/appError.js';
import { logger } from '../utils/logger.js';
import { withTenant } from '../lib/tenantDb.js';

export interface ClientDTO {
    id: string;
    firm_id: string;
    pan: string;
    entity_type: string;
    gstin: string | null;
    full_name: string;
    mobile: string | null;
    email: string | null;
    address: string | null;
    is_active: boolean;
    created_by: string;
    created_at: Date;
    updated_at: Date;
}

const toClientDTO = (client: Client): ClientDTO => {
    return {
        id: client.id,
        firm_id: client.firmId,
        pan: client.pan,
        entity_type: client.entityType,
        gstin: client.gstin,
        full_name: client.fullName,
        mobile: client.mobile,
        email: client.email,
        address: client.address,
        is_active: client.isActive,
        created_by: client.createdById,
        created_at: client.createdAt,
        updated_at: client.updatedAt,
    };
};

export class ClientService {
    async createClient(firmId: string, data: any, userId: string, correlationId?: string): Promise<ClientDTO> {
        return await withTenant(firmId, async (tx) => {
            const panUpperCase = data.pan.toUpperCase();

            // Check for duplicate PAN within firm
            const existingClient = await tx.client.findFirst({
                where: { firmId, pan: panUpperCase, isDeleted: false },
            });

            if (existingClient) {
                throw new AppError('DUPLICATE_ENTRY', 'A client with this PAN already exists in your firm.', 409, 'pan');
            }

            let gstinUpperCase = data.gstin ? data.gstin.toUpperCase() : null;

            if (gstinUpperCase) {
                const panFromGstin = gstinUpperCase.substring(2, 12);
                if (panFromGstin !== panUpperCase) {
                    throw new AppError('VALIDATION_ERROR', 'GSTIN must match PAN (chars 3-12 must be the PAN)', 400, 'gstin');
                }
            }

            const clientData = {
                pan: panUpperCase,
                entityType: data.entity_type,
                gstin: gstinUpperCase,
                fullName: data.full_name,
                mobile: data.mobile || null,
                email: data.email || null,
                address: data.address || null,
                createdById: userId,
            };

            const newClient = await tx.client.create({
                data: {
                    ...clientData,
                    firmId,
                },
            });

            // M03 Integration: Generate compliance records in SAME transaction (AD-06)
            // If this fails, client creation also rolls back
            try {
                const { generateRecordsForClient } = await import('./compliance.service.js');
                await generateRecordsForClient(
                    firmId,
                    newClient.id,
                    newClient.entityType,
                    userId,
                    tx,
                );
            } catch (complianceErr) {
                // Log but don't swallow — let the transaction handle it
                logger.warn('Compliance record generation failed during client creation', {
                    firmId,
                    clientId: newClient.id,
                    error: (complianceErr as Error).message,
                    correlationId,
                });
                // Re-throw to roll back the entire transaction
                throw complianceErr;
            }

            logger.info('Client created successfully', {
                firmId,
                clientId: newClient.id,
                correlationId,
            });

            return toClientDTO(newClient);
        });
    }

    async listClients(firmId: string, filters: any): Promise<{ clients: ClientDTO[], total: number, page: number, limit: number }> {
        const page = filters.page ? parseInt(filters.page, 10) : 1;
        const limit = filters.limit ? parseInt(filters.limit, 10) : 20;

        const result = await withTenant(firmId, async () => {
            return clientRepository.findAll(firmId, filters, page, limit);
        });

        return {
            clients: result.clients.map(toClientDTO),
            total: result.total,
            page: result.page,
            limit: result.limit,
        };
    }

    async getClientById(firmId: string, clientId: string): Promise<ClientDTO> {
        const client = await withTenant(firmId, async () => {
            return clientRepository.findById(firmId, clientId);
        });

        if (!client) {
            throw new AppError('NOT_FOUND', 'Client not found.', 404);
        }

        return toClientDTO(client);
    }

    async updateClient(firmId: string, clientId: string, data: any, userId: string): Promise<ClientDTO> {
        return await withTenant(firmId, async (tx) => {
            const client = await tx.client.findFirst({
                where: { id: clientId, firmId, isDeleted: false },
            });

            if (!client) {
                throw new AppError('NOT_FOUND', 'Client not found.', 404);
            }

            if (data.pan || data.entity_type || data.gstin) {
                throw new AppError('VALIDATION_ERROR', 'PAN, entity_type, and gstin are immutable.', 400);
            }

            const updateData: any = {
                updatedById: userId,
            };

            if (data.full_name !== undefined) updateData.fullName = data.full_name;
            if (data.mobile !== undefined) updateData.mobile = data.mobile || null;
            if (data.email !== undefined) updateData.email = data.email || null;
            if (data.address !== undefined) updateData.address = data.address || null;

            const updatedClient = await tx.client.update({
                where: { id: clientId },
                data: updateData,
            });

            return toClientDTO(updatedClient);
        });
    }

    async deactivateClient(firmId: string, clientId: string, userId: string): Promise<ClientDTO> {
        return await withTenant(firmId, async (tx) => {
            const client = await tx.client.findFirst({
                where: { id: clientId, firmId, isDeleted: false },
            });

            if (!client) {
                throw new AppError('NOT_FOUND', 'Client not found.', 404);
            }

            if (!client.isActive) {
                throw new AppError('CONFLICT', 'Client is already deactivated.', 409);
            }

            const deactivatedClient = await tx.client.update({
                where: { id: clientId },
                data: {
                    isActive: false,
                    deactivatedAt: new Date(),
                    deactivatedBy: { connect: { id: userId } },
                },
            });

            return toClientDTO(deactivatedClient);
        });
    }

    async reactivateClient(firmId: string, clientId: string): Promise<ClientDTO> {
        return await withTenant(firmId, async (tx) => {
            const client = await tx.client.findFirst({
                where: { id: clientId, firmId, isDeleted: false },
            });

            if (!client) {
                throw new AppError('NOT_FOUND', 'Client not found.', 404);
            }

            if (client.isActive) {
                throw new AppError('CONFLICT', 'Client is already active.', 409);
            }

            const reactivatedClient = await tx.client.update({
                where: { id: clientId },
                data: {
                    isActive: true,
                    deactivatedAt: null,
                    deactivatedBy: { disconnect: true },
                },
            });

            return toClientDTO(reactivatedClient);
        });
    }
}

export const clientService = new ClientService();
