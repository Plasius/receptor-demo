-- AlterTable
ALTER TABLE "Device" ADD COLUMN "logRequestId" TEXT;
ALTER TABLE "Device" ADD COLUMN "logRequestedAt" DATETIME;
ALTER TABLE "Device" ADD COLUMN "lastLogAt" DATETIME;
