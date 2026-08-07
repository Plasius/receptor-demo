-- CreateTable
CREATE TABLE "DeviceCapex" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "deviceId" TEXT NOT NULL,
    "purchaseMinor" INTEGER NOT NULL,
    "installationMinor" INTEGER NOT NULL DEFAULT 0,
    "cablingMinor" INTEGER NOT NULL DEFAULT 0,
    "ancillaryMinor" INTEGER NOT NULL DEFAULT 0,
    "supplierDocumentId" TEXT,
    "usefulLifeMonths" INTEGER NOT NULL,
    "purchaseDate" DATETIME NOT NULL,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "DeviceCapex_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "DeviceCapex_supplierDocumentId_fkey" FOREIGN KEY ("supplierDocumentId") REFERENCES "Document" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "DeviceCapex_deviceId_idx" ON "DeviceCapex"("deviceId");
