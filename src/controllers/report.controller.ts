import { istDateKey } from "../utils/ist";
import { Request, Response } from "express";
import { ReportService } from "../services/reporting/report.service";
import { prisma } from "../config/prisma";
import { StorageService } from "../services/storage/storage.service";
import { mergeEmployeeDocumentsHelper } from "./download.controller";
import { EmployeeService } from "../services/employee/employee.service";
import { AppError } from "../utils/AppError";

// The report viewer is an authenticated admin SPA route. Configure a different
// deployment via ADMIN_PORTAL_URL; never trust the request Host/Origin for links.
function adminPortalUrl(): string {
  const candidate = process.env.ADMIN_PORTAL_URL || (process.env.NODE_ENV === "production"
    ? "https://onboarding-admin-one.vercel.app" : "http://localhost:5173");
  const url = new URL(candidate);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))
      || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Invalid ADMIN_PORTAL_URL configuration");
  }
  return url.origin;
}

export const exportExcel = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const filters = req.query;
    const baseUrl = adminPortalUrl();
    const buffer = await ReportService.exportExcel(filters, baseUrl);

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="Employee_Report_${istDateKey()}.xlsx"`,
    );

    res.send(buffer);
  } catch (error: any) {
    if (error instanceof AppError) {
      res.status(error.statusCode).json({ success: false, error: error.message });
      return;
    }

    res
      .status(500)
      .json({ success: false, error: "Failed to generate Excel report." });
  }
};

export const exportMobileExcel = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const filters = req.query;
    const user = (req as any).user;
    const baseUrl = `${req.protocol}://${req.get("host")}/api`;
    const buffer = await ReportService.exportExcel(filters, baseUrl, user, true);

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="Mobile_Report_${istDateKey()}.xlsx"`,
    );

    res.send(buffer);
  } catch (error: any) {
    if (error instanceof AppError) {
      res.status(error.statusCode).json({ success: false, error: error.message });
      return;
    }
    res.status(500).json({
      success: false,
      error: "Failed to generate Excel report via mobile.",
    });
  }
};

export const downloadPdf = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const id = req.params.id as string;
    const baseUrl = adminPortalUrl();
    const buffer = await ReportService.generateEmployeePdf(id, baseUrl);

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="Employee_Profile_${id}.pdf"`,
    );

    res.send(buffer);
  } catch (error: any) {
    const statusCode = error?.message?.includes("not found") ? 404 : 500;
    res.status(statusCode).json({ success: false, error: error.message });
  }
};

export const getReportEmployees = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const filters = req.query;
    const user = (req as any).user;
    const employees = await ReportService.getFilteredEmployees(filters, user);
    res.status(200).json({ success: true, data: employees });
  } catch (error: any) {
    if (error instanceof AppError) {
      res.status(error.statusCode).json({ success: false, error: error.message });
      return;
    }
    res
      .status(500)
      .json({ success: false, error: "Failed to fetch report results." });
  }
};

export const getReportEmployeeDetail = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const user = (req as any).user;
    const employee = await ReportService.getReportEmployeeDetail(
      String(req.params.id),
    );

    await EmployeeService.assertSupervisorAccess(user, employee.unit);

    res.status(200).json({
      success: true,
      data: { ...employee, selfieUrl: null },
    });
  } catch (error: any) {
    const statusCode = error instanceof AppError ? error.statusCode : 404;
    res.status(statusCode).json({ success: false, error: error.message });
  }
};

export const downloadReportDocument = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const user = (req as any).user;
    const anchorDoc = await prisma.document.findUnique({
      where: { id: String(req.params.docId) },
      include: { employee: true },
    });

    if (!anchorDoc) {
      res.status(404).json({ success: false, error: "Document not found." });
      return;
    }

    await EmployeeService.assertSupervisorAccess(user, anchorDoc.employee.unit);

    let whereClause: any = {
      employeeId: anchorDoc.employeeId,
      type: anchorDoc.type,
    };

    // Prevent multi-document merge for FORM and OTHER so they download natively in isolation
    if (anchorDoc.type === "FORM" || anchorDoc.type === "OTHER") {
      whereClause.id = anchorDoc.id;
    }

    const allDocs = await prisma.document.findMany({
      where: whereClause,
      orderBy: { uploadedAt: "asc" },
    });

    if (allDocs.length === 0) {
      res.status(404).json({ success: false, error: "Document not found." });
      return;
    }

    if (allDocs.length === 1 && req.query?.format !== "pdf") {
      const signedUrl = await StorageService.getSignedUrl(
        allDocs[0].storedFilename,
      );
      res.redirect(signedUrl);
      return;
    }

    // Use the same slot-aware merge as the admin viewer and ALL-document export.
    const pdfBuffer = await mergeEmployeeDocumentsHelper(allDocs);

    const safeName =
      `${anchorDoc.employee.firstName} ${anchorDoc.employee.surname}`
        .trim()
        .toUpperCase()
        .replace(/\s+/g, "_");
    const safeType = anchorDoc.type.toUpperCase().replace(/\s+/g, "_");
    const filename = `${safeName}_${safeType}.pdf`;

    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
    res.setHeader("Content-Length", pdfBuffer.length.toString());
    res.send(pdfBuffer);
  } catch (error: any) {
    if (error instanceof AppError) {
      res.status(error.statusCode).json({ success: false, error: error.message });
      return;
    }
    res.status(500).json({ success: false, error: "Failed to generate document link." });
  }
};

export const downloadBulkPdf = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const filters = req.query;
    const baseUrl = adminPortalUrl();
    const buffer = await ReportService.generateBulkPdf(filters, baseUrl);

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="Employee_Bulk_Report.pdf"`,
    );

    res.send(buffer);
  } catch (error: any) {
    if (error instanceof AppError) {
      res.status(error.statusCode).json({ success: false, error: error.message });
      return;
    }

    res
      .status(500)
      .json({ success: false, error: "Failed to generate Bulk PDF report." });
  }
};

export const downloadAllReportDocuments = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const user = (req as any).user;
    const anchorDoc = await prisma.document.findUnique({
      where: { id: String(req.params.docId) },
      include: { employee: true },
    });

    if (!anchorDoc) {
      res.status(404).json({ success: false, error: "Document not found." });
      return;
    }

    await EmployeeService.assertSupervisorAccess(user, anchorDoc.employee.unit);

    const allDocs = await prisma.document.findMany({
      where: { employeeId: anchorDoc.employeeId },
      orderBy: { uploadedAt: "asc" },
    });

    if (allDocs.length === 0) {
      res.status(404).json({ success: false, error: "No documents found." });
      return;
    }

    const pdfBuffer = await mergeEmployeeDocumentsHelper(allDocs);

    const safeName =
      `${anchorDoc.employee.firstName} ${anchorDoc.employee.surname}`
        .trim()
        .toUpperCase()
        .replace(/\s+/g, "_");
    const filename = `${safeName}_ALL.pdf`;

    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Content-Length", pdfBuffer.length.toString());
    res.send(pdfBuffer);
  } catch (error: any) {
    if (error instanceof AppError) {
      res.status(error.statusCode).json({ success: false, error: error.message });
      return;
    }
    console.error("Failed to generate ALL document link:", error);
    res.status(500).json({ success: false, error: "Failed to generate ALL document link." });
  }
};

export const exportUpdatesExcel = async (req: Request, res: Response): Promise<void> => {
  try {
    const filters = req.query;
    const baseUrl = adminPortalUrl();
    const buffer = await ReportService.exportUpdatesExcel(filters, baseUrl);

    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="Update_Requests_${istDateKey()}.xlsx"`);
    res.send(buffer);
  } catch (error: any) {
    if (error instanceof AppError) {
      res.status(error.statusCode).json({ success: false, error: error.message });
      return;
    }
    res.status(500).json({ success: false, error: "Failed to generate Excel report." });
  }
};

export const getReportUpdates = async (req: Request, res: Response): Promise<void> => {
  try {
    const filters = req.query;
    const updates = await ReportService.getFilteredUpdateRequests(filters);
    res.status(200).json({ success: true, data: updates });
  } catch (error: any) {
    if (error instanceof AppError) {
      res.status(error.statusCode).json({ success: false, error: error.message });
      return;
    }
    res.status(500).json({ success: false, error: "Failed to fetch update requests." });
  }
};

export const downloadUpdatePdf = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = req.params.id as string;
    const baseUrl = adminPortalUrl();
    const buffer = await ReportService.generateUpdatePdf(id, baseUrl);

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="Update_Request_${id}.pdf"`);
    res.send(buffer);
  } catch (error: any) {
    res.status(error?.message?.includes("not found") ? 404 : 500).json({ success: false, error: error.message });
  }
};

export const downloadUpdatesBulkPdf = async (req: Request, res: Response): Promise<void> => {
  try {
    const filters = req.query;
    const baseUrl = adminPortalUrl();
    const buffer = await ReportService.generateUpdatesBulkPdf(filters, baseUrl);

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="Update_Requests_Bulk.pdf"`);
    res.send(buffer);
  } catch (error: any) {
    if (error instanceof AppError) {
      res.status(error.statusCode).json({ success: false, error: error.message });
      return;
    }
    res.status(500).json({ success: false, error: "Failed to generate Bulk PDF report." });
  }
};
