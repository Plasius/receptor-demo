-- AlterTable
ALTER TABLE "User" ADD COLUMN "reportEmail" TEXT;

-- CreateTable
CREATE TABLE "PartnerReportMail" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "to" TEXT NOT NULL,
    "sentAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PartnerReportMail_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "PartnerReportMail_partnerId_month_idx" ON "PartnerReportMail"("partnerId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerReportMail_userId_month_key" ON "PartnerReportMail"("userId", "month");

