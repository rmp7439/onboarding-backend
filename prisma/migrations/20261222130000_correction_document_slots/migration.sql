-- Additive metadata; existing document objects are not changed or deleted.
ALTER TABLE "Document" ADD COLUMN "slotId" TEXT;
ALTER TABLE "RegistrationSubmission"
  ADD COLUMN "correctionEmployeeId" TEXT,
  ADD COLUMN "correctionRevision" TEXT,
  ADD COLUMN "cleanupPaths" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
DROP INDEX "RegistrationSubmission_one_unfinished_owner";
CREATE UNIQUE INDEX "RegistrationSubmission_one_unfinished_owner" ON "RegistrationSubmission"("ownerId")
  WHERE "state" IN ('ACTIVE', 'DISCARDING') AND "correctionEmployeeId" IS NULL;
CREATE INDEX "RegistrationSubmission_correctionEmployeeId_state_idx" ON "RegistrationSubmission"("correctionEmployeeId", "state");
CREATE UNIQUE INDEX "RegistrationSubmission_one_open_correction" ON "RegistrationSubmission"("correctionEmployeeId")
  WHERE "state" IN ('ACTIVE', 'DISCARDING') AND "correctionEmployeeId" IS NOT NULL;
