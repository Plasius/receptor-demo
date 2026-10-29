-- AlterTable
ALTER TABLE "Device" ADD COLUMN "hwEthMac" TEXT;
ALTER TABLE "Device" ADD COLUMN "hwModel" TEXT;
ALTER TABLE "Device" ADD COLUMN "hwReportedAt" DATETIME;
ALTER TABLE "Device" ADD COLUMN "hwSerial" TEXT;
ALTER TABLE "Device" ADD COLUMN "hwWifiMac" TEXT;
ALTER TABLE "Device" ADD COLUMN "theftReportedAt" DATETIME;

-- CreateTable
CREATE TABLE "DeviceAlert" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "deviceId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "openedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "silentSince" DATETIME,
    "ip" TEXT,
    "asn" INTEGER,
    "provider" TEXT,
    "networkType" TEXT,
    "mailedAt" DATETIME,
    "closedAt" DATETIME,
    "resolution" TEXT,
    "resolvedById" TEXT,
    CONSTRAINT "DeviceAlert_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DeviceNetworkSeen" (
    "deviceId" TEXT NOT NULL,
    "asn" INTEGER NOT NULL,
    "provider" TEXT NOT NULL,
    "firstSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("deviceId", "asn"),
    CONSTRAINT "DeviceNetworkSeen_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DeviceIpSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "deviceId" TEXT NOT NULL,
    "ip" TEXT NOT NULL,
    "asn" INTEGER,
    "provider" TEXT,
    "networkType" TEXT,
    "firstAt" DATETIME NOT NULL,
    "lastAt" DATETIME NOT NULL,
    CONSTRAINT "DeviceIpSession_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DeviceEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "deviceId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "at" DATETIME NOT NULL,
    "detail" TEXT,
    "receivedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DeviceEvent_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "DeviceAlert_deviceId_kind_closedAt_idx" ON "DeviceAlert"("deviceId", "kind", "closedAt");

-- CreateIndex
CREATE INDEX "DeviceAlert_closedAt_idx" ON "DeviceAlert"("closedAt");

-- CreateIndex
CREATE INDEX "DeviceIpSession_deviceId_lastAt_idx" ON "DeviceIpSession"("deviceId", "lastAt");

-- CreateIndex
CREATE INDEX "DeviceIpSession_lastAt_idx" ON "DeviceIpSession"("lastAt");

-- CreateIndex
CREATE INDEX "DeviceEvent_deviceId_at_idx" ON "DeviceEvent"("deviceId", "at");

-- CreateIndex
CREATE INDEX "DeviceEvent_at_idx" ON "DeviceEvent"("at");

-- CreateIndex
CREATE UNIQUE INDEX "DeviceEvent_deviceId_eventId_key" ON "DeviceEvent"("deviceId", "eventId");

