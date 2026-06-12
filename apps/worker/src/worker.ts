import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import dotenv from "dotenv";
import { Worker } from "bullmq";
import { GoogleAuth } from "google-auth-library";
import { PrismaClient, Prisma } from "@prisma/client";
import { Storage } from "@google-cloud/storage";
import {
  coerceModelIdForKind,
  generationRequestSchema,
  getModelOption,
  type GenerationRequest,
} from "@aigc-room/shared";
import sharp from "sharp";
import {
  buildPromptWithBindings,
  collectImageOutputs,
  collectTextOutputs,
  collectVideoOutputs,
  extractVertexErrorMessage,
  formatVertexFailureMessage,
  inferVideoNoOutputFailureMessage,
  normalizeMaybeString,
  resolveVideoGenerationPlan,
  sanitizePayloadForStorage,
  type VertexMediaPayload,
} from "./vertex-utils.js";

const prisma = new PrismaClient();

const envCandidates = [
  path.resolve(process.cwd(), ".env"),
  path.resolve(process.cwd(), "../../.env"),
];

const envPath = envCandidates.find((candidate) => fsSync.existsSync(candidate));
if (envPath) {
  dotenv.config({ path: envPath });
}

function parsePositiveInt(value: string | undefined, defaultValue: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return defaultValue;
  return Math.max(1, Math.trunc(parsed));
}

const env = {
  REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6379",
  QUEUE_BACKEND:
    process.env.QUEUE_BACKEND === "redis" ||
    process.env.QUEUE_BACKEND === "database" ||
    process.env.QUEUE_BACKEND === "auto"
      ? process.env.QUEUE_BACKEND
      : "auto",
  WORKER_CONCURRENCY: parsePositiveInt(process.env.WORKER_CONCURRENCY, 2),
  GOOGLE_CLOUD_PROJECT: process.env.GOOGLE_CLOUD_PROJECT ?? "",
  GOOGLE_CLOUD_LOCATION: process.env.GOOGLE_CLOUD_LOCATION ?? "us-central1",
  MEDIA_ROOT: process.env.MEDIA_ROOT ?? path.resolve(process.cwd(), "data"),
  VERTEX_GCS_BUCKET: process.env.VERTEX_GCS_BUCKET ?? "",
  MOCK_VERTEX: process.env.MOCK_VERTEX === "true",
};

const PROJECTS_ROOT = path.join(env.MEDIA_ROOT, "projects");
const PROJECT_REGISTRY_PATH = path.join(PROJECTS_ROOT, "registry.json");
const REDIS_READY_TIMEOUT_MS = 1800;

type ProjectRegistry = {
  sequence: number;
  entries: Record<string, string>;
};

type ProjectStoragePaths = {
  folderName: string;
  rootDir: string;
  uploadsDir: string;
  generatedDir: string;
  thumbnailsDir: string;
  logsDir: string;
};

const auth = new GoogleAuth({
  scopes: ["https://www.googleapis.com/auth/cloud-platform"],
});

function resolveAccessToken(token: string | { token?: string | null } | null | undefined) {
  if (typeof token === "string") return token;
  if (token && typeof token === "object" && typeof token.token === "string") return token.token;
  return null;
}

function normalizeBucketUri(bucket: string | undefined) {
  const trimmed = bucket?.trim();
  if (!trimmed) return null;
  const noSlash = trimmed.replace(/\/+$/, "");
  if (noSlash.startsWith("gs://")) return noSlash;
  return `gs://${noSlash.replace(/^\/+/, "")}`;
}

function formatProjectFolderTimestamp(date: Date) {
  const yyyy = String(date.getFullYear());
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${yyyy}${mm}${dd}-${hh}${min}${ss}`;
}

async function readProjectRegistry(): Promise<ProjectRegistry> {
  try {
    const raw = await fs.readFile(PROJECT_REGISTRY_PATH, "utf-8");
    const parsed = JSON.parse(raw) as Partial<ProjectRegistry>;
    return {
      sequence: Number.isFinite(parsed.sequence) ? Number(parsed.sequence) : 0,
      entries:
        parsed.entries && typeof parsed.entries === "object" && !Array.isArray(parsed.entries)
          ? Object.fromEntries(
              Object.entries(parsed.entries).filter(
                (entry): entry is [string, string] => typeof entry[0] === "string" && typeof entry[1] === "string",
              ),
            )
          : {},
    };
  } catch {
    return {
      sequence: 0,
      entries: {},
    };
  }
}

async function writeProjectRegistry(registry: ProjectRegistry) {
  await fs.mkdir(PROJECTS_ROOT, { recursive: true });
  await fs.writeFile(PROJECT_REGISTRY_PATH, JSON.stringify(registry, null, 2), "utf-8");
}

async function ensureProjectStoragePaths(projectId: string | null | undefined): Promise<ProjectStoragePaths | null> {
  const trimmedProjectId = projectId?.trim();
  if (!trimmedProjectId) return null;

  const registry = await readProjectRegistry();
  let folderName = registry.entries[trimmedProjectId];

  if (!folderName) {
    const nextSequence = registry.sequence + 1;
    folderName = `${formatProjectFolderTimestamp(new Date())}_project(${nextSequence})`;
    registry.sequence = nextSequence;
    registry.entries[trimmedProjectId] = folderName;
    await writeProjectRegistry(registry);
  }

  const rootDir = path.join(PROJECTS_ROOT, folderName);
  const uploadsDir = path.join(rootDir, "uploads");
  const generatedDir = path.join(rootDir, "generated");
  const thumbnailsDir = path.join(rootDir, "thumbnails");
  const logsDir = path.join(rootDir, "logs");

  await Promise.all(
    [rootDir, uploadsDir, generatedDir, thumbnailsDir, logsDir].map((dir) =>
      fs.mkdir(dir, { recursive: true }),
    ),
  );

  return {
    folderName,
    rootDir,
    uploadsDir,
    generatedDir,
    thumbnailsDir,
    logsDir,
  };
}

function buildVertexEndpoint(params: {
  location: string;
  projectId: string;
  providerModel: string;
  operation: "generateContent" | "predict" | "predictLongRunning" | "fetchPredictOperation";
  useGlobalHost: boolean;
}) {
  const host = params.useGlobalHost
    ? "aiplatform.googleapis.com"
    : `${params.location}-aiplatform.googleapis.com`;
  const modelPath = `projects/${params.projectId}/locations/${params.location}/publishers/google/models/${params.providerModel}`;
  return `https://${host}/v1/${modelPath}:${params.operation}`;
}

function formatUnknownError(error: unknown) {
  if (error instanceof Error) {
    const cause = error.cause;
    if (cause instanceof Error && cause.message) {
      return `${error.message}: ${cause.message}`;
    }
    if (typeof cause === "string" && cause.trim()) {
      return `${error.message}: ${cause}`;
    }
    return error.message;
  }
  return String(error);
}

function getEffectiveSampleCount(modelId: string, kind: "text" | "image" | "video", requestedCount: number) {
  const model = getModelOption(modelId);
  const allowedCounts =
    model?.supportedSampleCounts?.length
      ? model.supportedSampleCounts
      : kind === "text"
        ? [1]
        : [1, 2, 3, 4];
  const normalizedRequested = Math.max(1, Math.trunc(requestedCount || 1));
  return allowedCounts.includes(normalizedRequested) ? normalizedRequested : allowedCounts[0] ?? 1;
}

function shouldRetryVertexFetch(error: unknown) {
  const message = formatUnknownError(error).toLowerCase();
  return (
    message.includes("fetch failed") ||
    message.includes("econnreset") ||
    message.includes("socket hang up") ||
    message.includes("etimedout") ||
    message.includes("timeout")
  );
}

async function fetchWithRetries(
  input: string,
  init: RequestInit,
  options?: { attempts?: number; retryDelayMs?: number },
) {
  const attempts = Math.max(1, options?.attempts ?? 3);
  const retryDelayMs = Math.max(0, options?.retryDelayMs ?? 1500);
  let lastError: unknown;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await fetch(input, init);
    } catch (error) {
      lastError = error;
      if (!shouldRetryVertexFetch(error) || attempt === attempts - 1) {
        throw new Error(formatUnknownError(error));
      }
      await sleep(retryDelayMs * (attempt + 1));
    }
  }

  throw new Error(formatUnknownError(lastError));
}

type GeneratedOutput = {
  fileName: string;
  localPath: string;
  mimeType?: string;
};

type VertexCallResult = {
  mode: "mock" | "vertex";
  outputs: GeneratedOutput[];
  textOutputs?: string[];
  payload?: Record<string, unknown>;
};

type RuntimeSettings = {
  googleCloudProject?: string;
  googleCloudLocation?: string;
  vertexGcsBucket?: string;
  mockVertex?: boolean;
};

async function loadRuntimeSettings(): Promise<RuntimeSettings> {
  const settingsPath = path.join(env.MEDIA_ROOT, "settings.json");

  const defaults: RuntimeSettings = {
    googleCloudProject: env.GOOGLE_CLOUD_PROJECT,
    googleCloudLocation: env.GOOGLE_CLOUD_LOCATION,
    vertexGcsBucket: env.VERTEX_GCS_BUCKET,
    mockVertex: env.MOCK_VERTEX,
  };

  try {
    const raw = await fs.readFile(settingsPath, "utf-8");
    const parsed = JSON.parse(raw) as RuntimeSettings;
    return {
      ...defaults,
      ...parsed,
    };
  } catch {
    return defaults;
  }
}

function parseGcsUri(uri: string) {
  const match = /^gs:\/\/([^/]+)\/(.+)$/.exec(uri);
  if (!match) return null;
  return { bucket: match[1], objectPath: match[2] };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string) {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

function usesGemini3ThinkingLevel(providerModel: string) {
  return providerModel.startsWith("gemini-3-") || providerModel.startsWith("gemini-3.");
}

type LoadedMediaAsset = VertexMediaPayload & {
  assetId: string;
  title: string;
  kind: "image" | "video";
  localPath: string;
  role?: string | null;
  alias?: string | null;
  referenceType?: "asset" | "style";
};

function parseReferenceBindings(input: GenerationRequest) {
  return Array.isArray(input.referenceBindings)
    ? input.referenceBindings
        .map((binding) => ({
          nodeId: typeof binding.nodeId === "string" ? binding.nodeId : null,
          assetId: typeof binding.assetId === "string" ? binding.assetId : null,
          alias: binding.alias,
          role: binding.role ?? null,
          referenceType: binding.referenceType ?? "asset",
        }))
        .filter((binding) => typeof binding.alias === "string" && binding.alias.trim())
    : [];
}

async function loadMediaAssetPayload(assetId: string | null | undefined): Promise<LoadedMediaAsset | null> {
  if (!assetId) return null;

  const asset = await prisma.mediaAsset.findUnique({
    where: { id: assetId },
    select: { id: true, kind: true, mimeType: true, localPath: true, originalName: true },
  });
  if (!asset) return null;
  if (asset.kind !== "image" && asset.kind !== "video") return null;

  const absolutePath = path.join(env.MEDIA_ROOT, asset.localPath);
  const bytes = await fs.readFile(absolutePath);
  return {
    assetId: asset.id,
    title: asset.originalName,
    kind: asset.kind as "image" | "video",
    mimeType: asset.mimeType,
    bytesBase64Encoded: bytes.toString("base64"),
    localPath: absolutePath,
  };
}

async function loadReferenceMediaAssets(input: GenerationRequest) {
  const bindingMap = new Map(
    parseReferenceBindings(input)
      .map((binding) => {
        const key = binding.assetId ?? binding.nodeId;
        return key ? [key, binding] : null;
      })
      .filter((entry): entry is [string, ReturnType<typeof parseReferenceBindings>[number]] => Boolean(entry)),
  );

  const seen = new Set<string>();
  const orderedAssetIds: string[] = [];

  const pushIfPresent = (assetId: string | null | undefined) => {
    if (!assetId || seen.has(assetId)) return;
    seen.add(assetId);
    orderedAssetIds.push(assetId);
  };

  pushIfPresent(input.imageAssetId ?? null);
  for (const assetId of input.referenceAssetIds ?? []) {
    pushIfPresent(assetId);
  }
  pushIfPresent(input.lastFrameAssetId ?? null);
  pushIfPresent(input.videoAssetId ?? null);

  const loaded = await Promise.all(orderedAssetIds.map((assetId) => loadMediaAssetPayload(assetId)));
  const byId = new Map<string, LoadedMediaAsset>();

  for (const item of loaded) {
    if (!item) continue;
    const binding = bindingMap.get(item.assetId);
    byId.set(item.assetId, {
      ...item,
      alias: binding?.alias ?? null,
      role: binding?.role ?? null,
      referenceType: binding?.referenceType ?? "asset",
    });
  }

  return {
    byId,
    orderedImages: orderedAssetIds
      .map((assetId) => byId.get(assetId))
      .filter((item): item is LoadedMediaAsset => Boolean(item && item.kind === "image")),
    image: input.imageAssetId ? (byId.get(input.imageAssetId) ?? null) : null,
    lastFrame: input.lastFrameAssetId ? (byId.get(input.lastFrameAssetId) ?? null) : null,
    video: input.videoAssetId ? (byId.get(input.videoAssetId) ?? null) : null,
  };
}

async function appendGenerationLog(data: Record<string, unknown>) {
  const line = `${JSON.stringify({ timestamp: new Date().toISOString(), ...data })}\n`;
  const paths = new Set<string>([path.join(env.MEDIA_ROOT, "logs", "generation.log")]);
  const projectPaths = await ensureProjectStoragePaths(typeof data.projectId === "string" ? data.projectId : null);
  if (projectPaths) {
    paths.add(path.join(projectPaths.logsDir, "generation.log"));
  }

  await Promise.all(
    Array.from(paths).map(async (logPath) => {
      await fs.mkdir(path.dirname(logPath), { recursive: true });
      await fs.appendFile(logPath, line, "utf-8");
    }),
  );
}

function readJsonObject(value: Prisma.JsonValue | null | undefined): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function readStringArray(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function readReferenceBindings(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item),
  );
}

function buildPayloadFromStoredJob(
  job: {
    projectId: string;
    canvasId: string;
    sourceNodeId: string | null;
    modelId: string;
    prompt: string;
    negativePrompt: string | null;
    aspectRatio: string | null;
    width: number | null;
    height: number | null;
    durationSeconds: number | null;
    sampleCount: number;
    includeAudio: boolean;
    imageAssetId: string | null;
    metadata: Prisma.JsonValue | null;
  },
) {
  const metadata = readJsonObject(job.metadata);
  return generationRequestSchema.parse({
    projectId: job.projectId,
    canvasId: job.canvasId,
    sourceNodeId: job.sourceNodeId,
    targetNodeId: typeof metadata.targetNodeId === "string" ? metadata.targetNodeId : job.sourceNodeId,
    inputNodeIds: readStringArray(metadata.inputNodeIds),
    modelId: job.modelId,
    prompt: job.prompt,
    negativePrompt: job.negativePrompt,
    aspectRatio: job.aspectRatio ?? "16:9",
    width: job.width,
    height: job.height,
    durationSeconds: job.durationSeconds,
    videoResolution:
      metadata.videoResolution === "720p" ||
      metadata.videoResolution === "1080p" ||
      metadata.videoResolution === "4K"
        ? metadata.videoResolution
        : null,
    sampleCount: job.sampleCount,
    includeAudio: job.includeAudio,
    imageAssetId: job.imageAssetId,
    referenceAssetIds: readStringArray(metadata.referenceAssetIds),
    referenceBindings: readReferenceBindings(metadata.referenceBindings),
    textNodeIds: readStringArray(metadata.textNodeIds),
    lastFrameAssetId: typeof metadata.lastFrameAssetId === "string" ? metadata.lastFrameAssetId : null,
    videoAssetId: typeof metadata.videoAssetId === "string" ? metadata.videoAssetId : null,
    operation: typeof metadata.operation === "string" ? metadata.operation : null,
    imageMode: typeof metadata.imageMode === "string" ? metadata.imageMode : null,
    videoMode: typeof metadata.videoMode === "string" ? metadata.videoMode : null,
    thinkingLevel: typeof metadata.thinkingLevel === "string" ? metadata.thinkingLevel : null,
    cameraControl: typeof metadata.cameraControl === "string" ? metadata.cameraControl : null,
    outputResolution: metadata.outputResolution === "2K" ? "2K" : "1K",
    addWatermark: typeof metadata.addWatermark === "boolean" ? metadata.addWatermark : true,
    personGeneration:
      metadata.personGeneration === "dont_allow" ||
      metadata.personGeneration === "allow_adult" ||
      metadata.personGeneration === "allow_all"
        ? metadata.personGeneration
        : "allow_all",
    safetySetting:
      metadata.safetySetting === "block_low_and_above" ||
      metadata.safetySetting === "block_medium_and_above" ||
      metadata.safetySetting === "block_only_high" ||
      metadata.safetySetting === "block_none"
        ? metadata.safetySetting
        : "block_medium_and_above",
    metadata,
  });
}

function clearGenerationFailureMetadata(metadata: Record<string, unknown>) {
  const next = { ...metadata };
  for (const key of [
    "generationError",
    "lastError",
    "errorMessage",
    "failureReason",
    "failedAt",
    "lastFailedAt",
  ]) {
    delete next[key];
  }
  return next;
}

async function updateOutputNodeStatuses(
  jobId: string,
  status: "running" | "failed" | "succeeded",
  errorMessage?: string | null,
) {
  const nodes = await prisma.node.findMany({
    where: { generationJobId: jobId },
    select: { id: true, metadata: true },
  });

  for (const node of nodes) {
    const baseMetadata =
      status === "failed"
        ? readJsonObject(node.metadata)
        : clearGenerationFailureMetadata(readJsonObject(node.metadata));
    await prisma.node.update({
      where: { id: node.id },
      data: {
        metadata: {
          ...baseMetadata,
          generationStatus: status,
          ...(status === "failed"
            ? {
                generationError: errorMessage ?? "生成失败",
                lastError: errorMessage ?? "生成失败",
                errorMessage: errorMessage ?? "生成失败",
                failureReason: errorMessage ?? "生成失败",
                failedAt: new Date().toISOString(),
                lastFailedAt: new Date().toISOString(),
              }
            : {}),
        },
      },
    });
  }

  return nodes;
}

function toVertexImage(asset: VertexMediaPayload) {
  return {
    mimeType: asset.mimeType,
    bytesBase64Encoded: asset.bytesBase64Encoded,
  };
}

function mapImagenEditMode(imageMode: GenerationRequest["imageMode"]) {
  switch (imageMode) {
    case "edit_add":
      return "EDIT_MODE_INPAINT_INSERTION";
    case "edit_remove":
      return "EDIT_MODE_INPAINT_REMOVAL";
    case "edit_outpaint":
      return "EDIT_MODE_OUTPAINT";
    case "edit_product_background":
      return "EDIT_MODE_BGSWAP";
    default:
      return null;
  }
}

function resolveProjectOutputDir(projectPaths: ProjectStoragePaths | null) {
  return projectPaths?.generatedDir ?? path.join(env.MEDIA_ROOT, "generated");
}

function getOutputExtension(mimeType: string, fallback: "png" | "mp4") {
  if (mimeType.includes("jpeg")) return "jpg";
  if (mimeType.includes("webp")) return "webp";
  if (mimeType.includes("png")) return "png";
  if (mimeType.includes("quicktime")) return "mov";
  if (mimeType.includes("webm")) return "webm";
  if (mimeType.includes("mp4")) return "mp4";
  return fallback;
}

async function callVertex(
  generationJob: {
    id: string;
    kind: "text" | "image" | "video";
    projectId?: string;
    metadata?: Prisma.JsonValue | null;
  },
  input: GenerationRequest,
): Promise<VertexCallResult> {
  const runtime = await loadRuntimeSettings();
  const googleCloudProject = runtime.googleCloudProject?.trim() || env.GOOGLE_CLOUD_PROJECT;
  const googleCloudLocation = runtime.googleCloudLocation?.trim() || env.GOOGLE_CLOUD_LOCATION;
  const mockVertex = runtime.mockVertex ?? env.MOCK_VERTEX;
  const vertexBucketUri = normalizeBucketUri(runtime.vertexGcsBucket ?? env.VERTEX_GCS_BUCKET);
  const projectPaths = await ensureProjectStoragePaths(generationJob.projectId ?? null);
  const outputDir = resolveProjectOutputDir(projectPaths);

  if (mockVertex || !googleCloudProject) {
    await fs.mkdir(outputDir, { recursive: true });
    if (generationJob.kind === "text") {
      return {
        mode: "mock",
        outputs: [],
        textOutputs: [`Mock response: ${input.prompt.trim() || "Generated text output"}`],
      };
    }
    const outputs: GeneratedOutput[] = [];
    const count =
      generationJob.kind === "image"
        ? getEffectiveSampleCount(input.modelId, "image", input.sampleCount)
        : 1;
    for (let i = 0; i < count; i += 1) {
      const fileName =
        generationJob.kind === "image"
          ? `${formatProjectFolderTimestamp(new Date())}-mock-${i + 1}.png`
          : `${formatProjectFolderTimestamp(new Date())}-mock-${i + 1}.mp4`;
      const outputPath = path.join(outputDir, fileName);
      if (fileName.endsWith(".png")) {
        const pixel =
          "iVBORw0KGgoAAAANSUhEUgAAAwAAAAIACAIAAABaY4GzAAAACXBIWXMAAAsSAAALEgHS3X78AAABbUlEQVR4nO3BAQ0AAADCoPdPbQ43oAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwDcG7QABqblH1QAAAABJRU5ErkJggg==";
        await fs.writeFile(outputPath, Buffer.from(pixel, "base64"));
        outputs.push({
          fileName,
          localPath: outputPath,
          mimeType: "image/png",
        });
      } else {
        await fs.writeFile(outputPath, Buffer.from("mock video placeholder"));
        outputs.push({
          fileName,
          localPath: outputPath,
          mimeType: "video/mp4",
        });
      }
    }
    return { mode: "mock", outputs };
  }

  const effectiveModelId = coerceModelIdForKind(generationJob.kind, input.modelId);
  if (!effectiveModelId) {
    throw new Error(`Unsupported model: ${input.modelId}`);
  }
  const model = getModelOption(effectiveModelId);
  if (!model) {
    throw new Error(`Unsupported model: ${effectiveModelId}`);
  }

  const providerModel = model.vertexModel;
  const sanitizedInput = {
    ...input,
    modelId: effectiveModelId,
    thinkingLevel: model.supportsThinking ? input.thinkingLevel : null,
  };

  const isGeminiModel = providerModel.startsWith("gemini-");
  const location = isGeminiModel ? "global" : googleCloudLocation;
  const client = await auth.getClient();
  const token = resolveAccessToken(await client.getAccessToken());
  if (!token) {
    throw new Error("Vertex request failed: unable to obtain Google Cloud access token");
  }
  const assets = await loadReferenceMediaAssets(input);
  const promptWithBindings = buildPromptWithBindings(
    sanitizedInput.prompt,
    assets.orderedImages.map((asset, index) => ({
      alias: asset.alias ?? `image${index + 1}`,
      role: asset.role ?? null,
      title: asset.title,
    })),
  );

  const requestBody = isGeminiModel
    ? (() => {
        const geminiParts: Array<Record<string, unknown>> = [];
        const imageInputs = assets.orderedImages.filter((asset) => asset.kind === "image");

        for (let index = 0; index < imageInputs.length; index += 1) {
          const image = imageInputs[index];
          const alias = image.alias ?? `image${index + 1}`;
          geminiParts.push({
            text: `Reference @${alias}${image.role ? ` (${image.role})` : ""}${image.title ? ` - ${image.title}` : ""}`,
          });
          geminiParts.push({
            inlineData: {
              mimeType: image.mimeType,
              data: image.bytesBase64Encoded,
            },
          });
        }

        if (assets.video) {
          geminiParts.push({
            text: `Reference video${assets.video.title ? ` - ${assets.video.title}` : ""}`,
          });
          geminiParts.push({
            inlineData: {
              mimeType: assets.video.mimeType,
              data: assets.video.bytesBase64Encoded,
            },
          });
        }

        geminiParts.push({ text: promptWithBindings });

        return {
          contents: [
            {
              role: "USER",
              parts: geminiParts,
            },
          ],
          generationConfig: {
            candidateCount:
              generationJob.kind === "image"
                ? getEffectiveSampleCount(sanitizedInput.modelId, "image", sanitizedInput.sampleCount)
                : 1,
            responseModalities: generationJob.kind === "image" ? ["TEXT", "IMAGE"] : ["TEXT"],
            ...(sanitizedInput.thinkingLevel && model.supportsThinking
              ? {
                  thinkingConfig:
                    usesGemini3ThinkingLevel(providerModel)
                      ? { thinkingLevel: sanitizedInput.thinkingLevel.toUpperCase() }
                      : { thinkingBudget: sanitizedInput.thinkingLevel === "high" ? 8192 : 1024 },
                }
              : {}),
            ...(generationJob.kind === "image"
              ? {
                  imageConfig: {
                    aspectRatio: sanitizedInput.aspectRatio || "1:1",
                  },
                }
              : {}),
          },
        };
      })()
    : (() => {
        if (generationJob.kind === "text") {
          throw new Error("The selected text model does not support the predict API flow.");
        }

        if (generationJob.kind === "image") {
          const parameters = {
            sampleCount: getEffectiveSampleCount(sanitizedInput.modelId, "image", sanitizedInput.sampleCount),
            aspectRatio: sanitizedInput.aspectRatio,
            negativePrompt: sanitizedInput.negativePrompt ?? undefined,
            sampleImageSize: sanitizedInput.outputResolution,
            addWatermark: sanitizedInput.addWatermark,
            personGeneration: sanitizedInput.personGeneration,
            safetySetting: sanitizedInput.safetySetting,
          } as Record<string, unknown>;

          if (sanitizedInput.modelId === "virtual-try-on") {
            const personImage = assets.image ?? assets.orderedImages[0] ?? null;
            const garmentImage =
              assets.orderedImages.find((asset) => asset.assetId !== personImage?.assetId) ??
              assets.lastFrame ??
              null;

            if (!personImage || !garmentImage) {
              throw new Error("Virtual Try-On 需要 2 张图片：第 1 张为人物图，第 2 张为服装图。");
            }

            return {
              instances: [
                {
                  prompt: promptWithBindings,
                  personImage: {
                    image: toVertexImage(personImage),
                  },
                  productImages: [
                    {
                      image: toVertexImage(garmentImage),
                    },
                  ],
                },
              ],
              parameters,
            };
          }

          const primaryImage = assets.image ?? assets.orderedImages[0] ?? null;
          const extraImages = assets.orderedImages.filter((asset) => asset.assetId !== primaryImage?.assetId);
          const maskAsset =
            assets.orderedImages.find((asset) => asset.role === "mask") ??
            extraImages[0] ??
            null;

          if (sanitizedInput.modelId === "imagen3-capability") {
            if (!primaryImage) {
              throw new Error("Imagen 3 Capability 001 至少需要连接 1 张输入图片。");
            }

            const rawReferenceImage = {
              referenceId: 1,
              referenceType: "REFERENCE_TYPE_RAW",
              referenceImage: toVertexImage(primaryImage),
            };

            if (
              sanitizedInput.imageMode === "image_to_image" ||
              sanitizedInput.imageMode === "image_edit" ||
              sanitizedInput.imageMode === "edit_mask_free"
            ) {
              return {
                instances: [
                  {
                    prompt: promptWithBindings,
                    referenceImages: [rawReferenceImage],
                  },
                ],
                parameters,
              };
            }

            if (sanitizedInput.imageMode === "edit_product_background") {
              parameters.editMode = "EDIT_MODE_BGSWAP";
              return {
                instances: [
                  {
                    prompt: promptWithBindings,
                    referenceImages: [
                      rawReferenceImage,
                      {
                        referenceId: 2,
                        referenceType: "REFERENCE_TYPE_MASK",
                        maskImageConfig: {
                          maskMode: "MASK_MODE_BACKGROUND",
                          dilation: 0,
                        },
                      },
                    ],
                  },
                ],
                parameters,
              };
            }

            const editMode = mapImagenEditMode(sanitizedInput.imageMode);
            if (editMode) {
              if (!maskAsset) {
                throw new Error("当前编辑模式需要额外连接 1 张遮罩图片。");
              }

              parameters.editMode = editMode;

              return {
                instances: [
                  {
                    prompt: promptWithBindings,
                    referenceImages: [
                      rawReferenceImage,
                      {
                        referenceId: 2,
                        referenceType: "REFERENCE_TYPE_MASK",
                        referenceImage: toVertexImage(maskAsset),
                        maskImageConfig: {
                          maskMode: "MASK_MODE_USER_PROVIDED",
                          dilation:
                            sanitizedInput.imageMode === "edit_outpaint"
                              ? 0.02
                              : 0.01,
                        },
                      },
                    ],
                  },
                ],
                parameters,
              };
            }
          }

          if (sanitizedInput.imageAssetId || sanitizedInput.referenceAssetIds.length > 0) {
            throw new Error("当前图片模型不支持参考图或编辑输入，请切换到支持图像编辑的图片模型。");
          }

          return {
            instances: [
              {
                prompt: promptWithBindings,
              },
            ],
            parameters,
          };
        }

        const explicitReferenceImages = (input.referenceAssetIds ?? [])
          .map((assetId) => assets.byId.get(assetId))
          .filter((asset): asset is LoadedMediaAsset => Boolean(asset && asset.kind === "image"));

        const inferredReferenceImages =
          explicitReferenceImages.length > 0
            ? explicitReferenceImages
            : assets.orderedImages.filter((asset) => asset.kind === "image");

        const plan = resolveVideoGenerationPlan({
          modelId: sanitizedInput.modelId,
          prompt: promptWithBindings,
          requestedMode: sanitizedInput.videoMode ?? null,
          durationSeconds: sanitizedInput.durationSeconds,
          cameraControl: sanitizedInput.cameraControl ?? null,
          image: assets.image && assets.image.kind === "image" ? assets.image : null,
          lastFrame: assets.lastFrame && assets.lastFrame.kind === "image" ? assets.lastFrame : null,
          video: assets.video && assets.video.kind === "video" ? assets.video : null,
          referenceImages: inferredReferenceImages.map((asset) => ({
            mimeType: asset.mimeType,
            bytesBase64Encoded: asset.bytesBase64Encoded,
            referenceType: asset.referenceType ?? "asset",
          })),
          mask: assets.orderedImages.find((asset) => asset.role === "mask") ?? null,
          insertImage: assets.orderedImages.find((asset) => asset.role === "insertImage") ?? null,
        });

        return {
          instances: [plan.instance],
          parameters: {
            aspectRatio: sanitizedInput.aspectRatio,
            durationSeconds: plan.effectiveDurationSeconds ?? undefined,
            sampleCount: getEffectiveSampleCount(sanitizedInput.modelId, "video", sanitizedInput.sampleCount),
            resolution: plan.mode === "extend_video" ? "720p" : sanitizedInput.videoResolution ?? undefined,
            generateAudio: sanitizedInput.includeAudio,
            storageUri: vertexBucketUri ? `${vertexBucketUri}/outputs` : undefined,
            personGeneration: sanitizedInput.personGeneration,
            safetySetting: sanitizedInput.safetySetting,
          },
        };
      })();

  let payload: Record<string, unknown>;

  if (generationJob.kind === "video") {
    const submitEndpoint = buildVertexEndpoint({
      location,
      projectId: googleCloudProject,
      providerModel,
      operation: "predictLongRunning",
      useGlobalHost: false,
    });

    const submitResponse = await fetch(submitEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(requestBody),
    });

    if (!submitResponse.ok) {
      throw new Error(await submitResponse.text());
    }

    const submitPayload = (await submitResponse.json()) as Record<string, unknown>;
    const operationName = normalizeMaybeString(submitPayload.name);
    if (!operationName) {
      throw new Error(`Invalid Veo operation payload: ${JSON.stringify(submitPayload)}`);
    }

    const fetchEndpoint = buildVertexEndpoint({
      location,
      projectId: googleCloudProject,
      providerModel,
      operation: "fetchPredictOperation",
      useGlobalHost: false,
    });

    let finalPayload: Record<string, unknown> | null = null;
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const pollResponse = await fetch(fetchEndpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ operationName }),
      });

      if (!pollResponse.ok) {
        throw new Error(await pollResponse.text());
      }

      const pollPayload = (await pollResponse.json()) as Record<string, unknown>;
      if (pollPayload.done === true) {
        const pollError = extractVertexErrorMessage(pollPayload);
        if (pollError) {
          throw new Error(pollError);
        }
        finalPayload =
          typeof pollPayload.response === "object" && pollPayload.response
            ? (pollPayload.response as Record<string, unknown>)
            : pollPayload;
        break;
      }

      if (attempt % 5 === 0) {
        const progressPct = Math.max(5, Math.round((attempt / 120) * 95));
        await prisma.generationJob.update({
          where: { id: generationJob.id },
          data: {
            metadata: {
              ...readJsonObject(generationJob.metadata),
              pollingAttempt: attempt,
              pollingTotal: 120,
              progressPct,
            } as Prisma.InputJsonValue,
          },
        }).catch(() => undefined);
      }

      await sleep(3000);
    }

    if (!finalPayload) {
      throw new Error(`Veo operation timed out: ${operationName}`);
    }

    const finalError = extractVertexErrorMessage(finalPayload);
    if (finalError) {
      throw new Error(finalError);
    }

    payload = finalPayload;
  } else {
    const endpointCandidates =
      isGeminiModel &&
      generationJob.kind === "image" &&
      googleCloudLocation &&
      googleCloudLocation !== "global"
        ? [
            {
              location: googleCloudLocation,
              useGlobalHost: false,
            },
            {
              location: "global",
              useGlobalHost: true,
            },
          ]
        : [
            {
              location,
              useGlobalHost: isGeminiModel,
            },
          ];

    let resolvedPayload: Record<string, unknown> | null = null;
    let lastError: Error | null = null;

    for (let index = 0; index < endpointCandidates.length; index += 1) {
      const candidate = endpointCandidates[index];
      const endpoint = buildVertexEndpoint({
        location: candidate.location,
        projectId: googleCloudProject,
        providerModel,
        operation: isGeminiModel ? "generateContent" : "predict",
        useGlobalHost: candidate.useGlobalHost,
      });

      try {
        const response = await fetchWithRetries(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(requestBody),
        });

        if (!response.ok) {
          throw new Error(await response.text());
        }

        const nextPayload = (await response.json()) as Record<string, unknown>;
        const directError = extractVertexErrorMessage(nextPayload);
        if (directError) {
          throw new Error(directError);
        }

        resolvedPayload = nextPayload;
        break;
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(formatUnknownError(error));
        const hasFallback = index < endpointCandidates.length - 1;
        if (!hasFallback || !shouldRetryVertexFetch(lastError)) {
          throw lastError;
        }
      }
    }

    if (!resolvedPayload) {
      throw lastError ?? new Error("Vertex request failed without a response payload.");
    }

    payload = resolvedPayload;
  }

  if (generationJob.kind === "text") {
    const textOutputs = collectTextOutputs(payload);
    if (!textOutputs.length) {
      throw new Error("Vertex text generation returned no text output.");
    }
    return { mode: "vertex", outputs: [], textOutputs, payload };
  }

  if (generationJob.kind === "image") {
    await fs.mkdir(outputDir, { recursive: true });
    const predictions = collectImageOutputs(payload);
    const expectedCount = getEffectiveSampleCount(
      sanitizedInput.modelId,
      generationJob.kind as "text" | "image" | "video",
      sanitizedInput.sampleCount,
    );
    const trimmedPredictions = predictions.slice(0, expectedCount);
    if (!trimmedPredictions.length) {
      const textOutputs = collectTextOutputs(payload);
      if (textOutputs.length) {
        throw new Error(`Vertex image model returned text only: ${textOutputs.join(" ").trim()}`);
      }
      throw new Error("Vertex image model returned no downloadable image output.");
    }
    const outputs: GeneratedOutput[] = [];
    for (let index = 0; index < trimmedPredictions.length; index += 1) {
      const prediction = trimmedPredictions[index];
      const mime = prediction.mimeType;
      const ext = getOutputExtension(mime, "png");
      const fileName = `${formatProjectFolderTimestamp(new Date())}-gen-${index + 1}.${ext}`;
      const outputPath = path.join(outputDir, fileName);
      await fs.writeFile(outputPath, Buffer.from(prediction.bytesBase64Encoded, "base64"));
      outputs.push({
        fileName,
        localPath: outputPath,
        mimeType: mime,
      });
    }
    return { mode: "vertex", outputs, payload };
  }

  if (generationJob.kind === "video") {
    await fs.mkdir(outputDir, { recursive: true });
    const videoOutputs = collectVideoOutputs(payload);
    if (!videoOutputs.length) {
      const textOutputs = collectTextOutputs(payload);
      if (textOutputs.length) {
        throw new Error(`Vertex video model returned text only: ${textOutputs.join(" ").trim()}`);
      }
      const inferredFailure = inferVideoNoOutputFailureMessage(payload, {
        personGeneration: sanitizedInput.personGeneration ?? null,
        safetySetting: sanitizedInput.safetySetting ?? null,
        hasImageInput: Boolean(sanitizedInput.imageAssetId || sanitizedInput.referenceAssetIds?.length),
      });
      throw new Error(inferredFailure ?? "Vertex video generation returned no downloadable video output.");
    }
    const storage = new Storage();
    const outputs: GeneratedOutput[] = [];
    for (let index = 0; index < videoOutputs.length; index += 1) {
      const output = videoOutputs[index];
      const ext = getOutputExtension(output.mimeType, "mp4");
      const fileName = `${formatProjectFolderTimestamp(new Date())}-gen-${index + 1}.${ext}`;
      const outputPath = path.join(outputDir, fileName);

      if (output.kind === "gcs") {
        const parsed = parseGcsUri(output.uri);
        if (!parsed) continue;
        await storage.bucket(parsed.bucket).file(parsed.objectPath).download({ destination: outputPath });
      } else if (output.kind === "url") {
        const response = await fetchWithRetries(output.uri, { method: "GET" }, { attempts: 2, retryDelayMs: 1000 });
        if (!response.ok) {
          throw new Error(`Failed to download generated video from Vertex URL: ${output.uri}`);
        }
        const arrayBuffer = await response.arrayBuffer();
        await fs.writeFile(outputPath, Buffer.from(arrayBuffer));
      } else {
        await fs.writeFile(outputPath, Buffer.from(output.bytesBase64Encoded, "base64"));
      }

      outputs.push({
        fileName,
        localPath: outputPath,
        mimeType: output.mimeType,
      });
    }
    return { mode: "vertex", outputs, payload };
  }

  return { mode: "vertex", outputs: [], payload };
}

async function processGenerationJob(jobId: string, payload: GenerationRequest, options?: { rethrowOnFailure?: boolean }) {
  const generationJob = await prisma.generationJob.findUniqueOrThrow({
    where: { id: jobId },
  });

  await prisma.generationJob.update({
    where: { id: generationJob.id },
    data: { status: "running" },
  });

  await updateOutputNodeStatuses(generationJob.id, "running");

  await appendGenerationLog({
    stage: "job_started",
    jobId: generationJob.id,
    projectId: generationJob.projectId,
    modelId: generationJob.modelId,
    sampleCount: generationJob.sampleCount,
    kind: generationJob.kind,
    estimatedUsd: generationJob.estimatedCostUsd?.toString() ?? null,
  });

  try {
    const result = await callVertex(generationJob, payload);
    const outputAssets: Array<{ id: string; width: number | null; height: number | null }> = [];
    const existingOutputNodes = await prisma.node.findMany({
      where: { generationJobId: generationJob.id },
      orderBy: { createdAt: "asc" },
    });

    for (const output of result.outputs) {
      const stats = await fs.stat(output.localPath);
      const resolvedMimeType =
        typeof output.mimeType === "string"
          ? output.mimeType
          : generationJob.kind === "image"
            ? "image/png"
            : "video/mp4";
      let width: number | null = null;
      let height: number | null = null;
      if (resolvedMimeType.startsWith("image/")) {
        try {
          const metadata = await sharp(output.localPath).metadata();
          width = metadata.width ?? null;
          height = metadata.height ?? null;
        } catch {
          width = null;
          height = null;
        }
      }
      const createdAsset = await prisma.mediaAsset.create({
        data: {
          projectId: generationJob.projectId,
          kind: generationJob.kind === "image" ? "image" : "video",
          originalName: output.fileName,
          mimeType: resolvedMimeType,
          sizeBytes: BigInt(stats.size),
          localPath: path.relative(env.MEDIA_ROOT, output.localPath).replaceAll("\\", "/"),
          width,
          height,
        },
      });
      outputAssets.push({
        id: createdAsset.id,
        width: createdAsset.width,
        height: createdAsset.height,
      });
    }

    const outputAssetId = outputAssets[0]?.id ?? null;
    const textOutput = result.textOutputs?.[0]?.trim() ?? null;

    if (generationJob.kind === "text") {
      if (!textOutput) {
        throw new Error("Text generation completed without a usable text output.");
      }
      if (existingOutputNodes.length > 0) {
        await prisma.node.update({
          where: { id: existingOutputNodes[0].id },
          data: {
            title: existingOutputNodes[0].title || "Text Output",
            prompt: textOutput,
            modelId: generationJob.modelId,
            metadata: {
              ...clearGenerationFailureMetadata(readJsonObject(existingOutputNodes[0].metadata)),
              generationStatus: "succeeded",
              generatedText: textOutput,
            },
          },
        });
      }
    } else {
      if (!outputAssetId) {
        throw new Error("Generation completed without a downloadable output asset.");
      }

      if (existingOutputNodes.length > 0) {
        const primaryOutputAsset = outputAssets[0] ?? null;
        const existingMetadata = clearGenerationFailureMetadata(readJsonObject(existingOutputNodes[0].metadata));
        const previousHistory = Array.isArray(existingMetadata.generationHistory)
          ? existingMetadata.generationHistory.filter(
              (item): item is Prisma.InputJsonObject =>
                Boolean(item) && typeof item === "object" && !Array.isArray(item),
            )
          : [];
        const previousAssetId = existingOutputNodes[0].mediaAssetId;
        const generationHistory: Prisma.InputJsonArray =
          previousAssetId && previousAssetId !== outputAssetId
            ? [
                {
                  mediaAssetId: previousAssetId,
                  replacedAt: new Date().toISOString(),
                },
                ...previousHistory.filter((item) => item.mediaAssetId !== previousAssetId),
              ].slice(0, 5)
            : previousHistory.slice(0, 5);
        const nextMetadata = {
          ...existingMetadata,
          generationStatus: "succeeded",
          generationHistory,
          ...(primaryOutputAsset?.width && primaryOutputAsset?.height
            ? {
                nodeAspectRatio: primaryOutputAsset.width / Math.max(primaryOutputAsset.height, 1),
                aspectRatio: `${primaryOutputAsset.width}:${primaryOutputAsset.height}`,
              }
            : {}),
        };
        await prisma.node.update({
          where: { id: existingOutputNodes[0].id },
          data: {
            mediaAssetId: outputAssetId,
            metadata: nextMetadata as Prisma.InputJsonValue,
          },
        });
      }

      if (outputAssets.length > 1) {
        const sourceNode = generationJob.sourceNodeId
          ? await prisma.node.findUnique({
              where: { id: generationJob.sourceNodeId },
              select: { id: true, positionX: true, positionY: true },
            })
          : null;
        const baseX = sourceNode
          ? sourceNode.positionX + 360
          : (existingOutputNodes[0]?.positionX ?? 600);
        const baseY = sourceNode
          ? sourceNode.positionY
          : (existingOutputNodes[0]?.positionY ?? 240);

        const OUTPUT_NODE_SPACING = 380;
        for (let i = 1; i < outputAssets.length; i += 1) {
          const outputAsset = outputAssets[i];
          const createdNode = await prisma.node.create({
            data: {
              canvasId: generationJob.canvasId,
              type: generationJob.kind === "image" ? "image" : "video",
              positionX: baseX + i * OUTPUT_NODE_SPACING,
              positionY: baseY,
              width: null,
              height: null,
              title: `${generationJob.modelId} Output ${i + 1}`,
              prompt: generationJob.prompt,
              negativePrompt: generationJob.negativePrompt,
              modelId: generationJob.modelId,
              mediaAssetId: outputAsset.id,
              generationJobId: generationJob.id,
              metadata: {
                generationStatus: "succeeded",
                ...(outputAsset.width && outputAsset.height
                  ? {
                      nodeAspectRatio: outputAsset.width / Math.max(outputAsset.height, 1),
                      aspectRatio: `${outputAsset.width}:${outputAsset.height}`,
                    }
                  : {}),
              },
            },
          });
          if (sourceNode) {
            await prisma.edge.create({
              data: {
                canvasId: generationJob.canvasId,
                sourceId: sourceNode.id,
                targetId: createdNode.id,
                label: `output ${i + 1}`,
              },
            });
          }
        }
      }
    }

    await prisma.generationJob.update({
      where: { id: generationJob.id },
      data: {
        status: "succeeded",
        outputAssetId,
        completedAt: new Date(),
        metadata: sanitizePayloadForStorage(result) as Prisma.InputJsonValue,
      },
    });

    await appendGenerationLog({
      stage: "job_succeeded",
      mode: result.mode,
      jobId: generationJob.id,
      projectId: generationJob.projectId,
      modelId: generationJob.modelId,
      sampleCount: generationJob.sampleCount,
      outputCount: outputAssets.length,
      textOutputCount: result.textOutputs?.length ?? 0,
      estimatedUsd: generationJob.estimatedCostUsd?.toString() ?? null,
    });
  } catch (error) {
    const failureMessage = formatVertexFailureMessage(error instanceof Error ? error.message : "Unknown worker error");
    await updateOutputNodeStatuses(generationJob.id, "failed", failureMessage);

    await prisma.generationJob.update({
      where: { id: generationJob.id },
      data: {
        status: "failed",
        errorMessage: failureMessage,
        completedAt: new Date(),
      },
    });
    await appendGenerationLog({
      stage: "job_failed",
      jobId: generationJob.id,
      projectId: generationJob.projectId,
      modelId: generationJob.modelId,
      sampleCount: generationJob.sampleCount,
      estimatedUsd: generationJob.estimatedCostUsd?.toString() ?? null,
      error: failureMessage,
    });
    if (options?.rethrowOnFailure) {
      throw new Error(failureMessage);
    }
  }
}

function isRedisCompatibilityError(error: unknown) {
  const message = formatUnknownError(error).toLowerCase();
  return message.includes("redis version needs to be greater or equal than 5.0.0");
}

async function claimNextQueuedJobId() {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    WITH next_job AS (
      SELECT id
      FROM "GenerationJob"
      WHERE status = 'queued'::"JobStatus"
      ORDER BY "createdAt" ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    UPDATE "GenerationJob" AS job
    SET status = 'running'::"JobStatus", "updatedAt" = NOW()
    FROM next_job
    WHERE job.id = next_job.id
    RETURNING job.id
  `;

  return rows[0]?.id ?? null;
}

async function runDatabaseQueueWorker(mode: "database" | "database queue fallback") {
  const concurrency = env.WORKER_CONCURRENCY;

  const runSlot = async (slotIndex: number) => {
    while (true) {
      try {
        const jobId = await claimNextQueuedJobId();
        if (!jobId) {
          await sleep(1500);
          continue;
        }

        const generationJob = await prisma.generationJob.findUniqueOrThrow({
          where: { id: jobId },
        });
        const payload = buildPayloadFromStoredJob(generationJob);
        await processGenerationJob(jobId, payload, { rethrowOnFailure: false });
      } catch (error) {
        console.error(`Database queue worker slot ${slotIndex} failed`, error);
        await sleep(1500);
      }
    }
  };

  process.stdout.write(`AIGC Room worker ready (${mode}, concurrency=${concurrency})\n`);
  await Promise.all(
    Array.from({ length: concurrency }, (_, index) => runSlot(index + 1)),
  );
}

async function startWorker() {
  if (env.QUEUE_BACKEND === "database") {
    await runDatabaseQueueWorker("database");
    return;
  }

  let worker: Worker | null = null;
  try {
    worker = new Worker(
      "generation-jobs",
      async (job) => {
        await processGenerationJob(String(job.data.jobId), job.data.payload as GenerationRequest, {
          rethrowOnFailure: true,
        });
      },
      {
        connection: {
          url: env.REDIS_URL,
        },
        concurrency: env.WORKER_CONCURRENCY,
      },
    );

    worker.on("error", () => {
      // Handled by waitUntilReady fallback logic below when Redis is unavailable or too old.
    });

    worker.on("failed", (job, error) => {
      console.error("Generation job failed", job?.id, error);
    });

    await withTimeout(
      worker.waitUntilReady(),
      REDIS_READY_TIMEOUT_MS,
      `[worker] Redis did not become ready within ${REDIS_READY_TIMEOUT_MS}ms`,
    );
    process.stdout.write(`AIGC Room worker ready (bullmq, concurrency=${env.WORKER_CONCURRENCY})\n`);
  } catch (error) {
    if (env.QUEUE_BACKEND !== "auto") {
      const message = formatUnknownError(error);
      await worker?.close().catch(() => undefined);
      throw new Error(
        isRedisCompatibilityError(error)
          ? `BullMQ requires Redis >= 5.0.0 but ${env.REDIS_URL} is older. Install or start a supported Redis-compatible server, or set QUEUE_BACKEND=auto/database for explicit fallback.`
          : `BullMQ startup failed with QUEUE_BACKEND=${env.QUEUE_BACKEND}: ${message}`,
      );
    }

    const message = formatUnknownError(error);
    console.warn(
      isRedisCompatibilityError(error)
        ? `[worker] Redis ${env.REDIS_URL} is older than BullMQ requires. Falling back to database queue.`
        : `[worker] BullMQ startup failed, falling back to database queue: ${message}`,
    );
    await worker?.close().catch(() => undefined);
    await runDatabaseQueueWorker("database queue fallback");
  }
}

void startWorker();
