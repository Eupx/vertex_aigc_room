import { getModelOption, normalizeModelId } from "@aigc-room/shared";
import type { GenerationRequest } from "@aigc-room/shared";

const imagePriceMap: Record<string, { "1K": number; "2K": number }> = {
  "imagen4-fast": { "1K": 0.02, "2K": 0.04 },
  "imagen4": { "1K": 0.04, "2K": 0.08 },
  "imagen4-ultra": { "1K": 0.06, "2K": 0.12 },
  "imagen3": { "1K": 0.03, "2K": 0.06 },
  "imagen3-001": { "1K": 0.03, "2K": 0.06 },
  "imagen3-fast": { "1K": 0.02, "2K": 0.04 },
  "imagen3-capability": { "1K": 0.04, "2K": 0.08 },
  "virtual-try-on": { "1K": 0.05, "2K": 0.1 },
  "nanobanana2": { "1K": 0.04, "2K": 0.04 },
  "nanobananapro": { "1K": 0.08, "2K": 0.08 },
};

const textPriceMap: Record<
  string,
  { inputPerMillionTokens: number; outputPerMillionTokens: number; baselineOutputTokens: number }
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

const videoPriceMap: Record<
  string,
  Partial<Record<"720p" | "1080p" | "4K", { withAudio: number; withoutAudio: number }>>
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
  "veo31": {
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
  "veo30": {
    "720p": { withAudio: 0.4, withoutAudio: 0.2 },
    "1080p": { withAudio: 0.4, withoutAudio: 0.2 },
  },
  "veo20": {
    "720p": { withAudio: 0.5, withoutAudio: 0.5 },
  },
  "veo20-exp": {
    "720p": { withAudio: 0.5, withoutAudio: 0.5 },
  },
  "veo20-preview": {
    "720p": { withAudio: 0.5, withoutAudio: 0.5 },
  },
};

const APPROX_CHARS_PER_TOKEN = 4;

export function estimateGenerationCost(input: GenerationRequest) {
  const normalizedModelId = normalizeModelId(input.modelId);
  const model = getModelOption(normalizedModelId);

  if (!model) {
    return { amount: 0, unitLabel: "unknown", notes: "Unknown model" };
  }

  if (model.kind === "text") {
    const pricing = textPriceMap[normalizedModelId] ?? textPriceMap["gemini-3-flash-preview"];
    const approxInputTokens = Math.max(1, Math.ceil(input.prompt.trim().length / APPROX_CHARS_PER_TOKEN));
    const approxOutputTokens = pricing.baselineOutputTokens;
    const amount =
      ((approxInputTokens * pricing.inputPerMillionTokens) +
        (approxOutputTokens * pricing.outputPerMillionTokens)) /
      1_000_000;
    return {
      amount: Number((amount * input.sampleCount).toFixed(4)),
      unitLabel: `${input.sampleCount} text output (estimated)`,
      notes: `${model.priceHint}，按提示词字符数 + 约 ${pricing.baselineOutputTokens} 输出 tokens 估算`,
    };
  }

  if (model.kind === "image") {
    const resolution = input.outputResolution === "2K" ? "2K" : "1K";
    const perImage = imagePriceMap[normalizedModelId]?.[resolution] ?? imagePriceMap["imagen4-fast"][resolution];
    const amount = perImage * input.sampleCount;
    return {
      amount: Number(amount.toFixed(4)),
      unitLabel: `${input.sampleCount} image (${resolution})`,
      notes: model.priceHint,
    };
  }

  const seconds = input.durationSeconds ?? model.defaultDurationSeconds ?? 4;
  const resolution = input.videoResolution ?? "720p";
  const rateTable = videoPriceMap[normalizedModelId] ?? videoPriceMap["veo31-lite"];
  const rate =
    (rateTable[resolution]?.[input.includeAudio ? "withAudio" : "withoutAudio"]) ??
    rateTable["720p"]?.[input.includeAudio ? "withAudio" : "withoutAudio"] ??
    (input.includeAudio ? 0.4 : 0.2);

  return {
    amount: Number((rate * seconds * input.sampleCount).toFixed(4)),
    unitLabel: `${seconds} second x ${input.sampleCount} (${resolution})`,
    notes: model.priceHint,
  };
}
