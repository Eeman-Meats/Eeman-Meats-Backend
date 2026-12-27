const OFFSET = 330 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
// Temporary QA switch. Keep false in production; it keeps offal ordering open
// so inventory and checkout can be tested at any time.
export const offalTestMode = process.env.OFFAL_TEST_MODE === 'true';

export function indiaDay(now) {
  const local = new Date(now.getTime() + OFFSET);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
}
export function saleWindow(now) {
  const date = indiaDay(now);
  const start = new Date(date.getTime() + (6 * 60 - 330) * 60 * 1000);
  const end = new Date(start.getTime() + 3 * 60 * 60 * 1000);
  const open = offalTestMode || (now >= start && now < end);
  const nextOpen = now < start ? start : new Date(start.getTime() + DAY);
  return { date, start, end, open, nextOpen };
}
export function deliveryDate(now, kind) {
  const date = indiaDay(now);
  return kind === 'OFFAL' ? date : new Date(date.getTime() + DAY);
}
export async function serverNow(db) {
  if (process.env.TEST_CLOCK_NOW) return new Date(process.env.TEST_CLOCK_NOW);
  const rows = await db.$queryRaw`SELECT clock_timestamp() AS now`;
  return rows[0].now;
}
