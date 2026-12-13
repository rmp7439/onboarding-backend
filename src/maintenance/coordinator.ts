// Synthetic-only coordinator. No production adapter or route is provided.
import { createHash } from "node:crypto";
import { open, readFile, mkdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { validatePlan, type SizePlan } from "./metadata";

type State = "original" | "candidate";
type Observed = State | "unknown";
type RecordState = { stage: "prepared" | "storage_pending" | "metadata_pending" | "verified"; target: State };
export type SyntheticPlan = SizePlan & { originalHash: string; candidateHash: string };
export interface SyntheticPorts {
  assertExclusive(): Promise<void>;
  readStorage(): Promise<Buffer>;
  writeStorage(bytes: Buffer): Promise<void>;
  readMetadata(): Promise<Observed>;
  writeMetadata(target: State): Promise<void>;
}
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const digest = (s: string) => /^[a-f0-9]{64}$/.test(s);
function validate(p: SyntheticPlan, original: Buffer, candidate: Buffer) {
  validatePlan(p);
  if (p.path !== "employees/synthetic/documents/sample.pdf" ||
      p.mime !== "application/pdf" ||
      !digest(p.originalHash) || !digest(p.candidateHash) ||
      original.length !== p.originalBytes || candidate.length !== p.candidateBytes ||
      hash(original) !== p.originalHash || hash(candidate) !== p.candidateHash ||
      !original.subarray(0,5).equals(Buffer.from("%PDF-")) ||
      !candidate.subarray(0,5).equals(Buffer.from("%PDF-"))) throw Error("Synthetic fixture or backup integrity failure");
}
async function durableFile(path: string, data: Buffer | string) {
  const fd = await open(path,"wx",0o600);
  try { await fd.writeFile(data); await fd.sync(); } finally { await fd.close(); }
}
async function event(root: string, record: RecordState) {
  const fd = await open(join(root,"journal.jsonl"),"a",0o600);
  try { await fd.writeFile(JSON.stringify(record)+"\n"); await fd.sync(); } finally { await fd.close(); }
}
async function latest(root: string): Promise<RecordState> {
  const raw = await readFile(join(root,"journal.jsonl"),"utf8");
  if (!raw.endsWith("\n")) throw Error("Incomplete journal; stop");
  const records = raw.trimEnd().split("\n").map(s=>JSON.parse(s) as RecordState);
  if (!records.length || records.some(r=>!["prepared","storage_pending","metadata_pending","verified"].includes(r.stage) ||
      !["original","candidate"].includes(r.target))) throw Error("Invalid journal");
  return records[records.length-1];
}
async function locked<T>(root: string, fn:()=>Promise<T>): Promise<T> {
  const path=join(root,"operator.lock");
  const fd=await open(path,"wx",0o600);
  try { await fd.close(); return await fn(); } finally { await unlink(path); }
}
export async function prepareSynthetic(root: string, p: SyntheticPlan, original: Buffer, candidate: Buffer) {
  validate(p,original,candidate);
  await mkdir(root,{mode:0o700});
  await durableFile(join(root,"plan.json"),JSON.stringify(p));
  await durableFile(join(root,"original.pdf"),original);
  await durableFile(join(root,"candidate.pdf"),candidate);
  await event(root,{stage:"prepared",target:"original"});
}
async function load(root: string) {
  const p=JSON.parse(await readFile(join(root,"plan.json"),"utf8")) as SyntheticPlan;
  const original=await readFile(join(root,"original.pdf"));
  const candidate=await readFile(join(root,"candidate.pdf"));
  validate(p,original,candidate);
  return {p,original,candidate};
}
async function observe(ports: SyntheticPorts, p: SyntheticPlan) {
  await ports.assertExclusive();
  const bytes=await ports.readStorage();
  const h=hash(bytes);
  const storage: Observed=h===p.originalHash && bytes.length===p.originalBytes?"original":
    h===p.candidateHash && bytes.length===p.candidateBytes?"candidate":"unknown";
  const metadata=await ports.readMetadata();
  return {storage,metadata};
}
export async function inspectSynthetic(root: string, ports: SyntheticPorts) {
  const {p}=await load(root);
  return {...await observe(ports,p),journal:await latest(root)};
}
// Explicit target approval. Never auto-rollback, retry or reopen the gate.
// Recovery is a new operator-authorized call after remote operations settle.
export async function executeSynthetic(root: string, ports: SyntheticPorts, approvedHash: string, target: State, recover=false) {
  return locked(root,async()=>{
    const {p,original,candidate}=await load(root);
    if (approvedHash!==p.candidateHash || !["original","candidate"].includes(target)) throw Error("Approval mismatch");
    const journal=await latest(root);
    const pending=journal.stage==="storage_pending" || journal.stage==="metadata_pending";
    if (pending!==recover) throw Error("Explicit recovery required for pending operation only");
    const current=await observe(ports,p);
    if (current.storage==="unknown" || current.metadata==="unknown") throw Error("Unknown remote state; stop");
    if (!pending && (current.storage!==journal.target || current.metadata!==journal.target)) throw Error("Source conflict");
    if (current.storage!==target) {
      await event(root,{stage:"storage_pending",target});
      await ports.assertExclusive();
      await ports.writeStorage(target==="candidate"?candidate:original);
    }
    const intermediate=await observe(ports,p);
    if (intermediate.storage!==target || intermediate.metadata==="unknown") throw Error("Storage readback or metadata conflict");
    if (intermediate.metadata!==target) {
      await event(root,{stage:"metadata_pending",target});
      await ports.assertExclusive();
      await ports.writeMetadata(target);
    }
    const final=await observe(ports,p);
    if (final.storage!==target || final.metadata!==target) throw Error("Final verification failed");
    await event(root,{stage:"verified",target});
    return final;
  });
}
