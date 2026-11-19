-- Migration A (MANDATORY): Allow unlimited employeeCode reuse across all sites and within the same site.
-- Preserves all existing Employee rows and employeeCode values.

-- DropIndex
DROP INDEX IF EXISTS "Employee_employeeCode_key";

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Employee_employeeCode_idx" ON "Employee"("employeeCode");