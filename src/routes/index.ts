import { Router } from 'express';
import healthRouter from './health.route';
import employeeRouter from './employee.route';
import uploadRouter from './upload.route';
import dashboardRouter from './dashboard.route';
import authRouter from './auth.route';
import reportRouter from './report.route';
import downloadRouter from './download.route';
import adminRouter from './admin.route';
import activityLogRouter from './activity-log.route';
import bankRouter from './bank.route';
import notificationRouter from './notification.route';
import userRouter from './user.route';
import unitRouter from './unit.route';
import internalRouter from './internal.route';
import updateRequestRouter from './update-request.route';
import registrationSubmissionRouter from "./registration-submission.route";

const router = Router();

router.use('/health', healthRouter);

router.use(updateRequestRouter);
router.use(registrationSubmissionRouter);

router.use(employeeRouter);

router.use(uploadRouter);
router.use(dashboardRouter);
router.use(authRouter);
router.use(reportRouter);
router.use(downloadRouter);
router.use(userRouter);
router.use(unitRouter);
router.use(adminRouter);
router.use(activityLogRouter);
router.use(bankRouter);
router.use(notificationRouter);
router.use(internalRouter);

export default router;