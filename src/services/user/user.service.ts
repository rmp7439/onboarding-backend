import { prisma } from "../../config/prisma";
import bcrypt from "bcryptjs";
import { ActivityLogService, ActorContext } from "../logging/activity-log.service";

export class UserService {
  static async getUsers() {
    return prisma.user.findMany({
      select: {
        id: true,
        userId: true,
        name: true,
        mobile: true,
        active: true,
        isProtected: true,
        createdAt: true,
        updatedAt: true,
        units: {
          select: {
            unit: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  static async getMe(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { units: { include: { unit: true } } },
    });

    if (!user) throw new Error("User not found.");

    return {
      id: user.id,
      userId: user.userId,
      name: user.name,
      mobile: user.mobile,
      role: "SUPERVISOR",
      units: user.units.map((u) => ({ id: u.unit.id, name: u.unit.name })),
    };
  }

  static async getUserUnitNames(userId: string): Promise<string[]> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { units: { include: { unit: true } } },
    });
    if (!user) return [];
    return user.units.map((u) => u.unit.name);
  }

  static async checkUserHasUnitByName(userId: string, unitName: string) {
    const unitNames = await this.getUserUnitNames(userId);
    return unitNames.includes(unitName);
  }

  static async createUser(data: any, actor: ActorContext) {
    const existingMobile = await prisma.user.findUnique({
      where: { mobile: data.mobile },
    });
    if (existingMobile) throw new Error("Mobile number is already registered.");

    const existingUserId = await prisma.user.findUnique({
      where: { userId: data.userId },
    });
    if (existingUserId) throw new Error("User ID is already registered.");

    const hashedPassword = await bcrypt.hash(data.password, 10);

    const newUser = await prisma.user.create({
      data: {
        userId: data.userId,
        name: data.name,
        mobile: data.mobile,
        password: hashedPassword,
        active: data.active !== undefined ? data.active : true,
      },
      select: {
        id: true,
        userId: true,
        name: true,
        mobile: true,
        active: true,
        isProtected: true,
      },
    });

    await ActivityLogService.logAction({
      action: "USER_CREATED",
      actor,
      target: { id: newUser.id, name: newUser.name, type: "USER" },
      changes: [
        { field: "name", old: null, new: newUser.name },
        { field: "userId", old: null, new: newUser.userId },
        { field: "mobile", old: null, new: newUser.mobile }
      ]
    });

    return newUser;
  }

  static async updateUser(id: string, data: any, actor: ActorContext) {
    if (data.mobile) {
      const existing = await prisma.user.findUnique({
        where: { mobile: data.mobile },
      });
      if (existing && existing.id !== id)
        throw new Error("Mobile number is already registered.");
    }

    if (data.userId) {
      const existing = await prisma.user.findUnique({
        where: { userId: data.userId },
      });
      if (existing && existing.id !== id)
        throw new Error("User ID is already registered.");
    }

    const targetUser = await prisma.user.findUnique({ where: { id } });
    if (!targetUser) throw new Error("User not found.");

    const updateData = { ...data };

    if ("isProtected" in updateData) {
      delete updateData.isProtected;
    }

    if (updateData.password) {
      updateData.password = await bcrypt.hash(updateData.password, 10);
    }

    const updatedUser = await prisma.user.update({
      where: { id },
      data: updateData,
      select: {
        id: true,
        userId: true,
        name: true,
        mobile: true,
        active: true,
        isProtected: true,
      },
    });

    const changes = ActivityLogService.computeChanges(targetUser, updatedUser, ['password']);
    if (changes.length > 0) {
      await ActivityLogService.logAction({
        action: "USER_UPDATED",
        actor,
        target: { id: updatedUser.id, name: updatedUser.name, type: "USER" },
        changes,
      });
    }

    return updatedUser;
  }

  static async deleteUser(id: string, actor: ActorContext) {
    const user = await prisma.user.findUnique({ where: { id } });
    if (!user) throw new Error("User not found.");
    if (user.isProtected) {
      throw new Error(
        "This is a protected support account and cannot be deleted.",
      );
    }

    await prisma.user.delete({
      where: { id },
    });

    await ActivityLogService.logAction({
      action: "USER_DELETED",
      actor,
      target: { id: user.id, name: user.name, type: "USER" }
    });

    return true;
  }

  static async assignUnits(userId: string, unitIds: string[], actor: ActorContext) {
    const user = await prisma.user.findUnique({ 
      where: { id: userId },
      select: { id: true, name: true, units: { select: { unit: true } } }
    });
    
    if (!user) throw new Error("User not found.");

    const oldUnitsStr = user.units.map(u => u.unit.name).sort().join(', ') || "None";

    await prisma.$transaction([
      prisma.userUnit.deleteMany({
        where: { userId },
      }),
      prisma.userUnit.createMany({
        data: unitIds.map((unitId) => ({ userId, unitId })),
      }),
    ]);

    const updatedUser = await prisma.user.findUnique({
      where: { id: userId },
      // Return only public user fields (never the password hash).
      select: {
        id: true,
        userId: true,
        name: true,
        mobile: true,
        active: true,
        isProtected: true,
        createdAt: true,
        updatedAt: true,
        units: { select: { unit: true } },
      },
    });

    const newUnitsStr = updatedUser?.units.map(u => u.unit.name).sort().join(', ') || "None";

    if (oldUnitsStr !== newUnitsStr) {
      await ActivityLogService.logAction({
        action: "USER_UNITS_UPDATED",
        actor,
        target: { id: user.id, name: user.name, type: "USER" },
        changes: [{ field: "units", old: oldUnitsStr, new: newUnitsStr }]
      });
    }

    return updatedUser;
  }

  static async resetPassword(id: string, newPassword: string, actor: ActorContext) {
    const user = await prisma.user.findUnique({ where: { id } });
    if (!user) throw new Error("User not found.");
    if (user.isProtected) {
      throw new Error(
        "The password for this protected support account cannot be reset from the admin portal.",
      );
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);

    const updatedUser = await prisma.user.update({
      where: { id },
      data: { password: hashedPassword },
      select: {
        id: true,
        userId: true,
        name: true,
        mobile: true,
        active: true,
        isProtected: true,
      },
    });

    await ActivityLogService.logAction({
      action: "USER_PASSWORD_UPDATED",
      actor,
      target: { id: updatedUser.id, name: updatedUser.name, type: "USER" },
      changes: [{ field: "password", old: "***", new: "***" }]
    });

    return updatedUser;
  }
}