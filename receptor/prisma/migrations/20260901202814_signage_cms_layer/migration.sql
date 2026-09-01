-- AlterTable
ALTER TABLE "Device" ADD COLUMN "lastClockOffsetSec" INTEGER;
ALTER TABLE "Device" ADD COLUMN "lastFreeMemoryBytes" BIGINT;
ALTER TABLE "Device" ADD COLUMN "lastFreeStorageBytes" BIGINT;
ALTER TABLE "Device" ADD COLUMN "lastNetworkType" TEXT;
ALTER TABLE "Device" ADD COLUMN "lastPlaybackError" TEXT;
ALTER TABLE "Device" ADD COLUMN "lastPlaylistVersion" TEXT;
ALTER TABLE "Device" ADD COLUMN "lastScreenOn" BOOLEAN;
ALTER TABLE "Device" ADD COLUMN "lastSeenAt" DATETIME;
ALTER TABLE "Device" ADD COLUMN "lastSeenIp" TEXT;
ALTER TABLE "Device" ADD COLUMN "lastUptimeSec" INTEGER;
ALTER TABLE "Device" ADD COLUMN "playerAppVersion" TEXT;
ALTER TABLE "Device" ADD COLUMN "playerSecretHash" TEXT;
ALTER TABLE "Device" ADD COLUMN "registeredAt" DATETIME;
ALTER TABLE "Device" ADD COLUMN "registrationToken" TEXT;
ALTER TABLE "Device" ADD COLUMN "registrationTokenExpiresAt" DATETIME;
ALTER TABLE "Device" ADD COLUMN "registrationTokenUsedAt" DATETIME;

-- AlterTable
ALTER TABLE "Network" ADD COLUMN "programmaticSlotIndex" INTEGER;

-- CreateTable
CREATE TABLE "MediaAsset" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "filename" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storagePath" TEXT NOT NULL,
    "mediaType" TEXT NOT NULL,
    "durationSec" INTEGER NOT NULL,
    "widthPx" INTEGER NOT NULL,
    "heightPx" INTEGER NOT NULL,
    "codecName" TEXT,
    "fps" REAL,
    "uploadedById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MediaAsset_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PlayLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "deviceId" TEXT NOT NULL,
    "networkId" TEXT NOT NULL,
    "bookingId" TEXT,
    "campaignId" TEXT,
    "mediaAssetId" TEXT,
    "slotIndex" INTEGER NOT NULL,
    "slotKind" TEXT NOT NULL DEFAULT 'direct',
    "externalRef" TEXT,
    "hourStart" DATETIME NOT NULL,
    "playCount" INTEGER NOT NULL,
    "playedMs" INTEGER NOT NULL,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "reportedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlayLog_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PlayLog_networkId_fkey" FOREIGN KEY ("networkId") REFERENCES "Network" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PlayLog_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "PlayLog_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "PlayLog_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CampaignPlayAggregate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "campaignId" TEXT NOT NULL,
    "periodStart" DATETIME NOT NULL,
    "networkId" TEXT NOT NULL,
    "expectedPlayCount" INTEGER NOT NULL,
    "playCount" INTEGER NOT NULL,
    "playedMs" INTEGER NOT NULL,
    "deliveryRatio" REAL NOT NULL,
    "deviceCount" INTEGER NOT NULL,
    "computedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CampaignPlayAggregate_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PlayLogCorrection" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "playLogId" TEXT NOT NULL,
    "originalPlayCount" INTEGER NOT NULL,
    "originalPlayedMs" INTEGER NOT NULL,
    "correctedPlayCount" INTEGER NOT NULL,
    "correctedPlayedMs" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "requestedById" TEXT,
    "approvedById" TEXT,
    "approvedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlayLogCorrection_playLogId_fkey" FOREIGN KEY ("playLogId") REFERENCES "PlayLog" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PlayLogCorrection_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "PlayLogCorrection_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Booking" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "networkId" TEXT NOT NULL,
    "slotIndex" INTEGER NOT NULL,
    "startDate" DATETIME NOT NULL,
    "endDate" DATETIME NOT NULL,
    "mediaName" TEXT NOT NULL,
    "mediaAssetId" TEXT,
    "clientId" TEXT NOT NULL,
    "campaignId" TEXT,
    "priceMinor" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'HUF',
    "status" TEXT NOT NULL DEFAULT 'tentative',
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "creativeCheckStatus" TEXT,
    "creativeCheckDetails" TEXT,
    "creativeCheckedAt" DATETIME,
    CONSTRAINT "Booking_networkId_fkey" FOREIGN KEY ("networkId") REFERENCES "Network" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Booking_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Booking_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Booking_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Booking_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Booking" ("campaignId", "clientId", "createdAt", "createdById", "creativeCheckDetails", "creativeCheckStatus", "creativeCheckedAt", "currency", "endDate", "id", "mediaName", "networkId", "notes", "priceMinor", "slotIndex", "startDate", "status", "updatedAt") SELECT "campaignId", "clientId", "createdAt", "createdById", "creativeCheckDetails", "creativeCheckStatus", "creativeCheckedAt", "currency", "endDate", "id", "mediaName", "networkId", "notes", "priceMinor", "slotIndex", "startDate", "status", "updatedAt" FROM "Booking";
DROP TABLE "Booking";
ALTER TABLE "new_Booking" RENAME TO "Booking";
CREATE INDEX "Booking_networkId_slotIndex_startDate_endDate_idx" ON "Booking"("networkId", "slotIndex", "startDate", "endDate");
CREATE INDEX "Booking_clientId_idx" ON "Booking"("clientId");
CREATE INDEX "Booking_campaignId_idx" ON "Booking"("campaignId");
CREATE INDEX "Booking_mediaAssetId_idx" ON "Booking"("mediaAssetId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "MediaAsset_contentHash_key" ON "MediaAsset"("contentHash");

-- CreateIndex
CREATE INDEX "MediaAsset_mediaType_idx" ON "MediaAsset"("mediaType");

-- CreateIndex
CREATE INDEX "PlayLog_bookingId_hourStart_idx" ON "PlayLog"("bookingId", "hourStart");

-- CreateIndex
CREATE INDEX "PlayLog_campaignId_hourStart_idx" ON "PlayLog"("campaignId", "hourStart");

-- CreateIndex
CREATE INDEX "PlayLog_networkId_hourStart_idx" ON "PlayLog"("networkId", "hourStart");

-- CreateIndex
CREATE INDEX "PlayLog_hourStart_idx" ON "PlayLog"("hourStart");

-- CreateIndex
CREATE UNIQUE INDEX "PlayLog_deviceId_slotIndex_hourStart_key" ON "PlayLog"("deviceId", "slotIndex", "hourStart");

-- CreateIndex
CREATE INDEX "CampaignPlayAggregate_periodStart_idx" ON "CampaignPlayAggregate"("periodStart");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignPlayAggregate_campaignId_periodStart_networkId_key" ON "CampaignPlayAggregate"("campaignId", "periodStart", "networkId");

-- CreateIndex
CREATE INDEX "PlayLogCorrection_playLogId_idx" ON "PlayLogCorrection"("playLogId");

-- CreateIndex
CREATE UNIQUE INDEX "Device_registrationToken_key" ON "Device"("registrationToken");

