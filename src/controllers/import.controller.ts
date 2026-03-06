import { Request, Response, NextFunction } from 'express';
import { importService } from '../services/import.service.js';
import { confirmImportSchema } from '../validators/import.validator.js';

export class ImportController {
    public async getTemplate(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const csv = importService.getTemplate();

            res.setHeader('Content-Type', 'text/csv');
            res.setHeader('Content-Disposition', 'attachment; filename="client_import_template.csv"');
            res.status(200).send(csv);
        } catch (error) {
            next(error);
        }
    }

    public async validateImport(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            if (!req.file) {
                res.status(400).json({
                    success: false,
                    error: { code: 'VALIDATION_ERROR', message: 'No file uploaded.' }
                });
                return;
            }

            const result = await importService.validateImport(
                req.firmId!,
                req.file.buffer,
                req.headers['x-correlation-id'] as string
            );

            res.status(200).json({
                status: 'success',
                data: result
            });
        } catch (error) {
            next(error);
        }
    }

    public async confirmImport(req: Request, res: Response, next: NextFunction): Promise<void> {
        try {
            const { import_session_id } = confirmImportSchema.parse(req.body);

            const result = await importService.confirmImport(
                req.firmId!,
                import_session_id,
                req.user!.id,
                req.headers['x-correlation-id'] as string
            );

            res.status(result.status).json({
                status: 'success',
                data: result.data
            });
        } catch (error) {
            next(error);
        }
    }
}

export const importController = new ImportController();
