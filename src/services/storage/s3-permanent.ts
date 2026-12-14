import { S3Client, PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { SignatureV4 } from "@smithy/signature-v4";
import { createHash, createHmac } from "node:crypto";

// Smithy signer uses the Node crypto implementation, including HMAC key derivation.
class Sha256 {
  private hash;
  constructor(private readonly secret?: ArrayBuffer | ArrayBufferView | string) {
    this.hash = this.makeHash();
  }
  private makeHash() { return this.secret === undefined ? createHash("sha256") : createHmac("sha256", typeof this.secret === "string" ? this.secret : this.secret instanceof ArrayBuffer ? Buffer.from(this.secret) : Buffer.from(this.secret.buffer, this.secret.byteOffset, this.secret.byteLength)); }
  update(data: ArrayBuffer | ArrayBufferView | string) { this.hash.update(typeof data === "string" ? data : data instanceof ArrayBuffer ? Buffer.from(data) : Buffer.from(data.buffer, data.byteOffset, data.byteLength)); }
  async digest(): Promise<Uint8Array> { return this.hash.digest(); }
  reset() { this.hash = this.makeHash(); }
}
const encode = (s: string) => encodeURIComponent(s).replace(/[!\x27()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());

export function permanentConfig() {
  const bucket = process.env.EMP_AWS_BUCKET;
  const accessKeyId = process.env.EMP_AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.EMP_AWS_SECRET_ACCESS_KEY;
  if (!bucket || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) ||
      bucket === process.env.DOCFIX_STAGE_BUCKET || process.env.EMP_AWS_REGION !== "ap-south-1" ||
      !accessKeyId || !secretAccessKey || accessKeyId === process.env.DOCFIX_AWS_ACCESS_KEY_ID) {
    throw new Error("Permanent storage configuration invalid");
  }
  return { bucket, client: new S3Client({ region: "ap-south-1", credentials: { accessKeyId, secretAccessKey }, maxAttempts: 1 }) };
}
export async function putPermanent(key: string, buffer: Buffer, contentType: string) {
  const { bucket, client } = permanentConfig();
  try {
    await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: buffer, ContentType: contentType,
      ServerSideEncryption: "AES256", IfNoneMatch: "*" }), { abortSignal: AbortSignal.timeout(30000) });
  } finally { client.destroy(); }
}
export async function deletePermanent(key: string) {
  const { bucket, client } = permanentConfig();
  try {
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: AbortSignal.timeout(30000) });
  } finally { client.destroy(); }
}
export async function signPermanent(key: string, expiresIn: number) {
  if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > 3600) throw new Error("Invalid URL expiry");
  const { bucket, client } = permanentConfig();
  try {
    const host = bucket + ".s3.ap-south-1.amazonaws.com";
    const path = "/" + key.split("/").map(encode).join("/");
    const signer = new SignatureV4({ credentials: client.config.credentials, region: "ap-south-1", service: "s3", sha256: Sha256, uriEscapePath: false });
    const signed = await signer.presign({ method: "GET", protocol: "https:", hostname: host, path, headers: { host, "x-amz-content-sha256": "UNSIGNED-PAYLOAD" }, query: {} }, { expiresIn });
    const query = new URLSearchParams();
    for (const [name, value] of Object.entries(signed.query ?? {})) {
      if (Array.isArray(value)) for (const v of value) query.append(name, v);
      else if (value != null) query.append(name, value);
    }
    return "https://" + host + path + "?" + query.toString();
  }
  finally { client.destroy(); }
}
