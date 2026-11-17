-- Reminder for campaigns booked without a creative
ALTER TABLE "Campaign" ADD COLUMN "noCreativeRemindedAt" DATETIME;
