import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from './logger.js';

class EmailService {
    private transporter: nodemailer.Transporter;

    constructor() {
        if (env.NODE_ENV === 'production' && env.SENDGRID_API_KEY) {
            // Production: SendGrid SMTP
            this.transporter = nodemailer.createTransport({
                host: 'smtp.sendgrid.net',
                port: 587,
                auth: {
                    user: 'apikey',
                    pass: env.SENDGRID_API_KEY,
                },
            });
        } else {
            // Development/Test: Mailtrap or fallback
            this.transporter = nodemailer.createTransport({
                host: env.MAILTRAP_HOST || 'sandbox.smtp.mailtrap.io',
                port: env.MAILTRAP_PORT || 2525,
                auth: {
                    user: env.MAILTRAP_USER || 'user',
                    pass: env.MAILTRAP_PASS || 'pass',
                },
            });
        }
    }

    private async sendEmail(to: string, subject: string, text: string, html?: string) {
        try {
            // Only mock/skip in testing if explicitly needed, but instructions say log and do NOT throw
            await this.transporter.sendMail({
                from: '"CAlite" <noreply@calite.com>',
                to,
                subject,
                text,
                html: html || text,
            });
            logger.info('Email sent successfully', { to, subject });
        } catch (error) {
            // Email failure must not break the API response
            logger.error('Failed to send email', { to, subject, error });
        }
    }

    async sendPasswordResetEmail(to: string, resetLink: string) {
        const subject = 'Reset your CAlite password';
        const text = `You requested a password reset. Please click the link to reset your password:\n\n${resetLink}\n\nIf you did not request this, please ignore this email.`;

        await this.sendEmail(to, subject, text);
    }

    async sendInviteEmail(to: string, full_name: string, inviteLink: string) {
        const subject = 'You have been invited to join CAlite';
        const text = `Hello ${full_name},\n\nYou have been invited to join CAlite. Please click the link below to accept your invitation and set up your account:\n\n${inviteLink}\n\nWelcome aboard!`;

        await this.sendEmail(to, subject, text);
    }
}

export const emailService = new EmailService();
