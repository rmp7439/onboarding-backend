import { prisma } from "../../config/prisma";
import { Employee, EmployeeStatus, Prisma } from "@prisma/client";
import {
  ActivityLogService,
  ActorContext,
} from "../logging/activity-log.service";
import { StorageService } from "../storage/storage.service";
import { EmailService } from "../email/email.service";
import { PushService } from "../notifications/push.service";

type EmployeeWithRejectReason = Employee & {
  rejectReason?: string | null;
};

export class EmployeeService {
  static async registerEmployee(
    data: Prisma.EmployeeCreateInput,
    createdByUserId?: string,
  ): Promise<Employee> {
    
    // FIX: Sanitize and strictly enforce non-blank Aadhaar
    data.aadhaar = typeof data.aadhaar === 'string' ? data.aadhaar.trim() : "";
    if (!data.aadhaar) {
      throw new Error("Aadhaar number is required.");
    }

    // FIX: Sanitize PAN so empty string becomes null
    if (typeof data.pan === 'string') {
      data.pan = data.pan.trim() || null;
    }

    const orConditions: any[] = [
      { mobile: data.mobile },
      { aadhaar: data.aadhaar },
    ];

    if (data.pan) {
      orConditions.push({ pan: data.pan });
    }

    const existingEmployee = await prisma.employee.findFirst({
      where: {
        OR: orConditions,
      },
    });

    if (existingEmployee) {
      if (existingEmployee.mobile === data.mobile)
        throw new Error("Mobile number already registered.");
      if (existingEmployee.aadhaar === data.aadhaar)
        throw new Error("Aadhaar already registered.");
      if (data.pan && existingEmployee.pan === data.pan)
        throw new Error("PAN already registered.");
    }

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

    // Trigger Admin Notification Email
    EmailService.sendAdminNotification(
      "New Onboarding Application Received",
      `You have received an application of ${newEmployee.firstName} ${newEmployee.surname} from ${newEmployee.unit} for your approval.`
    ).catch(e => console.error("Email notification failed:", e));

    return newEmployee;
  }

  static async deleteEmployee(id: string, actor: ActorContext): Promise<void> {
    const employee = await prisma.employee.findUnique({
      where: { id },
      include: { documents: true },
    });

    if (!employee) throw new Error("Employee not found.");

    // Gather file paths to delete from cloud/local storage
    const filePaths: string[] = [];
    if (employee.selfieFilename) filePaths.push(employee.selfieFilename);
    employee.documents.forEach((doc) => {
      if (doc.storedFilename) filePaths.push(doc.storedFilename);
    });

    // Execute database removal inside a transaction
    await prisma.$transaction(async (tx) => {
      await tx.employee.delete({ where: { id } });
    });

    // Cleanup physical files
    if (filePaths.length > 0) {
      for (const path of filePaths) {
        try {
          await StorageService.delete(path);
        } catch (e) {
          console.error(`Storage cleanup failed for ${path}`, e);
        }
      }
    }

    // Permanent Audit Log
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
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { units: { include: { unit: true } } },
    });

    if (!user || user.units.length === 0) return [];

    const unitNames = user.units.map((u) => u.unit.name);

    return prisma.employee.findMany({
      where: { createdByUserId: userId, unit: { in: unitNames } },
      orderBy: { uploadedAt: "desc" },
      select: {
        id: true,
        firstName: true,
        surname: true,
        employeeCode: true,
        mobile: true,
        status: true,
        uploadedAt: true,
        updatedAt: true,
        joiningDate: true, // Appended field for Application Filtering
      },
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
    const employee = await this.getEmployeeById(id);

    // FIX: Sanitize and enforce Aadhaar
    if (data.aadhaar !== undefined) {
      data.aadhaar = typeof data.aadhaar === 'string' ? data.aadhaar.trim() : "";
      if (!data.aadhaar) throw new Error("Aadhaar number is required.");
    }

    // FIX: Sanitize PAN to null if blank
    if (data.pan !== undefined && typeof data.pan === 'string') {
      data.pan = data.pan.trim() || null;
    }

    const orConditions = [];
    if (data.mobile && data.mobile !== employee.mobile)
      orConditions.push({ mobile: data.mobile as string });
    if (data.aadhaar && data.aadhaar !== employee.aadhaar)
      orConditions.push({ aadhaar: data.aadhaar as string });
    if (data.pan && data.pan !== employee.pan)
      orConditions.push({ pan: data.pan as string });

    if (orConditions.length > 0) {
      const existing = await prisma.employee.findFirst({
        where: { OR: orConditions },
      });
      if (existing) {
        if (data.mobile && existing.mobile === data.mobile)
          throw new Error("Mobile number already registered.");
        if (data.aadhaar && existing.aadhaar === data.aadhaar)
          throw new Error("Aadhaar already registered.");
        if (data.pan && existing.pan === data.pan)
          throw new Error("PAN already registered.");
      }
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

  static async searchEmployees(query: string) {
    const employees = await prisma.employee.findMany({
      where: {
        OR: [
          { firstName: { contains: query, mode: "insensitive" } },
          { surname: { contains: query, mode: "insensitive" } },
          { employeeCode: { contains: query, mode: "insensitive" } },
          { mobile: { contains: query } },
          { aadhaar: { contains: query } },
        ],
      },
      take: 20,
      orderBy: { uploadedAt: "desc" },
    });

    return employees.map((emp) => ({
      id: emp.id,
      firstName: emp.firstName,
      surname: emp.surname,
      employeeCode: emp.employeeCode,
      status: emp.status,
      rejectReason: (emp as EmployeeWithRejectReason).rejectReason,
      mobile: emp.mobile,
    }));
  }

  static async getAllEmployees(searchQuery?: string): Promise<Employee[]> {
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

    if (searchQuery) {
      where.OR = [
        { firstName: { contains: searchQuery, mode: "insensitive" } },
        { surname: { contains: searchQuery, mode: "insensitive" } },
        { employeeCode: { contains: searchQuery, mode: "insensitive" } },
        { mobile: { contains: searchQuery } },
      ];
    }

    return prisma.employee.findMany({
      where,
      orderBy: { uploadedAt: "desc" },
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

    // Trigger Push Notification for App Owner
    if (updatedEmployee.createdByUserId && (status === "APPROVED" || status === "REJECTED")) {
      const title = status === "APPROVED" ? "Application Approved" : "Application Rejected";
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
        id
      ).catch(e => console.error("Push notification failed:", e));
    }

    return updatedEmployee;
  }

  static async updateEmployeeCode(
    id: string,
    employeeCode: string,
  ): Promise<Employee> {
    await this.getEmployeeById(id);
    const codeExists = await prisma.employee.findUnique({
      where: { employeeCode },
    });
    
    if (codeExists && codeExists.id !== id) {
      throw new Error("Employee code is already in use by another employee.");
    }
      
    const updatedEmployee = await prisma.employee.update({ 
      where: { id }, 
      data: { employeeCode } 
    });

    // Trigger Push Notification for App Owner
    if (updatedEmployee.createdByUserId) {
      PushService.sendNotification(
        updatedEmployee.createdByUserId,
        "Employee Code Assigned",
        `Employee code ${employeeCode} has been assigned to ${updatedEmployee.firstName} ${updatedEmployee.surname}.`,
        { type: "EMPLOYEE_CODE_ASSIGNED", employeeId: id },
        "EMPLOYEE_CODE_ASSIGNED",
        id
      ).catch(e => console.error("Push notification failed:", e));
    }

    return updatedEmployee;
  }

  static async adminUpdateEmployee(
    id: string,
    data: Prisma.EmployeeUpdateInput,
    actor: ActorContext,
  ): Promise<Employee> {
    const employee = await this.getEmployeeById(id);

    // FIX: Sanitize and enforce Aadhaar
    if (data.aadhaar !== undefined) {
      data.aadhaar = typeof data.aadhaar === 'string' ? data.aadhaar.trim() : "";
      if (!data.aadhaar) throw new Error("Aadhaar number is required.");
    }

    // FIX: Sanitize PAN to null if blank
    if (data.pan !== undefined && typeof data.pan === 'string') {
      data.pan = data.pan.trim() || null;
    }

    const orConditions = [];
    if (data.mobile && data.mobile !== employee.mobile)
      orConditions.push({ mobile: data.mobile as string });
    if (data.aadhaar && data.aadhaar !== employee.aadhaar)
      orConditions.push({ aadhaar: data.aadhaar as string });
    if (data.pan && data.pan !== employee.pan)
      orConditions.push({ pan: data.pan as string });

    if (orConditions.length > 0) {
      const existing = await prisma.employee.findFirst({
        where: { OR: orConditions },
      });

      if (existing) {
        if (data.mobile && existing.mobile === data.mobile)
          throw new Error("Mobile number already registered.");
        if (data.aadhaar && existing.aadhaar === data.aadhaar)
          throw new Error("Aadhaar already registered.");
        if (data.pan && existing.pan === data.pan)
          throw new Error("PAN already registered.");
      }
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