
-- CreateTable
CREATE TABLE "BookingMedia" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "bookingId" TEXT NOT NULL,
    "mediaAssetId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BookingMedia_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "BookingMedia_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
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
    "mediaRotationLoops" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "Booking_networkId_fkey" FOREIGN KEY ("networkId") REFERENCES "Network" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Booking_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Booking_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Booking_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Booking_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Booking" ("campaignId", "clientId", "createdAt", "createdById", "creativeCheckDetails", "creativeCheckStatus", "creativeCheckedAt", "currency", "endDate", "id", "mediaAssetId", "mediaName", "networkId", "notes", "priceMinor", "slotIndex", "startDate", "status", "updatedAt") SELECT "campaignId", "clientId", "createdAt", "createdById", "creativeCheckDetails", "creativeCheckStatus", "creativeCheckedAt", "currency", "endDate", "id", "mediaAssetId", "mediaName", "networkId", "notes", "priceMinor", "slotIndex", "startDate", "status", "updatedAt" FROM "Booking";
DROP TABLE "Booking";
ALTER TABLE "new_Booking" RENAME TO "Booking";
CREATE INDEX "Booking_networkId_slotIndex_startDate_endDate_idx" ON "Booking"("networkId", "slotIndex", "startDate", "endDate");
CREATE INDEX "Booking_clientId_idx" ON "Booking"("clientId");
CREATE INDEX "Booking_campaignId_idx" ON "Booking"("campaignId");
CREATE INDEX "Booking_mediaAssetId_idx" ON "Booking"("mediaAssetId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "BookingMedia_mediaAssetId_idx" ON "BookingMedia"("mediaAssetId");

-- CreateIndex
CREATE UNIQUE INDEX "BookingMedia_bookingId_position_key" ON "BookingMedia"("bookingId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "BookingMedia_bookingId_mediaAssetId_key" ON "BookingMedia"("bookingId", "mediaAssetId");

