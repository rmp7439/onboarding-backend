import { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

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
  try { return await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn }); }
  finally { client.destroy(); }
}
