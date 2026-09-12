import { Request, Response } from 'express';
import crypto from 'crypto';
import { ReminderService } from '../services/jobs/reminder.service';
import { logger } from '../utils/logger';

export const triggerDailyReminder = async (req: Request, res: Response): Promise<void> => {
  try {
    const authHeader = req.header('Authorization') || '';
    const expectedSecret = process.env.CRON_SECRET || '';

    if (!expectedSecret) {
      logger.error('CRON_SECRET environment variable is not configured');
      res.status(500).json({ success: false, message: 'Server configuration error' });
      return;
    }

    let token = '';
    if (authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    }

    const tokenBuffer = Buffer.from(token);
    const expectedBuffer = Buffer.from(expectedSecret);

    const isAuthorized =
      tokenBuffer.length === expectedBuffer.length &&
      crypto.timingSafeEqual(tokenBuffer, expectedBuffer);

    if (!isAuthorized) {
      res.status(401).json({ success: false, message: 'Unauthorized' });
      return;
    }

    const result = await ReminderService.runDailyPendingReminder();

    res.status(200).json({
      success: true,
      message: result.sent
        ? 'Daily pending reminder sent successfully'
        : 'Daily pending reminder already processed for today',
      pendingApplications: result.count ?? 0,
      emailId: result.emailId || undefined,
    });
  } catch (error: any) {
    logger.error('Daily pending reminder job execution failed:', error.message || error);
    res.status(500).json({
      success: false,
      message: 'Daily pending reminder failed',
    });
  }
};