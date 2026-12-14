-- Empty by design: enabling overflow before a verified baseline fails closed.
CREATE TABLE "EmpStorageCapacity" (
  "id" INTEGER PRIMARY KEY CHECK ("id" = 1),
  "supabaseBytes" BIGINT NOT NULL CHECK ("supabaseBytes" >= 0),
  "awsBytes" BIGINT NOT NULL CHECK ("awsBytes" >= 0),
  "switched" BOOLEAN NOT NULL DEFAULT FALSE,
  "bucket" TEXT NOT NULL,
  "projectUrl" TEXT NOT NULL,
  "supabaseBucket" TEXT NOT NULL,
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
