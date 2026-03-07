import { firmRepository } from '../repositories/firm.repository.js';
import { AppError } from '../utils/appError.js';
import { logger } from '../utils/logger.js';

export class FirmService {
    async getFirm(firmId: string) {
        const firm = await firmRepository.getFirmById(firmId);
        if (!firm) {
            throw new AppError('NOT_FOUND', 'Firm not found', 404);
        }
        return firm;
    }

    async updateFirm(firmId: string, payload: any, correlationId?: string) {
        const { contact_email, phone } = payload;

        const dataToUpdate: any = {};
        if (contact_email !== undefined) dataToUpdate.contactEmail = contact_email;
        if (phone !== undefined) dataToUpdate.phone = phone;

        // name, subscriptionTier, invoicePrefix are explicitly NOT updatable here
        const updatedFirm = await firmRepository.updateFirmById(firmId, dataToUpdate);

        logger.info('Firm updated', { firmId, correlationId });

        return updatedFirm;
    }

    async getAllFirms() {
        return await firmRepository.getAllFirms();
    }
}

export const firmService = new FirmService();
