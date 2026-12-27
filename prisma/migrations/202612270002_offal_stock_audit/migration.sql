CREATE TABLE "eeman_api"."OffalStockAudit" (
  "id" UUID NOT NULL,
  "productId" UUID NOT NULL,
  "saleDate" DATE NOT NULL,
  "allocatedBefore" INTEGER NOT NULL,
  "allocatedAfter" INTEGER NOT NULL,
  "actorId" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OffalStockAudit_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OffalStockAudit_productId_fkey" FOREIGN KEY ("productId") REFERENCES "eeman_api"."Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OffalStockAudit_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "eeman_api"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "OffalStockAudit_saleDate_createdAt_idx" ON "eeman_api"."OffalStockAudit"("saleDate", "createdAt");
