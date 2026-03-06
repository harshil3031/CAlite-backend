import Papa from 'papaparse';
import { AppError } from './appError.js';

export const parseCsv = (fileBuffer: Buffer): any[] => {
    const csvString = fileBuffer.toString('utf-8');

    const result = Papa.parse(csvString, {
        header: true,
        skipEmptyLines: true,
        transformHeader: (header) => header.trim().toLowerCase(),
    });

    if (result.errors && result.errors.length > 0) {
        throw new AppError('VALIDATION_ERROR', `CSV Parsing Error: ${result.errors[0].message}`, 400);
    }

    const data = result.data as any[];

    if (data.length === 0) {
        throw new AppError('VALIDATION_ERROR', 'CSV file is empty.', 400);
    }

    const requiredHeaders = ['client_name', 'pan', 'entity_type', 'mobile'];
    const actualHeaders = result.meta.fields || [];

    const missingHeaders = requiredHeaders.filter(h => !actualHeaders.includes(h));

    if (missingHeaders.length > 0) {
        throw new AppError('VALIDATION_ERROR', `Missing required columns: [${missingHeaders.join(', ')}]`, 400);
    }

    // Trim all values
    for (const row of data) {
        for (const key in row) {
            if (typeof row[key] === 'string') {
                row[key] = row[key].trim();
            }
        }
    }

    return data;
};
