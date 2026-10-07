-- Kampány = foglalás: Booking is folded into Campaign (1:1).
-- Hand-written order: prepare data on the old tables first, copy, then drop.

-- 1) A booking without a campaign gets its own campaign.
INSERT INTO "Campaign" ("id", "clientId", "title", "startDate", "endDate", "status", "notes", "createdById", "approvalStatus", "acceptanceStatus", "createdAt", "updatedAt")
SELECT 'c' || b."id", b."clientId", b."mediaName", b."startDate", b."endDate", 'fulfilling', NULL, b."createdById", 'pending_approval', 'pending', b."createdAt", CURRENT_TIMESTAMP
FROM "Booking" b WHERE b."campaignId" IS NULL;
UPDATE "Booking" SET "campaignId" = 'c' || "id" WHERE "campaignId" IS NULL;

-- 2) A campaign with several bookings: the oldest keeps the campaign, every other
--    booking becomes its own campaign copying the workflow fields (invoices stay put).
INSERT INTO "Campaign" ("id", "clientId", "documentId", "title", "startDate", "endDate", "status", "notes", "createdById", "approvalStatus", "approvedById", "approvedAt", "firstPublicationDate", "proofSentAt", "acceptanceStatus", "createdAt", "updatedAt")
SELECT 'c' || b."id", c."clientId", NULL, b."mediaName", b."startDate", b."endDate", c."status", c."notes", c."createdById", c."approvalStatus", c."approvedById", c."approvedAt", c."firstPublicationDate", c."proofSentAt", c."acceptanceStatus", b."createdAt", CURRENT_TIMESTAMP
FROM "Booking" b JOIN "Campaign" c ON c."id" = b."campaignId"
WHERE b."id" <> (SELECT b2."id" FROM "Booking" b2 WHERE b2."campaignId" = b."campaignId" ORDER BY b2."createdAt", b2."id" LIMIT 1);
UPDATE "Booking" SET "campaignId" = 'c' || "id"
WHERE "id" <> (SELECT b2."id" FROM "Booking" b2 WHERE b2."campaignId" = "Booking"."campaignId" ORDER BY b2."createdAt", b2."id" LIMIT 1);

-- 3) Evidence and finance rows that only pointed at the booking now point at its campaign.
UPDATE "PlayLog" SET "campaignId" = (SELECT b."campaignId" FROM "Booking" b WHERE b."id" = "PlayLog"."bookingId")
WHERE "campaignId" IS NULL AND "bookingId" IS NOT NULL;
UPDATE "FinanceEntry" SET "campaignId" = (SELECT b."campaignId" FROM "Booking" b WHERE b."id" = "FinanceEntry"."bookingId")
WHERE "campaignId" IS NULL AND "bookingId" IS NOT NULL;

-- DropIndex
DROP INDEX "Booking_mediaAssetId_idx";

-- DropIndex
DROP INDEX "Booking_campaignId_idx";

-- DropIndex
DROP INDEX "Booking_clientId_idx";

-- DropIndex
DROP INDEX "Booking_networkId_startDate_endDate_idx";

-- DropIndex
DROP INDEX "BookingMedia_bookingId_mediaAssetId_key";

-- DropIndex
DROP INDEX "BookingMedia_bookingId_position_key";

-- DropIndex
DROP INDEX "BookingMedia_mediaAssetId_idx";

-- DropIndex
DROP INDEX "BookingScreen_bookingId_locationId_key";

-- DropIndex
DROP INDEX "BookingScreen_locationId_slotIndex_idx";

-- CreateTable
CREATE TABLE "CampaignScreen" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "campaignId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "slotIndex" INTEGER NOT NULL,
    CONSTRAINT "CampaignScreen_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CampaignScreen_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CampaignMedia" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "campaignId" TEXT NOT NULL,
    "mediaAssetId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CampaignMedia_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CampaignMedia_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- 4) Screens and rotation lists move to the campaign.
INSERT INTO "CampaignScreen" ("id", "campaignId", "locationId", "slotIndex")
SELECT bs."id", b."campaignId", bs."locationId", bs."slotIndex" FROM "BookingScreen" bs JOIN "Booking" b ON b."id" = bs."bookingId";
INSERT INTO "CampaignMedia" ("id", "campaignId", "mediaAssetId", "position", "createdAt")
SELECT bm."id", b."campaignId", bm."mediaAssetId", bm."position", bm."createdAt" FROM "BookingMedia" bm JOIN "Booking" b ON b."id" = bm."bookingId";

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Campaign" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "clientId" TEXT NOT NULL,
    "networkId" TEXT NOT NULL,
    "documentId" TEXT,
    "title" TEXT NOT NULL,
    "startDate" DATETIME NOT NULL,
    "endDate" DATETIME NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'tentative',
    "notes" TEXT,
    "mediaAssetId" TEXT,
    "mediaRotationLoops" INTEGER NOT NULL DEFAULT 1,
    "priceMinor" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'HUF',
    "createdById" TEXT,
    "approvalStatus" TEXT NOT NULL DEFAULT 'pending_approval',
    "approvedById" TEXT,
    "approvedAt" DATETIME,
    "firstPublicationDate" DATETIME,
    "proofSentAt" DATETIME,
    "acceptanceStatus" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Campaign_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Campaign_networkId_fkey" FOREIGN KEY ("networkId") REFERENCES "Network" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Campaign_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Campaign_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Campaign_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Campaign_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Campaign" ("id", "clientId", "networkId", "documentId", "title", "startDate", "endDate", "status", "notes", "mediaAssetId", "mediaRotationLoops", "priceMinor", "currency", "createdById", "approvalStatus", "approvedById", "approvedAt", "firstPublicationDate", "proofSentAt", "acceptanceStatus", "createdAt", "updatedAt")
SELECT c."id", c."clientId",
       COALESCE(b."networkId", (SELECT "id" FROM "Network" ORDER BY "name" LIMIT 1)),
       c."documentId",
       c."title",
       COALESCE(b."startDate", c."startDate"),
       COALESCE(b."endDate", c."endDate"),
       CASE
         WHEN b."status" = 'cancelled' THEN 'cancelled'
         WHEN c."status" = 'closed' THEN 'closed'
         WHEN b."status" IN ('tentative', 'confirmed') THEN b."status"
         ELSE 'tentative'
       END,
       COALESCE(c."notes", b."notes"),
       b."mediaAssetId", COALESCE(b."mediaRotationLoops", 1), COALESCE(b."priceMinor", 0), COALESCE(b."currency", 'HUF'),
       c."createdById", c."approvalStatus", c."approvedById", c."approvedAt", c."firstPublicationDate", c."proofSentAt",
       c."acceptanceStatus", c."createdAt", c."updatedAt"
FROM "Campaign" c LEFT JOIN "Booking" b ON b."campaignId" = c."id";
DROP TABLE "Campaign";
ALTER TABLE "new_Campaign" RENAME TO "Campaign";
CREATE UNIQUE INDEX "Campaign_documentId_key" ON "Campaign"("documentId");
CREATE INDEX "Campaign_clientId_idx" ON "Campaign"("clientId");
CREATE INDEX "Campaign_networkId_startDate_endDate_idx" ON "Campaign"("networkId", "startDate", "endDate");
CREATE INDEX "Campaign_mediaAssetId_idx" ON "Campaign"("mediaAssetId");
CREATE TABLE "new_FinanceEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "type" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'HUF',
    "vatRate" INTEGER NOT NULL DEFAULT 27,
    "date" DATETIME NOT NULL,
    "description" TEXT,
    "categoryId" TEXT,
    "networkId" TEXT,
    "locationId" TEXT,
    "campaignId" TEXT,
    "clientId" TEXT,
    "invoiceId" TEXT,
    "documentId" TEXT,
    "isRecurring" BOOLEAN NOT NULL DEFAULT false,
    "recurringSourceKey" TEXT,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "FinanceEntry_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "CostCategory" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FinanceEntry_networkId_fkey" FOREIGN KEY ("networkId") REFERENCES "Network" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FinanceEntry_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FinanceEntry_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FinanceEntry_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FinanceEntry_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FinanceEntry_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FinanceEntry_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_FinanceEntry" ("amountMinor", "campaignId", "categoryId", "clientId", "createdAt", "createdById", "currency", "date", "description", "documentId", "id", "invoiceId", "isRecurring", "locationId", "networkId", "recurringSourceKey", "type", "updatedAt", "vatRate") SELECT "amountMinor", "campaignId", "categoryId", "clientId", "createdAt", "createdById", "currency", "date", "description", "documentId", "id", "invoiceId", "isRecurring", "locationId", "networkId", "recurringSourceKey", "type", "updatedAt", "vatRate" FROM "FinanceEntry";
DROP TABLE "FinanceEntry";
ALTER TABLE "new_FinanceEntry" RENAME TO "FinanceEntry";
CREATE UNIQUE INDEX "FinanceEntry_documentId_key" ON "FinanceEntry"("documentId");
CREATE INDEX "FinanceEntry_type_date_idx" ON "FinanceEntry"("type", "date");
CREATE INDEX "FinanceEntry_networkId_date_idx" ON "FinanceEntry"("networkId", "date");
CREATE UNIQUE INDEX "FinanceEntry_recurringSourceKey_date_key" ON "FinanceEntry"("recurringSourceKey", "date");
CREATE TABLE "new_PlayLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "deviceId" TEXT NOT NULL,
    "networkId" TEXT NOT NULL,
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
    CONSTRAINT "PlayLog_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "PlayLog_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_PlayLog" ("campaignId", "deviceId", "errorCount", "externalRef", "hourStart", "id", "mediaAssetId", "networkId", "playCount", "playedMs", "reportedAt", "slotIndex", "slotKind") SELECT "campaignId", "deviceId", "errorCount", "externalRef", "hourStart", "id", "mediaAssetId", "networkId", "playCount", "playedMs", "reportedAt", "slotIndex", "slotKind" FROM "PlayLog";
DROP TABLE "PlayLog";
ALTER TABLE "new_PlayLog" RENAME TO "PlayLog";
CREATE INDEX "PlayLog_campaignId_hourStart_idx" ON "PlayLog"("campaignId", "hourStart");
CREATE INDEX "PlayLog_networkId_hourStart_idx" ON "PlayLog"("networkId", "hourStart");
CREATE INDEX "PlayLog_hourStart_idx" ON "PlayLog"("hourStart");
CREATE UNIQUE INDEX "PlayLog_deviceId_slotIndex_hourStart_key" ON "PlayLog"("deviceId", "slotIndex", "hourStart");
DROP TABLE "BookingMedia";
DROP TABLE "BookingScreen";
DROP TABLE "Booking";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "CampaignScreen_locationId_slotIndex_idx" ON "CampaignScreen"("locationId", "slotIndex");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignScreen_campaignId_locationId_key" ON "CampaignScreen"("campaignId", "locationId");

-- CreateIndex
CREATE INDEX "CampaignMedia_mediaAssetId_idx" ON "CampaignMedia"("mediaAssetId");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignMedia_campaignId_position_key" ON "CampaignMedia"("campaignId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignMedia_campaignId_mediaAssetId_key" ON "CampaignMedia"("campaignId", "mediaAssetId");

