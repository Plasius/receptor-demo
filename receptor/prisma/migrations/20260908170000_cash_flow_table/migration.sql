-- CreateTable
CREATE TABLE "CashFlowLineItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "section" TEXT NOT NULL,
    "networkId" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "CashFlowLineItem_networkId_fkey" FOREIGN KEY ("networkId") REFERENCES "Network" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CashFlowEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "lineItemId" TEXT NOT NULL,
    "month" DATETIME NOT NULL,
    "amountMinor" INTEGER NOT NULL DEFAULT 0,
    "updatedById" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "CashFlowEntry_lineItemId_fkey" FOREIGN KEY ("lineItemId") REFERENCES "CashFlowLineItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CashFlowEntry_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "CashFlowLineItem_section_order_idx" ON "CashFlowLineItem"("section", "order");

-- CreateIndex
CREATE UNIQUE INDEX "CashFlowEntry_lineItemId_month_key" ON "CashFlowEntry"("lineItemId", "month");
