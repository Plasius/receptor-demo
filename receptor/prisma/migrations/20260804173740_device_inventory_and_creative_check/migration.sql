/*
  Warnings:

  - You are about to drop the `LocationDeviceCount` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropIndex
DROP INDEX "LocationDeviceCount_locationId_deviceTypeId_key";

-- AlterTable
ALTER TABLE "Booking" ADD COLUMN "creativeCheckDetails" TEXT;
ALTER TABLE "Booking" ADD COLUMN "creativeCheckStatus" TEXT;
ALTER TABLE "Booking" ADD COLUMN "creativeCheckedAt" DATETIME;

-- DropTable
PRAGMA foreign_keys=off;
DROP TABLE "LocationDeviceCount";
PRAGMA foreign_keys=on;

-- CreateTable
CREATE TABLE "Device" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "assetId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "deviceTypeId" TEXT NOT NULL,
    "resolutionWidth" INTEGER NOT NULL,
    "resolutionHeight" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Device_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Device_deviceTypeId_fkey" FOREIGN KEY ("deviceTypeId") REFERENCES "DeviceType" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_DeviceType" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "allowedFormats" TEXT NOT NULL DEFAULT 'mp4',
    "maxDurationSec" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "new_DeviceType" ("createdAt", "description", "id", "name") SELECT "createdAt", "description", "id", "name" FROM "DeviceType";
DROP TABLE "DeviceType";
ALTER TABLE "new_DeviceType" RENAME TO "DeviceType";
CREATE UNIQUE INDEX "DeviceType_name_key" ON "DeviceType"("name");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "Device_assetId_key" ON "Device"("assetId");

-- CreateIndex
CREATE INDEX "Device_locationId_idx" ON "Device"("locationId");

-- CreateIndex
CREATE INDEX "Device_deviceTypeId_idx" ON "Device"("deviceTypeId");
