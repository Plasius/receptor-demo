-- One client address (also the billing address): keep a billing address where one was set.
UPDATE "Client" SET "address" = "billingAddress" WHERE "billingAddress" IS NOT NULL AND "billingAddress" <> '';

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Client" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "taxId" TEXT,
    "address" TEXT,
    "contactName" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "billingName" TEXT,
    "isAgency" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Client" ("address", "billingName", "contactName", "createdAt", "email", "id", "isAgency", "name", "phone", "taxId", "updatedAt") SELECT "address", "billingName", "contactName", "createdAt", "email", "id", "isAgency", "name", "phone", "taxId", "updatedAt" FROM "Client";
DROP TABLE "Client";
ALTER TABLE "new_Client" RENAME TO "Client";
CREATE INDEX "Client_name_idx" ON "Client"("name");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

