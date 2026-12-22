import { externalDeliveryAllowed } from '../../config/runtimeIsolation';
import { Resend } from 'resend';
import { logger } from '../../utils/logger';

export class EmailService {
  static async sendAdminNotification(
    subject: string,
    text: string
  ): Promise<{ id: string }> {
    if (!externalDeliveryAllowed()) {
      logger.info("External email suppressed outside production.");
      return { id: "local-suppressed" };
    }
    const apiKey = process.env.RESEND_API_KEY;
    const to = process.env.ADMIN_NOTIFICATION_EMAIL;
    const from = process.env.MAIL_FROM;

    if (!apiKey) {
      const err = new Error('RESEND_API_KEY environment variable is not configured');
      logger.error('Email configuration error: RESEND_API_KEY missing');
      throw err;
    }

    if (!to) {
      const err = new Error('ADMIN_NOTIFICATION_EMAIL environment variable is not configured');
      logger.error('Email configuration error: ADMIN_NOTIFICATION_EMAIL missing');
      throw err;
    }

    if (!from) {
      const err = new Error('MAIL_FROM environment variable is not configured');
      logger.error('Email configuration error: MAIL_FROM missing');
      throw err;
    }

    try {
      const resend = new Resend(apiKey);
      const { data, error } = await resend.emails.send({
        from,
        to,
        subject,
        text,
      });

      if (error) {
        logger.error(`Resend email delivery rejected: ${error.message}`);
        throw new Error(`Resend delivery failed: ${error.message}`);
      }

      if (!data?.id) {
        logger.error('Resend did not return a message ID');
        throw new Error('Resend email delivery was not accepted');
      }

      logger.info(`Email successfully dispatched: "${subject}" (ID: ${data.id})`);
      return { id: data.id };
    } catch (error: any) {
      logger.error('Failed to execute email delivery:', error.message || error);
      throw error;
    }
  }
}