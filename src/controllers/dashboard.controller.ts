import { Request, Response, NextFunction } from 'express';
import { dashboardService } from '../services/dashboard.service.js';

export class DashboardController {
    public async getSummary(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const dto = await dashboardService.getSummary(
                req.firmId || null,
                req.headers['x-correlation-id'] as string,
            );

            res.status(200).json({
                success: true,
                data: dto,
            });
        } catch (error) {
            next(error);
        }
    }
}

export const dashboardController = new DashboardController();
