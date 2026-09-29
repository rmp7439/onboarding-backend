-- 1. Sync the Enum to ensure the returned status is accepted by PostgreSQL
ALTER TYPE "UpdateRequestStatus" ADD VALUE IF NOT EXISTS 'RETURNED_FOR_CORRECTION';

-- 2. Sync the Employee table
ALTER TABLE "Employee" ADD COLUMN IF NOT EXISTS "motherName" TEXT;

-- 3. Sync the UpdateRequest table with all missing administrative fields
ALTER TABLE "UpdateRequest" ADD COLUMN IF NOT EXISTS "motherName" TEXT;
ALTER TABLE "UpdateRequest" ADD COLUMN IF NOT EXISTS "rejectReason" TEXT;
ALTER TABLE "UpdateRequest" ADD COLUMN IF NOT EXISTS "correctionRemark" TEXT;