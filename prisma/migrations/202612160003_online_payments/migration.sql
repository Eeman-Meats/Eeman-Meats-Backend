SET search_path TO "eeman_api";
-- CreateEnum
CREATE TYPE "CheckoutStatus" AS ENUM ('INITIALIZING', 'PENDING', 'CONFIRMED', 'REFUND_REQUIRED', 'REFUND_PENDING', 'REFUNDED');

-- AlterEnum
ALTER TYPE "PaymentMethod" ADD VALUE 'RAZORPAY';

-- CreateTable
CREATE TABLE "PaymentCheckout" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "idempotencyKey" VARCHAR(100) NOT NULL,
    "requestHash" VARCHAR(64) NOT NULL,
    "kind" "OrderKind" NOT NULL,
    "status" "CheckoutStatus" NOT NULL DEFAULT 'INITIALIZING',
    "snapshot" JSONB NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "deliveryDate" DATE NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "razorpayOrderId" VARCHAR(80),
    "paymentId" VARCHAR(80),
    "refundId" VARCHAR(80),
    "orderId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PaymentCheckout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockReservation" (
    "id" UUID NOT NULL,
    "checkoutId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "saleDate" DATE NOT NULL,
    "quantity" INTEGER NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "StockReservation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PaymentCheckout_razorpayOrderId_key" ON "PaymentCheckout"("razorpayOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentCheckout_paymentId_key" ON "PaymentCheckout"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentCheckout_orderId_key" ON "PaymentCheckout"("orderId");

-- CreateIndex
CREATE INDEX "PaymentCheckout_status_expiresAt_idx" ON "PaymentCheckout"("status", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentCheckout_userId_idempotencyKey_key" ON "PaymentCheckout"("userId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "StockReservation_productId_saleDate_expiresAt_idx" ON "StockReservation"("productId", "saleDate", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "StockReservation_checkoutId_productId_key" ON "StockReservation"("checkoutId", "productId");

-- AddForeignKey
ALTER TABLE "StockReservation" ADD CONSTRAINT "StockReservation_checkoutId_fkey" FOREIGN KEY ("checkoutId") REFERENCES "PaymentCheckout"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "StockReservation" ADD CONSTRAINT "reservation_quantity_positive" CHECK ("quantity" > 0);
ALTER TABLE "PaymentCheckout" ADD CONSTRAINT "checkout_amount_positive" CHECK ("amountPaise" >= 100);
