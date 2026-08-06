/*
  Warnings:

  - You are about to drop the column `active` on the `Location` table. All the data in the column will be lost.

*/
-- CreateTable
CREATE TABLE "LocationStatusHistory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "locationId" TEXT NOT NULL,
    "fromStatus" TEXT NOT NULL,
    "toStatus" TEXT NOT NULL,
    "reason" TEXT,
    "changedById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LocationStatusHistory_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "LocationStatusHistory_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Landlord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "taxId" TEXT,
    "address" TEXT,
    "contactName" TEXT,
    "contactEmail" TEXT,
    "contactPhone" TEXT,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "FrameworkContract" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "landlordId" TEXT NOT NULL,
    "startDate" DATETIME NOT NULL,
    "endDate" DATETIME,
    "extensionNoticeLeadDays" INTEGER NOT NULL DEFAULT 180,
    "extensionCutoffDate" DATETIME,
    "signedPdfPath" TEXT,
    "defaultRentMinor" INTEGER,
    "defaultPaymentTermDays" INTEGER NOT NULL DEFAULT 15,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "FrameworkContract_landlordId_fkey" FOREIGN KEY ("landlordId") REFERENCES "Landlord" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "LocationAgreement" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "locationId" TEXT NOT NULL,
    "frameworkContractId" TEXT NOT NULL,
    "rentMinor" INTEGER,
    "paymentMethod" TEXT,
    "dueDayOfMonth" INTEGER NOT NULL DEFAULT 1,
    "placementDetails" TEXT,
    "handoverConditions" TEXT,
    "landlordMaintenanceDuties" TEXT,
    "signedPdfPath" TEXT,
    "validFrom" DATETIME NOT NULL,
    "validTo" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "LocationAgreement_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "LocationAgreement_frameworkContractId_fkey" FOREIGN KEY ("frameworkContractId") REFERENCES "FrameworkContract" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Deadline" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "dueAt" DATETIME NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "escalationTier" INTEGER NOT NULL DEFAULT 0,
    "resolvedAt" DATETIME,
    "outcome" TEXT,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Deadline_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Location" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "networkId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "city" TEXT,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'planned',
    "openedAt" DATETIME,
    "closedAt" DATETIME,
    "closureReason" TEXT,
    "alternativeSiteClaimStatus" TEXT NOT NULL DEFAULT 'none',
    "alternativeSiteClaimNotes" TEXT,
    "replacementLocationId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Location_networkId_fkey" FOREIGN KEY ("networkId") REFERENCES "Network" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Location_replacementLocationId_fkey" FOREIGN KEY ("replacementLocationId") REFERENCES "Location" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Location" ("address", "city", "createdAt", "id", "name", "networkId", "note", "updatedAt") SELECT "address", "city", "createdAt", "id", "name", "networkId", "note", "updatedAt" FROM "Location";
DROP TABLE "Location";
ALTER TABLE "new_Location" RENAME TO "Location";
CREATE UNIQUE INDEX "Location_replacementLocationId_key" ON "Location"("replacementLocationId");
CREATE INDEX "Location_networkId_idx" ON "Location"("networkId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "LocationStatusHistory_locationId_idx" ON "LocationStatusHistory"("locationId");

-- CreateIndex
CREATE INDEX "Landlord_name_idx" ON "Landlord"("name");

-- CreateIndex
CREATE INDEX "FrameworkContract_landlordId_idx" ON "FrameworkContract"("landlordId");

-- CreateIndex
CREATE INDEX "LocationAgreement_locationId_idx" ON "LocationAgreement"("locationId");

-- CreateIndex
CREATE INDEX "LocationAgreement_frameworkContractId_idx" ON "LocationAgreement"("frameworkContractId");

-- CreateIndex
CREATE INDEX "Deadline_dueAt_idx" ON "Deadline"("dueAt");

-- CreateIndex
CREATE INDEX "Deadline_ownerUserId_idx" ON "Deadline"("ownerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "Deadline_entityType_entityId_kind_key" ON "Deadline"("entityType", "entityId", "kind");
