import type { Prisma, PrismaClient } from "@prisma/client";

export type SizePlan = {
  path: string;
  mime: "application/pdf" | "image/jpeg";
  originalBytes: number;
  candidateBytes: number;
  references: { kind: "document" | "update_document" | "employee_selfie"; id: string }[];
};

type Ref = SizePlan["references"][number];
type Actual = Ref & { bytes: number | null; mime: string | null };
const MAX = 5 * 1024 * 1024;
function signature(r: Ref): string { return JSON.stringify([r.kind,r.id]); }

export function validatePlan(plan: SizePlan) {
  if (!plan.path.startsWith("employees/") || !["application/pdf","image/jpeg"].includes(plan.mime)
    || !Number.isSafeInteger(plan.originalBytes) || !Number.isSafeInteger(plan.candidateBytes)
    || plan.candidateBytes <= 0 || plan.originalBytes > MAX || plan.candidateBytes >= plan.originalBytes
    || !Array.isArray(plan.references) || plan.references.length === 0
    || plan.references.some(r => !r.id || !["document","update_document","employee_selfie"].includes(r.kind))
    || new Set(plan.references.map(signature)).size !== plan.references.length) {
    throw new Error("Invalid metadata plan");
  }
}

async function readReferences(tx: Prisma.TransactionClient, path: string): Promise<Actual[]> {
  // Deliberately use exact object paths and include every update request status.
  return tx.$queryRaw<Actual[]>`
    SELECT 'document'::text AS kind, id, "fileSize" AS bytes, "mimeType" AS mime
    FROM "Document" WHERE "storedFilename" = ${path}
    UNION ALL
    SELECT 'update_document'::text, id, "fileSize", "mimeType"
    FROM "UpdateDocument" WHERE "storedFilename" = ${path}
    UNION ALL
    SELECT 'employee_selfie'::text, id, "selfieSize", "selfieMimeType"
    FROM "Employee" WHERE "selfieFilename" = ${path}
  `;
}

// Deliberately not wired to any route, CLI or production executor.
// A future orchestrator must verify remote bytes and exclusive writer isolation
// independently. This routine cannot prove a cross-system storage commit.
export async function reconcileSize(db: PrismaClient, plan: SizePlan, rollback = false) {
  validatePlan(plan);
  const before = rollback ? plan.candidateBytes : plan.originalBytes;
  const after = rollback ? plan.originalBytes : plan.candidateBytes;
  return db.$transaction(async tx => {
    const gate = await tx.$queryRaw<{phase:string}[]>`
      SELECT phase FROM retro_maintenance.gate WHERE id=1 FOR UPDATE
    `;
    const active = await tx.$queryRaw<{count:bigint}[]>`SELECT count(*) AS count FROM retro_maintenance.active`;
    if (gate.length !== 1 || gate[0].phase !== "locked" || active[0]?.count !== 0n) {
      throw new Error("Maintenance not locked and drained");
    }
    const refs = await readReferences(tx,plan.path);
    const expected = new Set(plan.references.map(signature));
    if (refs.length !== expected.size || refs.some(r => !expected.has(signature(r)) || r.mime !== plan.mime || r.bytes !== before)) {
      throw new Error("Reference or metadata conflict");
    }
    for (const r of refs) {
      let changed: number;
      if (r.kind === "document") changed = await tx.$executeRaw`
        UPDATE "Document" SET "fileSize"=${after}
        WHERE id=${r.id} AND "storedFilename"=${plan.path} AND "fileSize"=${before} AND "mimeType"=${plan.mime}
      `;
      else if (r.kind === "update_document") changed = await tx.$executeRaw`
        UPDATE "UpdateDocument" SET "fileSize"=${after}
        WHERE id=${r.id} AND "storedFilename"=${plan.path} AND "fileSize"=${before} AND "mimeType"=${plan.mime}
      `;
      else changed = await tx.$executeRaw`
        UPDATE "Employee" SET "selfieSize"=${after}
        WHERE id=${r.id} AND "selfieFilename"=${plan.path} AND "selfieSize"=${before} AND "selfieMimeType"=${plan.mime}
      `;
      if (changed !== 1) throw new Error("Conditional metadata update failed");
    }
    const check = await readReferences(tx,plan.path);
    if (check.length !== expected.size || check.some(r => !expected.has(signature(r)) || r.bytes !== after || r.mime !== plan.mime)) {
      throw new Error("Metadata readback failed");
    }
    return {updatedReferences:check.length, sizeBytes:after};
  },{isolationLevel:"Serializable"});
}
