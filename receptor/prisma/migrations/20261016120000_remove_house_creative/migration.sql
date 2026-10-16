-- No automatic fill: the per-network house creative (fallback) is removed.
-- Unbooked slots are left out of the loop; infotainment plays only where booked.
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
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Network" ("active", "createdAt", "description", "id", "name", "programmaticSlotIndex", "slotCount", "slotDurationSec", "updatedAt") SELECT "active", "createdAt", "description", "id", "name", "programmaticSlotIndex", "slotCount", "slotDurationSec", "updatedAt" FROM "Network";
DROP TABLE "Network";
ALTER TABLE "new_Network" RENAME TO "Network";
CREATE UNIQUE INDEX "Network_name_key" ON "Network"("name");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

