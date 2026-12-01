-- Seconds from boot to the first answered heartbeat, per boot (automatic outage verdicts)
CREATE TABLE "DeviceBoot" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "deviceId" TEXT NOT NULL,
    "bootAt" DATETIME NOT NULL,
    "firstContactSec" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DeviceBoot_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "DeviceBoot_deviceId_bootAt_idx" ON "DeviceBoot"("deviceId", "bootAt");
