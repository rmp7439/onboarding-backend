import { prisma } from "../../config/prisma";
import { Employee, EmployeeStatus, Prisma } from "@prisma/client";
import {
  ActivityLogService,
  ActorContext,
} from "../logging/activity-log.service";
import { StorageService } from "../storage/storage.service";
import { EmailService } from "../email/email.service";
import { PushService } from "../notifications/push.service";
import { logger } from "../../utils/logger";
import { UserService } from "../user/user.service";
import { AppError } from "../../utils/AppError";
import crypto from "crypto";

interface RequestUserContext {
  id: string;
  role: string;
}

const isSupervisorRole = (role?: string) =>
  role === "SUPERVISOR" || role === "USER";

const isAdminRole = (role?: string) =>
  role === "DEV" || role === "SUPER_ADMIN" || role === "ADMIN";

type EmployeeWithRejectReason = Employee & {
  rejectReason?: string | null;
};

// Preserve the original single-field searches, and match each word of a
// multi-word name across the first-name and surname fields.
function employeeSearchFilters(query: string, includeAadhaar = false): Prisma.EmployeeWhereInput[] {
  const normalized = query.trim().replace(/\s+/g, " ");
  const nameMatches = (value: string): Prisma.EmployeeWhereInput[] => [
    { firstName: { contains: value, mode: "insensitive" } },
    { surname: { contains: value, mode: "insensitive" } },
  ];
  const filters: Prisma.EmployeeWhereInput[] = [
    ...nameMatches(normalized),
    { employeeCode: { contains: normalized, mode: "insensitive" } },
    { mobile: { contains: normalized } },
  ];
  if (includeAadhaar) filters.push({ aadhaar: { contains: normalized } });

  const words = normalized.split(" ");
  if (words.length > 1) {
    filters.push({ AND: words.map(word => ({ OR: nameMatches(word) })) });
  }
  return filters;
}

// File references are server-owned; only upload services may assign them.
function rejectStorageFields(data: object) {
  for (const key of ["selfieFilename", "selfieMimeType", "selfieSize", "documents", "UpdateRequest", "id"]) {
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      throw new AppError("Storage metadata cannot be supplied directly.", 400);
    }
  }
}

export class EmployeeService {
  static async registerEmployee(
    data: Prisma.EmployeeCreateInput,
    createdByUserId?: string,
  ): Promise<Employee> {
    rejectStorageFields(data);
    data.aadhaar =
      typeof data.aadhaar === "string" && data.aadhaar.trim() !== ""
        ? data.aadhaar.trim()
        : null;
    data.pan =
      typeof data.pan === "string" && data.pan.trim() !== ""
        ? data.pan.trim()
        : null;

    if (
      !data.unit ||
      data.unit === "" ||
      data.unit === "N/A" ||
      data.unit === "Developer" ||
      data.unit === "Demo Unit A" ||
      data.unit === "Demo Unit B"
    ) {
      const devUnit = await prisma.unit.findUnique({
        where: { name: "Development" },
      });
      if (!devUnit)
        throw new Error("Development Unit not found in the database.");
      data.unit = devUnit.name;
    }

    const dateOfBirth = new Date(data.dateOfBirth);
    const joiningDate = new Date(data.joiningDate);

    const newEmployee = await prisma.employee.create({
      data: {
        ...data,
        createdBy: createdByUserId
          ? { connect: { id: createdByUserId } }
          : undefined,
        dateOfBirth,
        joiningDate,
        status: EmployeeStatus.PENDING,
        employeeCode: null,
      },
    });

    EmailService.sendAdminNotification(
      "New Onboarding Application Received",
      `You have received an application of ${newEmployee.firstName} ${newEmployee.surname} from ${newEmployee.unit} for your approval.`,
    ).catch((e: any) =>
      logger.error(
        "Registration admin email notification failed:",
        e?.message || e,
      ),
    );

    return newEmployee;
  }

  static async assertSupervisorAccess(
    user: RequestUserContext | undefined,
    unit: string | null | undefined,
  ): Promise<void> {
    if (!user || !user.role) {
      throw new AppError("Forbidden: Access denied.", 403);
    }
    if (isAdminRole(user.role)) return;
    if (!isSupervisorRole(user.role)) {
      throw new AppError("Forbidden: Access denied.", 403);
    }

    const normalizedUnit = typeof unit === "string" ? unit.trim() : "";
    if (!normalizedUnit) {
      throw new AppError(
        "Forbidden: You do not have access to this application.",
        403,
      );
    }
    const assignedUnits = await UserService.getUserUnitNames(user.id);
    if (!assignedUnits.includes(normalizedUnit)) {
      throw new AppError(
        "Forbidden: This application belongs to a unit not assigned to your account.",
        403,
      );
    }
  }

  static async getEmployeesByCode(
    employeeCode: string,
    user?: RequestUserContext,
  ) {
    const normalizedCode = employeeCode.trim();
    if (!normalizedCode) return [];

    const where: Prisma.EmployeeWhereInput = {
      employeeCode: { equals: normalizedCode, mode: "insensitive" },
    };

    if (user && isSupervisorRole(user.role)) {
      const assignedUnits = await UserService.getUserUnitNames(user.id);
      if (assignedUnits.length === 0) return [];
      where.unit = { in: assignedUnits };
    }

    return prisma.employee.findMany({
      where,
      orderBy: [{ joiningDate: "desc" }, { uploadedAt: "desc" }],
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        surname: true,
        fatherName: true,
        motherName: true,
        unit: true,
        joiningDate: true,
        status: true,
        mobile: true,
        uploadedAt: true,
      },
    });
  }

  static async requestUpdate(data: any, actor: ActorContext) {
    const {
      employeeId,
      employeeCode,
      firstName,
      surname,
      fatherName,
      updateFor,
      bank,
      mobile,
      aadhaar,
      other,
    } = data;

    const normalizedCode =
      typeof employeeCode === "string" ? employeeCode.trim() : "";

    let employee: Employee | null = null;

    if (employeeId && String(employeeId).trim() !== "") {
      employee = await prisma.employee.findUnique({
        where: { id: String(employeeId).trim() },
      });
      if (!employee) throw new AppError("Employee application not found.", 404);

      if (
        normalizedCode &&
        employee.employeeCode &&
        employee.employeeCode.toUpperCase() !== normalizedCode.toUpperCase()
      ) {
        throw new AppError(
          "Provided employee code does not match the selected application.",
          400,
        );
      }
    } else {
      if (!normalizedCode) {
        throw new AppError(
          "Employee ID or Employee Code is required.",
          400,
        );
      }

      const where: Prisma.EmployeeWhereInput = {
        employeeCode: { equals: normalizedCode, mode: "insensitive" },
      };

      if (isSupervisorRole(actor.role)) {
        const assignedUnits = await UserService.getUserUnitNames(actor.id);
        if (assignedUnits.length === 0) {
          throw new AppError(
            "Forbidden: No units are assigned to your account.",
            403,
          );
        }
        where.unit = { in: assignedUnits };
      }

      const matches = await prisma.employee.findMany({ where });

      if (matches.length === 0) {
        throw new AppError("Employee not found.", 404);
      }
      if (matches.length > 1) {
        throw new AppError(
          "Multiple applications share this employee code. Please select the exact application (employeeId is required).",
          409,
        );
      }

      employee = matches[0];
    }

    await this.assertSupervisorAccess(
      { id: actor.id, role: actor.role },
      employee.unit,
    );

    if (!employee) throw new Error("Employee not found.");

    let updateType: any;
    let description: string | null = null;
    const employeeUpdateData: any = {};
    const changes: any[] = [];

    if (updateFor === "Bank Details") {
      updateType = "BANK_DETAILS";
      employeeUpdateData.accountHolderName = bank.accountHolderName;
      employeeUpdateData.bankName = bank.bankName;
      employeeUpdateData.accountNumber = bank.accountNumber;
      employeeUpdateData.ifsc = bank.ifsc;
      employeeUpdateData.micr = bank.micr || null;

      changes.push({ field: "bankDetails", old: "***", new: "***" });
    } else if (updateFor === "Mobile Number") {
      updateType = "MOBILE_NUMBER";
      if (!mobile.mobile) throw new Error("Mobile number is required.");

      employeeUpdateData.mobile = mobile.mobile;
      changes.push({
        field: "mobile",
        old: employee.mobile,
        new: mobile.mobile,
      });
    } else if (updateFor === "Aadhar Details") {
      updateType = "AADHAR_DETAILS";
      if (!aadhaar.aadhaar) throw new Error("Aadhaar number is required.");

      employeeUpdateData.aadhaar = aadhaar.aadhaar;
      employeeUpdateData.nameAsPerAadhaar = aadhaar.nameAsPerAadhaar;
      employeeUpdateData.dob = aadhaar.dob;
      employeeUpdateData.address = aadhaar.address;

      changes.push({
        field: "aadhaar",
        old: employee.aadhaar,
        new: aadhaar.aadhaar,
      });
    } else if (updateFor === "Other Updates") {
      updateType = "OTHER_UPDATES";
      if (!other.description) throw new Error("Update description is required.");
      description = other.description;
      changes.push({ field: "otherUpdate", old: null, new: description });
    } else {
      throw new Error("Invalid update type.");
    }

    const updateRequest = await prisma.$transaction(async (tx) => {
      return await tx.updateRequest.create({
        data: {
          id: crypto.randomUUID(),
          employeeCode: employee.employeeCode || "",
          firstName: employee.firstName,
          surname: employee.surname,
          fatherName: employee.fatherName,
          motherName: employee.motherName || null,
          employeeId: employee.id,
          createdByUserId: actor.id,
          updateCategory: updateType,
          updateData: {
            ...employeeUpdateData,
            description,
          },
          status: "PENDING",
          updatedAt: new Date(),
        },
      });
    });

    await ActivityLogService.logAction({
      action: `UPDATE_REQUEST_SUBMITTED`,
      actor,
      target: {
        id: employee.id,
        name: `${employee.firstName} ${employee.surname}`,
        type: "EMPLOYEE",
      },
      changes,
    });

    EmailService.sendAdminNotification(
      `New Employee Update Request — ${employee.employeeCode || "Pending"} — ${updateType.replace(/_/g, " ")}`,
      `Employee Name: ${employee.firstName} ${employee.surname}\nEmployee Code: ${employee.employeeCode || "Pending"}\nUpdate Type: ${updateType.replace(/_/g, " ")}\nRequest ID: ${updateRequest.id}\nSubmitted At: ${new Date().toISOString()}\n\nPlease review this request in the Admin portal Updates section.`,
    ).catch((e) => logger.error("Admin notification email failed", e));

    return { employeeId: employee.id, updateRequestId: updateRequest.id };
  }

  static async deleteEmployee(id: string, actor: ActorContext): Promise<void> {
    const { employee, filePaths } = await prisma.$transaction(async (tx) => {
      const employee = await tx.employee.findUnique({
        where: { id },
        include: { documents: true, UpdateRequest: { include: { UpdateDocument: true } } },
      });
      if (!employee) throw new Error("Employee not found.");
      const paths = new Set<string>();
      if (employee.selfieFilename) paths.add(employee.selfieFilename);
      for (const doc of employee.documents) if (doc.storedFilename) paths.add(doc.storedFilename);
      for (const request of employee.UpdateRequest) {
        for (const doc of request.UpdateDocument) if (doc.storedFilename) paths.add(doc.storedFilename);
      }
      await tx.employee.delete({ where: { id } });
      return { employee, filePaths: Array.from(paths) };
    });

    for (const path of filePaths) {
      try {
        // Do not delete a legacy shared object that another surviving row references.
        const [documents, updates, selfies] = await Promise.all([
          prisma.document.count({ where: { storedFilename: path } }),
          prisma.updateDocument.count({ where: { storedFilename: path } }),
          prisma.employee.count({ where: { selfieFilename: path } }),
        ]);
        if (documents + updates + selfies === 0) await StorageService.delete(path);
      } catch {
        // No private path or signed URL in logs. Do not reclaim ledger bytes.
        logger.warn("Employee storage cleanup failed; operator reconciliation required");
      }
    }

    await ActivityLogService.logAction({
      action: "EMPLOYEE_DELETED",
      actor,
      target: {
        id: employee.id,
        name: `${employee.firstName} ${employee.surname}`,
        type: "EMPLOYEE",
      },
      changes: [{ field: "status", old: employee.status, new: "DELETED" }],
    });
  }

  static async getMyUnitEmployees(userId: string) {
    const unitNames = await UserService.getUserUnitNames(userId);
    if (unitNames.length === 0) return [];

    return prisma.employee.findMany({
      where: { createdByUserId: userId, unit: { in: unitNames } },
      orderBy: { uploadedAt: "desc" },
      select: {
        id: true,
        firstName: true,
        surname: true,
        employeeCode: true,
        unit: true,
        mobile: true,
        status: true,
        uploadedAt: true,
        updatedAt: true,
        joiningDate: true,
        rejectReason: true,
        correctionRemark: true,
      },
    });
  }

  static async getMyUpdateRequests(userId: string) {
    const unitNames = await UserService.getUserUnitNames(userId);
    if (unitNames.length === 0) return [];

    return prisma.updateRequest.findMany({
      where: {
        createdByUserId: userId,
        status: { in: ["RETURNED_FOR_CORRECTION", "REJECTED"] },
        Employee: { unit: { in: unitNames } },
      },
      include: {
        Employee: {
          select: {
            id: true,
            unit: true,
            joiningDate: true,
            status: true,
          },
        },
      },
      orderBy: { updatedAt: "desc" },
    });
  }

  static async getEmployeeProfile(id: string) {
    const employee = await this.getEmployeeById(id);
    return employee;
  }

  static async returnForCorrection(
    id: string,
    remark: string,
  ): Promise<Employee> {
    await this.getEmployeeById(id);
    return prisma.employee.update({
      where: { id },
      data: {
        status: EmployeeStatus.RETURNED_FOR_CORRECTION,
        correctionRemark: remark,
      },
    });
  }

  static async updateEmployee(
    id: string,
    data: Prisma.EmployeeUpdateInput,
  ): Promise<Employee> {
    rejectStorageFields(data);
    await this.getEmployeeById(id);

    if (data.aadhaar !== undefined) {
      data.aadhaar =
        typeof data.aadhaar === "string" && data.aadhaar.trim() !== ""
          ? data.aadhaar.trim()
          : null;
    }
    if (data.pan !== undefined) {
      data.pan =
        typeof data.pan === "string" && data.pan.trim() !== ""
          ? data.pan.trim()
          : null;
    }

    const updateData: any = { ...data };
    if (data.dateOfBirth)
      updateData.dateOfBirth = new Date(data.dateOfBirth as string | Date);
    if (data.joiningDate)
      updateData.joiningDate = new Date(data.joiningDate as string | Date);

    updateData.status = EmployeeStatus.PENDING;
    updateData.correctionRemark = null;
    updateData.rejectReason = null;

    return prisma.employee.update({
      where: { id },
      data: updateData,
    });
  }

  static async searchEmployees(query: string, user?: RequestUserContext) {
    if (!query.trim()) return [];
    const where: Prisma.EmployeeWhereInput = {
      OR: employeeSearchFilters(query, true),
    };

    if (user && isSupervisorRole(user.role)) {
      const assignedUnits = await UserService.getUserUnitNames(user.id);
      if (assignedUnits.length === 0) return [];
      where.unit = { in: assignedUnits };
    }

    const employees = await prisma.employee.findMany({
      where,
      take: 20,
      orderBy: { uploadedAt: "desc" },
    });

    return employees.map((emp) => ({
      id: emp.id,
      firstName: emp.firstName,
      surname: emp.surname,
      employeeCode: emp.employeeCode,
      unit: emp.unit,
      joiningDate: emp.joiningDate,
      uploadedAt: emp.uploadedAt,
      status: emp.status,
      rejectReason: (emp as EmployeeWithRejectReason).rejectReason,
      mobile: emp.mobile,
    }));
  }

  static async getAllEmployees(searchQuery?: string): Promise<(Employee & { createdBy: { name: string } | null })[]> {
    const devUnit = await prisma.unit.findUnique({
      where: { name: "Development" },
    });
    if (!devUnit) {
      throw new Error("Development Unit not found in the database.");
    }

    await prisma.employee.updateMany({
      where: {
        OR: [
          { unit: null },
          { unit: "" },
          { unit: "N/A" },
          { unit: "Developer" },
          { unit: "Demo Unit A" },
          { unit: "Demo Unit B" },
        ],
      },
      data: {
        unit: devUnit.name,
      },
    });

    const where: Prisma.EmployeeWhereInput = {};

    if (searchQuery?.trim()) {
      where.OR = employeeSearchFilters(searchQuery);
    }

    return prisma.employee.findMany({
      where,
      orderBy: { uploadedAt: "desc" },
      include: { createdBy: { select: { name: true } } },
    });
  }

  static async getEmployeeById(id: string): Promise<Employee> {
    const employee = await prisma.employee.findUnique({
      where: { id },
      include: { documents: true },
    });
    if (!employee) throw new Error("Employee not found.");
    return employee;
  }

  static async updateEmployeeStatus(
    id: string,
    status: EmployeeStatus,
    rejectReason: string | null = null,
  ): Promise<Employee> {
    await this.getEmployeeById(id);

    const updatedEmployee = await prisma.employee.update({
      where: { id },
      data: { status, rejectReason },
    });

    if (
      updatedEmployee.createdByUserId &&
      (status === "APPROVED" || status === "REJECTED")
    ) {
      const title =
        status === "APPROVED" ? "Application Approved" : "Application Rejected";
      let body = `Your onboarding application for ${updatedEmployee.firstName} ${updatedEmployee.surname} has been ${status.toLowerCase()}.`;

      if (status === "REJECTED" && rejectReason) {
        body += ` Reason: ${rejectReason}`;
      }

      PushService.sendNotification(
        updatedEmployee.createdByUserId,
        title,
        body,
        { type: `APPLICATION_${status}`, employeeId: id },
        `APPLICATION_${status}`,
        id,
      ).catch((e) => console.error("Push notification failed:", e));
    }

    return updatedEmployee;
  }

  static async updateEmployeeCode(
    id: string,
    employeeCode: string,
    actor?: ActorContext,
  ): Promise<Employee> {
    const existing = await this.getEmployeeById(id);
    const normalizedCode = employeeCode.trim().toUpperCase();

    const updatedEmployee = await prisma.employee.update({
      where: { id },
      data: { employeeCode: normalizedCode },
    });

    if (actor) {
      await ActivityLogService.logAction({
        action: "EMPLOYEE_CODE_ASSIGNED",
        actor,
        target: {
          id: updatedEmployee.id,
          name: `${updatedEmployee.firstName} ${updatedEmployee.surname}`,
          type: "EMPLOYEE",
        },
        changes: [
          {
            field: "employeeCode",
            old: existing.employeeCode ?? null,
            new: normalizedCode,
          },
        ],
      });
    }

    if (updatedEmployee.createdByUserId) {
      PushService.sendNotification(
        updatedEmployee.createdByUserId,
        "Employee Code Assigned",
        `Employee code ${normalizedCode} has been assigned to ${updatedEmployee.firstName} ${updatedEmployee.surname}.`,
        { type: "EMPLOYEE_CODE_ASSIGNED", employeeId: id },
        "EMPLOYEE_CODE_ASSIGNED",
        id,
      ).catch((e) => console.error("Push notification failed:", e));
    }

    return updatedEmployee;
  }

  static async adminUpdateEmployee(
    id: string,
    data: Prisma.EmployeeUpdateInput,
    actor: ActorContext,
  ): Promise<Employee> {
    rejectStorageFields(data);
    const employee = await this.getEmployeeById(id);

    if (data.aadhaar !== undefined) {
      data.aadhaar =
        typeof data.aadhaar === "string" && data.aadhaar.trim() !== ""
          ? data.aadhaar.trim()
          : null;
    }
    if (data.pan !== undefined) {
      data.pan =
        typeof data.pan === "string" && data.pan.trim() !== ""
          ? data.pan.trim()
          : null;
    }

    const updateData: any = { ...data };

    if (data.dateOfBirth)
      updateData.dateOfBirth = new Date(data.dateOfBirth as string | Date);

    if (data.joiningDate)
      updateData.joiningDate = new Date(data.joiningDate as string | Date);

    const updatedEmployee = await prisma.employee.update({
      where: { id },
      data: updateData,
    });

    const changes = ActivityLogService.computeChanges(
      employee,
      updatedEmployee,
    );
    if (changes.length > 0) {
      await ActivityLogService.logAction({
        action: "EMPLOYEE_UPDATED",
        actor,
        target: {
          id: updatedEmployee.id,
          name: `${updatedEmployee.firstName} ${updatedEmployee.surname}`,
          type: "EMPLOYEE",
        },
        changes,
      });
    }

    return updatedEmployee;
  }
}