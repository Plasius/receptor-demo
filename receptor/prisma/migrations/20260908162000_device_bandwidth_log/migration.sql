-- CreateTable
CREATE TABLE "DeviceBandwidthLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "deviceId" TEXT NOT NULL,
    "date" DATETIME NOT NULL,
    "bytesServed" BIGINT NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "DeviceBandwidthLog_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "DeviceBandwidthLog_date_idx" ON "DeviceBandwidthLog"("date");

-- CreateIndex
CREATE UNIQUE INDEX "DeviceBandwidthLog_deviceId_date_key" ON "DeviceBandwidthLog"("deviceId", "date");
