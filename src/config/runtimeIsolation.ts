// Capture the launch mode before dotenv or Prisma can load repository credentials.
// Import this module first in every executable entry point.
const launchedProduction = process.env.NODE_ENV === "production";

function endpoint(value: string | undefined, protocols: string[], local: boolean) {
  try {
    const url = new URL(value || "");
    return protocols.includes(url.protocol) && !!url.hostname && (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) === local);
  } catch { return false; }
}

export function externalDeliveryAllowed() {
  return launchedProduction && process.env.NODE_ENV === "production" &&
    endpoint(process.env.DATABASE_URL, ["postgres:", "postgresql:"], false) &&
    endpoint(process.env.SUPABASE_URL, ["http:", "https:"], false);
}

// Run after application/Prisma imports, but before listening, seeding, or running jobs.
export function assertRuntimeIsolation() {
  const e = process.env;
  if (launchedProduction) {
    if (!externalDeliveryAllowed()) throw new Error("Production startup rejected: local endpoint or unexpected runtime mode.");
    return;
  }
  const blocked = ["RESEND_API_KEY", "ADMIN_NOTIFICATION_EMAIL", "MAIL_FROM",
    "QSTASH_CURRENT_SIGNING_KEY", "QSTASH_NEXT_SIGNING_KEY",
    "EMP_AWS_ACCESS_KEY_ID", "EMP_AWS_SECRET_ACCESS_KEY", "DOCFIX_AWS_ACCESS_KEY_ID", "DOCFIX_AWS_SECRET_ACCESS_KEY"];
  if (e.NODE_ENV === "production" ||
      !endpoint(e.DATABASE_URL, ["postgres:", "postgresql:"], true) ||
      !endpoint(e.SUPABASE_URL, ["http:", "https:"], true) ||
      !e.SUPABASE_BUCKET?.startsWith("emp-test-") ||
      !e.SUPABASE_SERVICE_KEY ||
      e.DOCFIX_ENABLED === "true" || e.EMP_STORAGE_OVERFLOW === "true" ||
      blocked.some(key => !!e[key])) {
    throw new Error("Unsafe local configuration: use loopback database/storage, an emp-test- bucket, and no live notification or cloud processing configuration.");
  }
}
