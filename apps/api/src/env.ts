import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

const envCandidates = [
  path.resolve(process.cwd(), ".env"),
  path.resolve(process.cwd(), "../../.env"),
];

const envPath = envCandidates.find((candidate) => fs.existsSync(candidate));
if (envPath) {
  dotenv.config({ path: envPath });
}

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(4100),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  QUEUE_BACKEND: z.enum(["redis", "database", "auto"]).default("auto"),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).default(2),
  GOOGLE_CLOUD_PROJECT: z.string().default(""),
  GOOGLE_CLOUD_LOCATION: z.string().default("us-central1"),
  VERTEX_GCS_BUCKET: z.string().default(""),
  GOOGLE_APPLICATION_CREDENTIALS: z.string().default(
    path.resolve(process.cwd(), "secrets/google-application-credentials.json"),
  ),
  MEDIA_ROOT: z.string().default(path.resolve(process.cwd(), "data")),
  PUBLIC_MEDIA_BASE_URL: z.string().default("http://localhost:4100/media"),
  API_BASE_URL: z.string().default("http://localhost:4100"),
  WEB_BASE_URL: z.string().default("http://localhost:3000"),
  MOCK_VERTEX: z
    .string()
    .optional()
    .transform((value) => value === "true"),
  BILLING_ACCOUNT_ID: z.string().default(""),
  BILLING_BUDGET_ID: z.string().default(""),
});

export const env = envSchema.parse(process.env);
