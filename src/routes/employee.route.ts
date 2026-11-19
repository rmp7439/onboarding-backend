import { Router, RequestHandler } from "express";
import {
  register,
  getEmployees,
  getEmployeeById,
  updateStatus,
  updateCode,
  getEmployeeProfile,
  searchEmployees,
  getEmployeesByCode,
  returnForCorrection,
  updateEmployee,
  getMyApplications,
  adminUpdateEmployee,
  deleteEmployee,
  requestUpdate,
  getMyUpdateRequests,
} from "../controllers/employee.controller";
import {
  validateRegistration,
  validateStatusUpdate,
  validateCodeUpdate,
  validateReturnForCorrection,
  validateEmployeeUpdate,
} from "../middleware/employee.validator";
import {
  authenticateToken,
  RequireRole,
  ROLES,
} from "../middleware/auth.middleware";

const router = Router();

router.post(
  "/employee/register",
  authenticateToken as RequestHandler,
  RequireRole(
    ROLES.DEV,
    ROLES.SUPER_ADMIN,
    ROLES.ADMIN,
    ROLES.SUPERVISOR,
  ) as RequestHandler,
  validateRegistration as RequestHandler,
  register as RequestHandler,
);
router.put(
  "/employee/:id",
  authenticateToken as RequestHandler,
  RequireRole(
    ROLES.DEV,
    ROLES.SUPER_ADMIN,
    ROLES.ADMIN,
    ROLES.SUPERVISOR,
  ) as RequestHandler,
  validateEmployeeUpdate as RequestHandler,
  updateEmployee as RequestHandler,
);
router.get(
  "/employees/search",
  authenticateToken as RequestHandler,
  RequireRole(
    ROLES.DEV,
    ROLES.SUPER_ADMIN,
    ROLES.ADMIN,
    ROLES.SUPERVISOR,
  ) as RequestHandler,
  searchEmployees as RequestHandler,
);
router.get(
  "/employees/by-code/:code",
  authenticateToken as RequestHandler,
  RequireRole(
    ROLES.DEV,
    ROLES.SUPER_ADMIN,
    ROLES.ADMIN,
    ROLES.SUPERVISOR,
  ) as RequestHandler,
  getEmployeesByCode as RequestHandler,
);
router.get(
  "/employee/profile/:id",
  authenticateToken as RequestHandler,
  RequireRole(
    ROLES.DEV,
    ROLES.SUPER_ADMIN,
    ROLES.ADMIN,
    ROLES.SUPERVISOR,
  ) as RequestHandler,
  getEmployeeProfile as RequestHandler,
);
router.get(
  "/employee/my-applications",
  authenticateToken as RequestHandler,
  RequireRole(
    ROLES.DEV,
    ROLES.SUPER_ADMIN,
    ROLES.ADMIN,
    ROLES.SUPERVISOR,
  ) as RequestHandler,
  getMyApplications as RequestHandler,
);
router.get(
  "/employee/my-update-requests",
  authenticateToken as RequestHandler,
  RequireRole(
    ROLES.DEV,
    ROLES.SUPER_ADMIN,
    ROLES.ADMIN,
    ROLES.SUPERVISOR,
  ) as RequestHandler,
  getMyUpdateRequests as RequestHandler,
);

router.get(
  "/employees",
  authenticateToken as RequestHandler,
  RequireRole(ROLES.DEV, ROLES.SUPER_ADMIN, ROLES.ADMIN) as RequestHandler,
  getEmployees as RequestHandler,
);
router.get(
  "/employee/:id",
  authenticateToken as RequestHandler,
  RequireRole(ROLES.DEV, ROLES.SUPER_ADMIN, ROLES.ADMIN) as RequestHandler,
  getEmployeeById as RequestHandler,
);
router.patch(
  "/employee/status",
  authenticateToken as RequestHandler,
  RequireRole(ROLES.DEV, ROLES.SUPER_ADMIN, ROLES.ADMIN) as RequestHandler,
  validateStatusUpdate as RequestHandler,
  updateStatus as RequestHandler,
);
router.patch(
  "/employee/code",
  authenticateToken as RequestHandler,
  RequireRole(ROLES.DEV, ROLES.SUPER_ADMIN, ROLES.ADMIN) as RequestHandler,
  validateCodeUpdate as RequestHandler,
  updateCode as RequestHandler,
);
router.patch(
  "/employee/:id/return",
  authenticateToken as RequestHandler,
  RequireRole(ROLES.DEV, ROLES.SUPER_ADMIN, ROLES.ADMIN) as RequestHandler,
  validateReturnForCorrection as RequestHandler,
  returnForCorrection as RequestHandler,
);
router.delete(
  "/employee/:id",
  authenticateToken as RequestHandler,
  RequireRole(ROLES.DEV, ROLES.SUPER_ADMIN) as RequestHandler,
  deleteEmployee as RequestHandler,
);

router.put(
  "/admin/employees/:id",
  authenticateToken as RequestHandler,
  RequireRole(ROLES.DEV, ROLES.SUPER_ADMIN, ROLES.ADMIN) as RequestHandler,
  validateEmployeeUpdate as RequestHandler,
  adminUpdateEmployee as RequestHandler,
);
router.post(
  "/employee/update-request",
  authenticateToken as RequestHandler,
  RequireRole(
    ROLES.DEV,
    ROLES.SUPER_ADMIN,
    ROLES.ADMIN,
    ROLES.SUPERVISOR,
  ) as RequestHandler,
  requestUpdate as RequestHandler,
);

export default router;
