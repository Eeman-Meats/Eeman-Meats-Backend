SET search_path TO "eeman_api";

ALTER TABLE "Product" ADD COLUMN "customizationOptions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
