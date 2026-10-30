-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_MediaRendition" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "mediaAssetId" TEXT NOT NULL,
    "widthPx" INTEGER NOT NULL,
    "heightPx" INTEGER NOT NULL,
    "contentHash" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storagePath" TEXT NOT NULL,
    "codecName" TEXT,
    "fps" REAL,
    "normalized" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MediaRendition_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_MediaRendition" ("codecName", "contentHash", "createdAt", "fps", "heightPx", "id", "mediaAssetId", "mimeType", "sizeBytes", "storagePath", "widthPx") SELECT "codecName", "contentHash", "createdAt", "fps", "heightPx", "id", "mediaAssetId", "mimeType", "sizeBytes", "storagePath", "widthPx" FROM "MediaRendition";
DROP TABLE "MediaRendition";
ALTER TABLE "new_MediaRendition" RENAME TO "MediaRendition";
CREATE UNIQUE INDEX "MediaRendition_mediaAssetId_widthPx_heightPx_normalized_key" ON "MediaRendition"("mediaAssetId", "widthPx", "heightPx", "normalized");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

