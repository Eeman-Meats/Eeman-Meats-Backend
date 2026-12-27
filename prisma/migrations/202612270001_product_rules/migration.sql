ALTER TABLE "eeman_api"."Product"
  ADD COLUMN "customizationRequired" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "specialRequestEnabled" BOOLEAN NOT NULL DEFAULT true;
