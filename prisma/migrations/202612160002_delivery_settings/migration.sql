CREATE TABLE "eeman_api"."StoreSettings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "deliveryFeePaise" INTEGER NOT NULL DEFAULT 2900,
    "freeDeliveryThresholdPaise" INTEGER NOT NULL DEFAULT 50000,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StoreSettings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StoreSettings_singleton" CHECK ("id" = 1),
    CONSTRAINT "StoreSettings_amounts" CHECK ("deliveryFeePaise" >= 0 AND "freeDeliveryThresholdPaise" > 0)
);
INSERT INTO "eeman_api"."StoreSettings" ("id", "deliveryFeePaise", "freeDeliveryThresholdPaise") VALUES (1, 2900, 50000);
