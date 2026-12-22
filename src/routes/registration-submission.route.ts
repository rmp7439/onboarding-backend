import { Router, RequestHandler } from "express";
import { authenticateToken, RequireRole, ROLES } from "../middleware/auth.middleware";
import { upload } from "../middleware/upload.middleware";
import { RegistrationSubmissionService as service } from "../services/employee/registration-submission.service";
import { AppError } from "../utils/AppError";
import { logger } from "../utils/logger";

const router = Router();
router.use("/registration-submissions", authenticateToken, RequireRole(ROLES.SUPERVISOR));
router.use("/employee/:employeeId/correction-submission", authenticateToken, RequireRole(ROLES.SUPERVISOR));
const endpoint = (fn: (req: Parameters<RequestHandler>[0], user: {id: string; role: string}) => Promise<unknown>): RequestHandler =>
  async (req, res, next) => {
    try { res.json({success: true, data: await fn(req, (req as any).user)}); }
    catch (err) {
      if (err instanceof AppError) next(err);
      else {
        logger.warn("Registration submission operation failed");
        next(new AppError("Submission temporarily unavailable. Please retry.", 503));
      }
    }
  };
router.get("/employee/:employeeId/correction-submission", endpoint((req, user) => service.correctionInfo(user, String(req.params.employeeId))));
router.post("/employee/:employeeId/correction-submission", endpoint((req, user) => service.startCorrection(user, String(req.params.employeeId), String(req.body.id), req.body.revision, req.body.form, req.body.slots)));
router.post("/registration-submissions", endpoint((req, user) => service.start(user, String(req.body.id), req.body.form, req.body.slots)));
router.get("/registration-submissions/current", endpoint((_req, user) => service.current(user)));
router.get("/registration-submissions/:id", endpoint((req, user) => service.get(user, String(req.params.id))));
const singleFile: RequestHandler = (req, res, next) => {
  upload.single("file")(req, res, error => {
    if (!error) return next();
    if (error instanceof AppError) return next(error);
    return next(new AppError("Invalid file or file exceeds the 5 MB limit.", 400));
  });
};
router.post("/registration-submissions/:id/files/:slot", singleFile, endpoint((req, user) => {
  if (!req.file) throw new AppError("File required.", 400);
  return service.upload(user, String(req.params.id), String(req.params.slot), req.file);
}));
router.post("/registration-submissions/:id/complete", endpoint((req, user) => service.complete(user, String(req.params.id))));
router.delete("/registration-submissions/:id", endpoint((req, user) => service.discard(user, String(req.params.id))));
export default router;
