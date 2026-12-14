import { supabase } from "../../config/supabase";
import { AppError } from "../../utils/AppError";
import { logger } from "../../utils/logger";
import { locate } from "./overflow-policy";
import { reserve } from "./overflow-ledger";
import { permanentConfig, putPermanent, deletePermanent, signPermanent } from "./s3-permanent";

const unavailable = () => new AppError("Document storage temporarily unavailable. Please retry.", 503);
export class StorageService {
  static async upload(buffer: Buffer, path: string, contentType: string): Promise<string> {
    if (process.env.EMP_STORAGE_WRITE_PAUSE === "true") throw unavailable();
    const enabled = process.env.EMP_STORAGE_OVERFLOW === "true";
    if (!enabled) {
      const { error } = await supabase.storage.from(process.env.SUPABASE_BUCKET!).upload(path, buffer, { contentType, upsert: true });
      if (error) throw error;
      return path;
    }
    try {
      locate("s3:" + path);
      const { bucket, client } = permanentConfig();
      client.destroy();
      const destination = await reserve(buffer.length, bucket);
      if (destination === "s3") {
        await putPermanent(path, buffer, contentType);
        return "s3:" + path;
      }
      const { error } = await supabase.storage.from(process.env.SUPABASE_BUCKET!).upload(path, buffer, { contentType, upsert: false });
      if (error) throw error;
      return path;
    } catch {
      logger.warn("EMP overflow upload failed; any committed reservation retained");
      throw unavailable();
    }
  }

  static async delete(path: string) {
    try {
      const location = locate(path);
      if (location.provider === "s3") return await deletePermanent(location.key);
      const { error } = await supabase.storage.from(process.env.SUPABASE_BUCKET!).remove([location.key]);
      if (error) throw error;
    } catch {
      logger.warn("EMP storage deletion failed");
      throw unavailable();
    }
  }

  static async getSignedUrl(path: string, expiresIn = 3600) {
    try {
      const location = locate(path);
      if (location.provider === "s3") return await signPermanent(location.key, expiresIn);
      const { data, error } = await supabase.storage.from(process.env.SUPABASE_BUCKET!).createSignedUrl(location.key, expiresIn);
      if (error) throw error;
      return data.signedUrl;
    } catch {
      logger.warn("EMP signed download generation failed");
      throw unavailable();
    }
  }
}
