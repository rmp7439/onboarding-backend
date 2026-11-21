import { Router } from 'express';
import {
  exportExcel,
  downloadPdf,
  getReportEmployees,
  getReportEmployeeDetail,
  exportMobileExcel,
  downloadReportDocument,
  downloadBulkPdf,
  downloadAllReportDocuments,
  exportUpdatesExcel,
  getReportUpdates,
  downloadUpdatePdf,
  downloadUpdatesBulkPdf
} from '../controllers/report.controller';
import { authenticateAdmin, authenticateUser } from '../middleware/auth.middleware';

const router = Router();

// Existing admin routes
router.get('/export/excel', authenticateAdmin, exportExcel);
router.get('/employee/:id/pdf', authenticateAdmin, downloadPdf);

// Protected employee report and document endpoints (Admin + unit-scoped Supervisor)
router.get('/reports/employees', authenticateUser, getReportEmployees);
router.get('/reports/employee/:id', authenticateUser, getReportEmployeeDetail);
router.get('/reports/export/excel', authenticateUser, exportMobileExcel);
router.get('/reports/document/:docId/download', authenticateUser, downloadReportDocument);
router.get('/reports/document/:docId/all/download', authenticateUser, downloadAllReportDocuments);

router.get('/export/pdf/bulk', authenticateAdmin, downloadBulkPdf);

router.get('/export/excel/updates', authenticateAdmin, exportUpdatesExcel);
router.get('/export/pdf/updates/bulk', authenticateAdmin, downloadUpdatesBulkPdf);
router.get('/reports/updates/:id/pdf', authenticateAdmin, downloadUpdatePdf);
router.get('/reports/updates', authenticateAdmin, getReportUpdates);

export default router;