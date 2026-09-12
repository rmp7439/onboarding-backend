import { Router } from 'express';
import { triggerDailyReminder } from '../controllers/internal.controller';

const router = Router();

// Internal scheduled tasks route (supports POST as primary, GET as fallback for cron-job.org compatibility)
router.post('/internal/daily-pending-reminder', triggerDailyReminder);
router.get('/internal/daily-pending-reminder', triggerDailyReminder);

export default router;