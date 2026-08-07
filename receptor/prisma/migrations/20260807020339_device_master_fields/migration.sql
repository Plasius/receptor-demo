-- AlterTable
ALTER TABLE "Device" ADD COLUMN "installDate" DATETIME;
ALTER TABLE "Device" ADD COLUMN "model" TEXT;
ALTER TABLE "Device" ADD COLUMN "playerIdentifier" TEXT;
ALTER TABLE "Device" ADD COLUMN "routerIdentifier" TEXT;
ALTER TABLE "Device" ADD COLUMN "serialNumber" TEXT;
ALTER TABLE "Device" ADD COLUMN "simIdentifier" TEXT;
ALTER TABLE "Device" ADD COLUMN "warrantyUntil" DATETIME;
