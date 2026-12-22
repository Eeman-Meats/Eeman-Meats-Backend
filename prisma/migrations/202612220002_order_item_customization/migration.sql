SET search_path TO "eeman_api";

ALTER TABLE "OrderItem" ADD COLUMN "customizationOption" VARCHAR(40);
