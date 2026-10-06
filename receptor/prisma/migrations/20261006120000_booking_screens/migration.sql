-- CreateTable
CREATE TABLE "BookingScreen" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "bookingId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "slotIndex" INTEGER NOT NULL,
    CONSTRAINT "BookingScreen_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "BookingScreen_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- Backfill: until now a booking played on every screen of its network at one
-- slot. Give each existing booking one BookingScreen row per location of its
-- network at that same slot, so current playout is preserved exactly.
INSERT INTO "BookingScreen" ("id", "bookingId", "locationId", "slotIndex")
SELECT 'bs' || lower(hex(randomblob(12))), b."id", l."id", b."slotIndex"
FROM "Booking" b
JOIN "Location" l ON l."networkId" = b."networkId";

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Booking" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "networkId" TEXT NOT NULL,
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
    "mediaRotationLoops" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "Booking_networkId_fkey" FOREIGN KEY ("networkId") REFERENCES "Network" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Booking_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Booking_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Booking_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Booking_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Booking" ("campaignId", "clientId", "createdAt", "createdById", "currency", "endDate", "id", "mediaAssetId", "mediaName", "mediaRotationLoops", "networkId", "notes", "priceMinor", "startDate", "status", "updatedAt") SELECT "campaignId", "clientId", "createdAt", "createdById", "currency", "endDate", "id", "mediaAssetId", "mediaName", "mediaRotationLoops", "networkId", "notes", "priceMinor", "startDate", "status", "updatedAt" FROM "Booking";
DROP TABLE "Booking";
ALTER TABLE "new_Booking" RENAME TO "Booking";
CREATE INDEX "Booking_networkId_startDate_endDate_idx" ON "Booking"("networkId", "startDate", "endDate");
CREATE INDEX "Booking_clientId_idx" ON "Booking"("clientId");
CREATE INDEX "Booking_campaignId_idx" ON "Booking"("campaignId");
CREATE INDEX "Booking_mediaAssetId_idx" ON "Booking"("mediaAssetId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "BookingScreen_locationId_slotIndex_idx" ON "BookingScreen"("locationId", "slotIndex");

-- CreateIndex
CREATE UNIQUE INDEX "BookingScreen_bookingId_locationId_key" ON "BookingScreen"("bookingId", "locationId");

