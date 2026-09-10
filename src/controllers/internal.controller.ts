import { Request, Response } from 'express';
import crypto from 'crypto';
import { ReminderService } from '../services/jobs/reminder.service';

export const triggerDailyReminder = async (req: Request, res: Response): Promise<void> => {
  try {
    const secret = req.header('X-Cron-Secret') || '';
    const expectedSecret = process.env.DAILY_REMINDER_CRON_SECRET || '';

    if (!expectedSecret || secret.length !== expectedSecret.length || !crypto.timingSafeEqual(Buffer.from(secret), Buffer.from(expectedSecret))) {
      res.status(401).json({ success: false, error: 'Unauthorized: Invalid cron secret' });
      return;
    }

    const result = await ReminderService.runDailyPendingReminder();
    res.status(200).json(result);
  } catch (error: any) {
    res.status(500).json({ success: false, error: 'Internal scheduling error' });
  }
};