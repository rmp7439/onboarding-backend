/*
  Warnings:

  - You are about to drop the column `nomineePercentage` on the `Employee` table. All the data in the column will be lost.

*/
-- AlterEnum
ALTER TYPE "DocumentType" ADD VALUE 'OTHER';

-- AlterTable
ALTER TABLE "Employee" DROP COLUMN "nomineePercentage";
