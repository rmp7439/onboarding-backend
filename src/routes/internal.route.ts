import { Router } from 'express';
import { triggerDailyReminder } from '../controllers/internal.controller';

const router = Router();

// Internal scheduled tasks route
router.post('/internal/daily-pending-reminder', triggerDailyReminder);

export default router;