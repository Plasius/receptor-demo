-- Partner login address (/belepes/<slug>) and logo.
ALTER TABLE "Partner" ADD COLUMN "slug" TEXT;
ALTER TABLE "Partner" ADD COLUMN "logoPath" TEXT;
ALTER TABLE "Partner" ADD COLUMN "logoMime" TEXT;
CREATE UNIQUE INDEX "Partner_slug_key" ON "Partner"("slug");
