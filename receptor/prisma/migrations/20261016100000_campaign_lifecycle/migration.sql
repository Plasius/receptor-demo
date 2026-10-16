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
    "status" TEXT NOT NULL DEFAULT 'ordered',
    "cancelledAt" DATETIME,
    "notes" TEXT,
    "mediaAssetId" TEXT,
    "mediaRotationLoops" INTEGER NOT NULL DEFAULT 1,
    "priceMinor" INTEGER NOT NULL DEFAULT 0,
    "agencyFeeMinor" INTEGER NOT NULL DEFAULT 0,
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
INSERT INTO "new_Campaign" ("acceptanceStatus", "agencyFeeMinor", "approvalStatus", "approvedAt", "approvedById", "cancelledAt", "clientId", "createdAt", "createdById", "currency", "documentId", "endDate", "firstPublicationDate", "id", "mediaAssetId", "mediaRotationLoops", "networkId", "notes", "priceMinor", "proofSentAt", "startDate", "status", "title", "updatedAt") SELECT "acceptanceStatus", "agencyFeeMinor", "approvalStatus", "approvedAt", "approvedById", "cancelledAt", "clientId", "createdAt", "createdById", "currency", "documentId", "endDate", "firstPublicationDate", "id", "mediaAssetId", "mediaRotationLoops", "networkId", "notes", "priceMinor", "proofSentAt", "startDate", "status", "title", "updatedAt" FROM "Campaign";
DROP TABLE "Campaign";
ALTER TABLE "new_Campaign" RENAME TO "Campaign";
CREATE UNIQUE INDEX "Campaign_documentId_key" ON "Campaign"("documentId");
CREATE INDEX "Campaign_clientId_idx" ON "Campaign"("clientId");
CREATE INDEX "Campaign_networkId_startDate_endDate_idx" ON "Campaign"("networkId", "startDate", "endDate");
CREATE INDEX "Campaign_mediaAssetId_idx" ON "Campaign"("mediaAssetId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;


-- Campaign lifecycle: Megrendelve / Szerződve / Lemondva are stored, Fut and
-- Archivált follow the dates. Előzetes and Visszaigazolt both become
-- Megrendelve (no contract was tracked before); Lezárva becomes Lemondva if it
-- was stopped before its end date, otherwise plain Megrendelve (→ Archivált).
UPDATE "Campaign" SET "status" = 'ordered' WHERE "status" IN ('tentative', 'confirmed');
UPDATE "Campaign" SET "status" = 'cancelled', "cancelledAt" = COALESCE("cancelledAt", "updatedAt")
  WHERE "status" = 'closed' AND "endDate" > strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
UPDATE "Campaign" SET "status" = 'ordered' WHERE "status" = 'closed';

-- Play logs of campaigns deleted by hand-run SQL kept a dangling campaignId;
-- clear it, as onDelete: SetNull would have (the device evidence stays).
UPDATE "PlayLog" SET "campaignId" = NULL WHERE "campaignId" IS NOT NULL AND "campaignId" NOT IN (SELECT "id" FROM "Campaign");
