import { externalDeliveryAllowed } from "../../config/runtimeIsolation";
import { prisma } from "../../config/prisma";
import { EmailService } from "../email/email.service";
import { logger } from "../../utils/logger";

export class ReminderService {
  static async runDailyPendingReminder(): Promise<{
    success: boolean;
    sent: boolean;
    reason?: string;
    count?: number;
    emailId?: string;
    duration?: number;
  }> {
    if (!externalDeliveryAllowed()) return { success: true, sent: false, reason: "local_delivery_disabled" };
    const startTime = Date.now();
    const now = new Date();
    const jobKey = "DAILY_PENDING_REMINDER";

    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });

    const parts = formatter.formatToParts(now);
    const dateMap = parts.reduce((acc, part) => {
      acc[part.type] = part.value;
      return acc;
    }, {} as Record<string, string>);

    const istDateStr = `${dateMap.year}-${dateMap.month}-${dateMap.day}`;
    const startOfTodayIST = new Date(`${istDateStr}T00:00:00.000+05:30`);

    let claimSuccess = false;
    const staleThreshold = new Date(Date.now() - 10 * 60 * 1000);

    const executionRecord = await prisma.dailyJobExecution.findUnique({
      where: { jobKey_executionDate: { jobKey, executionDate: istDateStr } },
    });

    if (executionRecord) {
      if (executionRecord.status === "SENT") {
        logger.info(`Result: SKIPPED_ALREADY_SENT. Execution date: ${istDateStr}`);
        return { success: true, sent: false, reason: "already_sent_today" };
      }
      if (executionRecord.status === "PENDING") {
        if (executionRecord.updatedAt < staleThreshold) {
          const updated = await prisma.dailyJobExecution.updateMany({
            where: { id: executionRecord.id, status: "PENDING", updatedAt: executionRecord.updatedAt },
            data: { updatedAt: new Date() },
          });
          if (updated.count > 0) claimSuccess = true;
        } else {
          logger.info(`Result: SKIPPED_ALREADY_PROCESSING. Execution date: ${istDateStr}`);
          return { success: true, sent: false, reason: "already_processing" };
        }
      }
      if (executionRecord.status === "FAILED") {
        const updated = await prisma.dailyJobExecution.updateMany({
          where: { id: executionRecord.id, status: "FAILED" },
          data: { status: "PENDING", updatedAt: new Date() },
        });
        if (updated.count > 0) claimSuccess = true;
      }
    } else {
      try {
        await prisma.dailyJobExecution.create({
          data: { jobKey, executionDate: istDateStr, status: "PENDING" },
        });
        claimSuccess = true;
      } catch (e: any) {
        if (e.code === "P2002") {
          return { success: true, sent: false, reason: "already_processing_concurrent" };
        }
        throw e;
      }
    }

    if (!claimSuccess) {
      return { success: true, sent: false, reason: "lock_claim_failed" };
    }

    try {
      const count = await prisma.employee.count({
        where: {
          status: "PENDING",
          uploadedAt: { lt: startOfTodayIST },
        },
      });

      const utcStr = now.toISOString();
      const istStr = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
        hour12: false,
      }).format(now).replace(", ", " ");

      logger.info(`Daily reminder trigger received.\nUTC: ${utcStr}\nIST: ${istStr}\nExecution date: ${istDateStr}`);

      const emailResult = await EmailService.sendAdminNotification(
        "Pending Onboarding Applications — Daily Reminder",
        `There are ${count} onboarding applications pending for approval.\n\nPlease review and take the necessary action.`
      );

      await prisma.dailyJobExecution.updateMany({
        where: { jobKey, executionDate: istDateStr, status: "PENDING" },
        data: { status: "SENT", updatedAt: new Date() },
      });

      const duration = Date.now() - startTime;
      logger.info(`Result: SENT\nPending applications: ${count}\nEmail ID: ${emailResult.id}\nDuration: ${duration}ms`);

      return {
        success: true,
        sent: true,
        count,
        emailId: emailResult.id,
        duration,
      };
    } catch (error: any) {
      await prisma.dailyJobExecution.updateMany({
        where: { jobKey, executionDate: istDateStr, status: "PENDING" },
        data: { status: "FAILED", updatedAt: new Date() },
      });
      logger.error("Failed to execute email delivery for daily reminder", error);
      throw error;
    }
  }
}