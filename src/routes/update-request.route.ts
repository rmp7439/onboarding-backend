import { guardDocumentWrite } from "../middleware/document-maintenance";
import { Router, RequestHandler } from 'express';
import { getUpdateRequests, getUpdateRequestById, downloadUpdateDocument, acceptUpdateRequest, rejectUpdateRequest, returnUpdateRequest } from '../controllers/update-request.controller';
import { authenticateAdmin } from '../middleware/auth.middleware';

const router = Router();

router.get('/employee/update-requests', authenticateAdmin as any, getUpdateRequests as RequestHandler);
router.get('/employee/update-requests/:id', authenticateAdmin as any, getUpdateRequestById as RequestHandler);
router.get('/employee/update-requests/document/:docId/download', authenticateAdmin as any, downloadUpdateDocument as RequestHandler);

router.patch('/employee/update-requests/:id/accept', authenticateAdmin as any, guardDocumentWrite(acceptUpdateRequest));
router.patch('/employee/update-requests/:id/reject', authenticateAdmin as any, guardDocumentWrite(rejectUpdateRequest));
router.patch('/employee/update-requests/:id/return', authenticateAdmin as any, guardDocumentWrite(returnUpdateRequest));

export default router;