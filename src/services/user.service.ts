import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { userRepository } from '../repositories/user.repository.js';
import { emailService } from '../utils/emailService.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/appError.js';
import { generateAccessToken, generateRefreshToken } from '../utils/token.utils.js';
import { storeRefreshToken } from '../repositories/auth.repository.js';
import { logger } from '../utils/logger.js';

export class UserService {
    async inviteUser(firmId: string, payload: any, correlationId?: string) {
        const { email, full_name, role } = payload;

        if (role === 'admin') {
            throw new AppError('FORBIDDEN', 'Cannot invite another admin.', 403);
        }

        const existingUser = await userRepository.findUserByEmail(email);
        if (existingUser) {
            throw new AppError('DUPLICATE_ENTRY', 'Email is already registered.', 409, 'email');
        }

        // Placeholder password hash using bcrypt of uuid
        const placeholderPassword = uuidv4();
        const placeholderHash = await bcrypt.hash(placeholderPassword, 12);

        const user = await userRepository.createInvitedUser(firmId, email, full_name, role, placeholderHash);

        const rawToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

        const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours
        await userRepository.createInviteToken(user.id, tokenHash, expiresAt);

        const inviteLink = `${env.FRONTEND_URL}/accept-invite?token=${rawToken}`;
        await emailService.sendInviteEmail(user.email, user.fullName, inviteLink);

        logger.info('User invited successfully', { firmId, email, role, correlationId });

        return {
            message: 'Invitation sent.',
            user: {
                id: user.id,
                email: user.email,
                fullName: user.fullName,
                role: user.role,
                isActive: user.isActive,
                firmId: user.firmId,
            }
        };
    }

    async acceptInvite(payload: any, correlationId?: string) {
        const { token, password } = payload;

        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
        const inviteTokenRecord = await userRepository.findInviteToken(tokenHash);

        if (!inviteTokenRecord || inviteTokenRecord.used || inviteTokenRecord.expiresAt.getTime() < Date.now()) {
            throw new AppError('BAD_REQUEST', 'Invalid or expired invitation link.', 400);
        }

        const newPasswordHash = await bcrypt.hash(password, 12);

        const user = await userRepository.acceptInvite(inviteTokenRecord.userId, inviteTokenRecord.id, newPasswordHash);

        const tokenPayload = {
            sub: user.id,
            firmId: user.firmId!,
            role: user.role,
            tokenVersion: user.tokenVersion.toString(),
        };

        const accessToken = generateAccessToken(tokenPayload);
        const refreshTokenData = generateRefreshToken();

        await storeRefreshToken(user.id, refreshTokenData.tokenHash, refreshTokenData.expiresAt);

        logger.info('User accepted invite', { userId: user.id, correlationId });

        return {
            accessToken,
            refreshTokenRaw: refreshTokenData.rawValue,
            refreshTokenExpires: refreshTokenData.expiresAt,
            user: {
                id: user.id,
                email: user.email,
                fullName: user.fullName,
                role: user.role,
                isActive: user.isActive,
                firmId: user.firmId,
            }
        };
    }

    async getFirmUsers(firmId: string) {
        return await userRepository.getFirmUsers(firmId);
    }

    async deactivateUser(firmId: string, adminUserId: string, targetUserId: string, correlationId?: string) {
        if (adminUserId === targetUserId) {
            throw new AppError('FORBIDDEN', 'You cannot deactivate yourself.', 403);
        }

        const targetUser = await userRepository.findUserByIdInFirm(targetUserId, firmId);
        if (!targetUser) {
            throw new AppError('NOT_FOUND', 'User not found in your firm.', 404);
        }

        await userRepository.deactivateUser(targetUserId);

        logger.info('User deactivated', { targetUserId, adminUserId, firmId, correlationId });
    }

    async reactivateUser(firmId: string, targetUserId: string, correlationId?: string) {
        const targetUser = await userRepository.findUserByIdInFirm(targetUserId, firmId);
        if (!targetUser) {
            throw new AppError('NOT_FOUND', 'User not found in your firm.', 404);
        }

        await userRepository.reactivateUser(targetUserId);

        logger.info('User reactivated', { targetUserId, firmId, correlationId });
    }
}

export const userService = new UserService();
