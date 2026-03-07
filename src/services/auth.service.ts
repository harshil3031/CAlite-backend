import bcrypt from 'bcryptjs';
import * as authRepo from '../repositories/auth.repository.js';
import { AppError } from '../utils/appError.js';
import { generateAccessToken, generateRefreshToken, hashToken } from '../utils/token.utils.js';
import crypto from 'crypto';
import { emailService } from '../utils/emailService.js';
import { env } from '../config/env.js';
import { withTenant } from '../lib/tenantDb.js';

export const registerService = async (payload: any) => {
    const { firm_name, full_name, email, password } = payload;

    // 1. Check if email is taken
    const existingUser = await authRepo.findUserByEmailAll(email);
    if (existingUser) {
        throw new AppError('DUPLICATE_ENTRY', 'Email is already registered.', 409, 'email');
    }

    // 2. Check if firm name is taken
    const existingFirm = await authRepo.findFirmByNameLower(firm_name);
    if (existingFirm) {
        throw new AppError('DUPLICATE_ENTRY', 'Firm name is already registered.', 409, 'firm_name');
    }

    // 3. Prepare Firm Data
    const trialEndsAt = new Date();
    trialEndsAt.setDate(trialEndsAt.getDate() + 14);

    // Take first 5 alphanumeric chars
    const alphanumeric = firm_name.replace(/[^a-zA-Z0-9]/g, '');
    const invoicePrefix = alphanumeric.substring(0, 5).toUpperCase() || 'FIRM1';

    // 4. Hash password
    const passwordHash = await bcrypt.hash(password, 12);

    // 5. Execute in transaction
    const { user, firm } = await authRepo.createFirmAndAdmin(
        {
            name: firm_name,
            contactEmail: email,
            subscriptionTier: 'trial',
            status: 'active',
            trialEndsAt,
            invoicePrefix,
        },
        {
            email,
            fullName: full_name,
            passwordHash,
            role: 'admin',
        }
    );

    // 6. Generate Tokens
    const tokenPayload = {
        sub: user.id,
        firmId: firm.id,
        role: user.role,
        tokenVersion: user.tokenVersion.toString(),
    };

    const accessToken = generateAccessToken(tokenPayload);
    const refreshTokenData = generateRefreshToken();

    // Save refresh token
    await withTenant(firm.id, async () => {
        await authRepo.storeRefreshToken(user.id, refreshTokenData.tokenHash, refreshTokenData.expiresAt);
    });

    return {
        accessToken,
        refreshTokenRaw: refreshTokenData.rawValue,
        refreshTokenExpires: refreshTokenData.expiresAt,
        user: {
            id: user.id,
            email: user.email,
            fullName: user.fullName,
            role: user.role,
            firmId: firm.id,
        },
    };
};

export const loginService = async (payload: any) => {
    const { email, password } = payload;

    const user = await authRepo.findUserByEmailActive(email);
    if (!user) {
        throw new AppError('UNAUTHORIZED', 'Invalid email or password.', 401);
    }

    // Check locked status
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
        const remainingMins = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
        throw new AppError('UNAUTHORIZED', `Account locked. Try again after ${remainingMins} minutes.`, 401);
    }

    const isPasswordValid = await bcrypt.compare(password, user.passwordHash);

    if (!isPasswordValid) {
        const newAttempts = user.failedLoginAttempts + 1;
        let lockedUntil = null;

        if (newAttempts >= 5) {
            lockedUntil = new Date();
            lockedUntil.setMinutes(lockedUntil.getMinutes() + 15);
        }

        await withTenant(user.firmId, async () => {
            await authRepo.updateFailedLogin(user.id, newAttempts, lockedUntil);
        });

        if (lockedUntil) {
            throw new AppError('UNAUTHORIZED', 'Account locked due to 5 failed attempts. Try again in 15 minutes.', 401);
        }
        throw new AppError('UNAUTHORIZED', 'Invalid email or password.', 401);
    }

    // Success login
    await withTenant(user.firmId, async () => {
        await authRepo.resetLoginAttemptsAndSetLastLogin(user.id);
    });

    // Generate tokens
    const tokenPayload = {
        sub: user.id,
        firmId: user.firmId,
        role: user.role,
        tokenVersion: user.tokenVersion.toString(),
    };

    const accessToken = generateAccessToken(tokenPayload);
    const refreshTokenData = generateRefreshToken();

    await withTenant(user.firmId, async () => {
        await authRepo.storeRefreshToken(user.id, refreshTokenData.tokenHash, refreshTokenData.expiresAt);
    });

    return {
        accessToken,
        refreshTokenRaw: refreshTokenData.rawValue,
        refreshTokenExpires: refreshTokenData.expiresAt,
        user: {
            id: user.id,
            email: user.email,
            fullName: user.fullName,
            role: user.role,
            firmId: user.firmId,
        },
    };
};

export const refreshService = async (rawRefreshToken: string) => {
    const tokenHash = hashToken(rawRefreshToken);

    const storedToken = await authRepo.findValidRefreshToken(tokenHash);

    if (!storedToken || storedToken.revoked) {
        throw new AppError('UNAUTHORIZED', 'Invalid or revoked refresh token. Please login again.', 401);
    }

    if (storedToken.expiresAt.getTime() < Date.now()) {
        throw new AppError('TOKEN_EXPIRED', 'Refresh token expired. Please login again.', 401);
    }

    const user = storedToken.user;
    if (!user.isActive || user.isDeleted) {
        throw new AppError('UNAUTHORIZED', 'Account is deactivated or deleted.', 401);
    }

    // Revoke old token
    await withTenant(user.firmId, async () => {
        await authRepo.revokeRefreshToken(storedToken.id);
    });

    // Generate new tokens
    const tokenPayload = {
        sub: user.id,
        firmId: user.firmId,
        role: user.role,
        tokenVersion: user.tokenVersion.toString(),
    };

    const accessToken = generateAccessToken(tokenPayload);
    const newRefreshTokenData = generateRefreshToken();

    await withTenant(user.firmId, async () => {
        await authRepo.storeRefreshToken(user.id, newRefreshTokenData.tokenHash, newRefreshTokenData.expiresAt);
    });

    return {
        accessToken,
        refreshTokenRaw: newRefreshTokenData.rawValue,
        refreshTokenExpires: newRefreshTokenData.expiresAt,
    };
};

export const logoutService = async (userId: string, rawRefreshToken?: string) => {
    let tokenHash = null;
    if (rawRefreshToken) {
        tokenHash = hashToken(rawRefreshToken);
    }
    await authRepo.logoutSingleDevice(userId, tokenHash);
};

export const logoutAllService = async (userId: string) => {
    await authRepo.logoutAllDevices(userId);
};

export const forgotPasswordService = async (email: string) => {
    // 1. Find user (must not be deleted)
    const user = await authRepo.findUserByEmailAll(email);
    if (!user || user.isDeleted) {
        // Return anyway (no enumeration)
        return;
    }

    // 2. Generate token
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

    // 3. Store in DB (expires in 30 mins)
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    await authRepo.createPasswordResetToken(user.id, tokenHash, expiresAt);

    // 4. Send email
    const resetLink = `${env.FRONTEND_URL}/reset-password?token=${rawToken}`;
    await emailService.sendPasswordResetEmail(user.email, resetLink);
};

export const resetPasswordService = async (payload: any) => {
    const { token, new_password } = payload;

    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const resetTokenRecord = await authRepo.findPasswordResetToken(tokenHash);

    if (!resetTokenRecord || resetTokenRecord.used || resetTokenRecord.expiresAt.getTime() < Date.now()) {
        throw new AppError('BAD_REQUEST', 'Invalid or expired reset link.', 400);
    }

    // Hash new password
    const newPasswordHash = await bcrypt.hash(new_password, 12);

    // Reset password (handles transaction, token marking, user update, and session invalidation via token_version increment)
    await authRepo.resetPassword(resetTokenRecord.userId, resetTokenRecord.id, newPasswordHash);
};

export const acceptInviteService = async (payload: any) => {
    const { token, password } = payload;

    // 1. Hash the raw token
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

    // 2. Find invite token
    const inviteToken = await authRepo.findInviteToken(tokenHash);

    if (!inviteToken || inviteToken.used || inviteToken.expiresAt.getTime() < Date.now()) {
        throw new AppError('GONE', 'Invite link has expired or already been used.', 410);
    }

    // 3. Load the user
    const user = await authRepo.findUserById(inviteToken.userId);

    if (!user) {
        throw new AppError('NOT_FOUND', 'User not found.', 404);
    }

    if (user.isActive) {
        throw new AppError('CONFLICT', 'Account already activated.', 409);
    }

    // 4. Hash new password
    const passwordHash = await bcrypt.hash(password, 12);

    // 5. Execute in transaction - activate user and mark token as used
    await authRepo.activateUserAndMarkInviteUsed(inviteToken.userId, inviteToken.id, passwordHash);

    return {
        message: 'Account activated. You can now log in.',
    };
};
