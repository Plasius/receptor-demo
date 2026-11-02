-- Whether an igazolókép was taken on the spot or chosen from the phone.
ALTER TABLE "CampaignProofPhoto" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'camera';
