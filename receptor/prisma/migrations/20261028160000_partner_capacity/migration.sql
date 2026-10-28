-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Network" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "slotCount" INTEGER NOT NULL DEFAULT 6,
    "slotDurationSec" INTEGER NOT NULL DEFAULT 10,
    "programmaticSlotIndex" INTEGER,
    "partnerId" TEXT,
    "centralCapacity" INTEGER NOT NULL DEFAULT 0,
    "storeCapacity" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Network_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Network" ("active", "createdAt", "description", "id", "name", "partnerId", "programmaticSlotIndex", "slotCount", "slotDurationSec", "updatedAt") SELECT "active", "createdAt", "description", "id", "name", "partnerId", "programmaticSlotIndex", "slotCount", "slotDurationSec", "updatedAt" FROM "Network";
DROP TABLE "Network";
ALTER TABLE "new_Network" RENAME TO "Network";
CREATE UNIQUE INDEX "Network_name_key" ON "Network"("name");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

