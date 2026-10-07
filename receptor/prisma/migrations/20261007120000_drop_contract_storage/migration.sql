-- Szerződés-tárolás kivezetése: az egyedi szerződések megszűnnek, a helyszín a
-- keretszerződéshez tartozik, és annak egységes havi díját fizeti; a
-- keretszerződés fájlja és hosszabbítási határidő-mezői kikerülnek.

-- 1) The framework's uniform rent: taken from its site agreements where it was left empty.
UPDATE "FrameworkContract" SET "defaultRentMinor" = (
  SELECT a."rentMinor" FROM "LocationAgreement" a
  WHERE a."frameworkContractId" = "FrameworkContract"."id" AND a."rentMinor" IS NOT NULL
  GROUP BY a."rentMinor" ORDER BY count(*) DESC LIMIT 1
) WHERE "defaultRentMinor" IS NULL;

-- 2) Contract-related reminders go with the contracts.
DELETE FROM "Deadline" WHERE "kind" IN ('framework_extension', 'agreement_expiry')
   OR "entityType" IN ('FrameworkContract', 'LocationAgreement');

-- DropIndex
DROP INDEX "LocationAgreement_frameworkContractId_idx";

-- DropIndex
DROP INDEX "LocationAgreement_locationId_idx";

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_FrameworkContract" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "landlordId" TEXT NOT NULL,
    "startDate" DATETIME NOT NULL,
    "endDate" DATETIME,
    "defaultRentMinor" INTEGER,
    "defaultPaymentTermDays" INTEGER NOT NULL DEFAULT 15,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "FrameworkContract_landlordId_fkey" FOREIGN KEY ("landlordId") REFERENCES "Landlord" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_FrameworkContract" ("createdAt", "defaultPaymentTermDays", "defaultRentMinor", "endDate", "id", "landlordId", "notes", "startDate", "updatedAt") SELECT "createdAt", "defaultPaymentTermDays", "defaultRentMinor", "endDate", "id", "landlordId", "notes", "startDate", "updatedAt" FROM "FrameworkContract";
DROP TABLE "FrameworkContract";
ALTER TABLE "new_FrameworkContract" RENAME TO "FrameworkContract";
CREATE UNIQUE INDEX "FrameworkContract_landlordId_key" ON "FrameworkContract"("landlordId");
CREATE INDEX "FrameworkContract_landlordId_idx" ON "FrameworkContract"("landlordId");
CREATE TABLE "new_Location" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "networkId" TEXT NOT NULL,
    "frameworkContractId" TEXT,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "city" TEXT,
    "latitude" REAL,
    "longitude" REAL,
    "note" TEXT,
    "depositPaidMinor" INTEGER,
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
    CONSTRAINT "Location_frameworkContractId_fkey" FOREIGN KEY ("frameworkContractId") REFERENCES "FrameworkContract" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Location_replacementLocationId_fkey" FOREIGN KEY ("replacementLocationId") REFERENCES "Location" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Location" ("address", "alternativeSiteClaimNotes", "alternativeSiteClaimStatus", "city", "closedAt", "closureReason", "createdAt", "depositPaidMinor", "id", "latitude", "longitude", "name", "networkId", "note", "openedAt", "replacementLocationId", "status", "updatedAt", "frameworkContractId")
SELECT l."address", l."alternativeSiteClaimNotes", l."alternativeSiteClaimStatus", l."city", l."closedAt", l."closureReason", l."createdAt", l."depositPaidMinor", l."id", l."latitude", l."longitude", l."name", l."networkId", l."note", l."openedAt", l."replacementLocationId", l."status", l."updatedAt",
       (SELECT a."frameworkContractId" FROM "LocationAgreement" a WHERE a."locationId" = l."id" ORDER BY a."validFrom" DESC LIMIT 1)
FROM "Location" l;
DROP TABLE "Location";
ALTER TABLE "new_Location" RENAME TO "Location";
CREATE UNIQUE INDEX "Location_replacementLocationId_key" ON "Location"("replacementLocationId");
CREATE INDEX "Location_networkId_idx" ON "Location"("networkId");
DROP TABLE "LocationAgreement";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

