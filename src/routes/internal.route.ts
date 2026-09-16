import { Router, RequestHandler } from 'express';
import { triggerDailyPendingReminder } from '../controllers/internal.controller';

const router = Router();

// Note: Normal authentication middlewares are omitted here. 
// Authentication is handled inside the controller via Upstash-Signature.
router.post('/internal/daily-pending-reminder', triggerDailyPendingReminder as RequestHandler);

export default router;