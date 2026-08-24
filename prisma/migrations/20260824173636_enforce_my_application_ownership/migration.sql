-- AlterTable
ALTER TABLE "Employee" ADD COLUMN     "createdByUserId" TEXT;

-- CreateIndex
CREATE INDEX "Employee_createdByUserId_idx" ON "Employee"("createdByUserId");

-- AddForeignKey
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
