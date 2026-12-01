-- Operator's verdict per power loss / internet outage (site or Minta Média)
CREATE TABLE "OutageReview" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "deviceEventId" TEXT NOT NULL,
    "cause" TEXT NOT NULL,
    "note" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OutageReview_deviceEventId_fkey" FOREIGN KEY ("deviceEventId") REFERENCES "DeviceEvent" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "OutageReview_deviceEventId_key" ON "OutageReview"("deviceEventId");
