import fs from "node:fs/promises";
import path from "node:path";
import { createReadStream } from "node:fs";
import Fastify from "fastify";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import sharp from "sharp";
import { z } from "zod";
import {
  canvasCreateSchema,
  coerceModelIdForKind,
  edgeCreateSchema,
  generationRequestSchema,
  getModelOption,
  modelCatalog,
  nodeCreateSchema,
  nodeDataSchema,
  nodeTypeSchema,
  projectCreateSchema,
  type GenerationRequest,
} from "@aigc-room/shared";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma.js";
import { env } from "./env.js";
import { estimateGenerationCost } from "./costs.js";
import { enqueueGenerationJob, getGenerationQueueStatus } from "./queue.js";
import { createThumbnail, ensureMediaDirs, ensureProjectMediaDirs, removeProjectMediaDirs, splitGridImage, upscaleImageSharp } from "./storage.js";
import { requestVertexGeneration } from "./vertex.js";
import {
  credentialsAvailable,
  loadRuntimeSettings,
  saveRuntimeSettings,
  type RuntimeSettings,
} from "./settingsStore.js";
import { nanoid } from "nanoid";
import { lookup as lookupMime } from "mime-types";

type ZipArchiveInstance = {
  file(source: string, data: { name: string }): unknown;
  finalize(): Promise<void>;
};

type ZipArchiveConstructor = new (options?: { zlib?: { level?: number } }) => ZipArchiveInstance;

const fastify = Fastify({
  logger: {
    transport: env.NODE_ENV === "development" ? { target: "pino-pretty" } : undefined,
  },
});

const projectUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(500).optional(),
}).refine((payload) => payload.name !== undefined || payload.description !== undefined, {
  message: "Nothing to update",
});

const nodePatchSchema = z.object({
  positionX: z.number().finite().optional(),
  positionY: z.number().finite().optional(),
  width: z.number().finite().positive().optional().nullable(),
  height: z.number().finite().positive().optional().nullable(),
  title: z.string().trim().min(1).max(160).optional(),
  prompt: z.string().optional().nullable(),
  negativePrompt: z.string().optional().nullable(),
  modelId: z.string().optional().nullable(),
  mediaAssetId: z.string().uuid().optional().nullable(),
  metadata: z.record(z.string(), z.unknown()).optional(),
}).refine((payload) =>
  payload.positionX !== undefined ||
  payload.positionY !== undefined ||
  payload.width !== undefined ||
  payload.height !== undefined ||
  payload.title !== undefined ||
  payload.prompt !== undefined ||
  payload.negativePrompt !== undefined ||
  payload.modelId !== undefined ||
  payload.mediaAssetId !== undefined ||
  payload.metadata !== undefined, {
  message: "Nothing to update",
});

const canvasRestoreSchema = z.object({
  nodes: z.array(
    z.object({
      id: z.string().uuid(),
      type: nodeTypeSchema,
      positionX: z.number().finite(),
      positionY: z.number().finite(),
      width: z.number().finite().positive().optional().nullable(),
      height: z.number().finite().positive().optional().nullable(),
      data: nodeDataSchema,
    }),
  ),
  edges: z
    .array(
      z.object({
        id: z.string().uuid(),
        sourceId: z.string().uuid(),
        targetId: z.string().uuid(),
        label: z.string().max(120).optional().nullable(),
      }),
    )
    .default([]),
});

const generateScriptBodySchema = z.object({
  imageUrls: z.array(z.string().url()).min(1).max(20),
  userText: z.string().max(3000).optional().default(""),
});

const optimizePromptBodySchema = z.object({
  kind: z.enum(["text", "image", "video"]),
  prompt: z.string().min(1).max(6000),
});

const promptSuggestionsBodySchema = z.object({
  kind: z.enum(["text", "image", "video"]),
  prompt: z.string().max(6000).optional().default(""),
});

const DEFAULT_TEXT_MODEL_ID = "gemini-3.5-flash";

const gridGenerateBodySchema = z.object({
  projectId: z.string().uuid(),
  canvasId: z.string().uuid(),
  gridNodeId: z.string().uuid(),
  layout: z.enum(["2x2", "3x3", "4x4"]),
  cells: z
    .array(
      z.object({
        cellIndex: z.number().int().min(1),
        shotIndex: z.number().int().optional().default(-1),
        shotTitle: z.string().max(100),
        prompt: z.string().max(2000),
      }),
    )
    .min(1)
    .max(16),
});

const upscaleBodySchema = z.object({
  projectId: z.string().uuid(),
  imageAssetId: z.string().uuid(),
  method: z.enum(["sharp_2x", "sharp_4x"]),
});

type MediaAssetRecord = {
  id: string;
  projectId: string;
  kind: string;
  originalName: string;
  mimeType: string;
  sizeBytes: bigint;
  localPath: string;
  thumbnailPath: string | null;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  syncedToGcs: boolean;
  gcsUri: string | null;
  createdAt: Date;
  updatedAt: Date;
};

const serializeMediaAsset = (asset: MediaAssetRecord) => ({
  ...asset,
  sizeBytes: asset.sizeBytes.toString(),
  url: `${env.PUBLIC_MEDIA_BASE_URL}/${asset.localPath}`,
  thumbnailUrl: asset.thumbnailPath ? `${env.PUBLIC_MEDIA_BASE_URL}/${asset.thumbnailPath}` : null,
});

function readJsonObject(value: Prisma.JsonValue | null | undefined): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

function asRecord(value: unknown) {
  return typeof value === "object" && value ? (value as Record<string, unknown>) : null;
}

function normalizeMaybeString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function collectTextOutputs(payload: Record<string, unknown>) {
  const parts: string[] = [];

  const visit = (candidate: unknown) => {
    if (!candidate) return;
    if (Array.isArray(candidate)) {
      for (const item of candidate) visit(item);
      return;
    }
    const record = asRecord(candidate);
    if (!record) return;

    const text = normalizeMaybeString(record.text);
    if (text) parts.push(text);

    visit(record.candidates);
    visit(record.content);
    visit(record.contents);
    visit(record.parts);
  };

  visit(payload);
  return Array.from(new Set(parts.map((item) => item.trim()).filter(Boolean)));
}

function collectImageOutputs(payload: Record<string, unknown>) {
  const outputs: Array<{ bytesBase64Encoded: string; mimeType: string }> = [];

  const visit = (candidate: unknown) => {
    if (!candidate) return;
    if (Array.isArray(candidate)) {
      for (const item of candidate) visit(item);
      return;
    }
    const record = asRecord(candidate);
    if (!record) return;

    const inlineData = asRecord(record.inlineData);
    const imageRecord = asRecord(record.image);
    const bytesBase64Encoded =
      normalizeMaybeString(record.bytesBase64Encoded) ??
      normalizeMaybeString(record.imageBytes) ??
      normalizeMaybeString(record.b64Image) ??
      normalizeMaybeString(imageRecord?.bytesBase64Encoded) ??
      normalizeMaybeString(inlineData?.data);

    if (bytesBase64Encoded) {
      outputs.push({
        bytesBase64Encoded,
        mimeType:
          normalizeMaybeString(record.mimeType) ??
          normalizeMaybeString(imageRecord?.mimeType) ??
          normalizeMaybeString(inlineData?.mimeType) ??
          "image/png",
      });
    }

    visit(record.images);
    visit(record.generatedImages);
    visit(record.generated_samples);
    visit(record.generatedSamples);
    visit(record.predictions);
    visit(record.candidates);
    visit(record.content);
    visit(record.parts);
  };

  visit(payload);
  return outputs;
}

function resolveAccessToken(token: string | { token?: string | null } | null | undefined) {
  if (typeof token === "string") return token;
  if (token && typeof token === "object" && typeof token.token === "string") return token.token;
  return null;
}

function inferMimeTypeFromPath(value: string) {
  const lowered = value.toLowerCase();
  if (lowered.endsWith(".png")) return "image/png";
  if (lowered.endsWith(".webp")) return "image/webp";
  if (lowered.endsWith(".gif")) return "image/gif";
  return "image/jpeg";
}

async function readScriptSystemPrompt() {
  const candidates = [
    path.resolve(env.MEDIA_ROOT, "..", "..", "project", "improved_prompt.md"),
    path.resolve(process.cwd(), "..", "project", "improved_prompt.md"),
    "C:\\Users\\A2642\\Desktop\\project\\improved_prompt.md",
  ];

  for (const candidate of candidates) {
    try {
      return await fs.readFile(candidate, "utf-8");
    } catch {
      // Try the next known local location.
    }
  }

  return FALLBACK_SCRIPT_SYSTEM_PROMPT;
}

async function buildGeminiImageParts(imageUrls: string[]) {
  const imageParts: Array<Record<string, unknown>> = [];

  for (const url of imageUrls) {
    try {
      if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])/i.test(url)) {
        const localPath = new URL(url).pathname.replace(/^\/media\//, "");
        const bytes = await fs.readFile(path.join(env.MEDIA_ROOT, localPath));
        imageParts.push({ text: `Reference image ${imageParts.length / 2 + 1}:` });
        imageParts.push({
          inlineData: {
            mimeType: inferMimeTypeFromPath(url),
            data: bytes.toString("base64"),
          },
        });
        continue;
      }

      const response = await fetch(url);
      if (!response.ok) continue;
      const bytes = Buffer.from(await response.arrayBuffer());
      imageParts.push({ text: `Reference image ${imageParts.length / 2 + 1}:` });
      imageParts.push({
        inlineData: {
          mimeType: response.headers.get("content-type")?.split(";")[0] ?? inferMimeTypeFromPath(url),
          data: bytes.toString("base64"),
        },
      });
    } catch {
      // Ignore a single unreadable reference image.
    }
  }

  return imageParts;
}

function buildMockScript(userText: string) {
  const base = userText.trim() || "服饰广告";
  return {
    title: "服饰质感广告分镜方案",
    totalDurationSeconds: 24,
    shots: [
      {
        shotIndex: 1,
        title: "面料微距",
        durationSeconds: 3,
        shotType: "extreme-close-up",
        description: "镜头贴近服装面料，展示纹理、缝线和细节质感。",
        firstFramePrompt: `Subject: premium fashion garment fabric details inspired by ${base}. Composition: extreme close-up macro shot. Action: fabric lies still with subtle texture highlights. Location: clean studio background. Image Style: soft diffused side lighting emphasizing material texture. Specs: --ar 3:4, photorealistic, 4K.`,
        videoPrompt: "extreme-close-up, fixed tripod shot locked-off camera, subtle fabric movement and shimmering threads, soft studio light moving gently across the textile surface, premium fashion commercial style. Photorealistic, cinematic, 4K. maintain character consistency with reference image provided.",
      },
      {
        shotIndex: 2,
        title: "中景穿搭",
        durationSeconds: 4,
        shotType: "medium-shot",
        description: "模特展示整体版型与穿搭气质，动作克制自然。",
        firstFramePrompt: "Subject: consistent fashion model wearing the referenced garment with accurate silhouette and material details. Composition: medium waist shot. Action: model stands with relaxed posture. Location: refined commercial studio. Image Style: clean directional softbox lighting, premium textile realism. Specs: --ar 3:4, photorealistic, 4K.",
        videoPrompt: "medium-shot, fixed tripod shot locked-off camera, the model slowly turns shoulders and lifts one hand to reveal garment structure, subtle fabric motion, soft commercial studio lighting, premium fashion advertising. Photorealistic, cinematic, 4K. maintain character consistency with reference image provided.",
      },
      {
        shotIndex: 3,
        title: "场景全景",
        durationSeconds: 4,
        shotType: "wide-shot",
        description: "全景呈现人物与环境关系，形成广告收束画面。",
        firstFramePrompt: "Subject: consistent fashion model wearing the referenced outfit. Composition: wide establishing shot. Action: model stands centered with calm confident pose. Location: elegant lifestyle environment with clean architectural lines. Image Style: cinematic natural light, polished commercial color grading. Specs: --ar 3:4, photorealistic, 4K.",
        videoPrompt: "wide-shot, fixed tripod shot locked-off camera, the model walks slowly into frame while fabric moves naturally, ambient light shifts across the background, cinematic premium fashion campaign mood. Photorealistic, cinematic, 4K. maintain character consistency with reference image provided.",
      },
    ],
  };
}

const FALLBACK_SCRIPT_SYSTEM_PROMPT = `你是一位顶尖的 AIGC 商业广告导演与高级提示词工程师。
只输出纯 JSON，不含任何 Markdown 包裹或解释文字：
{"title":"广告片名称","totalDurationSeconds":24,"shots":[{"shotIndex":1,"title":"镜头名称","durationSeconds":3,"shotType":"extreme-close-up","description":"中文画面描述","firstFramePrompt":"完整英文首帧 Prompt，结尾 --ar 3:4, photorealistic, 4K","videoPrompt":"完整英文视频 Prompt，结尾包含 maintain character consistency with reference image provided"}]}`;

function buildFashionMockScript(userText: string) {
  const base = userText.trim() || "服饰广告";
  return {
    title: "服饰质感广告分镜方案",
    totalDurationSeconds: 24,
    shots: [
      {
        shotIndex: 1,
        title: "面料微距",
        durationSeconds: 4,
        shotType: "extreme-close-up",
        description: "镜头贴近服装面料，突出纹理、走线和高级质感。",
        firstFramePrompt: `Subject: premium fashion garment fabric details inspired by ${base}. Composition: extreme close-up macro shot. Action: fabric lies still with subtle texture highlights. Location: clean studio background. Image Style: soft diffused side lighting emphasizing material texture. Specs: --ar 9:16, photorealistic, 4K.`,
        videoPrompt: "extreme-close-up, fixed tripod shot locked-off camera, subtle fabric movement and shimmering threads, soft studio light moving gently across the textile surface, premium fashion commercial style. Photorealistic, cinematic, 4K. maintain character consistency with reference image provided.",
      },
      {
        shotIndex: 2,
        title: "中景穿搭",
        durationSeconds: 6,
        shotType: "medium-shot",
        description: "模特展示整体版型与穿搭气质，动作克制自然。",
        firstFramePrompt: "Subject: consistent fashion model wearing the referenced garment with accurate silhouette and material details. Composition: medium waist shot. Action: model stands with relaxed posture. Location: refined commercial studio. Image Style: clean directional softbox lighting, premium textile realism. Specs: --ar 9:16, photorealistic, 4K.",
        videoPrompt: "medium-shot, fixed tripod shot locked-off camera, the model slowly turns shoulders and lifts one hand to reveal garment structure, subtle fabric motion, soft commercial studio lighting, premium fashion advertising. Photorealistic, cinematic, 4K. maintain character consistency with reference image provided.",
      },
      {
        shotIndex: 3,
        title: "场景全景",
        durationSeconds: 8,
        shotType: "wide-shot",
        description: "全景呈现人物与环境关系，形成高级广告画面。",
        firstFramePrompt: "Subject: consistent fashion model wearing the referenced outfit. Composition: vertical wide establishing shot. Action: model stands centered with calm confident pose. Location: elegant lifestyle environment with clean architectural lines. Image Style: cinematic natural light, polished commercial color grading. Specs: --ar 9:16, photorealistic, 4K.",
        videoPrompt: "vertical wide-shot, fixed tripod shot locked-off camera, the model walks slowly into frame while fabric moves naturally, ambient light shifts across the background, cinematic premium fashion campaign mood. Photorealistic, cinematic, 4K. maintain character consistency with reference image provided.",
      },
      {
        shotIndex: 4,
        title: "品牌收束",
        durationSeconds: 6,
        shotType: "detail-shot",
        description: "手部整理衣领或袖口，以细节动作完成品牌记忆点。",
        firstFramePrompt: "Subject: consistent fashion model wearing the referenced outfit, hand adjusting the collar or cuff with refined gesture. Composition: close detail shot. Action: subtle finishing movement showing tailoring precision. Location: warm premium studio corner with soft shadows. Image Style: cinematic commercial lighting, shallow depth of field, refined fashion texture. Specs: --ar 9:16, photorealistic, 4K.",
        videoPrompt: "detail-shot, fixed tripod shot locked-off camera, hand gently adjusts the collar or cuff, fabric folds settle naturally, warm commercial light catches stitching and textile texture, elegant brand closing moment. Photorealistic, cinematic, 4K. maintain character consistency with reference image provided.",
      },
    ],
  };
}

function readStringArray(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function readReferenceBindings(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item));
}

const normalizeTextForDisplay = (value: string | null | undefined, fallback: string) => {
  if (!value) return fallback;
  if (value.includes("\ufffd")) return fallback;
  if (/^[?\s]+$/.test(value)) return fallback;
  return value;
};

async function appendGenerationLog(data: Record<string, unknown>) {
  const line = `${JSON.stringify({ timestamp: new Date().toISOString(), ...data })}\n`;
  const paths = new Set<string>([path.join(env.MEDIA_ROOT, "logs", "generation.log")]);
  const projectId = typeof data.projectId === "string" ? data.projectId.trim() : "";

  if (projectId) {
    const projectPaths = await ensureProjectMediaDirs(projectId);
    paths.add(path.join(projectPaths.logsDir, "generation.log"));
  }

  await Promise.all(
    Array.from(paths).map(async (logPath) => {
      await fs.mkdir(path.dirname(logPath), { recursive: true });
      await fs.appendFile(logPath, line, "utf-8");
    }),
  );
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

const generationQueueUnavailableMessage = "生成队列暂时不可用，请稍后重试。";

function formatErrorMessage(error: unknown) {
  if (error instanceof Error && error.message) return error.message;
  return String(error);
}

async function markQueuedGenerationAsFailed(
  job: {
    id: string;
    projectId: string;
    modelId: string;
  },
  error: unknown,
) {
  const queueError = formatErrorMessage(error);
  const failedAt = new Date();
  const failedAtIso = failedAt.toISOString();
  const outputNodes = await prisma.node.findMany({
    where: { generationJobId: job.id },
    select: { id: true, metadata: true },
  });

  await prisma.generationJob.update({
    where: { id: job.id },
    data: {
      status: "failed",
      errorMessage: generationQueueUnavailableMessage,
      completedAt: failedAt,
    },
  });

  for (const node of outputNodes) {
    await prisma.node.update({
      where: { id: node.id },
      data: {
        metadata: {
          ...readJsonObject(node.metadata),
          generationStatus: "failed",
          generationError: generationQueueUnavailableMessage,
          lastError: generationQueueUnavailableMessage,
          errorMessage: generationQueueUnavailableMessage,
          failureReason: generationQueueUnavailableMessage,
          failedAt: failedAtIso,
          lastFailedAt: failedAtIso,
        },
      },
    });
  }

  await appendGenerationLog({
    stage: "job_enqueue_failed",
    jobId: job.id,
    projectId: job.projectId,
    modelId: job.modelId,
    errorMessage: generationQueueUnavailableMessage,
    queueError,
  });

  return generationQueueUnavailableMessage;
}

await ensureMediaDirs();

await fastify.register(cors, {
  origin: true,
  methods: ["GET", "HEAD", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
});

await fastify.register(multipart, {
  limits: {
    fileSize: 50 * 1024 * 1024,
  },
});

fastify.get("/health", async () => ({
  ok: true,
  service: "api",
  queue: getGenerationQueueStatus(),
  timestamp: new Date().toISOString(),
}));

fastify.get("/api/settings", async () => {
  const settings = await loadRuntimeSettings();
  const hasCredentials = await credentialsAvailable();
  return {
    settings,
    hasCredentials,
    credentialsPath: env.GOOGLE_APPLICATION_CREDENTIALS,
  };
});

fastify.post("/api/settings/vertex", async (request, reply) => {
  const body = request.body as Partial<RuntimeSettings>;
  const payload: RuntimeSettings = {
    ...body,
    vertexModelOverrides: body.vertexModelOverrides ?? {},
  };
  await saveRuntimeSettings(payload);
  reply.code(200);
  return { ok: true, settings: payload };
});

fastify.post("/api/settings/service-account", async (request, reply) => {
  const part = await request.file();
  if (!part) {
    reply.code(400);
    return { error: "Missing service account JSON file" };
  }

  const bytes = await part.toBuffer();
  const targetPath = env.GOOGLE_APPLICATION_CREDENTIALS;
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, bytes);

  reply.code(201);
  return {
    ok: true,
    sizeBytes: bytes.byteLength,
    credentialsPath: targetPath,
  };
});

fastify.get("/media/*", async (request, reply) => {
  const wildcard = (request.params as { "*": string })["*"];
  const filePath = path.join(env.MEDIA_ROOT, wildcard);
  await fs.access(filePath);
  reply.type(lookupMime(filePath) || "application/octet-stream");
  return reply.send(createReadStream(filePath));
});

fastify.get("/api/bootstrap", async () => {
  const projects = await prisma.project.findMany({
    include: {
      mediaAssets: true,
      canvases: {
        include: {
          nodes: true,
          edges: true,
        },
      },
      jobs: {
        select: {
          id: true,
          createdAt: true,
          updatedAt: true,
        },
      },
    },
  });

  const normalizedProjects = projects
    .map((project) => {
      const activityTimestamps = [project.createdAt.getTime()];

      for (const mediaAsset of project.mediaAssets) {
        activityTimestamps.push(mediaAsset.createdAt.getTime(), mediaAsset.updatedAt.getTime());
      }

      for (const canvas of project.canvases) {
        activityTimestamps.push(canvas.createdAt.getTime(), canvas.updatedAt.getTime());
        for (const node of canvas.nodes) {
          activityTimestamps.push(node.createdAt.getTime(), node.updatedAt.getTime());
        }
        for (const edge of canvas.edges) {
          activityTimestamps.push(edge.createdAt.getTime());
        }
      }

      for (const generationJob of project.jobs) {
        activityTimestamps.push(generationJob.createdAt.getTime(), generationJob.updatedAt.getTime());
      }

      const workspaceUpdatedAt = new Date(Math.max(...activityTimestamps)).toISOString();

      return {
        ...project,
        workspaceUpdatedAt,
        mediaAssets: project.mediaAssets.map((m) => serializeMediaAsset(m)),
      };
    })
    .sort(
      (a, b) =>
        new Date(b.workspaceUpdatedAt).getTime() - new Date(a.workspaceUpdatedAt).getTime(),
    );

  return {
    projects: normalizedProjects,
    modelCatalog,
  };
});

fastify.post("/api/projects", async (request, reply) => {
  const payload = projectCreateSchema.parse(request.body);
  const project = await prisma.project.create({
    data: {
      name: payload.name,
      description: payload.description,
      canvases: {
        create: {
          name: "Main Canvas",
        },
      },
    },
    include: {
      canvases: true,
    },
  });
  reply.code(201);
  return project;
});

fastify.post("/api/canvases", async (request, reply) => {
  const payload = canvasCreateSchema.parse(request.body);
  const canvas = await prisma.canvas.create({
    data: payload,
  });
  reply.code(201);
  return canvas;
});

fastify.post("/api/nodes", async (request, reply) => {
  const payload = nodeCreateSchema.parse(request.body);
  const node = await prisma.node.create({
    data: {
      canvasId: payload.canvasId,
      type: payload.type,
      positionX: payload.positionX,
      positionY: payload.positionY,
      width: payload.width ?? undefined,
      height: payload.height ?? undefined,
      title: payload.data.title,
      prompt: payload.data.prompt,
      negativePrompt: payload.data.negativePrompt,
      modelId: payload.data.modelId ? coerceModelIdForKind(payload.type, payload.data.modelId) : payload.data.modelId,
      mediaAssetId: payload.data.mediaAssetId,
      generationJobId: payload.data.generationJobId,
      metadata: (payload.data.metadata ?? {}) as Prisma.InputJsonValue,
    },
  });
  reply.code(201);
  return node;
});

fastify.post("/api/edges", async (request, reply) => {
  const payload = edgeCreateSchema.parse(request.body);
  const existing = await prisma.edge.findFirst({
    where: {
      canvasId: payload.canvasId,
      sourceId: payload.sourceId,
      targetId: payload.targetId,
      label: payload.label ?? null,
    },
  });
  if (existing) return existing;

  const edge = await prisma.edge.create({
    data: {
      canvasId: payload.canvasId,
      sourceId: payload.sourceId,
      targetId: payload.targetId,
      label: payload.label ?? undefined,
    },
  });
  reply.code(201);
  return edge;
});

fastify.get("/api/projects/:projectId", async (request) => {
  const params = request.params as { projectId: string };
  const project = await prisma.project.findUniqueOrThrow({
    where: {
      id: params.projectId,
    },
    include: {
      canvases: {
        include: {
          nodes: true,
          edges: true,
          snapshots: true,
        },
      },
      mediaAssets: true,
      jobs: {
        include: {
          outputAsset: true,
        },
        orderBy: {
          createdAt: "asc",
        },
      },
      usageEvents: {
        select: {
          estimatedCostUsd: true,
          generationJob: {
            select: {
              status: true,
            },
          },
        },
      },
    },
  });

  const serializedMediaAssets = project.mediaAssets.map((m) => serializeMediaAsset(m));
  const mediaById = new Map(serializedMediaAssets.map((item) => [item.id, item]));
  const jobOutputMap = new Map<string, Array<ReturnType<typeof serializeMediaAsset>>>();
  const jobTextOutputMap = new Map<string, string>();

  for (const canvas of project.canvases) {
    for (const node of canvas.nodes) {
      if (!node.generationJobId) continue;

      if (node.mediaAssetId) {
        const asset = mediaById.get(node.mediaAssetId);
        if (!asset) continue;
        const current = jobOutputMap.get(node.generationJobId) ?? [];
        if (!current.some((item) => item.id === asset.id)) {
          current.push(asset);
          jobOutputMap.set(node.generationJobId, current);
        }
        continue;
      }

      if (node.type === "text" && typeof node.prompt === "string" && node.prompt.trim()) {
        jobTextOutputMap.set(node.generationJobId, node.prompt.trim());
      }
    }
  }

  return {
    ...project,
    totalEstimatedUsd: Number(
      project.usageEvents
        .filter((item) => !item.generationJob || item.generationJob.status !== "failed")
        .reduce((sum, item) => sum + Number(item.estimatedCostUsd), 0)
        .toFixed(4),
    ),
    mediaAssets: serializedMediaAssets,
    jobs: project.jobs.map((job) => {
      const outputAssets = jobOutputMap.get(job.id) ?? [];
      const fallbackOutputAsset = job.outputAssetId ? mediaById.get(job.outputAssetId) : null;
      if (fallbackOutputAsset && !outputAssets.some((item) => item.id === fallbackOutputAsset.id)) {
        outputAssets.push(fallbackOutputAsset);
      }
      return {
        ...job,
        prompt: normalizeTextForDisplay(job.prompt, "Prompt unavailable"),
        estimatedCostUsd: job.estimatedCostUsd?.toString() ?? null,
        outputAsset: fallbackOutputAsset ?? null,
        outputAssets,
        outputText: jobTextOutputMap.get(job.id) ?? null,
      };
    }),
  };
});

fastify.delete("/api/projects/:projectId", async (request, reply) => {
  const params = request.params as { projectId: string };
  try {
    await prisma.project.delete({
      where: { id: params.projectId },
    });
    try {
      await removeProjectMediaDirs(params.projectId);
    } catch (storageError) {
      request.log.error(
        { err: storageError, projectId: params.projectId },
        "failed to move project media directory to recycle bin",
      );
    }
    reply.code(204);
    return;
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === "P2025") {
      reply.code(404);
      return { error: "Project not found" };
    }
    throw error;
  }
});

fastify.patch("/api/projects/:projectId", async (request) => {
  const params = request.params as { projectId: string };
  const payload = projectUpdateSchema.parse(request.body ?? {});
  return prisma.project.update({
    where: { id: params.projectId },
    data: {
      name: payload.name,
      description: payload.description,
    },
  });
});

fastify.patch("/api/nodes/:nodeId", async (request) => {
  const params = request.params as { nodeId: string };
  const payload = nodePatchSchema.parse(request.body ?? {});
  const existingNode = await prisma.node.findUniqueOrThrow({
    where: { id: params.nodeId },
    select: { type: true },
  });
  return prisma.node.update({
    where: { id: params.nodeId },
    data: {
      positionX: payload.positionX,
      positionY: payload.positionY,
      width: payload.width,
      height: payload.height,
      title: payload.title,
      prompt: payload.prompt,
      negativePrompt: payload.negativePrompt,
      modelId: payload.modelId ? coerceModelIdForKind(existingNode.type, payload.modelId) : payload.modelId,
      mediaAssetId: payload.mediaAssetId,
      metadata: (payload.metadata ?? {}) as Prisma.InputJsonValue
        ? (payload.metadata as Prisma.InputJsonValue)
        : undefined,
    },
  });
});

fastify.post("/api/canvases/:canvasId/restore", async (request) => {
  const params = request.params as { canvasId: string };
  const payload = canvasRestoreSchema.parse(request.body ?? {});

  await prisma.$transaction(async (tx) => {
    await tx.canvas.findUniqueOrThrow({
      where: { id: params.canvasId },
      select: { id: true },
    });

    await tx.edge.deleteMany({
      where: { canvasId: params.canvasId },
    });
    await tx.node.deleteMany({
      where: { canvasId: params.canvasId },
    });

    for (const node of payload.nodes) {
      await tx.node.create({
        data: {
          id: node.id,
          canvasId: params.canvasId,
          type: node.type,
          positionX: node.positionX,
          positionY: node.positionY,
          width: node.width ?? undefined,
          height: node.height ?? undefined,
          title: node.data.title,
          prompt: node.data.prompt ?? null,
          negativePrompt: node.data.negativePrompt ?? null,
          modelId: node.data.modelId ? coerceModelIdForKind(node.type, node.data.modelId) : null,
          mediaAssetId: node.data.mediaAssetId ?? null,
          generationJobId: node.data.generationJobId ?? null,
          metadata: (node.data.metadata ?? {}) as Prisma.InputJsonValue,
        },
      });
    }

    for (const edge of payload.edges) {
      await tx.edge.create({
        data: {
          id: edge.id,
          canvasId: params.canvasId,
          sourceId: edge.sourceId,
          targetId: edge.targetId,
          label: edge.label ?? undefined,
        },
      });
    }
  });

  return {
    ok: true,
    canvasId: params.canvasId,
    restoredNodes: payload.nodes.length,
    restoredEdges: payload.edges.length,
  };
});

fastify.delete("/api/nodes/:nodeId", async (request, reply) => {
  const params = request.params as { nodeId: string };
  await prisma.node.delete({
    where: { id: params.nodeId },
  });
  reply.code(204);
  return;
});

fastify.delete("/api/edges/:edgeId", async (request, reply) => {
  const params = request.params as { edgeId: string };
  try {
    await prisma.edge.delete({
      where: { id: params.edgeId },
    });
    reply.code(204);
    return;
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === "P2025") {
      reply.code(404);
      return { error: "Edge not found" };
    }
    throw error;
  }
});

fastify.post("/api/upload", async (request, reply) => {
  const file = await request.file();

  if (!file) {
    reply.code(400);
    return { error: "Missing file" };
  }

  const query = request.query as { projectId?: string } | undefined;
  const queryProjectId = query?.projectId?.trim() ?? "";
  const projectField = file.fields.projectId as
    | { value?: unknown }
    | Array<{ value?: unknown }>
    | undefined;
  const formProjectId = Array.isArray(projectField)
    ? String(projectField[0]?.value ?? "")
    : String(projectField?.value ?? "");
  const projectId = formProjectId.trim() || queryProjectId;
  if (!projectId) {
    reply.code(400);
    return { error: "Missing projectId" };
  }
  const bytes = await file.toBuffer();
  const extension = path.extname(file.filename) || ".bin";
  const uploadedMimeType = typeof file.mimetype === "string" ? file.mimetype.trim() : "";
  const inferredMimeType = lookupMime(file.filename) || "application/octet-stream";
  const resolvedMimeType =
    uploadedMimeType && uploadedMimeType !== "application/octet-stream"
      ? uploadedMimeType
      : inferredMimeType;
  const fileName = `${Date.now()}-${nanoid(6)}${extension}`;
  const projectPaths = await ensureProjectMediaDirs(projectId);
  const absolutePath = path.join(projectPaths.uploadsDir, fileName);
  const relativePath = path.relative(env.MEDIA_ROOT, absolutePath).replaceAll("\\", "/");
  await fs.writeFile(absolutePath, bytes);

  let thumbnailPath: string | null = null;
  let width: number | null = null;
  let height: number | null = null;
  if (String(resolvedMimeType).startsWith("image/")) {
    const metadata = await sharp(bytes).metadata();
    width = metadata.width ?? null;
    height = metadata.height ?? null;
    thumbnailPath = await createThumbnail(absolutePath, `${path.parse(fileName).name}.webp`, { projectId });
  }

  const media = await prisma.mediaAsset.create({
    data: {
      projectId,
      kind: String(resolvedMimeType).startsWith("video/") ? "video" : "image",
      originalName: file.filename,
      mimeType: String(resolvedMimeType),
      sizeBytes: BigInt(bytes.byteLength),
      localPath: relativePath.replaceAll("\\", "/"),
      thumbnailPath: thumbnailPath
        ? path.relative(env.MEDIA_ROOT, thumbnailPath).replaceAll("\\", "/")
        : null,
      width,
      height,
    },
  });

  await appendGenerationLog({
    stage: "upload_completed",
    projectId,
    assetId: media.id,
    originalName: media.originalName,
    assetKind: media.kind,
    mimeType: media.mimeType,
    localPath: media.localPath,
    width: media.width,
    height: media.height,
    sizeBytes: media.sizeBytes.toString(),
  });

  reply.code(201);
  return serializeMediaAsset(media);
});

fastify.post("/api/generate-script", async (request, reply) => {
  const runtimeSettings = await loadRuntimeSettings();
  const googleCloudProject = runtimeSettings.googleCloudProject?.trim() || env.GOOGLE_CLOUD_PROJECT;
  const mockVertex = runtimeSettings.mockVertex ?? env.MOCK_VERTEX;
  const body = generateScriptBodySchema.parse(request.body);

  if (mockVertex) {
    return { ok: true, script: buildFashionMockScript(body.userText) };
  }

  if (!googleCloudProject) {
    reply.code(503);
    return { error: "未配置 GOOGLE_CLOUD_PROJECT，请在设置中填写后重试。" };
  }

  const imageParts = await buildGeminiImageParts(body.imageUrls);
  if (!imageParts.length) {
    reply.code(422);
    return { error: "所有图片 URL 均无法访问或读取，请检查图片是否已正确上传。" };
  }

  const systemPrompt = await readScriptSystemPrompt();
  const model = getModelOption(DEFAULT_TEXT_MODEL_ID);
  const providerModel = runtimeSettings.vertexModelOverrides?.[DEFAULT_TEXT_MODEL_ID] || model?.vertexModel || DEFAULT_TEXT_MODEL_ID;
  const endpoint = `https://aiplatform.googleapis.com/v1/projects/${googleCloudProject}/locations/global/publishers/google/models/${providerModel}:generateContent`;
  const { GoogleAuth } = await import("google-auth-library");
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] });
  const token = resolveAccessToken(await (await auth.getClient()).getAccessToken());

  if (!token) {
    reply.code(503);
    return { error: "无法获取 Google Cloud 访问令牌，请检查 ADC 配置。" };
  }

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      system_instruction: {
        parts: [{ text: systemPrompt }],
      },
      contents: [
        {
          role: "USER",
          parts: [
            ...imageParts,
            {
              text:
                body.userText.trim() ||
                "请根据以上参考图片生成广告剧本方案，只输出 JSON，不含任何其他内容。",
            },
          ],
        },
      ],
      generationConfig: {
        candidateCount: 1,
        responseMimeType: "application/json",
        temperature: 0.4,
      },
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    reply.code(502);
    return { error: `Gemini 请求失败（${response.status}）：${errorText.slice(0, 300)}` };
  }

  const payload = (await response.json()) as Record<string, unknown>;
  const rawText = collectTextOutputs(payload)[0] ?? "";
  if (!rawText) {
    reply.code(422);
    return { error: "Gemini 返回内容为空，请重试。" };
  }

  const cleaned = rawText
    .replace(/^```json\s*/m, "")
    .replace(/^```\s*/m, "")
    .replace(/```\s*$/m, "")
    .trim();

  try {
    return { ok: true, script: JSON.parse(cleaned) };
  } catch {
    reply.code(422);
    return {
      error: "Gemini 返回的内容无法解析为 JSON。",
      raw: rawText.slice(0, 500),
    };
  }
});

fastify.post("/api/optimize-prompt", async (request, reply) => {
  const runtimeSettings = await loadRuntimeSettings();
  const googleCloudProject = runtimeSettings.googleCloudProject?.trim() || env.GOOGLE_CLOUD_PROJECT;
  const mockVertex = runtimeSettings.mockVertex ?? env.MOCK_VERTEX;
  const body = optimizePromptBodySchema.parse(request.body);

  if (mockVertex) {
    return {
      ok: true,
      prompt: `${body.prompt.trim()}, refined commercial prompt, clearer subject description, precise lighting, cinematic composition, photorealistic 4K`,
    };
  }

  if (!googleCloudProject) {
    reply.code(503);
    return { error: "未配置 GOOGLE_CLOUD_PROJECT，请在设置中填写后重试。" };
  }

  const model = getModelOption(DEFAULT_TEXT_MODEL_ID);
  const providerModel = runtimeSettings.vertexModelOverrides?.[DEFAULT_TEXT_MODEL_ID] || model?.vertexModel || DEFAULT_TEXT_MODEL_ID;
  const endpoint = `https://aiplatform.googleapis.com/v1/projects/${googleCloudProject}/locations/global/publishers/google/models/${providerModel}:generateContent`;
  const { GoogleAuth } = await import("google-auth-library");
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] });
  const token = resolveAccessToken(await (await auth.getClient()).getAccessToken());

  if (!token) {
    reply.code(503);
    return { error: "无法获取 Google Cloud 访问令牌，请检查 ADC 配置。" };
  }

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      contents: [
        {
          role: "USER",
          parts: [
            {
              text:
                `Optimize this ${body.kind} generation prompt for Google Vertex AI. ` +
                "Return only the improved prompt text, no markdown, no explanation. Preserve user intent and make visual details concrete.\n\n" +
                body.prompt,
            },
          ],
        },
      ],
      generationConfig: {
        candidateCount: 1,
        temperature: 0.35,
      },
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    reply.code(502);
    return { error: `Gemini 请求失败（${response.status}）：${errorText.slice(0, 300)}` };
  }

  const payload = (await response.json()) as Record<string, unknown>;
  const prompt = collectTextOutputs(payload)[0]?.trim() ?? "";
  if (!prompt) {
    reply.code(422);
    return { error: "Gemini 未返回可用提示词。" };
  }
  return { ok: true, prompt };
});

fastify.post("/api/prompt-suggestions", async (request, reply) => {
  const runtimeSettings = await loadRuntimeSettings();
  const googleCloudProject = runtimeSettings.googleCloudProject?.trim() || env.GOOGLE_CLOUD_PROJECT;
  const mockVertex = runtimeSettings.mockVertex ?? env.MOCK_VERTEX;
  const body = promptSuggestionsBodySchema.parse(request.body);
  const fallbackSuggestions = [
    { label: "主体一致", text: "consistent subject identity and proportions" },
    { label: "商业布光", text: "premium commercial lighting with soft highlights" },
    { label: "镜头语言", text: "cinematic composition with clear foreground and background depth" },
    { label: "材质细节", text: "highly detailed material texture and realistic surface response" },
    { label: "真实质感", text: "photorealistic 4K, natural color grading, no plastic skin" },
  ];

  if (mockVertex) {
    return { ok: true, suggestions: fallbackSuggestions };
  }

  if (!googleCloudProject) {
    reply.code(503);
    return { error: "未配置 GOOGLE_CLOUD_PROJECT，请在设置中填写后重试。" };
  }

  const model = getModelOption(DEFAULT_TEXT_MODEL_ID);
  const providerModel = runtimeSettings.vertexModelOverrides?.[DEFAULT_TEXT_MODEL_ID] || model?.vertexModel || DEFAULT_TEXT_MODEL_ID;
  const endpoint = `https://aiplatform.googleapis.com/v1/projects/${googleCloudProject}/locations/global/publishers/google/models/${providerModel}:generateContent`;
  const { GoogleAuth } = await import("google-auth-library");
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] });
  const token = resolveAccessToken(await (await auth.getClient()).getAccessToken());

  if (!token) {
    reply.code(503);
    return { error: "无法获取 Google Cloud 访问令牌，请检查 ADC 配置。" };
  }

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      contents: [
        {
          role: "USER",
          parts: [
            {
              text:
                `Generate 6 concise prompt keyword suggestions for a Vertex AI ${body.kind} node. ` +
                "Return strict JSON: [{\"label\":\"短中文标签\",\"text\":\"English keyword phrase\"}]. " +
                "No markdown, no explanation.\n\nCurrent prompt:\n" +
                body.prompt,
            },
          ],
        },
      ],
      generationConfig: {
        candidateCount: 1,
        temperature: 0.45,
      },
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    reply.code(502);
    return { error: `Gemini 请求失败（${response.status}）：${errorText.slice(0, 300)}` };
  }

  const payload = (await response.json()) as Record<string, unknown>;
  const rawText = collectTextOutputs(payload)[0]?.trim() ?? "";
  const cleaned = rawText.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  try {
    const parsed = JSON.parse(cleaned) as Array<{ label?: unknown; text?: unknown }>;
    const suggestions = parsed
      .map((item) => ({
        label: typeof item.label === "string" ? item.label.slice(0, 16) : "",
        text: typeof item.text === "string" ? item.text.trim() : "",
      }))
      .filter((item) => item.label && item.text)
      .slice(0, 8);
    return { ok: true, suggestions: suggestions.length ? suggestions : fallbackSuggestions };
  } catch {
    return { ok: true, suggestions: fallbackSuggestions };
  }
});

fastify.post("/api/grid-generate", async (request, reply) => {
  const body = gridGenerateBodySchema.parse(request.body);
  const { projectId, gridNodeId, layout, cells } = body;
  const cols = layout === "4x4" ? 4 : layout === "3x3" ? 3 : 2;
  const cellDescriptions = cells
    .map((cell, index) => {
      const row = Math.floor(index / cols) + 1;
      const col = (index % cols) + 1;
      return `Panel row-${row} col-${col}: ${cell.prompt}`;
    })
    .join(". ");
  const gridPrompt =
    `A perfect ${cols}x${cols} storyboard grid image with exactly ${cols * cols} equal-sized panels. ` +
    "Thin white border lines separate each panel both horizontally and vertically. " +
    `Each panel contains an independent fashion advertisement shot. ${cellDescriptions}. ` +
    `Requirements: exactly ${cols} columns and ${cols} rows, all panels equal size, clean white separator lines, photorealistic, cinematic quality, consistent lighting style across panels.`;

  const generationResult = await requestVertexGeneration({
    projectId,
    canvasId: body.canvasId,
    modelId: "nanobanana2",
    prompt: gridPrompt,
    negativePrompt: "text, watermark, signature, blurry borders, uneven panels",
    aspectRatio: "1:1",
    outputResolution: "1K",
    addWatermark: false,
    personGeneration: "allow_all",
    safetySetting: "block_medium_and_above",
    sampleCount: 1,
    inputNodeIds: [],
    referenceAssetIds: [],
    referenceBindings: [],
    textNodeIds: [],
    includeAudio: false,
    width: null,
    height: null,
    durationSeconds: null,
    videoResolution: null,
    imageAssetId: null,
    lastFrameAssetId: null,
    videoAssetId: null,
    operation: "generate",
    imageMode: "text_to_image",
    videoMode: null,
    thinkingLevel: null,
    metadata: { gridNodeId, layout },
  } satisfies GenerationRequest);

  const projectPaths = await ensureProjectMediaDirs(projectId);
  const predictions = collectImageOutputs(generationResult);
  const gridFileName = `grid_${layout}_${Date.now()}.png`;
  const gridAbsPath = path.join(projectPaths.generatedDir, gridFileName);

  if (predictions.length) {
    await fs.writeFile(gridAbsPath, Buffer.from(predictions[0].bytesBase64Encoded, "base64"));
  } else if (typeof generationResult.localPath === "string") {
    await fs.copyFile(generationResult.localPath, gridAbsPath);
  } else {
    reply.code(422);
    return { error: "Imagen 4 未返回图片。请检查 Prompt 或稍后重试。" };
  }

  const cellAbsPaths = await splitGridImage(gridAbsPath, layout, projectPaths.generatedDir);
  const updatedCells: Array<{
    cellIndex: number;
    shotIndex: number;
    shotTitle: string;
    prompt: string;
    imageAssetId: string | null;
    imageNodeId: string | null;
    videoNodeId: string | null;
    upscaled: boolean;
  }> = [];
  const cellUrls: Record<string, string> = {};

  for (let index = 0; index < cells.length; index += 1) {
    const cell = cells[index];
    const cellPath = cellAbsPaths[index];
    if (!cell || !cellPath) {
      continue;
    }
    const cellBytes = await fs.readFile(cellPath);
    const cellRelPath = path.relative(env.MEDIA_ROOT, cellPath).replaceAll("\\", "/");
    const metadata = await sharp(cellPath).metadata();
    const asset = await prisma.mediaAsset.create({
      data: {
        projectId,
        kind: "image",
        originalName: `grid_${layout}_cell_${cell.cellIndex}.png`,
        mimeType: "image/png",
        sizeBytes: BigInt(cellBytes.byteLength),
        localPath: cellRelPath,
        thumbnailPath: null,
        width: metadata.width ?? null,
        height: metadata.height ?? null,
      },
    });
    cellUrls[String(cell.cellIndex)] = `${env.PUBLIC_MEDIA_BASE_URL}/${cellRelPath}`;
    updatedCells.push({
      cellIndex: cell.cellIndex,
      shotIndex: cell.shotIndex,
      shotTitle: cell.shotTitle,
      prompt: cell.prompt,
      imageAssetId: asset.id,
      imageNodeId: null,
      videoNodeId: null,
      upscaled: false,
    });
  }

  const gridNode = await prisma.node.findUnique({
    where: { id: gridNodeId },
    select: { metadata: true },
  });
  await prisma.node.update({
    where: { id: gridNodeId },
    data: {
      metadata: {
        ...readJsonObject(gridNode?.metadata),
        gridCells: updatedCells,
        cellUrls,
      } as Prisma.InputJsonValue,
    },
  });

  return { ok: true, cells: updatedCells, cellUrls };
});

fastify.post("/api/upscale", async (request, reply) => {
  const body = upscaleBodySchema.parse(request.body);
  const asset = await prisma.mediaAsset.findUniqueOrThrow({
    where: { id: body.imageAssetId },
  });
  const inputAbsPath = path.join(env.MEDIA_ROOT, asset.localPath);
  const factor: 2 | 4 = body.method === "sharp_4x" ? 4 : 2;
  const projectPaths = await ensureProjectMediaDirs(body.projectId);
  const outAbsPath = await upscaleImageSharp(inputAbsPath, projectPaths.generatedDir, factor);
  const outRelPath = path.relative(env.MEDIA_ROOT, outAbsPath).replaceAll("\\", "/");
  const outBytes = await fs.readFile(outAbsPath);
  const metadata = await sharp(outAbsPath).metadata();
  const newAsset = await prisma.mediaAsset.create({
    data: {
      projectId: body.projectId,
      kind: "image",
      originalName: `upscaled_${factor}x_${asset.originalName}`,
      mimeType: "image/png",
      sizeBytes: BigInt(outBytes.byteLength),
      localPath: outRelPath,
      thumbnailPath: null,
      width: metadata.width ?? null,
      height: metadata.height ?? null,
    },
  });

  reply.code(201);
  return {
    id: newAsset.id,
    url: `${env.PUBLIC_MEDIA_BASE_URL}/${outRelPath}`,
    localPath: outRelPath,
    width: newAsset.width,
    height: newAsset.height,
  };
});

fastify.get("/api/projects/:projectId/export", async (request, reply) => {
  const params = request.params as { projectId: string };
  const project = await prisma.project.findUniqueOrThrow({
    where: { id: params.projectId },
    include: { mediaAssets: true },
  });
  const archiverModule = (await import("archiver")) as unknown as {
    ZipArchive: ZipArchiveConstructor;
  };
  const archive = new archiverModule.ZipArchive({ zlib: { level: 9 } });
  reply.header("Content-Type", "application/zip");
  reply.header(
    "Content-Disposition",
    `attachment; filename="${encodeURIComponent(project.name || "aigc-room")}.zip"`,
  );
  reply.send(archive);

  for (const asset of project.mediaAssets) {
    if (!asset.localPath.includes("/generated/") && !asset.localPath.includes("\\generated\\")) {
      continue;
    }
    const absPath = path.join(env.MEDIA_ROOT, asset.localPath);
    try {
      await fs.access(absPath);
      archive.file(absPath, {
        name: `generated/${asset.originalName || path.basename(asset.localPath)}`,
      });
    } catch {
      // Skip missing local files.
    }
  }
  await archive.finalize();
  return reply;
});

fastify.post("/api/generation", async (request, reply) => {
  const payload = generationRequestSchema.parse(request.body);
  const targetNodeId = payload.targetNodeId ?? payload.sourceNodeId ?? null;
  const targetNodeForModel = targetNodeId
    ? await prisma.node.findUnique({
        where: { id: targetNodeId },
        select: { id: true, type: true },
      })
    : null;
  const requestedModel = getModelOption(payload.modelId);
  if (targetNodeForModel?.type === "script" || targetNodeForModel?.type === "grid") {
    reply.code(400);
    return { error: "Script and grid nodes must be generated through their dedicated workflow routes." };
  }
  const expectedKind = targetNodeForModel?.type ?? requestedModel?.kind ?? "image";
  const safeModelId = coerceModelIdForKind(expectedKind, payload.modelId);
  if (!safeModelId) {
    reply.code(400);
    return { error: "当前节点不支持通用生成队列，请使用专用生成入口。" };
  }
  const normalizedPayload = {
    ...payload,
    modelId: safeModelId,
  };
  const model = getModelOption(safeModelId);

  if (!model) {
    reply.code(400);
    return { error: "当前模型不存在或尚未接入，请重新选择模型。" };
  }

  if (targetNodeForModel && model.kind !== targetNodeForModel.type) {
    reply.code(400);
    return { error: "当前节点类型与模型类型不一致，请重新选择对应节点的生成模型。" };
  }

  const hasImageInputs =
    Boolean(payload.imageAssetId) ||
    Boolean(payload.lastFrameAssetId) ||
    (payload.referenceAssetIds?.length ?? 0) > 0;
  const hasVideoInputs = Boolean(payload.videoAssetId);
  const imageMode = payload.imageMode ?? null;
  const videoMode = payload.videoMode ?? null;

  if (payload.thinkingLevel && !model.supportsThinking) {
    reply.code(400);
    return { error: "当前模型不支持思考等级设置，请切换到支持 Thinking 的模型。" };
  }

  if (model.kind === "image") {
    if (imageMode && !model.supportedImageModes.includes(imageMode)) {
      reply.code(400);
      return { error: "当前图片模型不支持所选生成模式，请切换到支持该模式的图片模型。" };
    }

    if (hasImageInputs && !model.supportsImageInput && !model.supportsReferenceImages) {
      reply.code(400);
      return { error: "当前图片模型不支持图片输入或参考图，请切换到支持编辑/参考图的图片模型。" };
    }

    if (imageMode === "virtual_try_on" && (payload.referenceAssetIds?.length ?? 0) + (payload.imageAssetId ? 1 : 0) < 2) {
      reply.code(400);
      return { error: "试穿模式至少需要 2 张图片：1 张人物图和 1 张服装图。" };
    }
  }

  if (model.kind === "video") {
    if (videoMode && !model.supportedVideoModes.includes(videoMode)) {
      reply.code(400);
      return { error: "当前视频模型不支持所选模式，请切换到支持该模式的 Veo 模型。" };
    }

    if (hasImageInputs && !model.supportsImageInput && !model.supportsReferenceImages) {
      reply.code(400);
      return {
        error: "当前视频模型不支持图片参考输入。请改用支持图生视频的 Veo 模型。",
      };
    }

    if (payload.lastFrameAssetId && !model.supportsFirstLastFrames) {
      reply.code(400);
      return {
        error: "当前视频模型不支持首尾帧生成，请改用支持首尾帧的 Veo 模型。",
      };
    }

    if (hasVideoInputs && !model.supportsVideoInput) {
      reply.code(400);
      return {
        error: "当前视频模型不支持视频输入或延长，请改用支持视频延长的 Veo 模型。",
      };
    }

    if (payload.operation === "extend" && hasVideoInputs && !model.supportsVideoExtension) {
      reply.code(400);
      return {
        error: "当前视频模型不支持视频延长，请改用支持视频延长的 Veo 模型。",
      };
    }

    if ((videoMode === "reference_style" || videoMode === "reference_subject") && !model.supportsReferenceImages) {
      reply.code(400);
      return { error: "当前视频模型不支持参考图模式，请切换到支持主体/风格参考的 Veo 模型。" };
    }

    if ((videoMode === "video_inpaint_insert" || videoMode === "video_inpaint_remove") && !hasVideoInputs) {
      reply.code(400);
      return { error: "视频插入 / 移除模式需要连接 1 段待编辑视频。" };
    }
  }

  const runtimeSettings = await loadRuntimeSettings();
  const vertexModelOverride = runtimeSettings.vertexModelOverrides?.[safeModelId];
  const providerModel = vertexModelOverride || model.vertexModel;
  const cost = estimateGenerationCost(normalizedPayload);
  const generationMetadata = {
    ...normalizedPayload.metadata,
    inputNodeIds: normalizedPayload.inputNodeIds,
    targetNodeId,
    outputResolution: normalizedPayload.outputResolution,
    videoResolution: normalizedPayload.videoResolution,
    addWatermark: normalizedPayload.addWatermark,
    personGeneration: normalizedPayload.personGeneration,
    safetySetting: normalizedPayload.safetySetting,
    referenceAssetIds: normalizedPayload.referenceAssetIds,
    referenceBindings: normalizedPayload.referenceBindings,
    textNodeIds: normalizedPayload.textNodeIds,
    lastFrameAssetId: normalizedPayload.lastFrameAssetId,
    videoAssetId: normalizedPayload.videoAssetId,
    operation: normalizedPayload.operation,
    imageMode: normalizedPayload.imageMode,
    videoMode: normalizedPayload.videoMode,
    thinkingLevel: normalizedPayload.thinkingLevel,
    cameraControl: normalizedPayload.cameraControl,
  } satisfies Record<string, unknown>;
  const job = await prisma.generationJob.create({
    data: {
      projectId: normalizedPayload.projectId,
      canvasId: normalizedPayload.canvasId,
      kind: model.kind,
      status: "queued",
      modelId: safeModelId,
      providerModel,
      prompt: normalizedPayload.prompt,
      negativePrompt: normalizedPayload.negativePrompt,
      aspectRatio: normalizedPayload.aspectRatio,
      width: normalizedPayload.width ?? undefined,
      height: normalizedPayload.height ?? undefined,
      durationSeconds: normalizedPayload.durationSeconds ?? undefined,
      sampleCount: normalizedPayload.sampleCount,
      includeAudio: normalizedPayload.includeAudio,
      sourceNodeId: targetNodeId,
      imageAssetId: normalizedPayload.imageAssetId,
      estimatedCostUsd: cost.amount,
      metadata: generationMetadata as Prisma.InputJsonValue,
    },
  });

  await prisma.usageEvent.create({
    data: {
      projectId: normalizedPayload.projectId,
      generationJobId: job.id,
      modelId: safeModelId,
      category: "estimate",
      units: normalizedPayload.durationSeconds ?? normalizedPayload.sampleCount,
      unitLabel: cost.unitLabel,
      estimatedCostUsd: cost.amount,
      notes: cost.notes,
    },
  });

  if (targetNodeId) {
    const targetNode = await prisma.node.findUniqueOrThrow({
      where: { id: targetNodeId },
      select: {
        id: true,
        title: true,
        type: true,
        metadata: true,
      },
    });

    const nextMetadata = {
      ...clearGenerationFailureMetadata(((targetNode.metadata as Record<string, unknown> | null) ?? {})),
      ...normalizedPayload.metadata,
      inputNodeIds: normalizedPayload.inputNodeIds,
      generationStatus: "running",
      lastModelId: safeModelId,
      lastGeneratedAt: new Date().toISOString(),
      role:
        targetNode.type === "text"
          ? "generated-text"
          : model.kind === "image"
            ? "generated-image"
            : "generated-video",
    };

    await prisma.node.update({
      where: { id: targetNodeId },
      data: {
        title: targetNode.title || `${model.label} Node`,
        prompt: normalizedPayload.prompt,
        negativePrompt: normalizedPayload.negativePrompt,
        modelId: safeModelId,
        generationJobId: job.id,
        metadata: nextMetadata as Prisma.InputJsonValue,
      },
    });
  }

  try {
    await enqueueGenerationJob(job.id, normalizedPayload);
  } catch (error) {
    const failureMessage = await markQueuedGenerationAsFailed(job, error);
    reply.code(503);
    return { error: failureMessage };
  }

  await appendGenerationLog({
    stage: "job_queued",
    jobId: job.id,
    projectId: normalizedPayload.projectId,
    modelId: safeModelId,
    sampleCount: normalizedPayload.sampleCount,
    estimatedUsd: cost.amount,
    mode: runtimeSettings.mockVertex ? "mock" : "vertex",
  });

  reply.code(201);
  return job;
});

fastify.get("/api/generation/:jobId", async (request) => {
  const params = request.params as { jobId: string };
  const job = await prisma.generationJob.findUniqueOrThrow({
    where: { id: params.jobId },
    include: {
      outputAsset: true,
      imageAsset: true,
    },
  });

  return {
    ...job,
    outputAsset: job.outputAsset ? serializeMediaAsset(job.outputAsset) : null,
    imageAsset: job.imageAsset ? serializeMediaAsset(job.imageAsset) : null,
  };
});

fastify.post("/api/generation/:jobId/retry", async (request, reply) => {
  const params = request.params as { jobId: string };
  const job = await prisma.generationJob.update({
    where: { id: params.jobId },
    data: {
      status: "queued",
      errorMessage: null,
      completedAt: null,
    },
  });
  const outputNodes = await prisma.node.findMany({
    where: { generationJobId: job.id },
    select: { id: true, metadata: true },
  });
  for (const node of outputNodes) {
    await prisma.node.update({
      where: { id: node.id },
      data: {
        metadata: {
          ...clearGenerationFailureMetadata(((node.metadata as Record<string, unknown> | null) ?? {})),
          generationStatus: "running",
        },
      },
    });
  }
  const jobMetadata = readJsonObject(job.metadata);
  try {
    await enqueueGenerationJob(
      job.id,
      generationRequestSchema.parse({
        projectId: job.projectId,
        canvasId: job.canvasId,
        sourceNodeId: job.sourceNodeId,
        targetNodeId: typeof jobMetadata.targetNodeId === "string" ? jobMetadata.targetNodeId : job.sourceNodeId,
        inputNodeIds: readStringArray(jobMetadata.inputNodeIds),
        modelId: job.modelId,
        prompt: job.prompt,
        negativePrompt: job.negativePrompt,
        aspectRatio: job.aspectRatio ?? "16:9",
        width: job.width,
        height: job.height,
        durationSeconds: job.durationSeconds,
        videoResolution:
          jobMetadata.videoResolution === "720p" ||
          jobMetadata.videoResolution === "1080p" ||
          jobMetadata.videoResolution === "4K"
            ? jobMetadata.videoResolution
            : null,
        sampleCount: job.sampleCount,
        includeAudio: job.includeAudio,
        imageAssetId: job.imageAssetId,
        referenceAssetIds: readStringArray(jobMetadata.referenceAssetIds),
        referenceBindings: readReferenceBindings(jobMetadata.referenceBindings),
        textNodeIds: readStringArray(jobMetadata.textNodeIds),
        lastFrameAssetId: typeof jobMetadata.lastFrameAssetId === "string" ? jobMetadata.lastFrameAssetId : null,
        videoAssetId: typeof jobMetadata.videoAssetId === "string" ? jobMetadata.videoAssetId : null,
        operation:
          jobMetadata.operation === "generate" ||
          jobMetadata.operation === "edit" ||
          jobMetadata.operation === "summarize" ||
          jobMetadata.operation === "interpolate" ||
          jobMetadata.operation === "extend"
            ? jobMetadata.operation
            : null,
        cameraControl:
          jobMetadata.cameraControl === "fixed" ||
          jobMetadata.cameraControl === "pan_left" ||
          jobMetadata.cameraControl === "pan_right" ||
          jobMetadata.cameraControl === "tilt_up" ||
          jobMetadata.cameraControl === "tilt_down" ||
          jobMetadata.cameraControl === "truck_left" ||
          jobMetadata.cameraControl === "truck_right" ||
          jobMetadata.cameraControl === "pedestal_up" ||
          jobMetadata.cameraControl === "pedestal_down" ||
          jobMetadata.cameraControl === "push_in" ||
          jobMetadata.cameraControl === "pull_out"
            ? jobMetadata.cameraControl
            : null,
        outputResolution: jobMetadata.outputResolution === "2K" ? "2K" : "1K",
        addWatermark: typeof jobMetadata.addWatermark === "boolean" ? jobMetadata.addWatermark : true,
        personGeneration:
          jobMetadata.personGeneration === "dont_allow" ||
          jobMetadata.personGeneration === "allow_adult" ||
          jobMetadata.personGeneration === "allow_all"
            ? jobMetadata.personGeneration
            : "allow_all",
        safetySetting:
          jobMetadata.safetySetting === "block_low_and_above" ||
          jobMetadata.safetySetting === "block_medium_and_above" ||
          jobMetadata.safetySetting === "block_only_high" ||
          jobMetadata.safetySetting === "block_none"
            ? jobMetadata.safetySetting
            : "block_medium_and_above",
        metadata: jobMetadata,
      }),
    );
  } catch (error) {
    const failureMessage = await markQueuedGenerationAsFailed(job, error);
    reply.code(503);
    return { error: failureMessage };
  }
  reply.code(202);
  return job;
});

fastify.post("/api/generation/:jobId/derive", async (request, reply) => {
  const params = request.params as { jobId: string };
  const source = await prisma.generationJob.findUniqueOrThrow({ where: { id: params.jobId } });
  const sourceMetadata = readJsonObject(source.metadata);
  const payload = generationRequestSchema.parse({
    projectId: source.projectId,
    canvasId: source.canvasId,
    sourceNodeId: source.sourceNodeId,
    targetNodeId: typeof sourceMetadata.targetNodeId === "string" ? sourceMetadata.targetNodeId : source.sourceNodeId,
    inputNodeIds: readStringArray(sourceMetadata.inputNodeIds),
    modelId: source.modelId,
    prompt: source.prompt,
    negativePrompt: source.negativePrompt,
    aspectRatio: source.aspectRatio ?? "16:9",
    width: source.width,
    height: source.height,
    durationSeconds: source.durationSeconds,
    videoResolution:
      sourceMetadata.videoResolution === "720p" ||
      sourceMetadata.videoResolution === "1080p" ||
      sourceMetadata.videoResolution === "4K"
        ? sourceMetadata.videoResolution
        : null,
    sampleCount: source.sampleCount,
    includeAudio: source.includeAudio,
    imageAssetId: source.imageAssetId,
    referenceAssetIds: readStringArray(sourceMetadata.referenceAssetIds),
    referenceBindings: readReferenceBindings(sourceMetadata.referenceBindings),
    textNodeIds: readStringArray(sourceMetadata.textNodeIds),
    lastFrameAssetId: typeof sourceMetadata.lastFrameAssetId === "string" ? sourceMetadata.lastFrameAssetId : null,
    videoAssetId: typeof sourceMetadata.videoAssetId === "string" ? sourceMetadata.videoAssetId : null,
    operation: typeof sourceMetadata.operation === "string" ? sourceMetadata.operation : null,
    cameraControl: typeof sourceMetadata.cameraControl === "string" ? sourceMetadata.cameraControl : null,
    // Pull Imagen parameters from metadata (saved at creation time).
    outputResolution: sourceMetadata.outputResolution === "2K" ? "2K" : "1K",
    addWatermark: typeof sourceMetadata.addWatermark === "boolean" ? sourceMetadata.addWatermark : true,
    personGeneration:
      sourceMetadata.personGeneration === "dont_allow" ||
      sourceMetadata.personGeneration === "allow_adult" ||
      sourceMetadata.personGeneration === "allow_all"
        ? sourceMetadata.personGeneration
        : "allow_all",
    safetySetting:
      sourceMetadata.safetySetting === "block_low_and_above" ||
      sourceMetadata.safetySetting === "block_medium_and_above" ||
      sourceMetadata.safetySetting === "block_only_high" ||
      sourceMetadata.safetySetting === "block_none"
        ? sourceMetadata.safetySetting
        : "block_medium_and_above",
    metadata: sourceMetadata,
  });

  const derived = await requestVertexGeneration(payload);
  reply.code(202);
  return { source, derived };
});

fastify.get("/api/usage/today", async () => {
  const start = new Date();
  start.setHours(0, 0, 0, 0);

  const events = await prisma.usageEvent.findMany({
    where: {
      createdAt: {
        gte: start,
      },
    },
    include: {
      generationJob: {
        select: {
          status: true,
        },
      },
    },
    orderBy: {
      createdAt: "desc",
    },
  });

  const totalEstimatedUsd = events
    .filter((item) => !item.generationJob || item.generationJob.status !== "failed")
    .reduce((sum, item) => sum + Number(item.estimatedCostUsd), 0);

  return {
    totalEstimatedUsd: Number(totalEstimatedUsd.toFixed(4)),
    events,
  };
});

fastify.get("/api/billing/summary", async () => {
  const today = await fastify.inject({ method: "GET", url: "/api/usage/today" });
  const usagePayload = today.json() as { totalEstimatedUsd: number; events: unknown[] };

  let budget = null;

  if (env.BILLING_ACCOUNT_ID && env.BILLING_BUDGET_ID) {
    budget = {
      billingAccountId: env.BILLING_ACCOUNT_ID,
      budgetId: env.BILLING_BUDGET_ID,
      status: "configured",
      note: "Budget identifiers are configured. Add Cloud Billing Budget API credentials to retrieve live budget details.",
    };
  }

  return {
    estimatedTodayUsd: usagePayload.totalEstimatedUsd,
    creditsRemainingDirect: null,
    note: "Google credits usually are not exposed as a direct remaining-credit API value. This view combines budget data and app-side estimates.",
    budget,
  };
});

fastify.get("/api/logs/generation", async (request) => {
  const query = request.query as { limit?: string | number; projectId?: string } | undefined;
  const limitRaw = Number(query?.limit ?? 80);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 300) : 80;
  const projectId = query?.projectId?.trim() || "";
  const logPath = projectId
    ? path.join((await ensureProjectMediaDirs(projectId)).logsDir, "generation.log")
    : path.join(env.MEDIA_ROOT, "logs", "generation.log");

  try {
    const raw = await fs.readFile(logPath, "utf-8");
    const lines = raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line) as Record<string, unknown>;
        } catch {
          return { raw: line };
        }
      })
      .filter((line) => {
        if (!projectId) return true;
        return line.projectId === projectId;
      })
      .slice(-limit);
    return { lines };
  } catch {
    return { lines: [] as Array<Record<string, unknown>> };
  }
});

fastify.post("/api/prompt-lab/validate", async (request) => {
  const body = request.body as { prompt?: string };
  const prompt = String(body.prompt ?? "").trim();
  const lengthScore = Math.min(prompt.length / 160, 1);
  const hasScene = /(shot|scene|light|style|camera|composition|subject)/i.test(prompt);
  const hasAction = /(walking|running|glowing|holding|turning|watching|flying)/i.test(prompt);
  const hasStyle = /(cinematic|anime|photo|render|film|illustration|dslr)/i.test(prompt);
  const score = Math.round((lengthScore * 40 + Number(hasScene) * 20 + Number(hasAction) * 20 + Number(hasStyle) * 20) * 100) / 100;

  return {
    score,
    suggestion:
      score >= 80
        ? "Prompt quality looks strong for a first pass."
        : "Add subject, action, style, lens or framing details to make the prompt more controllable.",
    canAutoUseGeminiWebsite: false,
    note: "The app can validate prompts locally and send them to Vertex models. Directly controlling the authenticated Gemini website is not wired by default.",
  };
});

const port = env.PORT;
await fastify.listen({ port, host: "0.0.0.0" });
