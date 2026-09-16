import { Router } from 'express';
import { downloadDocument, downloadSelfie, downloadMergedDocument, downloadAllDocumentsMerged } from '../controllers/download.controller';
import { authenticateAdmin } from '../middleware/auth.middleware';

const router = Router();

router.get('/document/:id/download', authenticateAdmin, downloadDocument);
router.get('/employee/:id/selfie/download', authenticateAdmin, downloadSelfie);

router.get('/employee/:employeeId/document/:type/merged', authenticateAdmin, downloadMergedDocument);
router.get('/employee/:employeeId/documents/all/merged', authenticateAdmin, downloadAllDocumentsMerged);

export default router;