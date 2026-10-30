-- AlterTable
ALTER TABLE "Device" ADD COLUMN "lastRemoteRebootAt" DATETIME;
ALTER TABLE "Device" ADD COLUMN "rebootRequestId" TEXT;
ALTER TABLE "Device" ADD COLUMN "rebootRequestedAt" DATETIME;

