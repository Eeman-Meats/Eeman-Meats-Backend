const OFFSET = 330 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;

export function indiaDay(now) {
  const local = new Date(now.getTime() + OFFSET);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
}
export function saleWindow(now) {
  const date = indiaDay(now);
  const start = new Date(date.getTime() + (6 * 60 - 330) * 60 * 1000);
  const end = new Date(start.getTime() + 3 * 60 * 60 * 1000);
  const open = now >= start && now < end;
  const nextOpen = now < start ? start : new Date(start.getTime() + DAY);
  return { date, start, end, open, nextOpen };
}
export function deliveryDate(now, kind) {
  const date = indiaDay(now);
  return kind === 'OFFAL' ? date : new Date(date.getTime() + DAY);
}
export async function serverNow(db) {
  const rows = await db.$queryRaw`SELECT clock_timestamp() AS now`;
  return rows[0].now;
}
