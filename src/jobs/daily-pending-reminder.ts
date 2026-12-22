import { assertRuntimeIsolation } from '../config/runtimeIsolation';
import { ReminderService } from "../services/jobs/reminder.service";
import { prisma } from "../config/prisma";
import { logger } from "../utils/logger";

async function runDailyReminder(): Promise<void> {
  try {
    assertRuntimeIsolation();
    const result = await ReminderService.runDailyPendingReminder();
    logger.info(`Standalone Job Execution Completed: ${JSON.stringify(result)}`);
    process.exitCode = 0;
  } catch (error: any) {
    logger.error("Error in standalone daily pending reminder job", error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

runDailyReminder();