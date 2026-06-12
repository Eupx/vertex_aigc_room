import test from "node:test";
import assert from "node:assert/strict";
import { estimateGenerationCost } from "./costs.js";

const basePayload = {
  projectId: crypto.randomUUID(),
  canvasId: crypto.randomUUID(),
  sourceNodeId: crypto.randomUUID(),
  targetNodeId: crypto.randomUUID(),
  inputNodeIds: [],
  prompt: "test prompt",
  aspectRatio: "1:1",
  outputResolution: "1K" as const,
  addWatermark: true,
  personGeneration: "allow_all" as const,
  safetySetting: "block_medium_and_above" as const,
  sampleCount: 1,
  includeAudio: false,
  referenceAssetIds: [],
  referenceBindings: [],
  textNodeIds: [],
  metadata: {},
};

test("estimates image generation cost", () => {
  const result = estimateGenerationCost({
    ...basePayload,
    modelId: "imagen4-fast",
    sampleCount: 2,
  });

  assert.equal(result.amount, 0.04);
});

test("accepts imagen alias when estimating image cost", () => {
  const result = estimateGenerationCost({
    ...basePayload,
    modelId: "image4fast",
  });

  assert.equal(result.amount, 0.02);
});

test("uses dedicated nanobananapro cost", () => {
  const result = estimateGenerationCost({
    ...basePayload,
    modelId: "nanobananapro",
  });

  assert.equal(result.amount, 0.08);
});

test("uses Imagen 3 Capability pricing for edit model aliases", () => {
  const result = estimateGenerationCost({
    ...basePayload,
    modelId: "imagen3-capability-001",
    sampleCount: 2,
  });

  assert.equal(result.amount, 0.08);
});

test("uses dedicated veo31 cost", () => {
  const result = estimateGenerationCost({
    ...basePayload,
    modelId: "veo31",
    aspectRatio: "16:9",
    durationSeconds: 8,
    includeAudio: true,
  });

  assert.equal(result.amount, 3.2);
});

test("accepts veo alias when estimating video cost", () => {
  const result = estimateGenerationCost({
    ...basePayload,
    modelId: "ver3.1lite",
    aspectRatio: "16:9",
    durationSeconds: 4,
    videoResolution: "720p",
  });

  assert.equal(result.amount, 0.12);
});

test("estimates Gemini 3 Flash Preview text cost", () => {
  const result = estimateGenerationCost({
    ...basePayload,
    modelId: "gemini-3-flash-preview",
    prompt: "write a short script",
  });

  assert.equal(result.amount, 0.0015);
});
