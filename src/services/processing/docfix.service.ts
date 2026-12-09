import { createHash, randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { LambdaClient, InvokeCommand } from "@aws-sdk/client-lambda";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { AppError } from "../../utils/AppError";
import { logger } from "../../utils/logger";

const MAX_INPUT = 5 * 1024 * 1024;
const MAX_OUTPUT = 10 * 1024 * 1024;
type Kind = "selfie" | "document";
type Result = { buffer: Buffer; mimeType: string; size: number; extension: string };
type Job = { version: 1; job_id: string; kind: Kind; mime_type: string; input_bytes: number; sha256: string };
type Download = { body: AsyncIterable<Uint8Array>; length: number | undefined; mime: string | undefined; close: () => void };
export interface DocFixTransport {
  upload(key: string, data: Buffer, mime: string, signal: AbortSignal): Promise<void>;
  invoke(job: Job, signal: AbortSignal): Promise<unknown>;
  download(key: string, signal: AbortSignal): Promise<Download>;
  remove(key: string, signal: AbortSignal): Promise<void>;
}
const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");
export const docFixEnabled = () => process.env.DOCFIX_ENABLED === "true";
const unavailable = () => new AppError("Document processing temporarily unavailable. Please retry.", 503);
const invalid = () => new AppError("Document cannot be processed safely.", 422);
// Only fixed operation labels, allowlisted error classes and numeric HTTP status.
// Never emit raw exception messages, AWS request IDs, headers, or file metadata.
function diagnostic(operation: string, error: unknown) {
  const e = error as { name?: unknown; $metadata?: { httpStatusCode?: unknown } } | null;
  const names = ["AccessDenied","AccessDeniedException","Forbidden","InvalidAccessKeyId",
    "SignatureDoesNotMatch","InvalidSignatureException","UnrecognizedClientException",
    "ExpiredToken","InvalidToken","NoSuchBucket","NoSuchKey","ResourceNotFoundException",
    "PermanentRedirect","AuthorizationHeaderMalformed","RequestTimeout","TimeoutError",
    "AbortError","NetworkingError","CredentialsProviderError","TooManyRequestsException",
    "PreconditionFailed","InvalidRequest","InvalidArgument","AppError"];
  const name = typeof e?.name === "string" && names.includes(e.name) ? e.name : "OtherError";
  const status = e?.$metadata?.httpStatusCode;
  logger.warn("DocFix " + operation + " failed: " + name +
    (typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599 ? " HTTP " + status : ""));
}
function matches(data: Buffer, mime: string): boolean {
  const prefix = mime === "image/jpeg" ? Buffer.from([255,216,255]) :
    mime === "image/png" ? Buffer.from([137,80,78,71,13,10,26,10]) :
    mime === "application/pdf" ? Buffer.from("%PDF-") : null;
  return prefix !== null && data.subarray(0, prefix.length).equals(prefix);
}
let active = 0;
let cached: DocFixTransport | undefined;
function awsTransport(): DocFixTransport {
  if (cached) return cached;
  const region = process.env.DOCFIX_AWS_REGION;
  const bucket = process.env.DOCFIX_STAGE_BUCKET;
  const arn = process.env.DOCFIX_FUNCTION_ARN;
  const accessKeyId = process.env.DOCFIX_AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.DOCFIX_AWS_SECRET_ACCESS_KEY;
  if (!region || !bucket || !arn || !accessKeyId || !secretAccessKey ||
      !/^[a-z]{2}-[a-z]+-\d$/.test(region) ||
      !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) ||
      !arn.startsWith("arn:aws:lambda:" + region + ":") ||
      !/^arn:aws:lambda:[a-z0-9-]+:\d{12}:function:[a-zA-Z0-9_-]+$/.test(arn)) {
    throw unavailable();
  }
  const config = { region, credentials: { accessKeyId, secretAccessKey }, maxAttempts: 1 };
  const s3 = new S3Client(config);
  const lambda = new LambdaClient(config);
  cached = {
    async upload(key, data, mime, signal) {
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: data,
        ContentType: mime, ServerSideEncryption: "AES256", IfNoneMatch: "*" }), { abortSignal: signal });
    },
    async invoke(job, signal) {
      const result = await lambda.send(new InvokeCommand({ FunctionName: arn,
        InvocationType: "RequestResponse", Payload: Buffer.from(JSON.stringify(job)) }), { abortSignal: signal });
      if (result.StatusCode !== 200 || result.FunctionError || !result.Payload ||
          result.Payload.length > 4096) throw unavailable();
      return JSON.parse(Buffer.from(result.Payload).toString("utf8"));
    },
    async download(key, signal) {
      const result = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: signal });
      const body = result.Body;
      if (!(body instanceof Readable)) throw unavailable();
      return { body, length: result.ContentLength, mime: result.ContentType, close: () => body.destroy() };
    },
    async remove(key, signal) {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: signal });
    },
  };
  return cached;
}
export async function processWithDocFix(kind: Kind, data: Buffer, mime: string,
    transport?: DocFixTransport): Promise<Result> {
  if (data.length === 0 || data.length > MAX_INPUT || !matches(data, mime) ||
      (kind === "selfie" && mime === "application/pdf")) throw invalid();
  // No unbounded queue: protect the existing 512 MB Render instance.
  if (active >= 1) throw unavailable();
  active++;
  try {
    return await runJob(kind, data, mime, transport ?? awsTransport());
  } finally {
    active--;
  }
}
async function runJob(kind: Kind, data: Buffer, mime: string, transport: DocFixTransport): Promise<Result> {
  const id = randomBytes(16).toString("hex");
  const input = "input/" + id, output = "output/" + id;
  const signal = AbortSignal.timeout(40000);
  const expectedMime = kind === "selfie" ? "image/jpeg" : "application/pdf";
  let operation = "processing";
  try {
    operation = "S3 PutObject";
    await transport.upload(input, data, mime, signal);
    operation = "Lambda Invoke";
    const raw = await transport.invoke({ version: 1, job_id: id, kind,
      mime_type: mime, input_bytes: data.length, sha256: hash(data) }, signal);
    operation = "Lambda response validation";
    if (!raw || typeof raw !== "object") throw unavailable();
    const reply = raw as Record<string, unknown>;
    if (reply.version !== 1) throw unavailable();
    if (reply.status === 400 || reply.status === 422) throw invalid();
    if (reply.status !== 200 || reply.job_id !== id || reply.mime_type !== expectedMime ||
        reply.input_bytes !== data.length || typeof reply.output_bytes !== "number" ||
        !Number.isSafeInteger(reply.output_bytes) || reply.output_bytes < 1 || reply.output_bytes > MAX_OUTPUT ||
        typeof reply.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(reply.sha256)) throw unavailable();
    const expectedLength = reply.output_bytes;
    operation = "S3 GetObject";
    const download = await transport.download(output, signal);
    operation = "output validation";
    let buffer: Buffer;
    try {
      if (download.length !== expectedLength || download.mime !== expectedMime) throw unavailable();
      buffer = Buffer.allocUnsafe(expectedLength);
      let offset = 0;
      for await (const chunk of download.body) {
        if (signal.aborted || chunk.byteLength > expectedLength - offset) throw unavailable();
        buffer.set(chunk, offset);
        offset += chunk.byteLength;
      }
      if (offset !== expectedLength) throw unavailable();
    } finally { download.close(); }
    if (hash(buffer) !== reply.sha256 || !matches(buffer, expectedMime)) throw unavailable();
    if (kind === "selfie") {
      const meta = await sharp(buffer, { limitInputPixels: 1024 * 1024 }).metadata();
      if (meta.format !== "jpeg" || !meta.width || meta.width !== meta.height || meta.width > 1024 ||
          meta.width !== reply.width || meta.height !== reply.height) throw unavailable();
    } else if (mime === "application/pdf") {
      if (!buffer.equals(data) || reply.width !== 0 || reply.height !== 0) throw unavailable();
    } else {
      const pdf = await PDFDocument.load(buffer);
      if (pdf.getPageCount() !== 1) throw unavailable();
      const { width, height } = pdf.getPage(0).getSize();
      if (Math.abs(width - 595.28) > 0.1 || Math.abs(height - 841.89) > 0.1) throw unavailable();
    }
    return { buffer, mimeType: expectedMime, size: buffer.length, extension: kind === "selfie" ? "jpg" : "pdf" };
  } catch (error) {
    diagnostic(operation, error);
    if (error instanceof AppError) throw error;
    throw unavailable();
  } finally {
    // Independent cleanup deadline even if the processing deadline expired.
    const cleanup = AbortSignal.timeout(5000);
    const results = await Promise.allSettled([input, output].map(key =>
      Promise.resolve().then(() => transport.remove(key, cleanup))));
    for (const result of results) if (result.status === "rejected") diagnostic("S3 DeleteObject", result.reason);
    if (results.some(result => result.status === "rejected")) {
      logger.warn("DocFix temporary object cleanup failed; lifecycle expiration is backup.");
    }
  }
}
