import { Router, RequestHandler } from "express";
import { getLogs } from "../controllers/activity-log.controller";
import { authenticateToken, RequireRole, ROLES } from "../middleware/auth.middleware";

const router = Router();

router.get(
  "/activity-logs", 
  authenticateToken as RequestHandler, 
  RequireRole(ROLES.DEV, ROLES.SUPER_ADMIN, ROLES.ADMIN) as RequestHandler, 
  getLogs as RequestHandler
);

export default router;