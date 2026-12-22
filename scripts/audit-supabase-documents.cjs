// Read-only maintenance tool. No uploads, deletes, database mutations or emails.
const { writeFileSync } = require("node:fs");
const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;

function classify(objects, references, now = Date.now()) {
  const live = new Set(references.live);
  const receipts = new Set(references.receipts);
  const candidates = [];
  const counts = { protected: 0, cleanupReceipt: 0, recentOrUnknown: 0, outOfScope: 0, candidate: 0, candidateBytes: 0 };
  for (const object of objects) {
    const { path, size, createdAt, updatedAt } = object;
    if (live.has(path)) { counts.protected++; continue; }
    if (receipts.has(path)) { counts.cleanupReceipt++; continue; }
    if (!/^employees\/[^/]+\/(?:selfie_[^/]+|documents\/[^/]+)$/.test(path)) { counts.outOfScope++; continue; }
    const created = Date.parse(createdAt);
    const updated = Date.parse(updatedAt);
    if (!Number.isFinite(created) || !Number.isFinite(updated) || !Number.isSafeInteger(size) || size < 0 || Math.max(created, updated) > now - SEVEN_DAYS) {
      counts.recentOrUnknown++; continue;
    }
    candidates.push(object);
    counts.candidate++;
    counts.candidateBytes += size;
  }
  const listed = new Set(objects.map(o => o.path));
  const missing = [...live].filter(p => p.startsWith("employees/") && !listed.has(p));
  return { counts, candidates, missing };
}

async function listObjects(bucket) {
  const objects = [];
  const seen = new Set();
  async function walk(prefix) {
    for (let offset = 0; ; offset += 100) {
      const { data, error } = await bucket.list(prefix, { limit: 100, offset, sortBy: { column: "name", order: "asc" } });
      if (error || !Array.isArray(data)) throw new Error("Storage listing failed; audit aborted.");
      for (const item of data) {
        if (typeof item.name !== "string" || !item.name || item.name.includes("/") || ["..", "."].includes(item.name)) throw new Error("Unexpected storage listing; audit aborted.");
        const path = prefix + "/" + item.name;
        if (seen.has(path)) throw new Error("Duplicate listing entry; possible concurrent change. Retry during maintenance.");
        seen.add(path);
        if (item.id == null && item.metadata == null) await walk(path);
        else objects.push({ path, size: item.metadata?.size ?? null, createdAt: item.created_at, updatedAt: item.updated_at });
      }
      if (data.length < 100) break;
    }
  }
  await walk("employees");
  return objects;
}

async function main() {
  if (process.argv.length !== 4 || process.argv[2] !== "--output") throw new Error("Usage: node scripts/audit-supabase-documents.cjs --output <private-new-json-file>");
  for (const name of ["DATABASE_URL", "SUPABASE_URL", "SUPABASE_SERVICE_KEY", "SUPABASE_BUCKET"]) {
    if (!process.env[name]) throw new Error("Missing required environment variable: " + name);
  }
  const { PrismaClient } = require("@prisma/client");
  const { createClient } = require("@supabase/supabase-js");
  const prisma = new PrismaClient();
  try {
    const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const objects = await listObjects(client.storage.from(process.env.SUPABASE_BUCKET));
    const references = await prisma.$transaction(async tx => {
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      const [employees, documents, updates, staged, receipts] = await Promise.all([
        tx.employee.findMany({ select: { selfieFilename: true } }),
        tx.document.findMany({ select: { storedFilename: true } }),
        tx.updateDocument.findMany({ select: { storedFilename: true } }),
        tx.registrationSubmissionFile.findMany({ select: { path: true } }),
        tx.registrationSubmission.findMany({ select: { cleanupPaths: true } }),
      ]);
      const supabaseOnly = values => values.filter(p => typeof p === "string" && p && !p.startsWith("s3:"));
      return { live: supabaseOnly([...employees.map(e => e.selfieFilename), ...documents.map(d => d.storedFilename), ...updates.map(d => d.storedFilename), ...staged.map(d => d.path)]), receipts: supabaseOnly(receipts.flatMap(r => r.cleanupPaths)) };
    }, { isolationLevel: "RepeatableRead", timeout: 120000 });
    const result = classify(objects, references);
    writeFileSync(process.argv[3], JSON.stringify({ auditedAt: new Date().toISOString(), bucket: process.env.SUPABASE_BUCKET, listedObjects: objects.length, ...result }, null, 2), { flag: "wx", mode: 0o600 });
    console.log(JSON.stringify({ listedObjects: objects.length, ...result.counts, missingReferencedObjects: result.missing.length }, null, 2));
    console.log("Read-only audit complete. Candidates are NOT approved for deletion.");
  } finally { await prisma.$disconnect(); }
}

module.exports = { classify, listObjects };
if (require.main === module) main().catch(() => { console.error("Audit failed. Verify required environment variables, output location, database schema and storage access. No deletion was attempted."); process.exitCode = 1; });
