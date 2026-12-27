CREATE TABLE "eeman_api"."PaymentFailure" (
  "id" UUID NOT NULL,
  "checkoutId" UUID NOT NULL,
  "paymentId" VARCHAR(80) NOT NULL,
  "errorCode" VARCHAR(100),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaymentFailure_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PaymentFailure_checkoutId_fkey" FOREIGN KEY ("checkoutId") REFERENCES "eeman_api"."PaymentCheckout"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PaymentFailure_paymentId_key" ON "eeman_api"."PaymentFailure"("paymentId");
CREATE INDEX "PaymentFailure_checkoutId_createdAt_idx" ON "eeman_api"."PaymentFailure"("checkoutId", "createdAt");
