import { Request, Response, NextFunction } from 'express';
import { AppError } from '../utils/appError.js';
import { logger } from '../utils/logger.js';
import * as authService from '../services/auth.service.js';
import { registerSchema, loginSchema, forgotPasswordSchema, resetPasswordSchema, acceptInviteSchema } from '../validators/auth.validator.js';

const setRefreshCookie = (res: Response, token: string, expires: Date) => {
    res.cookie('refreshToken', token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        expires: expires,
    });
};

const clearRefreshCookie = (res: Response) => {
    res.clearCookie('refreshToken', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
    });
};

export const register = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const parsed = registerSchema.safeParse({ body: req.body });
        if (!parsed.success) {
            const issue = parsed.error.issues[0];
            throw new AppError('VALIDATION_ERROR', issue.message, 400, (issue.path[1] || '').toString());
        }

        const result = await authService.registerService(parsed.data.body);

        setRefreshCookie(res, result.refreshTokenRaw, result.refreshTokenExpires);

        res.status(201).json({
            success: true,
            data: {
                accessToken: result.accessToken,
                user: result.user,
            },
        });
    } catch (err) {
        next(err);
    }
};

export const login = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const parsed = loginSchema.safeParse({ body: req.body });
        if (!parsed.success) {
            const issue = parsed.error.issues[0];
            throw new AppError('VALIDATION_ERROR', issue.message, 400, (issue.path[1] || '').toString());
        }

        const result = await authService.loginService(parsed.data.body);

        setRefreshCookie(res, result.refreshTokenRaw, result.refreshTokenExpires);

        res.status(200).json({
            success: true,
            data: {
                accessToken: result.accessToken,
                user: result.user,
            },
        });
    } catch (err) {
        next(err);
    }
};

export const refresh = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const rawRefreshToken = req.cookies?.refreshToken;

        if (!rawRefreshToken) {
            throw new AppError('UNAUTHORIZED', 'No refresh token provided.', 401);
        }

        const result = await authService.refreshService(rawRefreshToken);

        setRefreshCookie(res, result.refreshTokenRaw, result.refreshTokenExpires);

        res.status(200).json({
            success: true,
            data: {
                accessToken: result.accessToken,
            },
        });
    } catch (err) {
        next(err);
    }
};

export const logout = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const userId = req.user?.id;
        if (!userId) {
            throw new AppError('UNAUTHORIZED', 'Authentication required.', 401);
        }

        const rawRefreshToken = req.cookies?.refreshToken;

        await authService.logoutService(userId, rawRefreshToken);

        clearRefreshCookie(res);

        logger.info('User Logged Out', {
            userId,
            firmId: req.firmId,
            correlationId: req.correlationId,
            action: 'LOGOUT',
        });

        res.status(200).json({
            success: true,
            message: 'Logged out successfully.',
        });
    } catch (err) {
        next(err);
    }
};

export const logoutAll = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const userId = req.user?.id;
        if (!userId) {
            throw new AppError('UNAUTHORIZED', 'Authentication required.', 401);
        }

        await authService.logoutAllService(userId);

        clearRefreshCookie(res);

        logger.info('User Logged Out From All Devices', {
            userId,
            firmId: req.firmId,
            correlationId: req.correlationId,
            action: 'LOGOUT_ALL',
        });

        res.status(200).json({
            success: true,
            message: 'Logged out from all devices successfully.',
        });
    } catch (err) {
        next(err);
    }
};

export const forgotPassword = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const parsed = forgotPasswordSchema.safeParse({ body: req.body });
        if (!parsed.success) {
            const issue = parsed.error.issues[0];
            throw new AppError('VALIDATION_ERROR', issue.message, 400, (issue.path[1] || '').toString());
        }

        await authService.forgotPasswordService(parsed.data.body.email);

        res.status(200).json({
            success: true,
            message: 'If this email exists, a reset link has been sent.',
        });
    } catch (err) {
        next(err);
    }
};

export const resetPassword = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const parsed = resetPasswordSchema.safeParse({ body: req.body });
        if (!parsed.success) {
            const issue = parsed.error.issues[0];
            throw new AppError('VALIDATION_ERROR', issue.message, 400, (issue.path[1] || '').toString());
        }

        await authService.resetPasswordService(parsed.data.body);

        res.status(200).json({
            success: true,
            message: 'Password reset successfully. Please log in.',
        });
    } catch (err) {
        next(err);
    }
};

export const acceptInvite = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const parsed = acceptInviteSchema.safeParse({ body: req.body });
        if (!parsed.success) {
            const issue = parsed.error.issues[0];
            throw new AppError('VALIDATION_ERROR', issue.message, 400, (issue.path[1] || '').toString());
        }

        const result = await authService.acceptInviteService(parsed.data.body);

        res.status(200).json({
            success: true,
            message: result.message,
        });
    } catch (err) {
        next(err);
    }
};
