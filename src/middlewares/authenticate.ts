import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { AppError } from '../utils/appError.js';
import { env } from '../config/env.js';
import * as authRepo from '../repositories/auth.repository.js';
import { logger } from '../utils/logger.js';

export const authenticate = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return next(new AppError('UNAUTHORIZED', 'Authentication token is required.', 401));
        }

        const token = authHeader.split(' ')[1];
        let decoded: any;

        try {
            decoded = jwt.verify(token, env.JWT_SECRET);
        } catch (error: any) {
            logger.warn('JWT Verification Failed', {
                correlationId: req.correlationId,
                reason: error.message,
            });

            if (error.name === 'TokenExpiredError') {
                return next(new AppError('TOKEN_EXPIRED', 'Your session has expired. Please log in again.', 401));
            }
            return next(new AppError('INVALID_TOKEN', 'Invalid authentication. Please log in again.', 401));
        }

        const { sub, firmId, tokenVersion } = decoded;

        // Fetch user making only 1 call exactly resolving requested fields
        const user = await authRepo.findUserById(sub);

        if (!user || user.isDeleted) {
            return next(new AppError('UNAUTHORIZED', 'Invalid authentication. Please log in again.', 401));
        }

        if (!user.isActive) {
            return next(new AppError('UNAUTHORIZED', 'Your account has been deactivated.', 401));
        }

        if (user.tokenVersion.toString() !== tokenVersion) {
            return next(new AppError('INVALID_TOKEN', 'Session invalidated. Please log in again.', 401));
        }

        if (user.role === 'super_admin') {
            req.user = {
                id: user.id,
                email: user.email,
                full_name: user.fullName,
                role: user.role,
                firm_id: null,
                token_version: Number(user.tokenVersion),
            };
            req.firmId = null as any; // Using `as any` because TS types might expect string, but we handle it
            return next();
        }

        if (!user.firmId || user.firmId !== firmId) {
            return next(new AppError('UNAUTHORIZED', 'Invalid authentication. Please log in again.', 401));
        }

        // Fetch firm making exact 1 call
        const firm = await authRepo.findFirmById(user.firmId);

        if (!firm) {
            return next(new AppError('UNAUTHORIZED', 'Invalid authentication. Please log in again.', 401));
        }

        if (firm.status === 'suspended') {
            return next(new AppError('FORBIDDEN', 'Your account is suspended. Please update your payment.', 403));
        }

        if (firm.subscriptionTier === 'trial' && firm.trialEndsAt && firm.trialEndsAt.getTime() < Date.now()) {
            return next(new AppError('FORBIDDEN', 'Your trial has expired. Please upgrade to continue.', 403));
        }

        // Inject request with exactly parsed isolated db entries, ignoring payloads
        req.user = {
            id: user.id,
            email: user.email,
            full_name: user.fullName,
            role: user.role,
            firm_id: user.firmId,
            token_version: Number(user.tokenVersion),
        };
        req.firmId = firm.id;

        next();
    } catch (error) {
        next(error);
    }
};
