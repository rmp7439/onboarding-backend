import { Router } from 'express';
import { 
  exportExcel, 
  downloadPdf, 
  getReportEmployees, 
  getReportEmployeeDetail, 
  exportMobileExcel,
  downloadReportDocument,
  downloadBulkPdf,
  downloadAllReportDocuments // <-- 1. Import the new controller
} from '../controllers/report.controller';
import { authenticateAdmin } from '../middleware/auth.middleware';

const router = Router();

// Existing admin routes
router.get('/export/excel', authenticateAdmin, exportExcel);
router.get('/employee/:id/pdf', authenticateAdmin, downloadPdf);

// Existing public mobile/report endpoints
router.get('/reports/employees', getReportEmployees);
router.get('/reports/employee/:id', getReportEmployeeDetail);
router.get('/reports/export/excel', exportMobileExcel);
router.get('/reports/document/:docId/download', downloadReportDocument);

// <-- 2. Add the new public ALL documents endpoint
router.get('/reports/document/:docId/all/download', downloadAllReportDocuments); 

router.get('/export/pdf/bulk', authenticateAdmin, downloadBulkPdf);

export default router;