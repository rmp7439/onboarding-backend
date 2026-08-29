import { Router, RequestHandler } from 'express';
import { 
  getUsers, 
  createUser, 
  updateUser, 
  deleteUser, 
  assignUnits,
  getMyUnits,
  getMe,
  resetPassword
} from '../controllers/user.controller';
import { authenticateToken, RequireRole, ROLES } from '../middleware/auth.middleware';

const router = Router();

router.post('/users', authenticateToken as RequestHandler, RequireRole(ROLES.DEV, ROLES.SUPER_ADMIN) as RequestHandler, createUser as RequestHandler);
router.put('/users/:id', authenticateToken as RequestHandler, RequireRole(ROLES.DEV, ROLES.SUPER_ADMIN) as RequestHandler, updateUser as RequestHandler);
router.delete('/users/:id', authenticateToken as RequestHandler, RequireRole(ROLES.DEV, ROLES.SUPER_ADMIN) as RequestHandler, deleteUser as RequestHandler);
router.patch('/users/:id/password', authenticateToken as RequestHandler, RequireRole(ROLES.DEV, ROLES.SUPER_ADMIN) as RequestHandler, resetPassword as RequestHandler);

router.get('/users', authenticateToken as RequestHandler, RequireRole(ROLES.DEV, ROLES.SUPER_ADMIN, ROLES.ADMIN) as RequestHandler, getUsers as RequestHandler);
router.put('/users/:id/units', authenticateToken as RequestHandler, RequireRole(ROLES.DEV, ROLES.SUPER_ADMIN, ROLES.ADMIN) as RequestHandler, assignUnits as RequestHandler);

router.get('/user/me', authenticateToken as RequestHandler, RequireRole(ROLES.SUPERVISOR, ROLES.DEV, ROLES.SUPER_ADMIN, ROLES.ADMIN) as RequestHandler, getMe as RequestHandler);
router.get('/user/my-units', authenticateToken as RequestHandler, RequireRole(ROLES.SUPERVISOR, ROLES.DEV, ROLES.SUPER_ADMIN, ROLES.ADMIN) as RequestHandler, getMyUnits as RequestHandler);

export default router;