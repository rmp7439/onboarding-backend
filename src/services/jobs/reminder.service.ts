import { prisma } from "../../config/prisma";
import { EmailService } from "../email/email.service";
import { logger } from "../../utils/logger";

export class ReminderService {
  static async runDailyPendingReminder(): Promise<{ success: boolean; sent: boolean; reason?: string; count?: number; duration?: number }> {
    const startTime = Date.now();
    const now = new Date();
    const jobKey = "DAILY_PENDING_REMINDER";

    // Enforce Asia/Kolkata timezone for date mapping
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

    // --- IDEMPOTENCY & RACE CONDITION PROTECTION ---
    let claimSuccess = false;

    let executionRecord = await prisma.dailyJobExecution.findUnique({
      where: { jobKey_executionDate: { jobKey, executionDate: istDateStr } }
    });

    if (executionRecord) {
      if (executionRecord.status === "SENT") {
        logger.info(`Result: SKIPPED_ALREADY_SENT. Execution date: ${istDateStr}`);
        return { success: true, sent: false, reason: "already_sent_today" };
      }
      if (executionRecord.status === "PENDING") {
        logger.info(`Result: SKIPPED_ALREADY_PROCESSING. Execution date: ${istDateStr}`);
        return { success: true, sent: false, reason: "already_processing" };
      }
      if (executionRecord.status === "FAILED") {
        const updated = await prisma.dailyJobExecution.updateMany({
          where: { id: executionRecord.id, status: "FAILED" },
          data: { status: "PENDING" }
        });
        if (updated.count > 0) claimSuccess = true;
      }
    } else {
      try {
        executionRecord = await prisma.dailyJobExecution.create({
          data: { jobKey, executionDate: istDateStr, status: "PENDING" }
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
      return { success: true, sent: false, reason: "already_processing_by_another_thread" };
    }

    // --- EXECUTE BUSINESS LOGIC ---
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
        hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false
      }).format(now).replace(", ", " ");

      logger.info(`Daily reminder trigger received.\nUTC: ${utcStr}\nIST: ${istStr}\nExecution date: ${istDateStr}`);

      await EmailService.sendAdminNotification(
        "Pending Onboarding Applications — Daily Reminder",
        `There are ${count} onboarding applications pending for approval.\n\nPlease review and take the necessary action.`
      );

      await prisma.dailyJobExecution.update({
        where: { jobKey_executionDate: { jobKey, executionDate: istDateStr } },
        data: { status: "SENT" }
      });

      const duration = Date.now() - startTime;
      logger.info(`Result: SENT\nPending applications: ${count}\nDuration: ${duration}ms`);

      return { success: true, sent: true, count, duration };

    } catch (error: any) {
      // Mark as FAILED so later retries in the safety window can attempt again
      await prisma.dailyJobExecution.update({
        where: { jobKey_executionDate: { jobKey, executionDate: istDateStr } },
        data: { status: "FAILED" }
      });
      logger.error("Failed to execute email delivery for daily reminder", error);
      throw error;
    }
  }
}