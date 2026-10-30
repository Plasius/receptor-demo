-- AlterTable
ALTER TABLE "Device" ADD COLUMN "brightnessPercent" INTEGER;
ALTER TABLE "Device" ADD COLUMN "brightnessRequestId" TEXT;
ALTER TABLE "Device" ADD COLUMN "brightnessRequestPercent" INTEGER;
ALTER TABLE "Device" ADD COLUMN "brightnessRequestedAt" DATETIME;

