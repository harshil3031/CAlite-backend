import { Request, Response, NextFunction } from 'express';
import { AppError } from '../utils/appError.js';
import { Role } from '../types/roles.js';

/**
 * Permission Matrix reference based on SRS Section 9:
 * 
 * | Action                        | admin | staff | client |
 * |-------------------------------|-------|-------|--------|
 * | Client CRUD                   |  ✅   |  ❌   |  ❌    |
 * | Compliance records — view     |  ✅   |  ✅   |  ❌    |
 * | Compliance records — update   |  ✅   |  ✅   |  ❌    |
 * | Compliance — mark filed       |  ✅   |  ✅   |  ❌    |
 * | Compliance — unlock           |  ✅   |  ❌   |  ❌    |
 * | Tasks — create/assign         |  ✅   |  ❌   |  ❌    |
 * | Tasks — update own            |  ✅   |  ✅   |  ❌    |
 * | Documents — upload            |  ✅   |  ✅   |  ✅    |
 * | Documents — share with client |  ✅   |  ❌   |  ❌    |
 * | Reports — generate            |  ✅   |  ❌   |  ❌    |
 * | Billing — create invoice      |  ✅   |  ❌   |  ❌    |
 * | Firm settings                 |  ✅   |  ❌   |  ❌    |
 * | User management               |  ✅   |  ❌   |  ❌    |
 */

export const requireRole = (...allowedRoles: Role[]) => {
    return (req: Request, res: Response, next: NextFunction) => {
        if (!req.user || !req.user.role) {
            return next(new AppError('UNAUTHORIZED', 'Authentication required.', 401));
        }

        if (!allowedRoles.includes(req.user.role as Role)) {
            return next(new AppError('FORBIDDEN', "You don't have permission to perform this action.", 403));
        }

        next();
    };
};
