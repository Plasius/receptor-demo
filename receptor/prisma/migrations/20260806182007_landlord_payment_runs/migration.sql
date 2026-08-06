-- CreateTable
CREATE TABLE "LandlordPayment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "landlordId" TEXT NOT NULL,
    "periodStart" DATETIME NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "totalAmountMinor" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "approvedById" TEXT,
    "approvedAt" DATETIME,
    "paidAt" DATETIME,
    "paymentNote" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "LandlordPayment_landlordId_fkey" FOREIGN KEY ("landlordId") REFERENCES "Landlord" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "LandlordPayment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "LandlordPayment_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "LandlordPaymentLine" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "landlordPaymentId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "networkId" TEXT NOT NULL,
    "rentMinor" INTEGER NOT NULL,
    "adjustmentMinor" INTEGER NOT NULL DEFAULT 0,
    "adjustmentNote" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LandlordPaymentLine_landlordPaymentId_fkey" FOREIGN KEY ("landlordPaymentId") REFERENCES "LandlordPayment" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "LandlordPaymentLine_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "LandlordPaymentLine_networkId_fkey" FOREIGN KEY ("networkId") REFERENCES "Network" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "LandlordPayment_landlordId_idx" ON "LandlordPayment"("landlordId");

-- CreateIndex
CREATE INDEX "LandlordPayment_status_idx" ON "LandlordPayment"("status");

-- CreateIndex
CREATE UNIQUE INDEX "LandlordPayment_landlordId_periodStart_key" ON "LandlordPayment"("landlordId", "periodStart");

-- CreateIndex
CREATE INDEX "LandlordPaymentLine_landlordPaymentId_idx" ON "LandlordPaymentLine"("landlordPaymentId");
