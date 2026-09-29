import { prisma } from '../../config/prisma';
import { StorageService } from '../storage/storage.service';
import { ActivityLogService, ActorContext } from '../logging/activity-log.service';
import { PushService } from '../notifications/push.service';

export class UpdateRequestAdminService {
  static async getUpdateRequests(filters: any, page: number = 1, limit: number = 10) {
    const where: any = {};
    
    if (filters.status && filters.status !== 'ALL') {
      where.status = filters.status;
    }
    if (filters.category && filters.category !== 'ALL') {
      where.updateCategory = filters.category;
    }
    if (filters.search) {
      where.OR = [
        { employeeCode: { contains: filters.search, mode: 'insensitive' } },
        { firstName: { contains: filters.search, mode: 'insensitive' } },
        { surname: { contains: filters.search, mode: 'insensitive' } },
      ];
    }

    const [total, requests] = await Promise.all([
      prisma.updateRequest.count({ where }),
      prisma.updateRequest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          employeeId: true,
          employeeCode: true,
          firstName: true,
          surname: true,
          fatherName: true,
          motherName: true,
          updateCategory: true,
          status: true,
          createdAt: true,
          updatedAt: true,
        }
      })
    ]);

    return {
      total,
      pages: Math.ceil(total / limit) || 1,
      currentPage: page,
      requests
    };
  }

  static async getUpdateRequestById(id: string) {
    const request = await prisma.updateRequest.findUnique({
      where: { id },
      include: {
        UpdateDocument: {
          select: {
            id: true,
            type: true,
            slotId: true,
            originalFilename: true,
            mimeType: true,
            fileSize: true,
            uploadedAt: true,
            fileExtension: true,
          },
          orderBy: { uploadedAt: 'asc' }
        }
      }
    });

    if (!request) throw new Error("Update request not found.");
    return request;
  }

  static async getUpdateDocumentDownloadUrl(docId: string) {
    const doc = await prisma.updateDocument.findUnique({ where: { id: docId } });
    if (!doc) throw new Error("Document not found.");
    return StorageService.getSignedUrl(doc.storedFilename);
  }

  static async acceptUpdateRequest(id: string, actor: ActorContext) {
    return prisma.$transaction(async (tx) => {
      const request = await tx.updateRequest.findUnique({ where: { id } });
      if (!request) throw new Error("Update request not found.");
      if (request.status !== 'PENDING') throw new Error(`Cannot accept request in ${request.status} status.`);

      const updateData = request.updateData as any;
      const employeeDataToUpdate: any = {};

      if (request.updateCategory === 'BANK_DETAILS') {
        if (updateData.accountHolderName) employeeDataToUpdate.accountHolderName = updateData.accountHolderName;
        if (updateData.bankName) employeeDataToUpdate.bankName = updateData.bankName;
        if (updateData.accountNumber) employeeDataToUpdate.accountNumber = updateData.accountNumber;
        if (updateData.ifsc) employeeDataToUpdate.ifsc = updateData.ifsc;
        if (updateData.micr) employeeDataToUpdate.micr = updateData.micr;
      } else if (request.updateCategory === 'MOBILE_NUMBER') {
        const existing = await tx.employee.findUnique({ where: { mobile: updateData.mobile } });
        if (existing && existing.id !== request.employeeId) throw new Error("Mobile number already registered to another employee.");
        employeeDataToUpdate.mobile = updateData.mobile;
      } else if (request.updateCategory === 'AADHAR_DETAILS') {
        const existing = await tx.employee.findUnique({ where: { aadhaar: updateData.aadhaar } });
        if (existing && existing.id !== request.employeeId) throw new Error("Aadhaar already registered to another employee.");
        employeeDataToUpdate.aadhaar = updateData.aadhaar;
      }

      // Safely apply changes to Employee if applicable
      if (Object.keys(employeeDataToUpdate).length > 0) {
        await tx.employee.update({
          where: { id: request.employeeId },
          data: employeeDataToUpdate
        });
      }

      // Migrate Documents from UpdateRequest to Official Employee Record
      const updateDocs = await tx.updateDocument.findMany({ where: { updateRequestId: id } });
      if (updateDocs.length > 0) {
        const typesToReplace = [...new Set(updateDocs.map(d => d.type))];
        await tx.document.deleteMany({
          where: { employeeId: request.employeeId, type: { in: typesToReplace } }
        });

        for (const doc of updateDocs) {
          await tx.document.create({
            data: {
              id: crypto.randomUUID(),
              employeeId: request.employeeId,
              type: doc.type,
              storedFilename: doc.storedFilename,
              originalFilename: doc.originalFilename,
              mimeType: doc.mimeType,
              fileSize: doc.fileSize,
              fileExtension: doc.fileExtension
            }
          });
        }
      }

      const approvedRequest = await tx.updateRequest.update({
        where: { id },
        data: { status: 'APPROVED', updatedAt: new Date() }
      });

      await ActivityLogService.logAction({
        action: `UPDATE_REQUEST_APPROVED`,
        actor,
        target: { id: request.employeeId, name: `${request.firstName} ${request.surname}`, type: "EMPLOYEE" },
        changes: [{ field: "updateRequest", old: "PENDING", new: "APPROVED" }]
      });

      return approvedRequest;
    });
  }

  static async rejectUpdateRequest(id: string, reason: string, actor: ActorContext) {
    const request = await prisma.updateRequest.findUnique({ where: { id } });
    if (!request) throw new Error("Update request not found.");
    if (request.status !== 'PENDING') throw new Error(`Cannot reject request in ${request.status} status.`);

    const rejectedRequest = await prisma.updateRequest.update({
      where: { id },
      data: { status: 'REJECTED', rejectReason: reason, updatedAt: new Date() }
    });

    await ActivityLogService.logAction({
      action: `UPDATE_REQUEST_REJECTED`,
      actor,
      target: { id: request.employeeId, name: `${request.firstName} ${request.surname}`, type: "EMPLOYEE" },
      changes: [{ field: "rejectReason", old: null, new: reason }]
    });

    return rejectedRequest;
  }

  static async returnUpdateRequest(id: string, remark: string, actor: ActorContext) {
    const request = await prisma.updateRequest.findUnique({ where: { id } });
    if (!request) throw new Error("Update request not found.");
    if (request.status !== 'PENDING') throw new Error(`Cannot return request in ${request.status} status.`);

    const returnedRequest = await prisma.updateRequest.update({
      where: { id },
      data: { status: 'RETURNED_FOR_CORRECTION', correctionRemark: remark, updatedAt: new Date() }
    });

    await ActivityLogService.logAction({
      action: `UPDATE_REQUEST_RETURNED`,
      actor,
      target: { id: request.employeeId, name: `${request.firstName} ${request.surname}`, type: "EMPLOYEE" },
      changes: [{ field: "correctionRemark", old: null, new: remark }]
    });

    // Notify employee/supervisor
    PushService.sendNotification(
      returnedRequest.createdByUserId,
      "Update Request Returned",
      `Your update request for ${returnedRequest.firstName} needs correction: ${remark}`,
      { type: "UPDATE_REQUEST_RETURNED", employeeId: returnedRequest.employeeId },
      "UPDATE_REQUEST_RETURNED", 
      returnedRequest.employeeId 
    ).catch((e: any) => console.error("Push notification failed", e));

    return returnedRequest;
  }
}