import { RequestHandler } from "express";
import { EmployeeService } from "../services/employee/employee.service";
import { StorageService } from "../services/storage/storage.service";
import { UserService } from "../services/user/user.service";
import { ActivityLogService } from "../services/logging/activity-log.service";

export const register: RequestHandler = async (req, res): Promise<void> => {
  try {
    const user = (req as any).user;

    // Strict Backend Validation
    if (user && (user.role === "USER" || user.role === "SUPERVISOR")) {
      const hasUnit = await UserService.checkUserHasUnitByName(
        user.id,
        req.body.unit,
      );
      if (!hasUnit) {
        res.status(403).json({
          success: false,
          error:
            "Forbidden: The selected Unit is not assigned to your account.",
        });
        return;
      }
    }

    // Capture the ID if the creator is a mobile supervisor/user
    const createdByUserId = (user && (user.role === "SUPERVISOR" || user.role === "USER")) ? user.id : undefined;

    // Pass createdByUserId to the service
    const employee = await EmployeeService.registerEmployee(req.body, createdByUserId);
    res.status(201).json({ success: true, data: employee });
  } catch (error: any) {
    const statusCode = error.message.includes("already") ? 409 : 400;
    res.status(statusCode).json({ success: false, error: error.message });
  }
};

export const getMyApplications: RequestHandler = async (
  req,
  res,
): Promise<void> => {
  try {
    const userId = (req as any).user.id;
    const employees = await EmployeeService.getMyUnitEmployees(userId);
    res.status(200).json({ success: true, data: employees });
  } catch (error: any) {
    res
      .status(500)
      .json({ success: false, error: "Failed to fetch applications." });
  }
};

export const getEmployees: RequestHandler = async (req, res): Promise<void> => {
  try {
    const search = req.query.search ? String(req.query.search) : undefined;
    const employees = await EmployeeService.getAllEmployees(search);
    res.status(200).json({ success: true, data: employees });
  } catch (error: any) {
    res
      .status(500)
      .json({ success: false, error: "Failed to fetch employees" });
  }
};

export const returnForCorrection: RequestHandler = async (
  req,
  res,
): Promise<void> => {
  try {
    const { remark } = req.body;
    const updatedEmployee = await EmployeeService.returnForCorrection(
      String(req.params.id),
      remark,
    );
    res.status(200).json({ success: true, data: updatedEmployee });
  } catch (error: any) {
    const statusCode = error.message.includes("not found") ? 404 : 400;
    res.status(statusCode).json({ success: false, error: error.message });
  }
};

export const updateEmployee: RequestHandler = async (
  req,
  res,
): Promise<void> => {
  try {
    const user = (req as any).user;
    const id = String(req.params.id);

    if (user && (user.role === "USER" || user.role === "SUPERVISOR")) {
      const existing = await EmployeeService.getEmployeeById(id);
      await EmployeeService.assertSupervisorAccess(user, existing.unit);

      const hasTargetUnit = await UserService.checkUserHasUnitByName(
        user.id,
        req.body.unit,
      );
      if (!hasTargetUnit) {
        res.status(403).json({
          success: false,
          error:
            "Forbidden: The selected Unit is not assigned to your account.",
        });
        return;
      }
    }

    const employee = await EmployeeService.updateEmployee(id, req.body);

    res.status(200).json({
      success: true,
      data: employee,
    });
  } catch (error: any) {
    const statusCode =
      error.statusCode ||
      (error.message.includes("already")
        ? 409
        : error.message.includes("not found")
          ? 404
          : 400);
    res.status(statusCode).json({ success: false, error: error.message });
  }
};

export const getEmployeeProfile: RequestHandler = async (
  req,
  res,
): Promise<void> => {
  try {
    const id = String(req.params.id);
    const user = (req as any).user;
    const profile = await EmployeeService.getEmployeeProfile(id);

    await EmployeeService.assertSupervisorAccess(user, profile.unit);

    const selfieUrl = profile.selfieFilename
      ? await StorageService.getSignedUrl(profile.selfieFilename)
      : null;

    res.status(200).json({
      success: true,
      data: {
        ...profile,
        selfieUrl,
      },
    });
  } catch (error: any) {
    const statusCode = error.statusCode || 404;
    res.status(statusCode).json({
      success: false,
      error: error.message,
    });
  }
};

export const getEmployeeById: RequestHandler = async (
  req,
  res,
): Promise<void> => {
  try {
    const id = String(req.params.id);
    const employee = await EmployeeService.getEmployeeById(id);

    const selfieUrl = employee.selfieFilename
      ? await StorageService.getSignedUrl(employee.selfieFilename)
      : null;

    res.status(200).json({
      success: true,
      data: {
        ...employee,
        selfieUrl,
      },
    });
  } catch (error: any) {
    res.status(404).json({
      success: false,
      error: error.message,
    });
  }
};

export const searchEmployees: RequestHandler = async (
  req,
  res,
): Promise<void> => {
  try {
    const query = String(req.query.q || "");
    if (!query) {
      res.status(200).json({ success: true, data: [] });
      return;
    }
    const user = (req as any).user;
    const results = await EmployeeService.searchEmployees(query, user);
    res.status(200).json({ success: true, data: results });
  } catch (error: any) {
    res
      .status(500)
      .json({ success: false, error: "Failed to search employees." });
  }
};

export const getEmployeesByCode: RequestHandler = async (
  req,
  res,
): Promise<void> => {
  try {
    const code = String(req.params.code || "").trim();
    if (!code) {
      res.status(400).json({ success: false, error: "Employee code is required." });
      return;
    }
    const user = (req as any).user;
    const results = await EmployeeService.getEmployeesByCode(code, user);
    res.status(200).json({ success: true, data: results });
  } catch (error: any) {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      success: false,
      error: error.message || "Failed to look up applications by employee code.",
    });
  }
};

export const updateStatus: RequestHandler = async (req, res): Promise<void> => {
  try {
    const { id, status, rejectReason } = req.body;
    const updatedEmployee = await EmployeeService.updateEmployeeStatus(
      String(id),
      status,
      rejectReason,
    );
    res.status(200).json({ success: true, data: updatedEmployee });
  } catch (error: any) {
    const statusCode = error.message.includes("not found") ? 404 : 400;
    res.status(statusCode).json({ success: false, error: error.message });
  }
};

export const updateCode: RequestHandler = async (req, res): Promise<void> => {
  try {
    const { id, employeeCode } = req.body;
    const admin = (req as any).admin || (req as any).user;
    const actorContext = admin
      ? {
          id: admin.id,
          name: admin.name || admin.username || "unknown",
          username: admin.username || "unknown",
          role: admin.role || "unknown",
          ip: req.ip,
          userAgent: req.get("User-Agent"),
        }
      : undefined;

    const updatedEmployee = await EmployeeService.updateEmployeeCode(
      String(id),
      employeeCode,
      actorContext,
    );
    res.status(200).json({ success: true, data: updatedEmployee });
  } catch (error: any) {
    const statusCode =
      error.statusCode || (error.message.includes("not found") ? 404 : 400);
    res.status(statusCode).json({ success: false, error: error.message });
  }
};

export const adminUpdateEmployee: RequestHandler = async (
  req,
  res,
): Promise<void> => {
  try {
    const admin = (req as any).admin;
    const actorContext = {
      id: admin.id,
      name: admin.name,
      username: admin.username,
      role: admin.role,
      ip: req.ip,
      userAgent: req.get("User-Agent"),
    };

    const employee = await EmployeeService.adminUpdateEmployee(
      String(req.params.id),
      req.body,
      actorContext,
    );

    res.status(200).json({
      success: true,
      data: employee,
    });
  } catch (error: any) {
    const statusCode = error.message.includes("already")
      ? 409
      : error.message.includes("not found")
        ? 404
        : 400;
    res.status(statusCode).json({ success: false, error: error.message });
  }
};

export const deleteEmployee: RequestHandler = async (req, res): Promise<void> => {
  const admin = (req as any).admin || (req as any).user;
  
  const actorContext = {
    id: admin?.id || "unknown",
    name: admin?.name || "unknown",
    username: admin?.username || "unknown",
    role: admin?.role || "unknown",
    ip: req.ip,
    userAgent: req.get("User-Agent"),
  };

  // Strict Authorization Constraint
  if (actorContext.role !== "DEV" && actorContext.role !== "SUPER_ADMIN") {
    res.status(403).json({ 
      success: false, 
      error: "Forbidden: You do not have permission to delete employee records." 
    });
    return;
  }

  try {
    await EmployeeService.deleteEmployee(String(req.params.id), actorContext);
    res.status(200).json({ success: true, data: { deleted: true } });
  } catch (error: any) {
    // Log Failed Attempt
    await ActivityLogService.logAction({
      action: "EMPLOYEE_DELETE_FAILED",
      actor: actorContext,
      target: { id: String(req.params.id), name: "Unknown", type: "EMPLOYEE" },
      changes: [{ field: "reason", old: null, new: error.message }],
    });

    const statusCode = error.message.includes("not found") ? 404 : 400;
    res.status(statusCode).json({ success: false, error: error.message });
  }
};

export const requestUpdate: RequestHandler = async (
  req,
  res,
): Promise<void> => {
  try {
    const user = (req as any).user;
    const actorContext = {
      id: user.id,
      name: user.name || user.username || "Supervisor",
      username: user.username || user.mobile || user.id,
      role: user.role,
      ip: req.ip,
      userAgent: req.get("User-Agent"),
    };

    const result = await EmployeeService.requestUpdate(req.body, actorContext);
    res.status(200).json({ success: true, data: result });
  } catch (error: any) {
    const statusCode =
      error.statusCode ||
      (error.message.includes("not found")
        ? 404
        : error.message.includes("already") ||
            error.message.includes("conflict") ||
            error.message.includes("Multiple applications")
          ? 409
          : 400);
    res.status(statusCode).json({ success: false, error: error.message });
  }
};

export const getMyUpdateRequests: RequestHandler = async (req, res): Promise<void> => {
  try {
    const userId = (req as any).user.id;
    const requests = await EmployeeService.getMyUpdateRequests(userId);
    res.status(200).json({ success: true, data: requests });
  } catch (error: any) {
    res.status(500).json({ success: false, error: "Failed to fetch update requests." });
  }
};