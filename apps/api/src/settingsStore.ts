import fs from "node:fs/promises";
import path from "node:path";
import { env } from "./env.js";

export type VertexModelOverrides = Record<string, string>;

export type RuntimeSettings = {
  googleCloudProject?: string;
  googleCloudLocation?: string;
  vertexGcsBucket?: string;
  mockVertex?: boolean;
  billingAccountId?: string;
  billingBudgetId?: string;
  vertexModelOverrides?: VertexModelOverrides;
};

const settingsPath = path.join(env.MEDIA_ROOT, "settings.json");

const defaultSettings: Required<RuntimeSettings> = {
  googleCloudProject: env.GOOGLE_CLOUD_PROJECT,
  googleCloudLocation: env.GOOGLE_CLOUD_LOCATION,
  vertexGcsBucket: env.VERTEX_GCS_BUCKET,
  mockVertex: env.MOCK_VERTEX,
  billingAccountId: env.BILLING_ACCOUNT_ID,
  billingBudgetId: env.BILLING_BUDGET_ID,
  vertexModelOverrides: {},
};

export async function loadRuntimeSettings(): Promise<RuntimeSettings> {
  try {
    const raw = await fs.readFile(settingsPath, "utf-8");
    const parsed = JSON.parse(raw) as RuntimeSettings;
    return {
      ...defaultSettings,
      ...parsed,
      vertexModelOverrides: parsed.vertexModelOverrides ?? {},
    };
  } catch {
    return { ...defaultSettings };
  }
}

export async function saveRuntimeSettings(settings: RuntimeSettings) {
  await fs.mkdir(env.MEDIA_ROOT, { recursive: true });
  const payload: RuntimeSettings = {
    ...defaultSettings,
    ...settings,
    vertexModelOverrides: settings.vertexModelOverrides ?? {},
  };
  await fs.writeFile(settingsPath, JSON.stringify(payload, null, 2), "utf-8");
}

export function getCredentialsPath() {
  return env.GOOGLE_APPLICATION_CREDENTIALS;
}

export async function credentialsAvailable() {
  try {
    await fs.access(getCredentialsPath());
    return true;
  } catch {
    return false;
  }
}

