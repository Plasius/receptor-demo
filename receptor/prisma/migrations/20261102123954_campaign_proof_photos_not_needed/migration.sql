-- Igazolókép not needed for this campaign. A plain ADD COLUMN, not a table
-- rebuild: Campaign is what every playlist reads.
ALTER TABLE "Campaign" ADD COLUMN "proofPhotosNotNeeded" BOOLEAN NOT NULL DEFAULT false;
