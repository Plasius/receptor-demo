-- Since when a screen has kept reporting a playback error (2-hour rule)
ALTER TABLE "Device" ADD COLUMN "playbackErrorSince" DATETIME;
