import { withDocumentAdmission } from "../maintenance/context";
import type { RequestHandler } from "express";
import { admission, maintenanceEnabled, type Admission } from "../maintenance/gate";

// Wrap the awaited terminal controller, not response finish/close events.
// A disconnected client does not cancel a storage or database operation.
export function guardDocumentWrite(
  handler: RequestHandler,
  gate: Admission = admission,
  enabled: () => boolean = maintenanceEnabled
): RequestHandler {
  return async (req, res, next) => {
    let active: boolean;
    try { active = enabled(); }
    catch {
      res.status(503).json({success:false,error:"Document operations temporarily unavailable."});
      return;
    }
    if (!active) return await handler(req,res,next);
    let id: string | null;
    try {
      id = await gate.acquire();
    } catch {
      res.status(503).json({success:false,error:"Document operations temporarily unavailable."});
      return;
    }
    if (!id) {
      res.status(503).json({success:false,error:"Document maintenance in progress. Please try again later."});
      return;
    }
    try {
      await withDocumentAdmission(id,()=>handler(req,res,next));
    } catch (error) {
      next(error);
    } finally {
      try {
        await gate.release(id);
      } catch {
        // No automatic expiration or retry: a stale row blocks maintenance.
        console.error("Document maintenance admission release failed; operator reconciliation required");
      }
    }
  };
}
