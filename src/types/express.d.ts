declare global {
    namespace Express {
        export interface Request {
            correlationId: string;
            firmId?: string;
            user?: {
                id: string;
                email: string;
                full_name: string;
                role: string;
                firm_id: string;
                token_version: number;
            };
        }
    }
}

export { };
