-- CreateTable
CREATE TABLE "CampaignProofPhoto" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "campaignId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "storagePath" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "takenAt" DATETIME NOT NULL,
    "latitude" REAL,
    "longitude" REAL,
    "accuracyM" REAL,
    "distanceM" INTEGER,
    "uploadedById" TEXT,
    "drivePath" TEXT,
    "driveUploadedAt" DATETIME,
    "localRemovedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "CampaignProofPhoto_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CampaignProofPhoto_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "CampaignProofPhoto_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "CampaignProofPhoto_locationId_idx" ON "CampaignProofPhoto"("locationId");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignProofPhoto_campaignId_locationId_key" ON "CampaignProofPhoto"("campaignId", "locationId");
