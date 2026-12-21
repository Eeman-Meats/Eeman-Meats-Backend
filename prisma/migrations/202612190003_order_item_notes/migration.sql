SET search_path TO "eeman_api";

ALTER TABLE "OrderItem" ADD COLUMN "note" VARCHAR(500);
