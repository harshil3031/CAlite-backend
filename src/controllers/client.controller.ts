import { Request, Response, NextFunction } from 'express';
import { clientService } from '../services/client.service.js';
import { createClientSchema, listClientsSchema, updateClientSchema } from '../validators/client.validator.js';
import { z } from 'zod';

export class ClientController {
    public async createClient(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const data = createClientSchema.parse(req.body);
            const vendor = await clientService.createClient(req.firmId!, data, req.user!.id, req.headers['x-correlation-id'] as string);

            res.status(201).json({
                status: 'success',
                message: 'Client created successfully',
                data: vendor
            });
        } catch (error) {
            next(error);
        }
    }

    public async listClients(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const filters = listClientsSchema.parse(req.query);
            const result = await clientService.listClients(req.firmId!, filters);

            res.status(200).json({
                status: 'success',
                data: result
            });
        } catch (error) {
            next(error);
        }
    }

    public async getClientById(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const { id } = req.params;
            const client = await clientService.getClientById(req.firmId!, id);

            res.status(200).json({
                status: 'success',
                data: client
            });
        } catch (error) {
            next(error);
        }
    }

    public async updateClient(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const { id } = req.params;
            const data = updateClientSchema.parse(req.body);
            const client = await clientService.updateClient(req.firmId!, id, data, req.user!.id);

            res.status(200).json({
                status: 'success',
                message: 'Client updated successfully',
                data: client
            });
        } catch (error) {
            next(error);
        }
    }

    public async deactivateClient(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const { id } = req.params;
            const client = await clientService.deactivateClient(req.firmId!, id, req.user!.id);

            res.status(200).json({
                status: 'success',
                message: 'Client deactivated successfully',
                data: client
            });
        } catch (error) {
            next(error);
        }
    }

    public async reactivateClient(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const { id } = req.params;
            const client = await clientService.reactivateClient(req.firmId!, id);

            res.status(200).json({
                status: 'success',
                message: 'Client reactivated successfully',
                data: client
            });
        } catch (error) {
            next(error);
        }
    }
}

export const clientController = new ClientController();
