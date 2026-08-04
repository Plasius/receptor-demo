-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Document" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "filename" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storagePath" TEXT NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT 'sales_contract',
    "status" TEXT NOT NULL DEFAULT 'queued',
    "uploadedById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Document_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Document" ("contentHash", "createdAt", "filename", "id", "mimeType", "sizeBytes", "status", "storagePath", "updatedAt", "uploadedById") SELECT "contentHash", "createdAt", "filename", "id", "mimeType", "sizeBytes", "status", "storagePath", "updatedAt", "uploadedById" FROM "Document";
DROP TABLE "Document";
ALTER TABLE "new_Document" RENAME TO "Document";
CREATE UNIQUE INDEX "Document_contentHash_key" ON "Document"("contentHash");
CREATE INDEX "Document_status_idx" ON "Document"("status");
CREATE INDEX "Document_purpose_idx" ON "Document"("purpose");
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
    "bookingId" TEXT,
    "contractId" TEXT,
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
    CONSTRAINT "FinanceEntry_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FinanceEntry_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FinanceEntry_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FinanceEntry_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FinanceEntry_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FinanceEntry_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_FinanceEntry" ("amountMinor", "bookingId", "categoryId", "clientId", "contractId", "createdAt", "createdById", "currency", "date", "description", "id", "invoiceId", "isRecurring", "locationId", "networkId", "recurringSourceKey", "type", "updatedAt", "vatRate") SELECT "amountMinor", "bookingId", "categoryId", "clientId", "contractId", "createdAt", "createdById", "currency", "date", "description", "id", "invoiceId", "isRecurring", "locationId", "networkId", "recurringSourceKey", "type", "updatedAt", "vatRate" FROM "FinanceEntry";
DROP TABLE "FinanceEntry";
ALTER TABLE "new_FinanceEntry" RENAME TO "FinanceEntry";
CREATE UNIQUE INDEX "FinanceEntry_documentId_key" ON "FinanceEntry"("documentId");
CREATE INDEX "FinanceEntry_type_date_idx" ON "FinanceEntry"("type", "date");
CREATE INDEX "FinanceEntry_networkId_date_idx" ON "FinanceEntry"("networkId", "date");
CREATE UNIQUE INDEX "FinanceEntry_recurringSourceKey_date_key" ON "FinanceEntry"("recurringSourceKey", "date");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
