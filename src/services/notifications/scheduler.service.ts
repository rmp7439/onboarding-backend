import cron from 'node-cron';
import { prisma } from '../../config/prisma';
import { EmailService } from '../email/email.service';
import { logger } from '../../utils/logger';

export class SchedulerService {
  private static started = false;

  static start() {
    // Prevent accidental duplicate scheduler initialization
    // within the same Node.js process.
    if (this.started) {
      logger.warn('Daily scheduler already initialized.');
      return;
    }

    this.started = true;

    cron.schedule(
      '0 11 * * *',
      async () => {
        try {
          const now = new Date();

          // Get today's date according to Asia/Kolkata.
          const formatter = new Intl.DateTimeFormat('en-US', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          });

          const parts = formatter.formatToParts(now);

          const dateMap = parts.reduce((acc, part) => {
            acc[part.type] = part.value;
            return acc;
          }, {} as Record<string, string>);

          // Midnight at the start of today in IST.
          // Therefore, uploadedAt < startOfTodayIST means
          // the application was submitted yesterday or earlier.
          const startOfTodayIST = new Date(
            `${dateMap.year}-${dateMap.month}-${dateMap.day}T00:00:00.000+05:30`
          );

          const count = await prisma.employee.count({
            where: {
              status: 'PENDING',
              uploadedAt: {
                lt: startOfTodayIST,
              },
            },
          });

          if (count > 0) {
            await EmailService.sendAdminNotification(
              'Pending Onboarding Applications — Daily Reminder',
              `There are ${count} no. of onboarding application pending for approval.\n\nPlease review and take the necessary action.`
            );
          }

          logger.info(
            `Daily pending scheduler completed. Pending applications: ${count}`
          );
        } catch (error) {
          logger.error('Error in daily pending scheduler', error);
        }
      },
      {
        timezone: 'Asia/Kolkata',
      }
    );

    logger.info('Daily 11 AM IST Scheduler Initialized.');
  }
}