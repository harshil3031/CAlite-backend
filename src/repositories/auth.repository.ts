import { Prisma } from '@prisma/client';
import { apiDb } from './prisma.client.js';

export const findUserByEmailActive = async (email: string) => {
    return await apiDb.user.findFirst({
        where: { email, isDeleted: false, isActive: true },
    });
};

export const findUserByEmailAll = async (email: string) => {
    return await apiDb.user.findFirst({
        where: { email },
    });
};

export const findFirmByNameLower = async (name: string) => {
    return await apiDb.firm.findFirst({
        where: { nameLower: name.toLowerCase() },
    });
};

interface FirmInput {
    name: string;
    contactEmail?: string | null;
    subscriptionTier: string;
    status: string;
    trialEndsAt: Date;
    invoicePrefix: string;
}

interface UserInput {
    email: string;
    fullName: string;
    passwordHash: string;
    role: string;
}

export const createFirmAndAdmin = async (
    firmInput: FirmInput,
    userInput: UserInput
) => {
    return await apiDb.$transaction(async (tx: Prisma.TransactionClient) => {
        const firm = await tx.firm.create({
            data: {
                name: firmInput.name,
                contactEmail: firmInput.contactEmail,
                subscriptionTier: firmInput.subscriptionTier,
                status: firmInput.status,
                trialEndsAt: firmInput.trialEndsAt,
                invoicePrefix: firmInput.invoicePrefix,
            },
        });

        const user = await tx.user.create({
            data: {
                email: userInput.email,
                fullName: userInput.fullName,
                passwordHash: userInput.passwordHash,
                role: userInput.role,
                isActive: true,
                firm: { connect: { id: firm.id } },
            },
        });

        return { firm, user };
    });
};

export const updateFailedLogin = async (userId: string, attempts: number, lockedUntil: Date | null) => {
    return await apiDb.user.update({
        where: { id: userId },
        data: {
            failedLoginAttempts: attempts,
            lockedUntil,
        },
    });
};

export const resetLoginAttemptsAndSetLastLogin = async (userId: string) => {
    return await apiDb.user.update({
        where: { id: userId },
        data: {
            failedLoginAttempts: 0,
            lockedUntil: null,
            lastLoginAt: new Date(),
        },
    });
};

export const storeRefreshToken = async (userId: string, tokenHash: string, expiresAt: Date) => {
    return await apiDb.refreshToken.create({
        data: {
            userId,
            tokenHash,
            expiresAt,
        },
    });
};

export const findValidRefreshToken = async (tokenHash: string) => {
    return await apiDb.refreshToken.findFirst({
        where: {
            tokenHash,
        },
        include: {
            user: true,
        },
    });
};

export const revokeRefreshToken = async (tokenId: string) => {
    return await apiDb.refreshToken.update({
        where: { id: tokenId },
        data: { revoked: true },
    });
};

export const findUserById = async (id: string) => {
    return await apiDb.user.findUnique({
        where: { id },
        select: {
            id: true,
            email: true,
            fullName: true,
            role: true,
            firmId: true,
            isActive: true,
            isDeleted: true,
            tokenVersion: true,
        },
    });
};

export const findFirmById = async (id: string) => {
    return await apiDb.firm.findUnique({
        where: { id },
        select: {
            id: true,
            status: true,
            subscriptionTier: true,
            trialEndsAt: true,
        },
    });
};

export const logoutSingleDevice = async (userId: string, tokenHash: string | null) => {
    return await apiDb.$transaction(async (tx: Prisma.TransactionClient) => {
        if (tokenHash) {
            await tx.refreshToken.updateMany({
                where: { userId, tokenHash, revoked: false },
                data: { revoked: true },
            });
        }
        await tx.user.update({
            where: { id: userId },
            data: { tokenVersion: { increment: 1 } },
        });
    });
};

export const logoutAllDevices = async (userId: string) => {
    return await apiDb.$transaction(async (tx: Prisma.TransactionClient) => {
        await tx.refreshToken.updateMany({
            where: { userId, revoked: false },
            data: { revoked: true },
        });
        await tx.user.update({
            where: { id: userId },
            data: { tokenVersion: { increment: 1 } },
        });
    });
};

export const createPasswordResetToken = async (userId: string, tokenHash: string, expiresAt: Date) => {
    return await apiDb.passwordResetToken.create({
        data: {
            userId,
            tokenHash,
            expiresAt,
            used: false,
        },
    });
};

export const findPasswordResetToken = async (tokenHash: string) => {
    return await apiDb.passwordResetToken.findFirst({
        where: { tokenHash },
        include: { user: true },
    });
};

export const resetPassword = async (userId: string, tokenId: string, newPasswordHash: string) => {
    return await apiDb.$transaction(async (tx: Prisma.TransactionClient) => {
        // Mark token as used
        await tx.passwordResetToken.update({
            where: { id: tokenId },
            data: { used: true },
        });

        // Update password and increment token_version to invalidate existing sessions
        await tx.user.update({
            where: { id: userId },
            data: {
                passwordHash: newPasswordHash,
                tokenVersion: { increment: 1 }
            },
        });
    });
};

export const findInviteToken = async (tokenHash: string) => {
    return await apiDb.inviteToken.findFirst({
        where: { tokenHash },
    });
};

export const activateUserAndMarkInviteUsed = async (userId: string, inviteTokenId: string, passwordHash: string) => {
    return await apiDb.$transaction(async (tx: Prisma.TransactionClient) => {
        // Mark invite token as used
        await tx.inviteToken.update({
            where: { id: inviteTokenId },
            data: { used: true },
        });

        // Activate user and set password
        await tx.user.update({
            where: { id: userId },
            data: {
                passwordHash,
                isActive: true,
                updatedAt: new Date(),
            },
        });
    });
};
