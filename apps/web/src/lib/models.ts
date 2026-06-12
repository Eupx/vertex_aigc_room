import type { VideoResolution } from "./types";
import type { NodeKind } from "./types";
import {
  coerceModelIdForKind,
  getAllowedModelId,
  getModelOption,
  modelCatalog,
  modelCatalogById,
  normalizeModelId,
  type ImageMode,
  type ModelOption,
  type PersonGeneration,
  type SafetySetting,
  type ThinkingLevel,
  type VideoMode,
} from "@aigc-room/shared";

export {
  coerceModelIdForKind,
  getAllowedModelId,
  getModelOption,
  modelCatalog,
  modelCatalogById,
  normalizeModelId,
};
export type {
  ImageMode,
  ModelOption,
  PersonGeneration,
  SafetySetting,
  ThinkingLevel,
  VideoMode,
};

export const IMAGE_BASE_PIXELS: Record<"1K" | "2K", number> = {
  "1K": 1024,
  "2K": 2048,
};

export const VIDEO_BASE_PIXELS = {
  landscape: [1280, 720],
  portrait: [720, 1280],
} as const;

export type ModelUiCapability = {
  kind: "text" | "image" | "video";
  aspectRatios: string[];
  sampleCounts: number[];
  imageResolutions?: Array<"1K" | "2K">;
  videoResolutions?: VideoResolution[];
  durations?: number[];
  supportsReference: boolean;
  supportsAudio: boolean;
  imageModes: ImageMode[];
  videoModes: VideoMode[];
  supportsThinking: boolean;
  defaultThinkingLevel: ThinkingLevel | null;
  maxImageInputs: number;
  maxReferenceImages: number;
};

export const MODEL_UI_CAPS: Record<string, ModelUiCapability> =
  Object.fromEntries(
    modelCatalog.map((model) => [
      model.id,
      {
        kind: model.kind,
        aspectRatios: model.supportedAspectRatios.length
          ? model.supportedAspectRatios
          : model.kind === "video"
            ? ["16:9", "9:16"]
            : model.kind === "image"
              ? ["1:1", "16:9", "9:16", "4:3", "3:4"]
              : ["1:1"],
        sampleCounts: model.supportedSampleCounts.length
          ? model.supportedSampleCounts
          : model.kind === "text"
            ? [1]
            : [1, 2, 3, 4],
        imageResolutions: model.supportedImageResolutions.length
          ? model.supportedImageResolutions
          : model.kind === "image"
            ? ["1K"]
            : undefined,
        videoResolutions: model.supportedVideoResolutions.length
          ? (model.supportedVideoResolutions as VideoResolution[])
          : model.kind === "video"
            ? ["720p"]
            : undefined,
        durations: model.supportedDurations.length
          ? model.supportedDurations
          : undefined,
        supportsReference:
          model.supportsImageInput || model.supportsReferenceImages,
        supportsAudio: model.supportsAudio,
        imageModes: model.supportedImageModes,
        videoModes: model.supportedVideoModes,
        supportsThinking: model.supportsThinking,
        defaultThinkingLevel: model.defaultThinkingLevel,
        maxImageInputs: model.maxImageInputs,
        maxReferenceImages: model.maxReferenceImages,
      } satisfies ModelUiCapability,
    ]),
  ) as Record<string, ModelUiCapability>;

export function getModelUiCaps(modelId: string | null | undefined) {
  const normalizedId = normalizeModelId(modelId ?? "");
  const model = getModelOption(normalizedId);
  if (!model) {
    return {
      kind: "image",
      aspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
      sampleCounts: [1, 2, 3, 4],
      imageResolutions: ["1K"],
      supportsReference: false,
      supportsAudio: false,
      imageModes: ["text_to_image"],
      videoModes: [],
      supportsThinking: false,
      defaultThinkingLevel: null,
      maxImageInputs: 0,
      maxReferenceImages: 0,
    } satisfies ModelUiCapability;
  }
  return MODEL_UI_CAPS[model.id];
}

export function getDefaultModelId(kind: NodeKind) {
  if (kind === "script" || kind === "grid") return null;
  return getAllowedModelId(kind);
}

export const IMAGE_TO_VIDEO_WORKSPACE_PRESET = {
  modelId: "veo31-lite",
  aspectRatio: "9:16",
  videoResolution: "720p" as VideoResolution,
  includeAudio: false,
  personGeneration: "allow_all" as PersonGeneration,
  safetySetting: "block_none" as SafetySetting,
} as const;

const MODEL_UI_SORT_META: Record<
  string,
  { strength: number; launchRank: number }
> = {
  "gemini-3.5-flash": { strength: 95, launchRank: 202605 },
  nanobananapro: { strength: 100, launchRank: 202601 },
  "imagen4-ultra": { strength: 97, launchRank: 202505 },
  imagen4: { strength: 94, launchRank: 202505 },
  "imagen4-fast": { strength: 90, launchRank: 202505 },
  "imagen3-capability": { strength: 88, launchRank: 202412 },
  nanobanana2: { strength: 86, launchRank: 202504 },
  "virtual-try-on": { strength: 84, launchRank: 202412 },
  "imagen3-001": { strength: 82, launchRank: 202412 },
  imagen3: { strength: 80, launchRank: 202410 },
  "imagen3-fast": { strength: 76, launchRank: 202410 },
  veo31: { strength: 100, launchRank: 202506 },
  "veo31-fast": { strength: 96, launchRank: 202506 },
  "veo31-lite": { strength: 92, launchRank: 202506 },
  "veo31-preview": { strength: 90, launchRank: 202504 },
  "veo31-fast-preview": { strength: 88, launchRank: 202504 },
  veo30: { strength: 84, launchRank: 202502 },
  "veo30-fast": { strength: 80, launchRank: 202502 },
  "veo20-preview": { strength: 74, launchRank: 202412 },
  veo20: { strength: 72, launchRank: 202412 },
  "veo20-exp": { strength: 68, launchRank: 202410 },
  "gemini-3-flash-preview": { strength: 70, launchRank: 202601 },
};

function getModelSortMeta(modelId: string) {
  return MODEL_UI_SORT_META[modelId] ?? { strength: 0, launchRank: 0 };
}

export function compareModelsForUi(left: ModelOption, right: ModelOption) {
  const leftMeta = getModelSortMeta(left.id);
  const rightMeta = getModelSortMeta(right.id);

  if (leftMeta.strength !== rightMeta.strength) {
    return rightMeta.strength - leftMeta.strength;
  }
  if (leftMeta.launchRank !== rightMeta.launchRank) {
    return rightMeta.launchRank - leftMeta.launchRank;
  }
  return left.label.localeCompare(right.label);
}

export function estimateUsd(params: {
  model: ModelOption;
  sampleCount: number;
  outputResolution: "1K" | "2K";
  videoResolution: VideoResolution;
  durationSeconds: number;
  includeAudio: boolean;
  prompt?: string;
}): number {
  if (params.model.kind === "text") {
    const textPriceMap: Record<
      string,
      {
        inputPerMillionTokens: number;
        outputPerMillionTokens: number;
        baselineOutputTokens: number;
      }
    > = {
      "gemini-3.5-flash": {
        inputPerMillionTokens: 0.5,
        outputPerMillionTokens: 3,
        baselineOutputTokens: 512,
      },
      "gemini-3-flash-preview": {
        inputPerMillionTokens: 0.5,
        outputPerMillionTokens: 3,
        baselineOutputTokens: 512,
      },
    };
    const pricing =
      textPriceMap[params.model.id] ?? textPriceMap["gemini-3-flash-preview"];
    const approxInputTokens = Math.max(
      1,
      Math.ceil((params.prompt?.trim().length ?? 0) / 4),
    );
    const approxOutputTokens = pricing.baselineOutputTokens;
    return Number(
      (
        ((approxInputTokens * pricing.inputPerMillionTokens +
          approxOutputTokens * pricing.outputPerMillionTokens) /
          1_000_000) *
        params.sampleCount
      ).toFixed(4),
    );
  }

  if (params.model.kind === "image") {
    const imagePriceMap: Record<string, Record<"1K" | "2K", number>> = {
      "imagen4-fast": { "1K": 0.02, "2K": 0.04 },
      imagen4: { "1K": 0.04, "2K": 0.08 },
      "imagen4-ultra": { "1K": 0.06, "2K": 0.12 },
      imagen3: { "1K": 0.03, "2K": 0.06 },
      "imagen3-001": { "1K": 0.03, "2K": 0.06 },
      "imagen3-fast": { "1K": 0.02, "2K": 0.04 },
      "imagen3-capability": { "1K": 0.04, "2K": 0.08 },
      "virtual-try-on": { "1K": 0.05, "2K": 0.1 },
      nanobanana2: { "1K": 0.04, "2K": 0.04 },
      nanobananapro: { "1K": 0.08, "2K": 0.08 },
    };
    const unit =
      imagePriceMap[params.model.id]?.[params.outputResolution] ??
      imagePriceMap["imagen4-fast"][params.outputResolution];
    return Number((unit * params.sampleCount).toFixed(4));
  }

  const videoPriceMap: Record<
    string,
    Partial<
      Record<VideoResolution, { withAudio: number; withoutAudio: number }>
    >
  > = {
    "veo31-lite": {
      "720p": { withAudio: 0.05, withoutAudio: 0.03 },
      "1080p": { withAudio: 0.08, withoutAudio: 0.05 },
    },
    "veo31-fast": {
      "720p": { withAudio: 0.1, withoutAudio: 0.08 },
      "1080p": { withAudio: 0.12, withoutAudio: 0.1 },
      "4K": { withAudio: 0.3, withoutAudio: 0.25 },
    },
    veo31: {
      "720p": { withAudio: 0.4, withoutAudio: 0.2 },
      "1080p": { withAudio: 0.4, withoutAudio: 0.2 },
      "4K": { withAudio: 0.6, withoutAudio: 0.4 },
    },
    "veo31-preview": {
      "720p": { withAudio: 0.4, withoutAudio: 0.2 },
      "1080p": { withAudio: 0.4, withoutAudio: 0.2 },
      "4K": { withAudio: 0.6, withoutAudio: 0.4 },
    },
    "veo31-fast-preview": {
      "720p": { withAudio: 0.1, withoutAudio: 0.08 },
      "1080p": { withAudio: 0.12, withoutAudio: 0.1 },
      "4K": { withAudio: 0.3, withoutAudio: 0.25 },
    },
    "veo30-fast": {
      "720p": { withAudio: 0.1, withoutAudio: 0.08 },
      "1080p": { withAudio: 0.12, withoutAudio: 0.1 },
    },
    veo30: {
      "720p": { withAudio: 0.4, withoutAudio: 0.2 },
      "1080p": { withAudio: 0.4, withoutAudio: 0.2 },
    },
    veo20: {
      "720p": { withAudio: 0.5, withoutAudio: 0.5 },
    },
    "veo20-exp": {
      "720p": { withAudio: 0.5, withoutAudio: 0.5 },
    },
    "veo20-preview": {
      "720p": { withAudio: 0.5, withoutAudio: 0.5 },
    },
  };
  const rateTable =
    videoPriceMap[params.model.id] ?? videoPriceMap["veo31-lite"];
  const rate = rateTable[params.videoResolution] ??
    rateTable["720p"] ?? {
      withAudio: 0.4,
      withoutAudio: 0.2,
    };
  const perSecond = params.includeAudio ? rate.withAudio : rate.withoutAudio;
  return Number(
    (perSecond * params.durationSeconds * params.sampleCount).toFixed(4),
  );
}

export function getModelUnitPriceLabel(model: ModelOption) {
  if (model.kind === "text") {
    if (model.id === "gemini-3.5-flash" || model.id === "gemini-3-flash-preview") {
      return "输入 $0.50/M · 输出 $3.00/M";
    }
    return null;
  }

  if (model.kind === "image") {
    const caps = getModelUiCaps(model.id);
    const resolutions: Array<"1K" | "2K"> = caps.imageResolutions?.length
      ? caps.imageResolutions
      : ["1K"];
    const ranked = resolutions
      .map((resolution) => ({
        resolution,
        unit: estimateUsd({
          model,
          sampleCount: 1,
          outputResolution: resolution,
          videoResolution: "720p",
          durationSeconds: 1,
          includeAudio: false,
        }),
      }))
      .sort((left, right) => left.unit - right.unit);
    const best = ranked[0];
    return best ? `${best.unit.toFixed(2)}$/张 · ${best.resolution}` : null;
  }

  if (model.kind === "video") {
    const caps = getModelUiCaps(model.id);
    const resolutions: VideoResolution[] = caps.videoResolutions?.length
      ? caps.videoResolutions
      : ["720p"];
    const ranked = resolutions
      .map((resolution) => ({
        resolution,
        unit: estimateUsd({
          model,
          sampleCount: 1,
          outputResolution: "1K",
          videoResolution: resolution,
          durationSeconds: 1,
          includeAudio: false,
        }),
      }))
      .sort((left, right) => left.unit - right.unit);
    const best = ranked[0];
    return best ? `${best.unit.toFixed(2)}$/s · ${best.resolution}` : null;
  }

  return null;
}

export function normalizePrompt(value: string | null | undefined) {
  if (!value) return "Prompt unavailable";
  if (value.includes("\ufffd")) return "Prompt unavailable";
  if (/^[?\s]+$/.test(value)) return "Prompt unavailable";
  return value;
}

export function getNodeMetadata(node: {
  metadata: Record<string, unknown> | null;
}) {
  return (node.metadata ?? {}) as Record<string, unknown>;
}

export function isLockedNode(metadata: Record<string, unknown>) {
  return Boolean(metadata.locked);
}

export function isHiddenNode(metadata: Record<string, unknown>) {
  return Boolean(metadata.hidden);
}

export function getNodeZIndex(metadata: Record<string, unknown>) {
  const value = metadata.zIndex;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return 1;
}

export function getAssetPreviewUrl(
  asset: { thumbnailUrl?: string | null; url?: string } | null,
) {
  if (!asset) return null;
  return asset.thumbnailUrl ?? asset.url ?? null;
}

export function getStringArrayMetadata(
  metadata: Record<string, unknown>,
  key: string,
) {
  const value = metadata[key];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

export function getStringRecordMetadata(
  metadata: Record<string, unknown>,
  key: string,
) {
  const value = metadata[key];
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

export function getAliasForReference(index: number) {
  return `image${index + 1}`;
}

export function parseRatio(
  value: unknown,
  fallback: [number, number],
): [number, number] {
  if (typeof value !== "string") return fallback;
  const [leftRaw, rightRaw] = value.split(":");
  const left = Number(leftRaw);
  const right = Number(rightRaw);
  if (
    !Number.isFinite(left) ||
    !Number.isFinite(right) ||
    left <= 0 ||
    right <= 0
  )
    return fallback;
  return [left, right];
}

export function getImageResolutionLabel(metadata: Record<string, unknown>) {
  const outputResolution = metadata.outputResolution === "2K" ? "2K" : "1K";
  const base = IMAGE_BASE_PIXELS[outputResolution];
  const [ratioW, ratioH] = parseRatio(metadata.aspectRatio, [1, 1]);
  let width = base;
  let height = Math.round((base * ratioH) / ratioW);
  if (height > base) {
    height = base;
    width = Math.round((base * ratioW) / ratioH);
  }
  return `${width} x ${height}`;
}

export function getVideoResolutionLabel(metadata: Record<string, unknown>) {
  const [ratioW, ratioH] = parseRatio(metadata.aspectRatio, [16, 9]);
  const isPortrait = ratioW < ratioH;
  const resolution =
    metadata.videoResolution === "4K"
      ? { landscape: [3840, 2160], portrait: [2160, 3840] }
      : metadata.videoResolution === "1080p"
        ? { landscape: [1920, 1080], portrait: [1080, 1920] }
        : VIDEO_BASE_PIXELS;
  const [width, height] = isPortrait
    ? resolution.portrait
    : resolution.landscape;
  return `${width} x ${height}`;
}

export function getGeneratorResolution(
  type: string,
  metadata: Record<string, unknown>,
) {
  if (type === "image" || type === "imageGen" || type === "imageAsset") {
    return getImageResolutionLabel(metadata);
  }
  if (type === "video" || type === "videoGen" || type === "videoAsset") {
    return getVideoResolutionLabel(metadata);
  }
  return "Text";
}

export function toNodeSnapshot(patch: Record<string, unknown>): {
  positionX?: number;
  positionY?: number;
  width?: number | null;
  height?: number | null;
  title?: string;
  prompt?: string | null;
  modelId?: string | null;
  metadata?: Record<string, unknown>;
} {
  return {
    positionX: patch.positionX as number | undefined,
    positionY: patch.positionY as number | undefined,
    width: patch.width as number | null | undefined,
    height: patch.height as number | null | undefined,
    title: patch.title as string | undefined,
    prompt: patch.prompt as string | null | undefined,
    modelId: patch.modelId as string | null | undefined,
    metadata: patch.metadata as Record<string, unknown> | undefined,
  };
}

export function hasPatchChanged(
  previous: Record<string, unknown> | undefined,
  patch: Record<string, unknown>,
) {
  if (!previous) return true;
  const keys = Object.keys(patch);
  return keys.some((key) => {
    if (key === "metadata") {
      return (
        JSON.stringify(previous.metadata ?? {}) !==
        JSON.stringify(patch.metadata ?? {})
      );
    }
    return previous[key] !== patch[key];
  });
}

export function getNodeConfigDefaults(kind: NodeKind) {
  if (kind === "video") {
    return {
      aspectRatio: "9:16",
      sampleCount: 1,
      outputResolution: "1K" as const,
      videoResolution: "720p" as VideoResolution,
      durationSeconds: 4,
      includeAudio: false,
      imageMode: "text_to_image" as ImageMode,
      videoMode: "text_to_video" as VideoMode,
      personGeneration: "allow_all" as PersonGeneration,
      safetySetting: "block_medium_and_above" as SafetySetting,
      thinkingLevel: null as ThinkingLevel | null,
    };
  }
  if (kind === "image") {
    return {
      aspectRatio: "9:16",
      sampleCount: 1,
      outputResolution: "1K" as const,
      videoResolution: "720p" as VideoResolution,
      durationSeconds: 4,
      includeAudio: false,
      imageMode: "text_to_image" as ImageMode,
      videoMode: "text_to_video" as VideoMode,
      personGeneration: "allow_all" as PersonGeneration,
      safetySetting: "block_medium_and_above" as SafetySetting,
      thinkingLevel: null as ThinkingLevel | null,
    };
  }
  return {
    aspectRatio: "1:1",
    sampleCount: 1,
    outputResolution: "1K" as const,
    videoResolution: "720p" as VideoResolution,
    durationSeconds: 4,
    includeAudio: false,
    imageMode: "text_to_image" as ImageMode,
    videoMode: "text_to_video" as VideoMode,
    personGeneration: "allow_all" as PersonGeneration,
    safetySetting: "block_medium_and_above" as SafetySetting,
    thinkingLevel: null as ThinkingLevel | null,
  };
}

export const EDGE_THROTTLE_MS = 400;
export const HISTORY_LIMIT = 20;
export const MAX_UNDO_HISTORY = 50;
export const LAYER_PANEL_STORAGE_PREFIX = "aigc-room-layer-panel-open:";
export const LOG_PANEL_STORAGE_PREFIX = "aigc-room-log-panel-open:";
