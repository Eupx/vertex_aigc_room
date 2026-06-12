import fs from "node:fs/promises";
import path from "node:path";
import { GoogleAuth } from "google-auth-library";
import { coerceModelIdForKind, getModelOption } from "@aigc-room/shared";
import type { GenerationRequest } from "@aigc-room/shared";
import { env } from "./env.js";
import { loadRuntimeSettings } from "./settingsStore.js";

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

function buildVertexEndpoint(params: {
  location: string;
  modelPath: string;
  operation: "generateContent" | "predict" | "predictLongRunning" | "fetchPredictOperation";
  useGlobalHost: boolean;
}) {
  const host = params.useGlobalHost
    ? "aiplatform.googleapis.com"
    : `${params.location}-aiplatform.googleapis.com`;
  return `https://${host}/v1/${params.modelPath}:${params.operation}`;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function requestVertexGeneration(input: GenerationRequest) {
  const runtimeSettings = await loadRuntimeSettings();
  const googleCloudProject = runtimeSettings.googleCloudProject?.trim() || env.GOOGLE_CLOUD_PROJECT;
  const googleCloudLocation = runtimeSettings.googleCloudLocation?.trim() || env.GOOGLE_CLOUD_LOCATION;
  const mockVertex = runtimeSettings.mockVertex ?? env.MOCK_VERTEX;
  const vertexBucketUri = normalizeBucketUri(runtimeSettings.vertexGcsBucket ?? env.VERTEX_GCS_BUCKET);

  if (mockVertex || !googleCloudProject) {
    return createMockResult(input);
  }

  const client = await auth.getClient();
  const token = resolveAccessToken(await client.getAccessToken());
  if (!token) {
    throw new Error("Vertex request failed: unable to obtain Google Cloud access token");
  }

  const requestedModel = getModelOption(input.modelId);
  const effectiveModelId = coerceModelIdForKind(requestedModel?.kind ?? "image", input.modelId);
  if (!effectiveModelId) {
    throw new Error(`Unsupported model: ${input.modelId}`);
  }
  const sanitizedInput = {
    ...input,
    modelId: effectiveModelId,
  };
  const model = getModelOption(sanitizedInput.modelId);
  if (!model) {
    throw new Error(`Unsupported model: ${sanitizedInput.modelId}`);
  }

  const isGeminiModel = model.vertexModel.startsWith("gemini-");
  const location = isGeminiModel ? "global" : googleCloudLocation;
  const modelPath = `projects/${googleCloudProject}/locations/${location}/publishers/google/models/${model.vertexModel}`;

  const body = isGeminiModel
    ? {
        contents: [
          {
            role: "USER",
            parts: [{ text: sanitizedInput.prompt }],
          },
        ],
        generationConfig: {
          candidateCount: model.kind === "image" ? Math.max(1, sanitizedInput.sampleCount) : 1,
          responseModalities: model.kind === "image" ? ["TEXT", "IMAGE"] : ["TEXT"],
          ...(model.kind === "image"
            ? {
                imageConfig: {
                  aspectRatio: sanitizedInput.aspectRatio || "1:1",
                },
              }
            : {}),
        },
      }
    : model.kind === "image"
      ? {
          instances: [
            {
              prompt: sanitizedInput.prompt,
            },
          ],
          parameters: (() => {
            const isImagen4 = model.vertexModel.startsWith("imagen-4.0");
            const base = {
              sampleCount: sanitizedInput.sampleCount,
              aspectRatio: sanitizedInput.aspectRatio,
              negativePrompt: sanitizedInput.negativePrompt ?? undefined,
            };

            if (!isImagen4) return base;

            return {
              ...base,
              // Imagen 4 REST parameters
              sampleImageSize: sanitizedInput.outputResolution,
              addWatermark: sanitizedInput.addWatermark,
              personGeneration: sanitizedInput.personGeneration,
              safetySetting: sanitizedInput.safetySetting,
            };
          })(),
        }
      : {
          instances: [
            {
              prompt: sanitizedInput.prompt,
            },
          ],
          parameters: {
            aspectRatio: sanitizedInput.aspectRatio,
            durationSeconds: sanitizedInput.durationSeconds ?? 4,
            sampleCount: sanitizedInput.sampleCount,
            resolution: sanitizedInput.videoResolution ?? undefined,
            generateAudio: sanitizedInput.includeAudio,
            storageUri: vertexBucketUri ? `${vertexBucketUri}/outputs` : undefined,
          },
        };

  if (model.kind === "video") {
    const submitEndpoint = buildVertexEndpoint({
      location,
      modelPath,
      operation: "predictLongRunning",
      useGlobalHost: false,
    });
    const submitResponse = await fetch(submitEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
    if (!submitResponse.ok) {
      const text = await submitResponse.text();
      throw new Error(`Vertex request failed: ${submitResponse.status} ${text}`);
    }

    const submitPayload = (await submitResponse.json()) as Record<string, unknown>;
    const operationName =
      typeof submitPayload.name === "string" && submitPayload.name.trim()
        ? submitPayload.name.trim()
        : null;
    if (!operationName) {
      return submitPayload;
    }

    const pollEndpoint = buildVertexEndpoint({
      location,
      modelPath,
      operation: "fetchPredictOperation",
      useGlobalHost: false,
    });

    for (let attempt = 0; attempt < 120; attempt += 1) {
      const pollResponse = await fetch(pollEndpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ operationName }),
      });

      if (!pollResponse.ok) {
        const text = await pollResponse.text();
        throw new Error(`Vertex request failed: ${pollResponse.status} ${text}`);
      }

      const pollPayload = (await pollResponse.json()) as Record<string, unknown>;
      if (pollPayload.done === true) {
        return (
          (typeof pollPayload.response === "object" && pollPayload.response
            ? (pollPayload.response as Record<string, unknown>)
            : pollPayload)
        );
      }
      await sleep(3000);
    }

    throw new Error(`Veo operation timed out: ${operationName}`);
  }

  const endpoint = buildVertexEndpoint({
    location,
    modelPath,
    operation: isGeminiModel ? "generateContent" : "predict",
    useGlobalHost: isGeminiModel,
  });
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Vertex request failed: ${response.status} ${text}`);
  }

  return (await response.json()) as Record<string, unknown>;
}

async function createMockResult(input: GenerationRequest) {
  const model = getModelOption(input.modelId);
  if (!model) {
    throw new Error(`Unsupported model: ${input.modelId}`);
  }

  if (model.kind === "text") {
    return {
      mock: true,
      modelId: input.modelId,
      text: `Mock response: ${input.prompt}`,
    };
  }

  const fileName =
    model.kind === "image"
      ? `mock-${Date.now()}.png`
      : `mock-${Date.now()}.mp4`;
  const outputPath = path.join(
    env.MEDIA_ROOT,
    "generated",
    fileName,
  );

  if (fileName.endsWith(".png")) {
    const pixel =
      "iVBORw0KGgoAAAANSUhEUgAAAwAAAAIACAIAAABaY4GzAAAACXBIWXMAAAsSAAALEgHS3X78AAABbUlEQVR4nO3BAQ0AAADCoPdPbQ43oAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwDcG7QABqblH1QAAAABJRU5ErkJggg==";
    await fs.writeFile(outputPath, Buffer.from(pixel, "base64"));
  } else {
    await fs.writeFile(outputPath, Buffer.from("mock video placeholder"));
  }

  return {
    mock: true,
    fileName,
    localPath: outputPath,
    modelId: input.modelId,
  };
}
