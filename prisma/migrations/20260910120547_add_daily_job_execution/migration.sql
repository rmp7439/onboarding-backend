-- CreateTable
CREATE TABLE "DailyJobExecution" (
    "id" TEXT NOT NULL,
    "jobKey" TEXT NOT NULL,
    "executionDate" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DailyJobExecution_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DailyJobExecution_jobKey_idx" ON "DailyJobExecution"("jobKey");

-- CreateIndex
CREATE UNIQUE INDEX "DailyJobExecution_jobKey_executionDate_key" ON "DailyJobExecution"("jobKey", "executionDate");
