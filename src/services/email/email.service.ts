import { Resend } from 'resend';
import { logger } from '../../utils/logger';

const resend = new Resend(process.env.RESEND_API_KEY);

export class EmailService {
  static async sendAdminNotification(subject: string, text: string) {
    try {
      const to = process.env.ADMIN_NOTIFICATION_EMAIL || 'admin@vigilsecurity.co.in';
      const from = process.env.MAIL_FROM || 'admin@vigilsecurity.co.in';

      const { data, error } = await resend.emails.send({
        from,
        to,
        subject,
        text,
      });

      if (error) {
        logger.error(`Resend delivery failed: ${error.message}`);
        throw new Error(error.message); // Explicitly throw to prevent marking as SENT
      }

      logger.info(`Email successfully dispatched to ${to}: ${subject} (ID: ${data?.id})`);
    } catch (error: any) {
      logger.error('Failed to execute email delivery.', error.message || 'Unknown error');
      throw error; // Bubble up the error to trigger FAILED state
    }
  }
}