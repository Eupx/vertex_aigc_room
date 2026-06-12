export type JsonLike =
  | null
  | boolean
  | number
  | string
  | JsonLike[]
  | { [key: string]: JsonLike };

export type VertexImageOutput = {
  bytesBase64Encoded: string;
  mimeType: string;
};

export type VertexVideoOutput =
  | {
      kind: "gcs";
      uri: string;
      mimeType: string;
    }
  | {
      kind: "url";
      uri: string;
      mimeType: string;
    }
  | {
      kind: "inline";
      bytesBase64Encoded: string;
      mimeType: string;
    };

export type VertexReferenceBinding = {
  alias: string;
  role?: string | null;
  title?: string | null;
};

export type VertexMediaPayload = {
  mimeType: string;
  bytesBase64Encoded: string;
  referenceType?: "asset" | "style" | null;
};

function asRecord(value: unknown) {
  return typeof value === "object" && value ? (value as Record<string, unknown>) : null;
}

export function normalizeMaybeString(value: unknown) {
  return typeof value === "string" && value.trim() ? value : null;
}

export function collectImageOutputs(payload: Record<string, unknown>) {
  const outputs: VertexImageOutput[] = [];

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
      const mimeType =
        normalizeMaybeString(record.mimeType) ??
        normalizeMaybeString(imageRecord?.mimeType) ??
        normalizeMaybeString(inlineData?.mimeType) ??
        "image/png";
      outputs.push({ bytesBase64Encoded, mimeType });
    }

    visit(record.images);
    visit(record.generatedImages);
    visit(record.generated_samples);
    visit(record.generatedSamples);
    visit(record.content);
    visit(record.parts);
  };

  visit(payload.predictions);
  visit(payload.candidates);
  visit(payload.contents);
  visit(payload);
  return outputs;
}

export function collectTextOutputs(payload: Record<string, unknown>) {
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
    if (text) {
      parts.push(text);
    }

    visit(record.candidates);
    visit(record.content);
    visit(record.contents);
    visit(record.parts);
  };

  visit(payload);
  return Array.from(new Set(parts.map((item) => item.trim()).filter(Boolean)));
}

export function collectVideoOutputs(payload: Record<string, unknown>) {
  const outputs: VertexVideoOutput[] = [];

  const visit = (candidate: unknown) => {
    if (!candidate) return;
    if (Array.isArray(candidate)) {
      for (const item of candidate) visit(item);
      return;
    }

    const record = asRecord(candidate);
    if (!record) return;

    const inlineData = asRecord(record.inlineData);
    const videoRecord = asRecord(record.video);
    const mimeType =
      normalizeMaybeString(record.mimeType) ??
      normalizeMaybeString(videoRecord?.mimeType) ??
      normalizeMaybeString(inlineData?.mimeType) ??
      "video/mp4";

    const singleUri = normalizeMaybeString(record.gcsUri) ?? normalizeMaybeString(record.uri);
    if (singleUri?.startsWith("gs://")) {
      outputs.push({ kind: "gcs", uri: singleUri, mimeType });
    } else if (singleUri && /^https?:\/\//i.test(singleUri)) {
      outputs.push({ kind: "url", uri: singleUri, mimeType });
    }

    const uriCollection = record.gcsUris ?? record.gcs_uris ?? record.uris;
    if (Array.isArray(uriCollection)) {
      for (const uri of uriCollection) {
        if (typeof uri === "string" && uri.startsWith("gs://")) {
          outputs.push({ kind: "gcs", uri, mimeType });
        } else if (typeof uri === "string" && /^https?:\/\//i.test(uri)) {
          outputs.push({ kind: "url", uri, mimeType });
        }
      }
    }

    const bytesBase64Encoded =
      normalizeMaybeString(record.bytesBase64Encoded) ??
      normalizeMaybeString(record.videoBytes) ??
      normalizeMaybeString(record.bytes) ??
      normalizeMaybeString(videoRecord?.bytesBase64Encoded) ??
      normalizeMaybeString(inlineData?.data);

    if (bytesBase64Encoded && mimeType.startsWith("video/")) {
      outputs.push({
        kind: "inline",
        bytesBase64Encoded,
        mimeType,
      });
    }

    visit(record.predictions);
    visit(record.generatedVideos);
    visit(record.generatedSamples);
    visit(record.videos);
    visit(record.video);
    visit(record.response);
    visit(record.result);
    visit(record.content);
    visit(record.parts);
  };

  visit(payload);

  const deduped = new Map<string, VertexVideoOutput>();
  for (const output of outputs) {
    const key =
      output.kind === "inline"
        ? `${output.kind}:${output.mimeType}:${output.bytesBase64Encoded.slice(0, 64)}`
        : `${output.kind}:${output.uri}`;
    if (!deduped.has(key)) {
      deduped.set(key, output);
    }
  }

  return Array.from(deduped.values());
}

export function collectVideoGcsUris(payload: Record<string, unknown>) {
  return collectVideoOutputs(payload)
    .filter((output): output is Extract<VertexVideoOutput, { kind: "gcs" }> => output.kind === "gcs")
    .map((output) => output.uri);
}

export function sanitizePayloadForStorage(value: unknown): JsonLike {
  if (value === null || typeof value === "boolean" || typeof value === "number") {
    return value;
  }

  if (typeof value === "string") {
    if (value.length > 2048) {
      return `[omitted ${value.length} chars]`;
    }
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizePayloadForStorage(item));
  }

  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const compact: Record<string, JsonLike> = {};
    for (const [key, item] of Object.entries(record)) {
      if (
        (key === "data" || key === "bytesBase64Encoded" || key === "videoBytes") &&
        typeof item === "string" &&
        item.length > 120
      ) {
        compact[key] = `[omitted ${item.length} chars]`;
        continue;
      }
      compact[key] = sanitizePayloadForStorage(item);
    }
    return compact;
  }

  return String(value);
}

export function extractVertexErrorMessage(payload: unknown): string | null {
  if (!payload) return null;
  if (Array.isArray(payload)) {
    for (const item of payload) {
      const match = extractVertexErrorMessage(item);
      if (match) return match;
    }
    return null;
  }

  const record = asRecord(payload);
  if (!record) return null;

  const error = asRecord(record.error);
  const directMessage = normalizeMaybeString(error?.message) ?? normalizeMaybeString(record.message);
  if (directMessage && error) {
    return directMessage;
  }

  const nestedKeys = ["response", "result", "details", "predictions", "candidates", "contents"];
  for (const key of nestedKeys) {
    const match = extractVertexErrorMessage(record[key]);
    if (match) return match;
  }

  return null;
}

export function formatVertexFailureMessage(message: string) {
  if (message.includes("当前编辑模式需要额外连接 1 张遮罩图片。")) {
    return "当前编辑模式需要 1 张遮罩图片。请在控制台点击“遮罩画笔”，对白色区域进行涂抹后保存。";
  }

  if (/blocked by your current safety settings for person\/face generation/i.test(message)) {
    const supportCode = message.match(/Support codes:\s*(\d+)/i)?.[1] ?? null;
    const supportHint =
      supportCode === "17301594"
        ? "Vertex 将输入图像判定为可能涉及未成年人或年龄不明确的人像内容。"
        : "Vertex 将输入图像判定为高风险人物/人脸内容。";
    return `视频生成人像安全拦截：${supportHint} 可尝试更换年龄特征更明确的成年人素材，或在控制台调整“人物生成”和“安全级别”。原始返回：${message}`;
  }

  if (/filtered out because they violated Vertex AI'?s usage guidelines/i.test(message)) {
    const supportCode = message.match(/Support codes:\s*(\d+)/i)?.[1] ?? null;
    const suffix = supportCode ? ` 支持码：${supportCode}。` : "";
    return `视频生成被 Vertex 安全策略拦截，当前输入素材或提示词触发了平台使用规范限制。通常需要更换更明确、风险更低的素材，或收紧提示词内容。${suffix}`;
  }

  return message;
}

export function inferVideoNoOutputFailureMessage(
  payload: Record<string, unknown>,
  options?: {
    personGeneration?: string | null;
    safetySetting?: string | null;
    hasImageInput?: boolean;
  },
) {
  const snippets: string[] = [];

  const visit = (candidate: unknown) => {
    if (!candidate) return;
    if (Array.isArray(candidate)) {
      for (const item of candidate) visit(item);
      return;
    }

    if (typeof candidate === "string") {
      const value = candidate.trim();
      if (value && value.length <= 400) {
        snippets.push(value);
      }
      return;
    }

    const record = asRecord(candidate);
    if (!record) return;
    for (const value of Object.values(record)) {
      visit(value);
    }
  };

  visit(payload);
  const uniqueSnippets = Array.from(new Set(snippets));
  const safetySnippet = uniqueSnippets.find((item) =>
    /safety settings|person\/face|child|minor|policy|blocked|face generation/i.test(item),
  );
  if (safetySnippet) {
    return formatVertexFailureMessage(safetySnippet);
  }

  if (options?.hasImageInput && options.personGeneration === "dont_allow") {
    return "当前视频任务没有返回可下载视频。已将“人物生成”设置为“不生成人物”时，带人物的人像图片参考通常会被 Vertex 直接拦截。请改用无人物素材，或把“人物生成”改成“仅成人”或“允许全部”。";
  }

  if (options?.hasImageInput && options.personGeneration === "allow_adult") {
    return "当前视频任务没有返回可下载视频。若输入图是年龄不明确的人像，Vertex 可能直接按人像安全策略拦截。请优先更换成年人特征更明确的素材，或降低安全限制后重试。";
  }

  if (options?.hasImageInput) {
    return "当前视频任务没有返回可下载视频。若输入图包含人脸或年龄不明确的人像内容，Vertex 可能会在安全策略阶段直接拦截。请检查“人物生成”和“安全级别”，并优先使用成年人特征更明确的素材。";
  }

  return null;
}

export function buildPromptWithBindings(
  prompt: string,
  bindings: VertexReferenceBinding[],
) {
  if (!bindings.length) return prompt;

  const lines = bindings.map((binding) => {
    const segments = [`@${binding.alias}`];
    if (binding.title) {
      segments.push(binding.title);
    }
    if (binding.role) {
      segments.push(`role: ${binding.role}`);
    }
    return `- ${segments.join(" | ")}`;
  });

  return `${prompt.trim()}\n\nConnected references:\n${lines.join("\n")}`;
}

export type ResolvedVideoGenerationPlan = {
  mode:
    | "text_to_video"
    | "image_to_video"
    | "first_last_frames"
    | "extend_video"
    | "reference_subject"
    | "reference_style"
    | "video_inpaint_insert"
    | "video_inpaint_remove";
  instance: Record<string, unknown>;
  effectiveDurationSeconds: number | null;
};

function toImagePayload(payload: VertexMediaPayload) {
  return {
    mimeType: payload.mimeType,
    bytesBase64Encoded: payload.bytesBase64Encoded,
  };
}

function toVideoPayload(payload: VertexMediaPayload) {
  return {
    mimeType: payload.mimeType,
    bytesBase64Encoded: payload.bytesBase64Encoded,
  };
}

export function resolveVideoGenerationPlan(params: {
  modelId: string;
  prompt: string;
  requestedMode?: string | null;
  durationSeconds: number | null | undefined;
  cameraControl?: string | null;
  image?: VertexMediaPayload | null;
  lastFrame?: VertexMediaPayload | null;
  video?: VertexMediaPayload | null;
  referenceImages?: VertexMediaPayload[];
  mask?: VertexMediaPayload | null;
  insertImage?: VertexMediaPayload | null;
}) {
  const prompt = params.prompt.trim();
  const referenceImages = params.referenceImages ?? [];
  const requestedMode = params.requestedMode ?? null;

  if (requestedMode === "video_inpaint_insert" && params.video && params.insertImage) {
    return {
      mode: "video_inpaint_insert",
      instance: {
        prompt,
        video: toVideoPayload(params.video),
        image: toImagePayload(params.insertImage),
        ...(params.mask ? { mask: toImagePayload(params.mask) } : {}),
      },
      effectiveDurationSeconds: params.durationSeconds ?? 4,
    } satisfies ResolvedVideoGenerationPlan;
  }

  if (requestedMode === "video_inpaint_remove" && params.video) {
    return {
      mode: "video_inpaint_remove",
      instance: {
        prompt,
        video: toVideoPayload(params.video),
        ...(params.mask ? { mask: toImagePayload(params.mask) } : {}),
      },
      effectiveDurationSeconds: params.durationSeconds ?? 4,
    } satisfies ResolvedVideoGenerationPlan;
  }

  if ((requestedMode === "video_extension" || (!requestedMode && params.video)) && params.video) {
    return {
      mode: "extend_video",
      instance: {
        prompt,
        video: toVideoPayload(params.video),
      },
      effectiveDurationSeconds: params.durationSeconds ?? 4,
    } satisfies ResolvedVideoGenerationPlan;
  }

  if ((requestedMode === "first_last_frames" || (!requestedMode && params.image && params.lastFrame)) && params.image && params.lastFrame) {
    return {
      mode: "first_last_frames",
      instance: {
        prompt,
        image: toImagePayload(params.image),
        lastFrame: toImagePayload(params.lastFrame),
        ...(params.cameraControl ? { cameraControl: params.cameraControl } : {}),
      },
      effectiveDurationSeconds: params.durationSeconds ?? 4,
    } satisfies ResolvedVideoGenerationPlan;
  }

  if (requestedMode === "reference_subject" && referenceImages.length > 0) {
    return {
      mode: "reference_subject",
      instance: {
        prompt,
        image: toImagePayload(referenceImages[0]),
        ...(params.cameraControl ? { cameraControl: params.cameraControl } : {}),
      },
      effectiveDurationSeconds: params.durationSeconds ?? 4,
    } satisfies ResolvedVideoGenerationPlan;
  }

  if (requestedMode === "reference_style" && referenceImages.length > 0) {
    return {
      mode: "reference_style",
      instance: {
        prompt,
        image: toImagePayload(referenceImages[0]),
        ...(params.cameraControl ? { cameraControl: params.cameraControl } : {}),
      },
      effectiveDurationSeconds: params.durationSeconds ?? 4,
    } satisfies ResolvedVideoGenerationPlan;
  }

  if ((requestedMode === "image_to_video" || (!requestedMode && params.image)) && params.image) {
    return {
      mode: "image_to_video",
      instance: {
        prompt,
        image: toImagePayload(params.image),
        ...(params.cameraControl ? { cameraControl: params.cameraControl } : {}),
      },
      effectiveDurationSeconds: params.durationSeconds ?? 4,
    } satisfies ResolvedVideoGenerationPlan;
  }

  if (referenceImages.length > 0) {
    if (referenceImages.length > 2 || referenceImages.some((item) => item.referenceType === "style")) {
      throw new Error("当前视频模型不支持风格参考图或 3 张以上参考图，请改用单张参考图、首尾帧或视频延长。");
    }

    if (referenceImages.length === 2) {
      return {
        mode: "first_last_frames",
        instance: {
          prompt,
          image: toImagePayload(referenceImages[0]),
          lastFrame: toImagePayload(referenceImages[1]),
          ...(params.cameraControl ? { cameraControl: params.cameraControl } : {}),
        },
        effectiveDurationSeconds: params.durationSeconds ?? 4,
      } satisfies ResolvedVideoGenerationPlan;
    }

    return {
      mode: "image_to_video",
      instance: {
        prompt,
        image: toImagePayload(referenceImages[0]),
        ...(params.cameraControl ? { cameraControl: params.cameraControl } : {}),
      },
      effectiveDurationSeconds: params.durationSeconds ?? 4,
    } satisfies ResolvedVideoGenerationPlan;
  }

  return {
    mode: "text_to_video",
    instance: {
      prompt,
    },
    effectiveDurationSeconds: params.durationSeconds ?? 4,
  } satisfies ResolvedVideoGenerationPlan;
}
