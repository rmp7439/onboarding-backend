import { prisma } from "../../config/prisma";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { env } from "../../config/env";
import { AppError } from "../../utils/AppError";

const KNOWN_WEAK_PASSWORDS = new Set([
  "changeme123!",
  "password123!",
  "admin123456!",
  "qwerty123456!",
]);

function validateBootstrapPassword(password: string | undefined): string {
  const trimmed = password?.trim() || "";
  if (!trimmed) {
    throw new Error(
      "FATAL: Initial DEV admin provisioning requires DEFAULT_ADMIN_PASSWORD to be explicitly configured.",
    );
  }

  const hasUpper = /[A-Z]/.test(trimmed);
  const hasLower = /[a-z]/.test(trimmed);
  const hasDigit = /\d/.test(trimmed);
  const hasSymbol = /[^A-Za-z0-9]/.test(trimmed);

  if (
    trimmed.length < 12 ||
    !hasUpper ||
    !hasLower ||
    !hasDigit ||
    !hasSymbol ||
    KNOWN_WEAK_PASSWORDS.has(trimmed.toLowerCase())
  ) {
    throw new Error(
      "FATAL: DEFAULT_ADMIN_PASSWORD does not meet minimum security requirements (minimum 12 characters with uppercase, lowercase, number, and symbol, and must not be a predictable default).",
    );
  }

  return trimmed;
}

export class AuthService {
  static async login(username: string, password: string) {
    const admin = await prisma.admin.findFirst({
      where: { username: { equals: username, mode: "insensitive" } },
    });

    if (!admin) {
      throw new Error("Invalid credentials");
    }

    if (!admin.active) {
      throw new Error(
        "Account has been disabled. Please contact the system owner.",
      );
    }

    const isValidPassword = await bcrypt.compare(password, admin.password);
    if (!isValidPassword) {
      throw new Error("Invalid credentials");
    }

    const token = jwt.sign(
      {
        id: admin.id,
        name: admin.name,
        username: admin.username,
        role: admin.role,
        accountType: "ADMIN",
      },
      env.JWT_SECRET,
      { expiresIn: "1d", algorithm: "HS256" },
    );

    return {
      token,
      user: {
        id: admin.id,
        name: admin.name,
        username: admin.username,
        role: admin.role,
      },
    };
  }

  static async userLogin(userId: string, password: string) {
    const user = await prisma.user.findUnique({ where: { userId } });

    if (!user || !user.active) {
      throw new Error("Invalid User ID or password.");
    }

    const isValidPassword = await bcrypt.compare(password, user.password);
    if (!isValidPassword) {
      throw new Error("Invalid User ID or password.");
    }

    const token = jwt.sign(
      {
        id: user.id,
        mobile: user.mobile,
        role: "SUPERVISOR",
        accountType: "USER",
      },
      env.JWT_SECRET,
      { expiresIn: "1d", algorithm: "HS256" },
    );

    return {
      token,
      user: {
        id: user.id,
        userId: user.userId,
        name: user.name,
        mobile: user.mobile,
        active: user.active,
      },
    };
  }

  static async employeeLogin(_mobile: string, _otp: string): Promise<never> {
    throw new AppError(
      "Employee OTP login is disabled. Please sign in using your User ID and password.",
      403,
    );
  }

  static async createInitialAdmin() {
    const adminCount = await prisma.admin.count();

    if (adminCount === 0) {
      const password = validateBootstrapPassword(
        process.env.DEFAULT_ADMIN_PASSWORD,
      );
      const hashedPassword = await bcrypt.hash(password, 10);

      await prisma.admin.create({
        data: {
          username: "dev",
          password: hashedPassword,
          name: "Rudra",
          role: "DEV",
        },
      });
      console.log(
        "[AuthService] Initial DEV account created with username 'dev'.",
      );
    } else {
      const devCount = await prisma.admin.count({ where: { role: "DEV" } });

      if (devCount === 0) {
        const firstAdmin = await prisma.admin.findFirst({
          orderBy: { createdAt: "asc" },
        });

        if (firstAdmin) {
          await prisma.admin.update({
            where: { id: firstAdmin.id },
            data: { role: "DEV" },
          });
          console.log(`[AuthService] Migrated initial admin to DEV role.`);
        }
      }
    }
  }

  static async changeAdminPassword(
    adminId: string,
    currentPassword: string,
    newPassword: string,
  ) {
    const admin = await prisma.admin.findUnique({ where: { id: adminId } });
    if (!admin) throw new Error("Admin not found");

    const isValidPassword = await bcrypt.compare(
      currentPassword,
      admin.password,
    );
    if (!isValidPassword) throw new Error("Incorrect current password.");

    const hashedNewPassword = await bcrypt.hash(newPassword, 10);
    await prisma.admin.update({
      where: { id: adminId },
      data: { password: hashedNewPassword },
    });
  }
}