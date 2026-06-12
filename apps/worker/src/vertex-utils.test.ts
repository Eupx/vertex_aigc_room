import test from "node:test";
import assert from "node:assert/strict";
import {
  collectTextOutputs,
  collectVideoGcsUris,
  extractVertexErrorMessage,
  formatVertexFailureMessage,
  inferVideoNoOutputFailureMessage,
  resolveVideoGenerationPlan,
} from "./vertex-utils.js";

const sampleImage = {
  mimeType: "image/png",
  bytesBase64Encoded: "ZmFrZQ==",
} as const;

test("resolveVideoGenerationPlan falls back to first/last frames for veo31-lite", () => {
  const plan = resolveVideoGenerationPlan({
    modelId: "veo31-lite",
    prompt: "two frame test",
    durationSeconds: 4,
    referenceImages: [sampleImage, sampleImage],
  });

  assert.equal(plan.mode, "first_last_frames");
  assert.equal(plan.effectiveDurationSeconds, 4);
  assert.ok("image" in plan.instance);
  assert.ok("lastFrame" in plan.instance);
});

test("resolveVideoGenerationPlan keeps 4 second image-to-video plans for veo31-lite", () => {
  const plan = resolveVideoGenerationPlan({
    modelId: "veo31-lite",
    prompt: "image to video",
    durationSeconds: 4,
    image: sampleImage,
  });

  assert.equal(plan.mode, "image_to_video");
  assert.equal(plan.effectiveDurationSeconds, 4);
});

test("resolveVideoGenerationPlan rejects unsupported lite reference bundles", () => {
  assert.throws(() =>
    resolveVideoGenerationPlan({
      modelId: "veo31-lite",
      prompt: "reference bundle",
      durationSeconds: 4,
      referenceImages: [sampleImage, sampleImage, sampleImage],
    }),
  );
});

test("extractVertexErrorMessage reads nested operation errors", () => {
  const message = extractVertexErrorMessage({
    done: true,
    response: {
      error: {
        code: 3,
        message: "Unsupported output video duration 4 seconds",
      },
    },
  });

  assert.equal(message, "Unsupported output video duration 4 seconds");
});

test("collectVideoGcsUris supports videos arrays and nested video objects", () => {
  const uris = collectVideoGcsUris({
    response: {
      videos: [
        { gcsUri: "gs://bucket/output-1.mp4" },
        { video: { gcsUri: "gs://bucket/output-2.mp4" } },
      ],
    },
  });

  assert.deepEqual(uris, ["gs://bucket/output-1.mp4", "gs://bucket/output-2.mp4"]);
});

test("collectTextOutputs reads gemini text parts", () => {
  const texts = collectTextOutputs({
    candidates: [
      {
        content: {
          parts: [{ text: "first" }, { text: "second" }],
        },
      },
    ],
  });

  assert.deepEqual(texts, ["first", "second"]);
});

test("formatVertexFailureMessage expands missing mask guidance", () => {
  assert.equal(
    formatVertexFailureMessage("当前编辑模式需要额外连接 1 张遮罩图片。"),
    "当前编辑模式需要 1 张遮罩图片。请在控制台点击“遮罩画笔”，对白色区域进行涂抹后保存。",
  );
});

test("formatVertexFailureMessage explains person safety blocks", () => {
  const message = formatVertexFailureMessage(
    "The input image contains content that has been blocked by your current safety settings for person/face generation. If you think this was an error, send feedback. Support codes: 17301594",
  );

  assert.match(message, /视频生成人像安全拦截/);
  assert.match(message, /未成年人/);
  assert.match(message, /人物生成/);
});

test("formatVertexFailureMessage explains usage guideline filtering", () => {
  const message = formatVertexFailureMessage(
    "1 videos were filtered out because they violated Vertex AI's usage guidelines. You will not be charged for blocked videos. Try rephrasing the prompt. If you think this was an error, send feedback. Support codes: 15236754",
  );

  assert.match(message, /安全策略拦截/);
  assert.match(message, /支持码：15236754/);
});

test("inferVideoNoOutputFailureMessage explains restrictive person generation", () => {
  const message = inferVideoNoOutputFailureMessage(
    { response: { state: "done" } },
    { personGeneration: "dont_allow", hasImageInput: true },
  );

  assert.match(message ?? "", /不生成人物/);
  assert.match(message ?? "", /Vertex/);
});
