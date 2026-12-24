import { istIsoTimestamp } from "./ist";
export const logger = {
  info: (message: string, meta?: any) => console.log(`[INFO] ${istIsoTimestamp()} - ${message}`, meta || ''),
  warn: (message: string, meta?: any) => console.warn(`[WARN] ${istIsoTimestamp()} - ${message}`, meta || ''),
  error: (message: string, error?: any) => console.error(`[ERROR] ${istIsoTimestamp()} - ${message}`, error || '')
};