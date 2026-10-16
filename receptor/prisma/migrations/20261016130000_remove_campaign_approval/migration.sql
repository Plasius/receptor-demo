-- Campaigns: no approval step, no first-publication / acceptance tracking.
-- Proof of play is one date (proofSentAt) plus an optional uploaded image.
-- Open proof-of-play reminders are closed; the reminders themselves are gone.
UPDATE "Deadline" SET "resolvedAt" = strftime('%Y-%m-%dT%H:%M:%fZ','now'), "outcome" = 'Kivezetve (nincs több proof-of-play határidő).' WHERE "entityType" = 'Campaign' AND "kind" IN ('proof_sent', 'proof_acceptance') AND "resolvedAt" IS NULL;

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
    "proofSentAt" DATETIME,
    "proofImagePath" TEXT,
    "proofImageMime" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Campaign_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Campaign_networkId_fkey" FOREIGN KEY ("networkId") REFERENCES "Network" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Campaign_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Campaign_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Campaign_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Campaign" ("agencyFeeMinor", "cancelledAt", "clientId", "createdAt", "createdById", "currency", "documentId", "endDate", "id", "mediaAssetId", "mediaRotationLoops", "networkId", "notes", "priceMinor", "proofSentAt", "startDate", "status", "title", "updatedAt") SELECT "agencyFeeMinor", "cancelledAt", "clientId", "createdAt", "createdById", "currency", "documentId", "endDate", "id", "mediaAssetId", "mediaRotationLoops", "networkId", "notes", "priceMinor", "proofSentAt", "startDate", "status", "title", "updatedAt" FROM "Campaign";
DROP TABLE "Campaign";
ALTER TABLE "new_Campaign" RENAME TO "Campaign";
CREATE UNIQUE INDEX "Campaign_documentId_key" ON "Campaign"("documentId");
CREATE INDEX "Campaign_clientId_idx" ON "Campaign"("clientId");
CREATE INDEX "Campaign_networkId_startDate_endDate_idx" ON "Campaign"("networkId", "startDate", "endDate");
CREATE INDEX "Campaign_mediaAssetId_idx" ON "Campaign"("mediaAssetId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

