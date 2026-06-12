import { Queue } from "bullmq";
import type { GenerationRequest } from "@aigc-room/shared";
import { env } from "./env.js";

export const generationQueueName = "generation-jobs";

type QueueBackend = "bullmq" | "database";
type QueueMode = "redis" | "database" | "auto";
type EnqueuePayload = {
  jobId: string;
  payload: GenerationRequest;
};

let queueBackendPromise: Promise<QueueBackend> | null = null;
let queueInstance: Queue<EnqueuePayload> | null = null;
let activeBackend: QueueBackend | null = env.QUEUE_BACKEND === "database" ? "database" : null;
const REDIS_READY_TIMEOUT_MS = 1800;

function formatQueueError(error: unknown) {
  if (error instanceof Error && error.message) return error.message;
  return String(error);
}

function shouldAllowFallback(mode: QueueMode) {
  return mode === "auto";
}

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

export function getGenerationQueueStatus() {
  return {
    configuredMode: env.QUEUE_BACKEND,
    activeBackend,
    redisUrl: env.REDIS_URL,
    workerConcurrency: env.WORKER_CONCURRENCY,
  };
}

async function closeQueueInstance() {
  await queueInstance?.close().catch(() => undefined);
  queueInstance = null;
}

async function ensureQueueBackend() {
  if (env.QUEUE_BACKEND === "database") {
    activeBackend = "database";
    return "database" as const;
  }

  if (queueBackendPromise) return queueBackendPromise;

  queueBackendPromise = (async () => {
    try {
      const queue = new Queue<EnqueuePayload>(generationQueueName, {
        connection: {
          url: env.REDIS_URL,
        },
      });
      await withTimeout(
        queue.waitUntilReady(),
        REDIS_READY_TIMEOUT_MS,
        `[queue] Redis did not become ready within ${REDIS_READY_TIMEOUT_MS}ms`,
      );
      queueInstance = queue;
      activeBackend = "bullmq";
      return "bullmq" as const;
    } catch (error) {
      await closeQueueInstance();
      if (shouldAllowFallback(env.QUEUE_BACKEND)) {
        const message = formatQueueError(error);
        console.warn(`[queue] BullMQ unavailable, falling back to database queue: ${message}`);
        activeBackend = "database";
        return "database" as const;
      }

      queueBackendPromise = null;
      activeBackend = null;
      throw new Error(
        `[queue] BullMQ unavailable and QUEUE_BACKEND=${env.QUEUE_BACKEND}. ${formatQueueError(error)}`,
      );
    }
  })();

  return queueBackendPromise;
}

export async function enqueueGenerationJob(jobId: string, payload: GenerationRequest) {
  const backend = await ensureQueueBackend();
  if (backend === "database") {
    return {
      backend,
      queued: true,
    };
  }

  try {
    await queueInstance!.add("generate", { jobId, payload });
    activeBackend = "bullmq";
    return {
      backend,
      queued: true,
    };
  } catch (error) {
    await closeQueueInstance();
    if (shouldAllowFallback(env.QUEUE_BACKEND)) {
      const message = formatQueueError(error);
      console.warn(`[queue] BullMQ enqueue failed, switching to database queue: ${message}`);
      queueBackendPromise = Promise.resolve("database");
      activeBackend = "database";
      return {
        backend: "database" as const,
        queued: true,
      };
    }

    queueBackendPromise = null;
    activeBackend = null;
    throw new Error(
      `[queue] BullMQ enqueue failed and QUEUE_BACKEND=${env.QUEUE_BACKEND}. ${formatQueueError(error)}`,
    );
  }
}
