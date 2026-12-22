CREATE TABLE "RegistrationSubmission" (
    "id" TEXT PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'ACTIVE' CHECK ("state" IN ('ACTIVE', 'COMPLETED', 'DISCARDING', 'DISCARDED')),
    "form" JSONB,
    "slots" TEXT[] NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "RegistrationSubmission_ownerId_state_idx" ON "RegistrationSubmission"("ownerId", "state");
CREATE UNIQUE INDEX "RegistrationSubmission_one_unfinished_owner" ON "RegistrationSubmission"("ownerId") WHERE "state" IN ('ACTIVE', 'DISCARDING');
CREATE TABLE "RegistrationSubmissionFile" (
    "submissionId" TEXT NOT NULL REFERENCES "RegistrationSubmission"("id") ON DELETE CASCADE,
    "slot" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "extension" TEXT NOT NULL,
    PRIMARY KEY ("submissionId", "slot")
);
