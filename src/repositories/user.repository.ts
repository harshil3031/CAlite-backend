import { Prisma } from '@prisma/client';
import { apiDb } from './prisma.client.js';

export class UserRepository {
    async findUserByEmail(email: string) {
        return await apiDb.user.findFirst({
            where: { email },
        });
    }

    async createInvitedUser(firmId: string, email: string, fullName: string, role: string, passwordHash: string) {
        return await apiDb.user.create({
            data: {
                firmId,
                email,
                fullName,
                role,
                isActive: false,
                passwordHash,
                tokenVersion: 0,
            },
        });
    }

    async createInviteToken(userId: string, tokenHash: string, expiresAt: Date) {
        return await apiDb.inviteToken.create({
            data: {
                userId,
                tokenHash,
                expiresAt,
                used: false,
            },
        });
    }

    async findInviteToken(tokenHash: string) {
        return await apiDb.inviteToken.findFirst({
            where: { tokenHash },
            include: { user: true },
        });
    }

    async acceptInvite(userId: string, tokenId: string, newPasswordHash: string) {
        return await apiDb.$transaction(async (tx: Prisma.TransactionClient) => {
            await tx.inviteToken.update({
                where: { id: tokenId },
                data: { used: true },
            });

            return await tx.user.update({
                where: { id: userId },
                data: {
                    passwordHash: newPasswordHash,
                    isActive: true,
                },
            });
        });
    }

    async getFirmUsers(firmId: string) {
        return await apiDb.user.findMany({
            where: { firmId, isDeleted: false },
            select: {
                id: true,
                firmId: true,
                email: true,
                fullName: true,
                role: true,
                isActive: true,
                createdAt: true,
            },
        });
    }

    async findUserByIdInFirm(id: string, firmId: string) {
        return await apiDb.user.findFirst({
            where: { id, firmId, isDeleted: false },
        });
    }

    async deactivateUser(userId: string) {
        return await apiDb.user.update({
            where: { id: userId },
            data: {
                isActive: false,
                tokenVersion: { increment: 1 },
            },
        });
    }

    async reactivateUser(userId: string) {
        return await apiDb.user.update({
            where: { id: userId },
            data: {
                isActive: true,
            },
        });
    }
}

export const userRepository = new UserRepository();
