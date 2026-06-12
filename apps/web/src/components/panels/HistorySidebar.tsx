"use client";

import { useState, type DragEvent as ReactDragEvent } from "react";
import { Clock3, Sparkles, Star } from "lucide-react";
import type { GenerationJob, GenerationLogLine, MediaAsset, WorkspaceNode } from "@/lib/types";
import { getAssetPreviewUrl } from "@/lib/models";

type Props = {
  jobs: GenerationJob[];
  uploads: MediaAsset[];
  logs: GenerationLogLine[];
  onRefresh: () => void;
  projectSpendUsd?: number;
  starredNodes?: WorkspaceNode[];
};

function isMaskAsset(asset: Pick<MediaAsset, "originalName" | "localPath">) {
  const originalName = asset.originalName.toLowerCase();
  const localPath = asset.localPath.toLowerCase();
  return originalName.includes("mask") || localPath.includes("-mask.") || localPath.includes("\\mask");
}

function formatTimestamp(value?: string) {
  if (!value) return "未知";
  return new Date(value).toLocaleString();
}

function humanizeStatus(status: string) {
  if (status === "queued") return "排队中";
  if (status === "running") return "运行中";
  if (status === "succeeded") return "已成功";
  if (status === "failed") return "已失败";
  return status;
}

function humanizeStage(stage?: string) {
  if (!stage) return "日志";
  if (stage === "upload_completed") return "素材已上传";
  if (stage === "job_queued") return "任务已入队";
  if (stage === "job_started") return "任务开始执行";
  if (stage === "job_succeeded") return "任务执行成功";
  if (stage === "job_failed") return "任务执行失败";
  return stage;
}

function handleAssetDragStart(event: ReactDragEvent<HTMLElement>, asset: MediaAsset) {
  event.dataTransfer.setData("application/aigc-room-asset", JSON.stringify(asset));
  event.dataTransfer.effectAllowed = "copy";
}

function renderAssetPreview(asset: MediaAsset, options?: { compact?: boolean }) {
  const preview = getAssetPreviewUrl(asset);
  if (!preview) return null;
  const compact = options?.compact ?? false;

  return (
    <button
      key={asset.id}
      type="button"
      draggable
      onDragStart={(event) => handleAssetDragStart(event, asset)}
      className={[
        "group relative aspect-square overflow-hidden rounded-2xl border border-white/8 bg-[#0b0f15] text-left",
        compact ? "w-[170px]" : "w-full",
      ].join(" ")}
      title="拖拽到画布即可生成节点"
    >
      {asset.kind === "video" ? (
        <video
          src={asset.url ?? preview}
          className="h-full w-full bg-black object-cover transition duration-200 group-hover:scale-[1.02]"
          muted
          loop
          autoPlay
          playsInline
        />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={preview} alt="" className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.02]" />
      )}
      <div className="absolute inset-x-2 bottom-2 rounded-full border border-black/20 bg-black/55 px-2 py-1 text-center text-[11px] text-white/88 backdrop-blur-sm">
        拖拽到画布生成节点
      </div>
    </button>
  );
}

function renderJobPreview(job: GenerationJob) {
  if (job.outputText) {
    return (
      <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded-2xl border border-white/8 bg-[#0b0f15] p-3 text-xs leading-6 text-white/70">
        {job.outputText}
      </pre>
    );
  }

  if (!job.outputAssets?.length) {
    return <div className="rounded-2xl border border-white/8 bg-[#0b0f15] p-3 text-xs text-white/35">暂时还没有输出结果。</div>;
  }

  return <div className="grid grid-cols-2 gap-2">{job.outputAssets.map((asset) => renderAssetPreview(asset))}</div>;
}

function renderUploadPreview(asset: MediaAsset) {
  return (
    <div className="space-y-3">
      {renderAssetPreview(asset, { compact: true })}
      <div className="text-xs text-white/38">
        已保存到 data/{asset.localPath}
      </div>
    </div>
  );
}

export function HistorySidebar({ jobs, uploads, logs, onRefresh, projectSpendUsd = 0, starredNodes = [] }: Props) {
  const [activeTab, setActiveTab] = useState<"all" | "starred">("all");
  const taskItems = [
    ...jobs.map((job) => ({
      type: "job" as const,
      createdAt: job.createdAt,
      job,
    })),
    ...uploads.map((asset) => ({
      type: "upload" as const,
      createdAt: asset.createdAt ?? "",
      asset,
    })),
  ]
    .sort((left, right) => +new Date(right.createdAt) - +new Date(left.createdAt))
    .slice(0, 18);
  const starredMediaNodes = starredNodes.filter((node) => node.data.media);

  return (
    <aside className="relative z-30 flex w-[360px] shrink-0 flex-col border-l border-white/8 bg-[#11151c] shadow-[-18px_0_60px_rgba(0,0,0,0.35)]">
      <div className="border-b border-white/8 px-5 py-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-white">历史与日志</div>
            <div className="mt-1 text-xs text-amber-200/90">本项目已使用 ${projectSpendUsd.toFixed(4)}</div>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="rounded-full border border-white/10 bg-white/[0.04] p-2 text-white/60 transition hover:bg-white/[0.08] hover:text-white"
          >
            <Clock3 className="size-4" />
          </button>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-1 rounded-full border border-white/8 bg-white/[0.03] p-1">
          <button
            type="button"
            onClick={() => setActiveTab("all")}
            className={[
              "rounded-full px-3 py-1.5 text-xs transition",
              activeTab === "all"
                ? "bg-[#f3b33d] text-[#111318]"
                : "text-white/55 hover:bg-white/[0.06] hover:text-white",
            ].join(" ")}
          >
            全部
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("starred")}
            className={[
              "rounded-full px-3 py-1.5 text-xs transition",
              activeTab === "starred"
                ? "bg-[#f3b33d] text-[#111318]"
                : "text-white/55 hover:bg-white/[0.06] hover:text-white",
            ].join(" ")}
          >
            收藏
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {activeTab === "starred" ? (
          <div className="border-b border-white/8 px-5 py-4">
            <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.24em] text-white/35">
              <Star className="size-4" />
              <span>收藏</span>
            </div>
            <div className="space-y-3">
              {starredMediaNodes.length ? (
                starredMediaNodes.map((node) => (
                  <div key={node.id} className="rounded-[24px] border border-white/8 bg-white/[0.03] p-4">
                    <div className="mb-3 flex items-start justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold text-white">{node.data.title}</div>
                        <div className="mt-1 text-xs text-white/38">{node.data.kind === "video" ? "视频节点" : "图片节点"}</div>
                      </div>
                      <span className="rounded-full bg-amber-500/18 px-2.5 py-1 text-[11px] font-medium text-amber-200">
                        已收藏
                      </span>
                    </div>
                    {node.data.media ? renderAssetPreview(node.data.media) : null}
                  </div>
                ))
              ) : (
                <div className="rounded-[24px] border border-dashed border-white/12 bg-[#0d1117] px-4 py-4 text-sm leading-6 text-white/38">
                  暂无收藏节点。
                </div>
              )}
            </div>
          </div>
        ) : null}
        {activeTab === "all" ? (
        <div className="border-b border-white/8 px-5 py-4">
          <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.24em] text-white/35">
            <Sparkles className="size-4" />
            <span>任务</span>
          </div>
          <div className="space-y-3">
            {taskItems.length ? (
              taskItems.map((item) =>
                item.type === "job" ? (
                  <div key={item.job.id} className="rounded-[24px] border border-white/8 bg-white/[0.03] p-4">
                    <div className="mb-2 flex items-start justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold text-white">{item.job.modelId}</div>
                        <div className="mt-1 text-xs text-white/38">{formatTimestamp(item.job.createdAt)}</div>
                      </div>
                      <span
                        className={[
                          "rounded-full px-2.5 py-1 text-[11px] font-medium",
                          item.job.status === "succeeded"
                            ? "bg-emerald-500/18 text-emerald-200"
                            : item.job.status === "failed"
                              ? "bg-red-500/18 text-red-200"
                              : "bg-amber-500/18 text-amber-200",
                        ].join(" ")}
                      >
                        {humanizeStatus(item.job.status)}
                      </span>
                    </div>
                    <p className="mb-3 line-clamp-3 text-sm leading-6 text-white/62">{item.job.prompt}</p>
                    {item.job.status === "running" && item.job.kind === "video" ? (
                      <div className="mb-3 h-1 w-full overflow-hidden rounded-full bg-white/10">
                        <div
                          className="h-full rounded-full bg-amber-400/70 transition-[width] duration-500"
                          style={{
                            width: `${Math.max(
                              5,
                              Math.min(
                                100,
                                typeof item.job.metadata?.progressPct === "number"
                                  ? item.job.metadata.progressPct
                                  : 5,
                              ),
                            )}%`,
                          }}
                        />
                      </div>
                    ) : null}
                    {renderJobPreview(item.job)}
                    {item.job.estimatedCostUsd ? (
                      <div className="mt-3 text-xs text-white/38">预计费用：${item.job.estimatedCostUsd}</div>
                    ) : null}
                    {item.job.errorMessage ? (
                      <div className="mt-3 rounded-2xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs text-red-100">
                        {item.job.errorMessage}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div key={item.asset.id} className="rounded-[24px] border border-white/8 bg-white/[0.03] p-4">
                    <div className="mb-3 flex items-start justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold text-white">{item.asset.originalName}</div>
                        <div className="mt-1 text-xs text-white/38">{formatTimestamp(item.asset.createdAt)}</div>
                      </div>
                      <span className="rounded-full bg-sky-500/18 px-2.5 py-1 text-[11px] font-medium text-sky-200">
                        {isMaskAsset(item.asset) ? "遮罩已创建" : "已上传"}
                      </span>
                    </div>
                    {renderUploadPreview(item.asset)}
                  </div>
                ),
              )
            ) : (
              <div className="rounded-[24px] border border-dashed border-white/12 bg-[#0d1117] px-4 py-4 text-sm leading-6 text-white/38">
                暂无任务或上传历史。
              </div>
            )}
          </div>
        </div>
        ) : null}

        {activeTab === "all" ? (
        <div className="px-5 py-4">
          <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.24em] text-white/35">
            <Clock3 className="size-4" />
            <span>日志</span>
          </div>
          <div className="space-y-3">
            {logs.length ? (
              [...logs].reverse().slice(0, 18).map((line, index) => (
                <div key={`${line.jobId ?? "log"}-${index}`} className="rounded-[22px] border border-white/8 bg-white/[0.03] px-4 py-3 text-sm text-white/62">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-medium text-white">
                      {typeof line.stage === "string" && line.stage === "upload_completed" && (
                        (typeof line.originalName === "string" && line.originalName.toLowerCase().includes("mask")) ||
                        (typeof line.localPath === "string" &&
                          (line.localPath.toLowerCase().includes("-mask.") || line.localPath.toLowerCase().includes("\\mask")))
                      )
                        ? "遮罩已创建"
                        : humanizeStage(typeof line.stage === "string" ? line.stage : undefined)}
                    </span>
                    <span className="text-xs text-white/35">{formatTimestamp(typeof line.timestamp === "string" ? line.timestamp : undefined)}</span>
                  </div>
                  <div className="mt-1 text-xs text-white/38">
                    {String((line.originalName as string | undefined) ?? line.modelId ?? "未知模型")}
                    {typeof line.sampleCount === "number" ? ` · ${line.sampleCount} 个样本` : ""}
                    {line.mode ? ` · ${line.mode === "mock" ? "模拟" : "真实 Vertex"}` : ""}
                  </div>
                  {line.error ? (
                    <div className="mt-2 rounded-2xl border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs text-red-100">
                      {String(line.error)}
                    </div>
                  ) : null}
                </div>
              ))
            ) : (
              <div className="rounded-[24px] border border-dashed border-white/12 bg-[#0d1117] px-4 py-4 text-sm leading-6 text-white/38">
                生成任务入队后，这里会显示对应日志。
              </div>
            )}
          </div>
        </div>
        ) : null}
      </div>
    </aside>
  );
}
