import { Request, Response, NextFunction } from 'express';
import { AppError } from '../utils/appError.js';
import { userService } from '../services/user.service.js';
import { inviteSchema, acceptInviteSchema } from '../validators/user.validator.js';

const setRefreshCookie = (res: Response, token: string, expires: Date) => {
    res.cookie('refreshToken', token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        expires: expires,
    });
};

export class UserController {
    async invite(req: Request, res: Response, next: NextFunction) {
        try {
            const parsed = inviteSchema.safeParse({ body: req.body });
            if (!parsed.success) {
                const issue = parsed.error.issues[0];
                throw new AppError('VALIDATION_ERROR', issue.message, 400, (issue.path[1] || '').toString());
            }

            const result = await userService.inviteUser(req.firmId!, parsed.data.body, req.correlationId);

            res.status(201).json({
                success: true,
                message: result.message,
                data: { user: result.user },
            });
        } catch (err) {
            next(err);
        }
    }

    async acceptInvite(req: Request, res: Response, next: NextFunction) {
        try {
            const parsed = acceptInviteSchema.safeParse({ body: req.body });
            if (!parsed.success) {
                const issue = parsed.error.issues[0];
                throw new AppError('VALIDATION_ERROR', issue.message, 400, (issue.path[1] || '').toString());
            }

            const result = await userService.acceptInvite(parsed.data.body, req.correlationId);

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
    }

    async getFirmUsers(req: Request, res: Response, next: NextFunction) {
        try {
            const users = await userService.getFirmUsers(req.firmId!);

            res.status(200).json({
                success: true,
                data: { users },
            });
        } catch (err) {
            next(err);
        }
    }

    async deactivate(req: Request, res: Response, next: NextFunction) {
        try {
            const targetUserId = req.params.id;
            await userService.deactivateUser(req.firmId!, req.user!.id, targetUserId, req.correlationId);

            res.status(200).json({
                success: true,
                message: 'User deactivated successfully'
            });
        } catch (err) {
            next(err);
        }
    }

    async reactivate(req: Request, res: Response, next: NextFunction) {
        try {
            const targetUserId = req.params.id;
            await userService.reactivateUser(req.firmId!, targetUserId, req.correlationId);

            res.status(200).json({
                success: true,
                message: 'User reactivated successfully'
            });
        } catch (err) {
            next(err);
        }
    }
}

export const userController = new UserController();
