import { Resend } from 'resend';
import { logger } from '../../utils/logger';

// Initializes securely using the environment variable
const resend = new Resend(process.env.RESEND_API_KEY);

export class EmailService {
  static async sendAdminNotification(subject: string, text: string) {
    try {
      // Configurable via Render env vars, defaulting to the requested admin address
      const to = process.env.ADMIN_NOTIFICATION_EMAIL || 'admin@vigilsecurity.co.in';
      const from = process.env.MAIL_FROM || 'admin@vigilsecurity.co.in';

      const { data, error } = await resend.emails.send({
        from,
        to,
        subject,
        text,
      });

      // Handle Resend-specific API errors (e.g., domain verification issues)
      if (error) {
        logger.error(`Resend delivery failed: ${error.message}`);
        return;
      }

      logger.info(`Email successfully dispatched to ${to}: ${subject} (ID: ${data?.id})`);
    } catch (error: any) {
      // Broad catch for network or unexpected execution failures
      // Ensures the application transaction is never rolled back
      logger.error('Failed to execute email delivery. Idempotency maintained.', error.message || 'Unknown error');
    }
  }
}