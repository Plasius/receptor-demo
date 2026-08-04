/*
  Warnings:

  - You are about to drop the `Contract` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the column `contractId` on the `Booking` table. All the data in the column will be lost.
  - You are about to drop the column `contractId` on the `FinanceEntry` table. All the data in the column will be lost.
  - You are about to drop the column `contractId` on the `Invoice` table. All the data in the column will be lost.

*/
-- DropIndex
DROP INDEX "Contract_networkId_idx";

-- DropIndex
DROP INDEX "Contract_clientId_idx";

-- DropIndex
DROP INDEX "Contract_documentId_key";

-- DropTable
PRAGMA foreign_keys=off;
DROP TABLE "Contract";
PRAGMA foreign_keys=on;

-- CreateTable
CREATE TABLE "Campaign" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "clientId" TEXT NOT NULL,
    "documentId" TEXT,
    "title" TEXT NOT NULL,
    "startDate" DATETIME NOT NULL,
    "endDate" DATETIME NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'order_pending_send',
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Campaign_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Campaign_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON DELETE SET NULL ON UPDATE CASCADE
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
    "clientId" TEXT NOT NULL,
    "campaignId" TEXT,
    "priceMinor" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'HUF',
    "status" TEXT NOT NULL DEFAULT 'tentative',
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Booking_networkId_fkey" FOREIGN KEY ("networkId") REFERENCES "Network" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Booking_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Booking_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Booking_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Booking" ("clientId", "createdAt", "createdById", "currency", "endDate", "id", "mediaName", "networkId", "notes", "priceMinor", "slotIndex", "startDate", "status", "updatedAt") SELECT "clientId", "createdAt", "createdById", "currency", "endDate", "id", "mediaName", "networkId", "notes", "priceMinor", "slotIndex", "startDate", "status", "updatedAt" FROM "Booking";
DROP TABLE "Booking";
ALTER TABLE "new_Booking" RENAME TO "Booking";
CREATE INDEX "Booking_networkId_slotIndex_startDate_endDate_idx" ON "Booking"("networkId", "slotIndex", "startDate", "endDate");
CREATE INDEX "Booking_clientId_idx" ON "Booking"("clientId");
CREATE INDEX "Booking_campaignId_idx" ON "Booking"("campaignId");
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
    CONSTRAINT "FinanceEntry_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FinanceEntry_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FinanceEntry_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FinanceEntry_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FinanceEntry_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "FinanceEntry_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_FinanceEntry" ("amountMinor", "bookingId", "categoryId", "clientId", "createdAt", "createdById", "currency", "date", "description", "documentId", "id", "invoiceId", "isRecurring", "locationId", "networkId", "recurringSourceKey", "type", "updatedAt", "vatRate") SELECT "amountMinor", "bookingId", "categoryId", "clientId", "createdAt", "createdById", "currency", "date", "description", "documentId", "id", "invoiceId", "isRecurring", "locationId", "networkId", "recurringSourceKey", "type", "updatedAt", "vatRate" FROM "FinanceEntry";
DROP TABLE "FinanceEntry";
ALTER TABLE "new_FinanceEntry" RENAME TO "FinanceEntry";
CREATE UNIQUE INDEX "FinanceEntry_documentId_key" ON "FinanceEntry"("documentId");
CREATE INDEX "FinanceEntry_type_date_idx" ON "FinanceEntry"("type", "date");
CREATE INDEX "FinanceEntry_networkId_date_idx" ON "FinanceEntry"("networkId", "date");
CREATE UNIQUE INDEX "FinanceEntry_recurringSourceKey_date_key" ON "FinanceEntry"("recurringSourceKey", "date");
CREATE TABLE "new_Invoice" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "campaignId" TEXT,
    "billingPeriodStart" DATETIME,
    "clientId" TEXT NOT NULL,
    "invoiceNumber" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "issueDate" DATETIME,
    "dueDate" DATETIME,
    "netAmountMinor" INTEGER NOT NULL,
    "vatAmountMinor" INTEGER NOT NULL,
    "grossAmountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'HUF',
    "pdfPath" TEXT,
    "providerRef" TEXT,
    "providerName" TEXT NOT NULL DEFAULT 'mock',
    "idempotencyKey" TEXT NOT NULL,
    "failureReason" TEXT,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Invoice_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Invoice_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Invoice_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Invoice" ("clientId", "createdAt", "createdById", "currency", "dueDate", "failureReason", "grossAmountMinor", "id", "idempotencyKey", "invoiceNumber", "issueDate", "netAmountMinor", "notes", "pdfPath", "providerName", "providerRef", "status", "updatedAt", "vatAmountMinor") SELECT "clientId", "createdAt", "createdById", "currency", "dueDate", "failureReason", "grossAmountMinor", "id", "idempotencyKey", "invoiceNumber", "issueDate", "netAmountMinor", "notes", "pdfPath", "providerName", "providerRef", "status", "updatedAt", "vatAmountMinor" FROM "Invoice";
DROP TABLE "Invoice";
ALTER TABLE "new_Invoice" RENAME TO "Invoice";
CREATE UNIQUE INDEX "Invoice_idempotencyKey_key" ON "Invoice"("idempotencyKey");
CREATE INDEX "Invoice_clientId_idx" ON "Invoice"("clientId");
CREATE INDEX "Invoice_status_idx" ON "Invoice"("status");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "Campaign_documentId_key" ON "Campaign"("documentId");

-- CreateIndex
CREATE INDEX "Campaign_clientId_idx" ON "Campaign"("clientId");
