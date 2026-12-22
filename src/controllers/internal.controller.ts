import { externalDeliveryAllowed } from '../config/runtimeIsolation';
import { Request, Response } from 'express';
import { Receiver } from '@upstash/qstash';
import { ReminderService } from '../services/jobs/reminder.service';
import { env } from '../config/env';
import { logger } from '../utils/logger';

export const triggerDailyPendingReminder = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!externalDeliveryAllowed()) {
      res.status(403).json({ success: false, error: 'External reminders disabled outside production' });
      return;
    }
    logger.info('[QSTASH] Daily pending reminder request received');

    const signature = req.headers['upstash-signature'] as string;
    if (!signature) {
      logger.warn('[QSTASH] Invalid signature: Missing header');
      res.status(401).json({ success: false, error: 'Unauthorized' });
      return;
    }

    const receiver = new Receiver({
      currentSigningKey: env.QSTASH_CURRENT_SIGNING_KEY,
      nextSigningKey: env.QSTASH_NEXT_SIGNING_KEY,
    });

    // Fallback to empty string if no body was provided
    const rawBody = (req as any).rawBody || '';

    try {
      const isValid = await receiver.verify({
        signature,
        body: rawBody,
      });

      if (!isValid) throw new Error("Verification failed");
    } catch (verifyError) {
      logger.warn('[QSTASH] Invalid signature');
      res.status(401).json({ success: false, error: 'Unauthorized' });
      return;
    }

    logger.info('[QSTASH] Signature verified');

    // Rely exclusively on existing business logic
    await ReminderService.runDailyPendingReminder();

    logger.info('[QSTASH] Daily pending reminder completed');
    res.status(200).json({ success: true, message: 'Execution completed' });
  } catch (error: any) {
    logger.error('[QSTASH] Daily pending reminder failed', error);
    res.status(500).json({ success: false, error: 'Internal Server Error' });
  }
};