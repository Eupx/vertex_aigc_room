import test from "node:test";
import assert from "node:assert/strict";
import { getAllowedModelId, getModelOption, modelCatalogById, normalizeModelId } from "@aigc-room/shared";

test("worker model catalog includes configured image and video models", () => {
  assert.ok(modelCatalogById["gemini-3.5-flash"]);
  assert.ok(modelCatalogById["gemini-3-flash-preview"]);
  assert.ok(modelCatalogById["imagen4-fast"]);
  assert.ok(modelCatalogById["veo31-lite"]);
  assert.deepEqual(modelCatalogById["imagen4-fast"].supportedSampleCounts, [1, 2, 4]);
  assert.deepEqual(modelCatalogById["veo31-lite"].supportedVideoModes, [
    "text_to_video",
    "image_to_video",
    "video_extension",
    "first_last_frames",
  ]);
});

test("normalizes user-facing model aliases", () => {
  assert.equal(normalizeModelId("image4fast"), "imagen4-fast");
  assert.equal(normalizeModelId("ver3.1lite"), "veo31-lite");
  assert.equal(normalizeModelId("gemini-3-pro-image-preview"), "nanobananapro");
  assert.equal(normalizeModelId("gemini35flash"), "gemini-3.5-flash");
  assert.equal(normalizeModelId("gemini-2.5-flash-lite"), "gemini-3-flash-preview");
  assert.equal(normalizeModelId("virtual-try-on-preview-08-04"), "virtual-try-on");
  assert.equal(normalizeModelId("imagen-3.0-capability-001"), "imagen3-capability");
  assert.equal(getModelOption("image4fast")?.id, "imagen4-fast");
  assert.equal(getModelOption("ver3.1lite")?.id, "veo31-lite");
  assert.equal(getModelOption("gemini-2.5-flash-lite")?.id, "gemini-3-flash-preview");
  assert.equal(getModelOption("gemini35flash")?.id, "gemini-3.5-flash");
  assert.equal(getModelOption("nanobananapro")?.id, "nanobananapro");
  assert.equal(getModelOption("virtual-try-on-preview-08-04")?.id, "virtual-try-on");
});

test("uses production defaults for each generation kind", () => {
  assert.equal(getAllowedModelId("text"), "gemini-3.5-flash");
  assert.equal(getAllowedModelId("image"), "nanobanana2");
  assert.equal(getAllowedModelId("video"), "veo31-lite");
});
