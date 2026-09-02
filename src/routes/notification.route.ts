import { Router, RequestHandler } from 'express';
import { registerToken, getUnreadCount, markRead } from '../controllers/notification.controller';
import { authenticateUser } from '../middleware/auth.middleware';

const router = Router();

// Routes are protected so (req as any).user.id is guaranteed to exist
router.post('/notifications/token', authenticateUser as any, registerToken as RequestHandler);
router.get('/notifications/unread', authenticateUser as any, getUnreadCount as RequestHandler);
router.patch('/notifications/read/:employeeId', authenticateUser as any, markRead as RequestHandler);

export default router;