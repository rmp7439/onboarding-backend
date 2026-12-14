import { prisma } from "../../config/prisma";
import { chooseDestination, Destination } from "./overflow-policy";

type State = { supabaseBytes: bigint; awsBytes: bigint; switched: boolean; bucket: string; projectUrl: string; supabaseBucket: string };
function limit(value: string | undefined, max: bigint): bigint {
  if (!value || !/^[1-9][0-9]{0,15}$/.test(value)) throw new Error("Storage capacity configuration missing");
  const n = BigInt(value);
  if (n > max) throw new Error("Storage capacity configuration invalid");
  return n;
}
// A reservation is charged BEFORE any remote PUT. Never reclaim on an ambiguous
// failure, deletion or restart. This is a conservative lifetime allocation ceiling,
// not an estimate from application rows. Manual reconciliation requires quiescence.
export async function reserve(bytes: number, bucket: string): Promise<Destination> {
  if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new Error("Invalid upload size");
  const supabaseLimit = limit(process.env.EMP_SUPABASE_LIMIT_BYTES, 1000000000n);
  const awsLimit = limit(process.env.EMP_AWS_LIMIT_BYTES, 100000000000n);
  return prisma.$transaction(async tx => {
    const rows = await tx.$queryRaw<State[]>`SELECT "supabaseBytes", "awsBytes", "switched", "bucket", "projectUrl", "supabaseBucket" FROM "EmpStorageCapacity" WHERE id = 1 FOR UPDATE`;
    const state = rows[0];
    if (rows.length !== 1 || state.bucket !== bucket || state.projectUrl !== process.env.SUPABASE_URL ||
        state.supabaseBucket !== process.env.SUPABASE_BUCKET) throw new Error("Storage capacity not initialized for this environment");
    const n = BigInt(bytes);
    const destination = chooseDestination(state, n, supabaseLimit, awsLimit);
    if (destination === "supabase") {
      await tx.$executeRaw`UPDATE "EmpStorageCapacity" SET "supabaseBytes" = "supabaseBytes" + ${n}, "updatedAt" = NOW() WHERE id = 1`;
    } else {
      await tx.$executeRaw`UPDATE "EmpStorageCapacity" SET "awsBytes" = "awsBytes" + ${n}, "switched" = TRUE, "updatedAt" = NOW() WHERE id = 1`;
    }
    return destination;
  }, { maxWait: 10000, timeout: 15000 });
}
