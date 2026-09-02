import nodemailer from 'nodemailer';
import { logger } from '../../utils/logger';

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT || '587'),
  secure: process.env.SMTP_SECURE === 'true',
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASSWORD,
  },
});

export class EmailService {
  static async sendAdminNotification(subject: string, text: string) {
    try {
      const to = process.env.ADMIN_NOTIFICATION_EMAIL || 'admin@vigilsecurity.co.in';
      const from = process.env.MAIL_FROM || 'no-reply@vigilsecurity.co.in';
      await transporter.sendMail({ from, to, subject, text });
      logger.info(`Email sent to ${to}: ${subject}`);
    } catch (error) {
      logger.error('Failed to send email. Idempotency maintained.', error);
    }
  }
}