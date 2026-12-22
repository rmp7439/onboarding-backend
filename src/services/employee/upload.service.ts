import { prisma } from "../../config/prisma";
import { DocumentType, Employee, Document } from "@prisma/client";
import { DocumentProcessorService } from "../processing/document-processor.service";
import { StorageService } from "../storage/storage.service";
import { logger } from "../../utils/logger";
import { AppError } from "../../utils/AppError";
import crypto from "crypto";
import { DOCUMENT_SLOTS } from "./document-slots";

export class UploadService {
  static async saveSelfie(
    employeeId: string,
    file: Express.Multer.File,
  ): Promise<Employee> {
    const employee = await prisma.employee.findUnique({
      where: { id: employeeId },
    });
    if (!employee) throw new Error("Employee not found.");

    const processedMetadata = await DocumentProcessorService.processSelfie(
      file.buffer,
      file.mimetype,
    );

    const oldFilename = employee.selfieFilename;
    const timestamp = Date.now();
    const objectPath = `employees/${employeeId}/selfie_${timestamp}_${crypto.randomUUID()}.jpg`;

    const storagePath = await StorageService.upload(
      processedMetadata.buffer,
      objectPath,
      processedMetadata.mimeType,
    );

    const updatedEmployee = await prisma.employee.update({
      where: { id: employeeId },
      data: {
        selfieFilename: storagePath,
        selfieMimeType: processedMetadata.mimeType,
        selfieSize: processedMetadata.size,
      },
    });

    if (oldFilename && oldFilename !== storagePath) {
      StorageService.delete(oldFilename).catch((err) =>
        logger.error(`Failed to delete old selfie: ${oldFilename}`, err),
      );
    }

    return updatedEmployee;
  }

  static async saveDocument(
    employeeId: string,
    type: DocumentType,
    file: Express.Multer.File,
    slotId?: string,
    updateRequestId?: string,
  ): Promise<any> {
    const employee = await prisma.employee.findUnique({
      where: { id: employeeId },
    });
    if (!employee) throw new Error("Employee not found.");

    // Validate explicit update ownership before any external processing or storage.
    if (updateRequestId) {
      const targetUpdate = await prisma.updateRequest.findUnique({
        where: { id: updateRequestId },
      });

      if (!targetUpdate) {
        throw new AppError("Target update request not found.", 404);
      }
      if (targetUpdate.employeeId !== employeeId) {
        throw new AppError(
          "Update request does not belong to the specified employee application.",
          400,
        );
      }

    }

    const docTypeMap: Record<DocumentType, string> = {
      AADHAAR: "AADHAR",
      PAN: "PAN",
      DRIVING_LICENSE: "DL",
      BANK_PASSBOOK: "PASSBOOK",
      EDUCATION: "EDU_PROOF",
      VOTER_ID: "VOTER_ID",
      DISCHARGE_BOOK: "DISCHARGE",
      OTHER: "OTHER",
      FORM: "FORM",
    };

    const suffix = docTypeMap[type] || type.toString();
    const firstName = employee.firstName
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "_");
    const lastName = employee.surname.trim().toUpperCase().replace(/\s+/g, "_");

    const timestamp = Date.now();
    const randomStr = crypto.randomUUID();
    const slotStr = slotId ? `_${slotId.toUpperCase()}` : "";
    const targetFilename = `${firstName}_${lastName}_${suffix}${slotStr}_${timestamp}_${randomStr}.pdf`;

    const processedMetadata =
      await DocumentProcessorService.generateStandardizedPdf(
        file.buffer,
        file.mimetype,
      );

    const objectPath = `employees/${employeeId}/documents/${targetFilename}`;

    const storagePath = await StorageService.upload(
      processedMetadata.buffer,
      objectPath,
      processedMetadata.mimeType,
    );

    if (updateRequestId) {
      return prisma.updateDocument.create({
        data: {
          id: crypto.randomUUID(),
          updateRequestId: updateRequestId,
          type,
          storedFilename: storagePath,
          originalFilename: targetFilename,
          mimeType: processedMetadata.mimeType,
          fileSize: processedMetadata.size,
          fileExtension: processedMetadata.extension,
          slotId: slotId || null,
        },
      });
    }

    const fiveMinsAgo = new Date(Date.now() - 5 * 60 * 1000);
    const pendingUpdate = await prisma.updateRequest.findFirst({
      where: {
        employeeId,
        status: "PENDING",
        createdAt: { gte: fiveMinsAgo },
      },
      orderBy: { createdAt: "desc" },
    });

    // If an active update request exists, attach the document to the UpdateRequest
    if (pendingUpdate) {
      const updateDocument = await prisma.updateDocument.create({
        data: {
          id: crypto.randomUUID(),
          updateRequestId: pendingUpdate.id,
          type,
          storedFilename: storagePath,
          originalFilename: targetFilename,
          mimeType: processedMetadata.mimeType,
          fileSize: processedMetadata.size,
          fileExtension: processedMetadata.extension,
          slotId: slotId || null,
        },
      });
      return updateDocument;
    }

    // --- EXISTING LOGIC: Normal Onboarding Document ---
    const document = await prisma.document.create({
      data: {
        employeeId,
        type,
        slotId: slotId && DOCUMENT_SLOTS[slotId] === type ? slotId : null,
        storedFilename: storagePath,
        originalFilename: targetFilename,
        mimeType: processedMetadata.mimeType,
        fileSize: processedMetadata.size,
        fileExtension: processedMetadata.extension,
      },
    });

    return document;
  }
}