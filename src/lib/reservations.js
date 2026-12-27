import { serverNow } from './time.js';

// Call after taking the per-product/day transaction lock shared with orders and admin edits.
export async function reservedPieces(tx, productId, dateKey, excludeCheckoutId = null) {
  const now = await serverNow(tx);
  const rows = await tx.$queryRaw`
    SELECT COALESCE(SUM(r."quantity"), 0)::int AS count
    FROM "eeman_api"."StockReservation" r
    JOIN "eeman_api"."PaymentCheckout" c ON c.id = r."checkoutId"
    WHERE r."productId" = ${productId}::uuid AND r."saleDate" = ${dateKey}::date
      AND r."expiresAt" > ${now} AND c.status IN ('INITIALIZING', 'PENDING')
      AND (${excludeCheckoutId}::uuid IS NULL OR r."checkoutId" <> ${excludeCheckoutId}::uuid)`;
  return rows[0].count;
}
export async function lockStock(tx, productId, dateKey) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${productId + ':' + dateKey}, 0))::text AS locked`;
}
