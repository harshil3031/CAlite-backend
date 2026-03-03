import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { env } from '../config/env.js';

interface JwtPayload {
    sub: string;
    firmId: string | null;
    role: string;
    tokenVersion: string;
}

export const generateAccessToken = (payload: JwtPayload): string => {
    return jwt.sign(payload, env.JWT_SECRET, {
        expiresIn: env.JWT_EXPIRES_IN as any,
    });
};

export const verifyAccessToken = (token: string): JwtPayload | null => {
    try {
        return jwt.verify(token, env.JWT_SECRET) as JwtPayload;
    } catch (err) {
        return null;
    }
};

export const generateRefreshToken = () => {
    const rawValue = crypto.randomBytes(64).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawValue).digest('hex');

    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + env.REFRESH_TOKEN_EXPIRES_DAYS);

    return { rawValue, tokenHash, expiresAt };
};

export const hashToken = (token: string): string => {
    return crypto.createHash('sha256').update(token).digest('hex');
};
