-- CreateTable
CREATE TABLE "DevicePlaybackCheck" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "deviceId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "shot1RequestId" TEXT,
    "shot1RequestedAt" DATETIME,
    "shot1At" DATETIME,
    "shot1Verdict" TEXT,
    "shot1Bytes" BLOB,
    "shot2RequestId" TEXT,
    "shot2RequestedAt" DATETIME,
    "shot2At" DATETIME,
    "shot2Verdict" TEXT,
    "result" TEXT,
    "detail" TEXT,
    "rebootAt" DATETIME,
    "finishedAt" DATETIME,
    CONSTRAINT "DevicePlaybackCheck_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "DevicePlaybackCheck_deviceId_createdAt_idx" ON "DevicePlaybackCheck"("deviceId", "createdAt");

-- CreateIndex
CREATE INDEX "DevicePlaybackCheck_finishedAt_idx" ON "DevicePlaybackCheck"("finishedAt");
