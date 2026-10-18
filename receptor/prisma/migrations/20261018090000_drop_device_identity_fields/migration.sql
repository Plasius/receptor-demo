-- Screens are identified by their asset id and registration code; serial number,
-- model and install date were optional notes nothing used. Removed.
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Device" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "assetId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "deviceTypeId" TEXT NOT NULL,
    "resolutionWidth" INTEGER NOT NULL,
    "resolutionHeight" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "warrantyUntil" DATETIME,
    "playerIdentifier" TEXT,
    "routerIdentifier" TEXT,
    "simIdentifier" TEXT,
    "registrationToken" TEXT,
    "registrationTokenExpiresAt" DATETIME,
    "registrationTokenUsedAt" DATETIME,
    "playerSecretHash" TEXT,
    "registeredAt" DATETIME,
    "lastSeenAt" DATETIME,
    "lastSeenIp" TEXT,
    "playerAppVersion" TEXT,
    "lastClockOffsetSec" INTEGER,
    "lastPlaylistVersion" TEXT,
    "lastFreeStorageBytes" BIGINT,
    "lastFreeMemoryBytes" BIGINT,
    "lastUptimeSec" INTEGER,
    "lastScreenOn" BOOLEAN,
    "lastNetworkType" TEXT,
    "lastPlaybackError" TEXT,
    "screenshotRequestId" TEXT,
    "screenshotRequestedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Device_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Device_deviceTypeId_fkey" FOREIGN KEY ("deviceTypeId") REFERENCES "DeviceType" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Device" ("active", "assetId", "createdAt", "deviceTypeId", "id", "lastClockOffsetSec", "lastFreeMemoryBytes", "lastFreeStorageBytes", "lastNetworkType", "lastPlaybackError", "lastPlaylistVersion", "lastScreenOn", "lastSeenAt", "lastSeenIp", "lastUptimeSec", "locationId", "playerAppVersion", "playerIdentifier", "playerSecretHash", "registeredAt", "registrationToken", "registrationTokenExpiresAt", "registrationTokenUsedAt", "resolutionHeight", "resolutionWidth", "routerIdentifier", "screenshotRequestId", "screenshotRequestedAt", "simIdentifier", "updatedAt", "warrantyUntil") SELECT "active", "assetId", "createdAt", "deviceTypeId", "id", "lastClockOffsetSec", "lastFreeMemoryBytes", "lastFreeStorageBytes", "lastNetworkType", "lastPlaybackError", "lastPlaylistVersion", "lastScreenOn", "lastSeenAt", "lastSeenIp", "lastUptimeSec", "locationId", "playerAppVersion", "playerIdentifier", "playerSecretHash", "registeredAt", "registrationToken", "registrationTokenExpiresAt", "registrationTokenUsedAt", "resolutionHeight", "resolutionWidth", "routerIdentifier", "screenshotRequestId", "screenshotRequestedAt", "simIdentifier", "updatedAt", "warrantyUntil" FROM "Device";
DROP TABLE "Device";
ALTER TABLE "new_Device" RENAME TO "Device";
CREATE UNIQUE INDEX "Device_assetId_key" ON "Device"("assetId");
CREATE UNIQUE INDEX "Device_registrationToken_key" ON "Device"("registrationToken");
CREATE INDEX "Device_locationId_idx" ON "Device"("locationId");
CREATE INDEX "Device_deviceTypeId_idx" ON "Device"("deviceTypeId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

