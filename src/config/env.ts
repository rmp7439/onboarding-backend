import './runtimeIsolation';
import dotenv from 'dotenv';

dotenv.config();

const isProduction = process.env.NODE_ENV === 'production';

const requiredEnvs = ['DATABASE_URL'];

if (isProduction) {
  requiredEnvs.push(
    'JWT_SECRET',
    'RESEND_API_KEY',
    'ADMIN_NOTIFICATION_EMAIL',
    'MAIL_FROM',
    'QSTASH_CURRENT_SIGNING_KEY',
    'QSTASH_NEXT_SIGNING_KEY'
  );
}

const missingEnvs = requiredEnvs.filter(
  (key) => !process.env[key] || process.env[key]!.trim() === ''
);

if (missingEnvs.length > 0) {
  throw new Error(`FATAL: Missing required environment variables: ${missingEnvs.join(', ')}`);
}

const jwtSecret = isProduction
  ? process.env.JWT_SECRET!.trim()
  : process.env.JWT_SECRET?.trim() || 'dev-secret';

interface EnvConfig {
  PORT: number;
  NODE_ENV: string;
  CORS_ORIGIN: string;
  JWT_SECRET: string;
  RESEND_API_KEY: string;
  ADMIN_NOTIFICATION_EMAIL: string;
  MAIL_FROM: string;
  QSTASH_CURRENT_SIGNING_KEY: string;
  QSTASH_NEXT_SIGNING_KEY: string;
}

export const env: EnvConfig = {
  PORT: parseInt(process.env.PORT || '5000', 10),
  NODE_ENV: process.env.NODE_ENV || 'development',
  CORS_ORIGIN: process.env.CORS_ORIGIN || 'http://localhost:5173',
  JWT_SECRET: jwtSecret,
  RESEND_API_KEY: process.env.RESEND_API_KEY || '',
  ADMIN_NOTIFICATION_EMAIL: process.env.ADMIN_NOTIFICATION_EMAIL || '',
  MAIL_FROM: process.env.MAIL_FROM || '',
  QSTASH_CURRENT_SIGNING_KEY: process.env.QSTASH_CURRENT_SIGNING_KEY || '',
  QSTASH_NEXT_SIGNING_KEY: process.env.QSTASH_NEXT_SIGNING_KEY || '',
};