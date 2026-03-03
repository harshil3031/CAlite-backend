export class AppError extends Error {
    public statusCode: number;
    public code: string;
    public detail?: string;
    public field?: string;

    constructor(code: string, message: string, statusCode: number, field?: string, detail?: string) {
        super(message);
        this.statusCode = statusCode;
        this.code = code;
        this.field = field;
        this.detail = detail;

        Error.captureStackTrace(this, this.constructor);
    }
}
