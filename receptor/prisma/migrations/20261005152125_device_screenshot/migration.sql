-- AlterTable
ALTER TABLE "Device" ADD COLUMN "screenshotRequestId" TEXT;
ALTER TABLE "Device" ADD COLUMN "screenshotRequestedAt" DATETIME;

-- CreateTable
CREATE TABLE "DeviceScreenshot" (
    "deviceId" TEXT NOT NULL PRIMARY KEY,
    "requestId" TEXT NOT NULL,
    "capturedAt" DATETIME NOT NULL,
    "bytes" BLOB NOT NULL,
    CONSTRAINT "DeviceScreenshot_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
