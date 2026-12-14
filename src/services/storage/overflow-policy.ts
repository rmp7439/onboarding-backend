export type Capacity = { supabaseBytes: bigint; awsBytes: bigint; switched: boolean };
export type Destination = "supabase" | "s3";
export function chooseDestination(state: Capacity, bytes: bigint, supabaseLimit: bigint, awsLimit: bigint): Destination {
  if (bytes <= 0n || supabaseLimit <= 0n || supabaseLimit > 1000000000n || awsLimit <= 0n ||
      state.supabaseBytes < 0n || state.awsBytes < 0n) throw new Error("Invalid storage capacity");
  if (!state.switched && state.supabaseBytes + bytes <= supabaseLimit) return "supabase";
  if (state.awsBytes + bytes > awsLimit) throw new Error("Overflow capacity exhausted");
  return "s3";
}
// Existing DB filenames are bare Supabase paths. New AWS locations use an explicit marker.
// No bucket or endpoint may be supplied by a stored reference.
export function locate(reference: string): { provider: Destination; key: string } {
  if (reference.startsWith("s3:")) {
    const key = reference.slice(3);
    if (!key.startsWith("employees/") || key.split("/").some(p => !p || p === "." || p === "..") || /[\\\x00-\x1f\x7f]/.test(key)) throw new Error("Invalid storage reference");
    return { provider: "s3", key };
  }
  return { provider: "supabase", key: reference };
}
