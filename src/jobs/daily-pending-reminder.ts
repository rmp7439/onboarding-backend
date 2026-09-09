import { prisma } from "../config/prisma";
import { EmailService } from "../services/email/email.service";
import { logger } from "../utils/logger";

async function runDailyReminder(): Promise<void> {
  try {
    const now = new Date();

    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });

    const parts = formatter.formatToParts(now);

    const dateMap = parts.reduce(
      (acc, part) => {
        acc[part.type] = part.value;
        return acc;
      },
      {} as Record<string, string>,
    );

    const startOfTodayIST = new Date(
      `${dateMap.year}-${dateMap.month}-${dateMap.day}T00:00:00.000+05:30`,
    );

    const count = await prisma.employee.count({
      where: {
        status: "PENDING",
        uploadedAt: {
          lt: startOfTodayIST,
        },
      },
    });

    const utcStr = now.toISOString();
    const istStr = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false
    }).format(now).replace(", ", " ");

    logger.info(`Daily reminder execution:\nUTC: ${utcStr}\nIST: ${istStr}\nExpected: 11:05 Asia/Kolkata`);

    await EmailService.sendAdminNotification(
      "Pending Onboarding Applications — Daily Reminder",
      `There are ${count} onboarding applications pending for approval.\n\nPlease review and take the necessary action.`,
    );

    logger.info(
      `Daily pending scheduler completed successfully via standalone job. Pending applications: ${count}`,
    );
  } catch (error: any) {
    logger.error("Error in standalone daily pending reminder job", error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

runDailyReminder();