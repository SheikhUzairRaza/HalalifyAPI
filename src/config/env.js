import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env file using dotenv package
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

/**
 * Environment variables validation schema
 */
const envSchema = z.object({
  PORT: z.coerce.number().default(5000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DB_HOST: z.string().default('127.0.0.1'),
  DB_PORT: z.coerce.number().default(3306),
  DB_USER: z.string().default('root'),
  DB_PASSWORD: z.string().default(''),
  DB_NAME: z.string().default('halalfy_db'),
  ACCESS_TOKEN_SECRET: z.string().default('default_access_secret'),
  ACCESS_TOKEN_EXPIRY: z.string().default('15m'),
  REFRESH_TOKEN_SECRET: z.string().default('default_refresh_secret'),
  REFRESH_TOKEN_EXPIRY: z.string().default('7d'),
  FIREBASE_PROJECT_ID: z.string().default('halalifyapi'),
  FIREBASE_CLIENT_EMAIL: z.string().default(''),
  FIREBASE_PRIVATE_KEY: z.string().default(''),
  FINNHUB_API_KEY: z.string().default(''),
  APCA_API_KEY_ID: z.string().optional(),
  APCA_API_SECRET_KEY: z.string().optional(),
  ALPACA_API_KEY_ID: z.string().optional(),
  ALPACA_API_SECRET_KEY: z.string().optional(),
  ALPACA_BASE_URL: z.string().default('https://paper-api.alpaca.markets'),
  SMTP_HOST: z.string().default('smtp.gmail.com'),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: z.string().default(''),
  SMTP_PASS: z.string().default(''),
  SMTP_FROM: z.string().default('Halalfy Support <no-reply@halalfy.com>'),
  AI_SERVICE_URL: z.string().default('http://127.0.0.1:8000'),
  AI_SERVICE_BASE_URL: z.string().optional(),
  AI_SERVICE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(15000),
  AI_INTERNAL_SERVICE_TOKEN: z.string().default(''),
  AI_SERVICE_API_KEY: z.string().default(''),
  AI_SERVICE_API_KEY_HEADER: z.string().default('Authorization'),
  ENABLE_CRON_JOBS: z.string().optional(),
  CRON_TIMEZONE: z.string().default('America/New_York'),
  CRON_STOCKS_SCHEDULE: z.string().default('45 16 * * 1-5'),
  CRON_FEATURES_SCHEDULE: z.string().default('15 17 * * 1-5'),
  CRON_RUN_COMPLIANCE_AFTER_FEATURES: z.string().default('true'),
  AWS_REGION: z.string().default('ap-south-1'),
  AWS_S3_BUCKET: z.string().default(''),
  AWS_ACCESS_KEY_ID: z.string().optional(),
  AWS_SECRET_ACCESS_KEY: z.string().optional(),
  CDN_BASE_URL: z.string().default(''),
  AVATAR_PRESIGN_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
  AVATAR_MAX_BYTES: z.coerce.number().int().min(102400).max(10485760).default(5242880),
  PUBLIC_API_URL: z.string().default(''),
  MCP_FREE_API_KEYS: z.string().default('halalify_free_v1'),
  MCP_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60000),
  MCP_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(60),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.warn('Environment variables validation warnings:', parsed.error.issues);
}

const safeEnv = parsed.success ? parsed.data : process.env;

/**
 * Centralized Environment Configuration
 */
export const env = {
  // App & Server
  port: safeEnv.PORT || Number(process.env.PORT) || 5000,
  nodeEnv: safeEnv.NODE_ENV || process.env.NODE_ENV || 'development',
  isProduction: (safeEnv.NODE_ENV || process.env.NODE_ENV) === 'production',
  isDevelopment: (safeEnv.NODE_ENV || process.env.NODE_ENV) === 'development',

  // Database Configuration (MySQL)
  db: {
    host: safeEnv.DB_HOST || process.env.DB_HOST || '127.0.0.1',
    port: safeEnv.DB_PORT || Number(process.env.DB_PORT) || 3306,
    user: safeEnv.DB_USER || process.env.DB_USER || 'root',
    password: safeEnv.DB_PASSWORD || process.env.DB_PASSWORD || '',
    name: safeEnv.DB_NAME || process.env.DB_NAME || 'halalfy_db',
  },

  // JWT Authentication Secrets & Expirations
  jwt: {
    accessSecret: safeEnv.ACCESS_TOKEN_SECRET || process.env.ACCESS_TOKEN_SECRET || 'default_access_secret',
    accessExpiry: safeEnv.ACCESS_TOKEN_EXPIRY || process.env.ACCESS_TOKEN_EXPIRY || '15m',
    refreshSecret: safeEnv.REFRESH_TOKEN_SECRET || process.env.REFRESH_TOKEN_SECRET || 'default_refresh_secret',
    refreshExpiry: safeEnv.REFRESH_TOKEN_EXPIRY || process.env.REFRESH_TOKEN_EXPIRY || '7d',
  },

  // Firebase Admin SDK Credentials
  firebase: {
    projectId: safeEnv.FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || 'halalifyapi',
    clientEmail: safeEnv.FIREBASE_CLIENT_EMAIL || process.env.FIREBASE_CLIENT_EMAIL || '',
    privateKey: (safeEnv.FIREBASE_PRIVATE_KEY || process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
  },

  // Finnhub API Key
  finnhub: {
    apiKey: safeEnv.FINNHUB_API_KEY || process.env.FINNHUB_API_KEY || '',
    baseUrl: 'https://finnhub.io/api/v1',
  },

  // Alpaca Markets API Credentials
  alpaca: {
    apiKeyId:
      process.env.APCA_API_KEY_ID ||
      process.env['APCA-API-KEY-ID'] ||
      process.env.ALPACA_API_KEY_ID ||
      '',
    apiSecretKey:
      process.env.APCA_API_SECRET_KEY ||
      process.env['APCA-API-SECRET-KEY'] ||
      process.env.ALPACA_API_SECRET_KEY ||
      '',
    baseUrl: safeEnv.ALPACA_BASE_URL || process.env.ALPACA_BASE_URL || 'https://paper-api.alpaca.markets',
  },

  // SMTP Mail Configuration
  mail: {
    host: safeEnv.SMTP_HOST || process.env.SMTP_HOST || 'smtp.gmail.com',
    port: Number(safeEnv.SMTP_PORT) || Number(process.env.SMTP_PORT) || 587,
    user: safeEnv.SMTP_USER || process.env.SMTP_USER || '',
    pass: safeEnv.SMTP_PASS || process.env.SMTP_PASS || '',
    from: safeEnv.SMTP_FROM || process.env.SMTP_FROM || 'Halalfy Support <no-reply@halalfy.com>',
  },

  // HalalifyAI Internal Service Configuration
  ai: {
    baseUrl: (
      safeEnv.AI_SERVICE_BASE_URL ||
      process.env.AI_SERVICE_BASE_URL ||
      safeEnv.AI_SERVICE_URL ||
      process.env.AI_SERVICE_URL ||
      'http://127.0.0.1:8000'
    ).replace(/\/+$/, ''),
    timeoutMs: Number(safeEnv.AI_SERVICE_TIMEOUT_MS) || Number(process.env.AI_SERVICE_TIMEOUT_MS) || 15000,
    apiKey:
      safeEnv.AI_INTERNAL_SERVICE_TOKEN ||
      process.env.AI_INTERNAL_SERVICE_TOKEN ||
      safeEnv.AI_SERVICE_API_KEY ||
      process.env.AI_SERVICE_API_KEY ||
      '',
    apiKeyHeader:
      safeEnv.AI_SERVICE_API_KEY_HEADER || process.env.AI_SERVICE_API_KEY_HEADER || 'Authorization',
  },

  // Server-side Cron Jobs (Stock Market Data + Finnhub Features)
  cron: {
    enabled:
      (safeEnv.ENABLE_CRON_JOBS ?? process.env.ENABLE_CRON_JOBS) !== undefined
        ? String(safeEnv.ENABLE_CRON_JOBS ?? process.env.ENABLE_CRON_JOBS).toLowerCase() === 'true'
        : (safeEnv.NODE_ENV || process.env.NODE_ENV) !== 'test',
    timezone: safeEnv.CRON_TIMEZONE || process.env.CRON_TIMEZONE || 'America/New_York',
    stocksSchedule:
      safeEnv.CRON_STOCKS_SCHEDULE || process.env.CRON_STOCKS_SCHEDULE || '45 16 * * 1-5',
    featuresSchedule:
      safeEnv.CRON_FEATURES_SCHEDULE || process.env.CRON_FEATURES_SCHEDULE || '15 17 * * 1-5',
    runComplianceAfterFeatures:
      String(
        safeEnv.CRON_RUN_COMPLIANCE_AFTER_FEATURES ??
          process.env.CRON_RUN_COMPLIANCE_AFTER_FEATURES ??
          'true'
      ).toLowerCase() !== 'false',
  },

  // AWS S3 & CloudFront CDN (Private bucket for user profile photos)
  s3: {
    region: safeEnv.AWS_REGION || process.env.AWS_REGION || 'ap-south-1',
    bucket: (safeEnv.AWS_S3_BUCKET || process.env.AWS_S3_BUCKET || '').trim(),
    accessKeyId: (safeEnv.AWS_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID || '').trim(),
    secretAccessKey: (
      safeEnv.AWS_SECRET_ACCESS_KEY ||
      process.env.AWS_SECRET_ACCESS_KEY ||
      ''
    ).trim(),
    cdnBaseUrl: (safeEnv.CDN_BASE_URL || process.env.CDN_BASE_URL || '')
      .trim()
      .replace(/\/+$/, ''),
    presignTtlSeconds:
      Number(safeEnv.AVATAR_PRESIGN_TTL_SECONDS) ||
      Number(process.env.AVATAR_PRESIGN_TTL_SECONDS) ||
      300,
    maxUploadBytes:
      Number(safeEnv.AVATAR_MAX_BYTES) || Number(process.env.AVATAR_MAX_BYTES) || 5 * 1024 * 1024,
  },

  // Official MCP Server (hosted at /mcp via Streamable HTTP)
  mcp: {
    publicBaseUrl: (safeEnv.PUBLIC_API_URL || process.env.PUBLIC_API_URL || '')
      .trim()
      .replace(/\/+$/, ''),
    freeApiKeys: String(
      safeEnv.MCP_FREE_API_KEYS || process.env.MCP_FREE_API_KEYS || 'halalify_free_v1'
    )
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean),
    rateLimitWindowMs:
      Number(safeEnv.MCP_RATE_LIMIT_WINDOW_MS) ||
      Number(process.env.MCP_RATE_LIMIT_WINDOW_MS) ||
      60_000,
    rateLimitMax:
      Number(safeEnv.MCP_RATE_LIMIT_MAX) || Number(process.env.MCP_RATE_LIMIT_MAX) || 60,
  },
};

export default env;
