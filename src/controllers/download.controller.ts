import { Request, Response } from "express";
import { prisma } from "../config/prisma";
import { StorageService } from "../services/storage/storage.service";
import { PDFDocument } from "pdf-lib";
import { DocumentType, Document } from "@prisma/client";
import axios from "axios";
import { sortDocumentSlots } from "../services/employee/document-slots";

export async function mergeEmployeeDocumentsHelper(
  documents: Document[],
): Promise<Buffer> {
  const mergedPdf = await PDFDocument.create();
  const A4_WIDTH = 595.28;
  const A4_HEIGHT = 841.89;

  for (const doc of sortDocumentSlots(documents)) {
    try {
      const signedUrl = await StorageService.getSignedUrl(doc.storedFilename);
      const response = await axios.get(signedUrl, {
        responseType: "arraybuffer",
      });
      const buffer = Buffer.from(response.data);

      if (
        doc.mimeType === "application/pdf" ||
        doc.storedFilename.toLowerCase().endsWith(".pdf")
      ) {
        const pdfToMerge = await PDFDocument.load(buffer);
        const copiedPages = await mergedPdf.copyPages(
          pdfToMerge,
          pdfToMerge.getPageIndices(),
        );
        copiedPages.forEach((page) => mergedPdf.addPage(page));
      } else if (
        doc.mimeType.startsWith("image/") ||
        doc.storedFilename.toLowerCase().match(/\.(jpg|jpeg|png)$/)
      ) {
        let image;
        if (
          doc.mimeType === "image/png" ||
          doc.storedFilename.toLowerCase().endsWith(".png")
        ) {
          image = await mergedPdf.embedPng(buffer);
        } else {
          // pdf-lib JPEG parsing may inspect the backing ArrayBuffer from offset zero.
          // Copy only this file into an independent, zero-offset Uint8Array.
          image = await mergedPdf.embedJpg(Uint8Array.from(buffer));
        }

        const page = mergedPdf.addPage([A4_WIDTH, A4_HEIGHT]);
        const imgDims = image.scaleToFit(A4_WIDTH, A4_HEIGHT);
        page.drawImage(image, {
          x: (A4_WIDTH - imgDims.width) / 2,
          y: (A4_HEIGHT - imgDims.height) / 2,
          width: imgDims.width,
          height: imgDims.height,
        });
      }
    } catch (err) {
      // Axios errors can contain signed URLs; do not log the raw exception.
      console.error(`[ERROR] Failed to process document ID ${doc.id}`);
      throw new Error(
        `Corrupted source document encountered for ID: ${doc.id}`,
      );
    }
  }

  const mergedPdfBytes = await mergedPdf.save();
  return Buffer.from(mergedPdfBytes);
}

export const downloadDocument = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const document = await prisma.document.findUnique({
      where: { id: String(req.params.id) },
    });

    if (!document) {
      res.status(404).json({ success: false, error: "Document not found." });
      return;
    }

    const signedUrl = await StorageService.getSignedUrl(
      document.storedFilename,
    );
    res.redirect(signedUrl);
  } catch (error) {
    res
      .status(500)
      .json({ success: false, error: "Failed to fetch document." });
  }
};

export const downloadSelfie = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const employee = await prisma.employee.findUnique({
      where: { id: String(req.params.id) },
    });

    if (!employee || !employee.selfieFilename) {
      res.status(404).json({ success: false, error: "Selfie not found." });
      return;
    }

    const signedUrl = await StorageService.getSignedUrl(
      employee.selfieFilename,
    );
    res.redirect(signedUrl);
  } catch (error) {
    res.status(500).json({ success: false, error: "Failed to fetch selfie." });
  }
};

export const downloadMergedDocument = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const employeeId = String(req.params.employeeId);
    const type = String(req.params.type) as DocumentType;

    if (!Object.values(DocumentType).includes(type)) {
      res.status(400).json({ success: false, error: "Invalid document type." });
      return;
    }

    const employee = await prisma.employee.findUnique({
      where: { id: employeeId },
      include: {
        documents: { where: { type }, orderBy: { uploadedAt: "asc" } },
      },
    });

    if (!employee || employee.documents.length === 0) {
      res.status(404).json({ success: false, error: "Documents not found." });
      return;
    }

    const safeName = `${employee.firstName} ${employee.surname}`
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "_");
    const safeType = type.toUpperCase().replace(/\s+/g, "_");
    const filename = `${safeName}_${safeType}.pdf`;

    const pdfBuffer = await mergeEmployeeDocumentsHelper(employee.documents);

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Content-Length", pdfBuffer.length.toString());
    res.send(pdfBuffer);
  } catch (error) {
    console.error("Merge error:", error);
    res
      .status(500)
      .json({
        success: false,
        error: "Failed to generate multi-page document.",
      });
  }
};

export const downloadAllDocumentsMerged = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const employeeId = String(req.params.employeeId);

    const employee = await prisma.employee.findUnique({
      where: { id: employeeId },
      include: {
        documents: {
          orderBy: { uploadedAt: "asc" },
        },
      },
    });

    if (!employee) {
      res.status(404).json({ success: false, error: "Employee not found." });
      return;
    }

    if (employee.documents.length === 0) {
      res.status(404).json({ success: false, error: "No documents found." });
      return;
    }

    const safeName = `${employee.firstName} ${employee.surname}`
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "_");
    const filename = `${safeName}_ALL.pdf`;

    const pdfBuffer = await mergeEmployeeDocumentsHelper(employee.documents);

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Content-Length", pdfBuffer.length.toString());
    res.send(pdfBuffer);
  } catch (error) {
    console.error("Merge ALL error:", error);
    res
      .status(500)
      .json({
        success: false,
        error: "Failed to generate ALL multi-page document.",
      });
  }
};