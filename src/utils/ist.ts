// Instants remain unchanged at rest and over the API; this module is for display
// and business-day boundaries. India uses a fixed +05:30 offset.
export const IST_OFFSET_MS = 330 * 60 * 1000;
export function istWallClock(date: Date): Date {
  return new Date(date.getTime() + IST_OFFSET_MS);
}
export function istDateKey(date = new Date()): string {
  return istWallClock(date).toISOString().slice(0, 10);
}
export function formatIstTimestamp(date: Date): string {
  if (!Number.isFinite(date.getTime())) return "N/A";
  const iso = istWallClock(date).toISOString();
  return `${iso.slice(0, 10).split("-").reverse().join("-")} ${iso.slice(11, 19)} IST`;
}
export function istIsoTimestamp(date = new Date()): string {
  return istWallClock(date).toISOString().replace("Z", "+05:30");
}
