-- Uptime history: 5-minute blocks in which a device sent a heartbeat (kept 7 days).
CREATE TABLE "DeviceUptimeBucket" (
    "deviceId" TEXT NOT NULL,
    "bucketStart" DATETIME NOT NULL,

    PRIMARY KEY ("deviceId", "bucketStart"),
    CONSTRAINT "DeviceUptimeBucket_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "DeviceUptimeBucket_bucketStart_idx" ON "DeviceUptimeBucket"("bucketStart");
