-- Lemondás napja: a lemondás hónapját eddig arányosan számlázzuk.
ALTER TABLE "Campaign" ADD COLUMN "cancelledAt" DATETIME;
