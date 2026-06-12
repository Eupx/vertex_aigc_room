"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Handle, NodeResizer, Position, type NodeProps } from "reactflow";
import { Clapperboard, Download, FileText, Grid2x2, Image as ImageIcon, LoaderCircle, Maximize2, Pause, Play, RotateCcw, Sparkles, Star, Upload, Video } from "lucide-react";
import type { GenerationHistoryEntry, WorkspaceNodeData } from "@/lib/types";
import { getAssetPreviewUrl, getGeneratorResolution, isLockedNode } from "@/lib/models";

const ICON_MAP = {
  text: FileText,
  image: ImageIcon,
  video: Video,
  script: Clapperboard,
  grid: Grid2x2,
} as const;

const DEFAULT_NODE_MIN = {
  text: { width: 320, height: 220 },
  image: { width: 240, height: 170 },
  video: { width: 260, height: 170 },
  script: { width: 520, height: 280 },
  grid: { width: 420, height: 320 },
} as const;

function getDefaultTitle(kind: WorkspaceNodeData["kind"]) {
  if (kind === "text") return "文本节点";
  if (kind === "script") return "剧本节点";
  if (kind === "grid") return "分镜网格";
  if (kind === "video") return "视频节点";
  return "图片节点";
}

function getStatusLabel(status: unknown) {
  if (status === "running") return "生成中";
  if (status === "failed") return "失败";
  if (status === "succeeded") return "已生成";
  return null;
}

function getStatusClass(status: unknown) {
  if (status === "running") return "border-amber-400/20 bg-amber-400/10 text-amber-100";
  if (status === "failed") return "border-red-400/20 bg-red-400/10 text-red-100";
  if (status === "succeeded") return "border-emerald-400/20 bg-emerald-400/10 text-emerald-100";
  return "border-white/10 bg-white/[0.04] text-white/60";
}

function HandleDot({ visible, side }: { visible: boolean; side: "left" | "right" }) {
  return (
    <div
      className="pointer-events-none absolute inset-0 flex items-center justify-center"
    >
      <div
        className="transition-all duration-150"
        style={{
          opacity: visible ? 1 : 0,
          transform: `translate(${side === "left" ? "-12px" : "12px"}, 0px) scale(1)`,
        }}
      >
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
          <circle cx="10" cy="10" r="9.35" fill="rgba(20,20,20,0.92)" />
          <circle cx="10" cy="10" r="9.35" stroke="rgba(255,255,255,0.72)" strokeWidth="1.2" />
          <path d="M10 6.5v7M6.5 10h7" stroke="rgba(255,255,255,0.78)" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </div>
    </div>
  );
}

function EmptyActionButton({
  icon,
  label,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className="nodrag inline-flex items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-white/90 transition hover:bg-white/[0.06]"
    >
      <span className="text-white/78">{icon}</span>
      <span>{label}</span>
    </button>
  );
}

export function WorkspaceNodeView({ id, data, selected }: NodeProps<WorkspaceNodeData>) {
  const [renaming, setRenaming] = useState(false);
  const [draftTitle, setDraftTitle] = useState(data.title);
  const [isVideoPlaying, setIsVideoPlaying] = useState(false);
  const [videoDuration, setVideoDuration] = useState(0);
  const [videoProgress, setVideoProgress] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const mediaFrameRef = useRef<HTMLDivElement | null>(null);
  const lastSyncedVideoSizeRef = useRef<string | null>(null);
  const lastSyncedImageSizeRef = useRef<string | null>(null);

  const Icon = ICON_MAP[data.kind] ?? ImageIcon;
  const previewUrl = getAssetPreviewUrl(data.media);
  const originalMediaUrl = data.media?.url ?? null;
  const displayMediaUrl = originalMediaUrl ?? previewUrl;
  const isMediaKind = data.kind === "image" || data.kind === "video";
  const locked = isLockedNode(data.metadata);
  const generationStatus = typeof data.metadata.generationStatus === "string" ? data.metadata.generationStatus : null;
  const generationHistory: GenerationHistoryEntry[] = Array.isArray(data.metadata.generationHistory)
    ? data.metadata.generationHistory.filter(
        (item): item is GenerationHistoryEntry =>
          Boolean(item) &&
          typeof item === "object" &&
          !Array.isArray(item) &&
          typeof (item as GenerationHistoryEntry).mediaAssetId === "string",
      )
    : [];
  const progressPct =
    typeof data.metadata.progressPct === "number" && Number.isFinite(data.metadata.progressPct)
      ? Math.max(5, Math.min(100, data.metadata.progressPct))
      : 5;
  const statusLabel = getStatusLabel(generationStatus);
  const syncMediaDimensions = data.onSyncMediaDimensions;
  const resolutionLabel = useMemo(() => {
    if (!isMediaKind) return null;
    if (data.media?.width && data.media?.height) {
      return `${data.media.width} × ${data.media.height}`;
    }
    return getGeneratorResolution(data.kind, data.metadata);
  }, [data.kind, data.media?.height, data.media?.width, data.metadata, isMediaKind]);

  const activateNode = useCallback(() => {
    data.onActivate(id);
  }, [data, id]);

  const openMediaPicker = useCallback(() => {
    if (data.kind !== "image" && data.kind !== "video") return;
    data.onOpenMediaPicker?.(id, data.kind);
  }, [data, id]);

  const downloadMedia = useCallback(() => {
    data.onDownloadMedia?.(id);
  }, [data, id]);

  const openFullscreen = useCallback(async () => {
    activateNode();
    const container = mediaFrameRef.current;
    if (!container || typeof container.requestFullscreen !== "function") return;
    try {
      await container.requestFullscreen();
    } catch {
      // ignore
    }
  }, [activateNode]);

  const toggleVideoPlayback = useCallback(() => {
    activateNode();
    const player = videoRef.current;
    if (!player) return;
    if (player.paused) {
      void player.play().catch(() => undefined);
      return;
    }
    player.pause();
  }, [activateNode]);

  useEffect(() => {
    const player = videoRef.current;
    if (!player) return;

    const syncVideoState = () => {
      const duration = Number.isFinite(player.duration) ? player.duration : 0;
      const currentTime = Number.isFinite(player.currentTime) ? player.currentTime : 0;
      setVideoDuration(duration);
      setVideoProgress(duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0);
      setIsVideoPlaying(!player.paused && !player.ended);

      const videoWidth = player.videoWidth;
      const videoHeight = player.videoHeight;
      if (videoWidth > 0 && videoHeight > 0) {
        const nextKey = `${videoWidth}x${videoHeight}`;
        if (lastSyncedVideoSizeRef.current !== nextKey) {
          lastSyncedVideoSizeRef.current = nextKey;
          syncMediaDimensions?.(id, videoWidth, videoHeight);
        }
      }
    };

    syncVideoState();
    player.addEventListener("loadedmetadata", syncVideoState);
    player.addEventListener("durationchange", syncVideoState);
    player.addEventListener("timeupdate", syncVideoState);
    player.addEventListener("play", syncVideoState);
    player.addEventListener("pause", syncVideoState);
    player.addEventListener("ended", syncVideoState);
    const frameId = requestAnimationFrame(syncVideoState);

    return () => {
      cancelAnimationFrame(frameId);
      player.removeEventListener("loadedmetadata", syncVideoState);
      player.removeEventListener("durationchange", syncVideoState);
      player.removeEventListener("timeupdate", syncVideoState);
      player.removeEventListener("play", syncVideoState);
      player.removeEventListener("pause", syncVideoState);
      player.removeEventListener("ended", syncVideoState);
    };
  }, [id, previewUrl, syncMediaDimensions]);

  useEffect(() => {
    const player = videoRef.current;
    if (!player) return;
    lastSyncedVideoSizeRef.current = null;
    const resetTimer = window.setTimeout(() => {
      player.pause();
      player.currentTime = 0;
      setIsVideoPlaying(false);
      setVideoDuration(0);
      setVideoProgress(0);
    }, 0);
    return () => window.clearTimeout(resetTimer);
  }, [previewUrl]);

  useEffect(() => {
    if (data.kind !== "image") return;
    const image = imageRef.current;
    if (!image) return;

    const syncImageState = () => {
      const imageWidth = image.naturalWidth;
      const imageHeight = image.naturalHeight;
      if (imageWidth > 0 && imageHeight > 0) {
        const nextKey = `${imageWidth}x${imageHeight}`;
        if (lastSyncedImageSizeRef.current !== nextKey) {
          lastSyncedImageSizeRef.current = nextKey;
          syncMediaDimensions?.(id, imageWidth, imageHeight);
        }
      }
    };

    if (image.complete) {
      syncImageState();
    }

    image.addEventListener("load", syncImageState);
    const frameId = requestAnimationFrame(syncImageState);

    return () => {
      cancelAnimationFrame(frameId);
      image.removeEventListener("load", syncImageState);
    };
  }, [data.kind, id, previewUrl, syncMediaDimensions]);

  useEffect(() => {
    if (data.kind !== "image") return;
    lastSyncedImageSizeRef.current = null;
  }, [data.kind, previewUrl]);

  const metadataRole = typeof data.metadata.role === "string" ? data.metadata.role : null;
  const mediaPath = typeof data.media?.localPath === "string" ? data.media.localPath : "";
  const hasGeneratedOutput =
    data.kind !== "text" &&
    Boolean(previewUrl) &&
    (
      generationStatus === "succeeded" ||
      Boolean(data.generationJobId) ||
      (metadataRole !== null && metadataRole.startsWith("generated")) ||
      /[\\/](generated)[\\/]/i.test(mediaPath)
    );

  const shellWidth = data.renderWidth;
  const shellHeight = data.renderHeight;
  const showHandle = selected;
  const showFloatingUpload = selected && data.kind !== "text" && !displayMediaUrl;

  return (
    <div
      className={[
        "node-shell relative h-full min-w-0 transition-opacity",
        data.searchMatch ? "animate-pulse" : "",
      ].join(" ")}
      style={{
        overflow: "visible",
        width: "fit-content",
        opacity: data.searchDimmed ? 0.28 : 1,
      }}
    >
      <div
        className="node-floating-ui absolute left-0 origin-bottom-left transition-[transform,opacity] duration-150 ease-out"
        style={{ top: -28, zIndex: 10 }}
      >
        <div
          className="flex h-6 min-w-0 items-center justify-between gap-2 text-white/56"
          style={{ width: shellWidth, maxWidth: shellWidth }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className="flex shrink-0 items-center">
              <Icon className="size-[14px] text-white/62" />
            </span>
            {renaming ? (
              <input
                autoFocus
                value={draftTitle}
                onChange={(event) => setDraftTitle(event.target.value)}
                onFocus={activateNode}
                onBlur={() => {
                  setRenaming(false);
                  data.onRename(id, draftTitle.trim() || getDefaultTitle(data.kind));
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    setRenaming(false);
                    data.onRename(id, draftTitle.trim() || getDefaultTitle(data.kind));
                  }
                  if (event.key === "Escape") {
                    setRenaming(false);
                    setDraftTitle(data.title);
                  }
                }}
                onMouseDown={(event) => event.stopPropagation()}
                className="nodrag w-[180px] rounded-md border border-white/12 bg-[#171717] px-2 py-1 text-[13px] text-white outline-none"
              />
            ) : (
              <button
                type="button"
                onMouseDown={(event) => {
                  event.stopPropagation();
                  activateNode();
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  activateNode();
                  setDraftTitle(data.title);
                  setRenaming(true);
                }}
                className="nodrag block max-w-[220px] truncate text-left text-[13px] text-white/72"
                title={data.title || getDefaultTitle(data.kind)}
              >
                {data.title || getDefaultTitle(data.kind)}
              </button>
            )}
          </div>
          {resolutionLabel ? (
            <span className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-white/42" title={resolutionLabel}>
              {resolutionLabel}
            </span>
          ) : null}
          {generationHistory.length > 0 ? (
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  setHistoryOpen((current) => !current);
                }}
                className="nodrag nopan inline-flex h-6 items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-1.5 text-[11px] text-white/58 transition hover:bg-white/[0.08] hover:text-white"
                title="生成版本历史"
              >
                <RotateCcw className="size-3" />
                {generationHistory.length}
              </button>
              {historyOpen ? (
                <div
                  className="nodrag nopan absolute right-0 top-7 z-40 w-[190px] rounded-xl border border-white/10 bg-[#14181f]/96 p-2 shadow-[0_18px_50px_rgba(0,0,0,0.42)] backdrop-blur-xl"
                  onClick={(event) => event.stopPropagation()}
                >
                  <div className="px-2 pb-1 text-[10px] uppercase tracking-[0.18em] text-white/35">
                    历史版本
                  </div>
                  <div className="space-y-1">
                    {generationHistory.map((entry, index) => (
                      <button
                        key={`${entry.mediaAssetId}-${index}`}
                        type="button"
                        onClick={() => {
                          data.onRestoreMediaVersion?.(id, entry.mediaAssetId);
                          setHistoryOpen(false);
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-white/66 transition hover:bg-white/[0.06] hover:text-white"
                      >
                        <span>版本 {index + 1}</span>
                        <span className="max-w-[82px] truncate font-mono text-[10px] text-white/32">
                          {entry.mediaAssetId}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
          {data.kind !== "text" && data.kind !== "script" && data.kind !== "grid" ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                data.onToggleStarred?.(id);
              }}
              className={[
                "nodrag nopan flex size-6 shrink-0 items-center justify-center rounded-md transition hover:bg-white/[0.08]",
                data.metadata.starred === true ? "text-[#f3b33d]" : "text-white/28 hover:text-white/70",
              ].join(" ")}
              aria-label={data.metadata.starred === true ? "取消收藏" : "收藏节点"}
            >
              <Star className="size-3.5" fill={data.metadata.starred === true ? "currentColor" : "none"} />
            </button>
          ) : null}
        </div>
      </div>

      {showFloatingUpload ? (
        <div
          className="node-floating-ui nodrag nowheel nopan absolute left-1/2 origin-bottom -translate-x-1/2 transition-[transform,opacity] duration-150 ease-out"
          style={{ bottom: `calc(100% + 12px)`, zIndex: 20 }}
        >
          <div className="flex items-center rounded-lg border border-white/10 bg-[#262626] p-[2px] shadow-[0_8px_24px_rgba(0,0,0,0.35)] backdrop-blur-xl">
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                openMediaPicker();
              }}
              className="text-white flex h-6 items-center gap-1 rounded-md px-2 text-xs transition-colors hover:bg-white/10"
            >
              <Upload className="size-3.5" />
              <span>上传</span>
            </button>
          </div>
        </div>
      ) : null}

      <Handle
        type="target"
        position={Position.Left}
        className="!left-0 !top-1/2 !z-20 !h-12 !w-12 !min-h-12 !min-w-12 !-translate-x-1/2 !-translate-y-1/2 !overflow-visible !border-0 !bg-transparent"
      >
        <HandleDot visible={showHandle} side="left" />
      </Handle>

      <NodeResizer
        minWidth={DEFAULT_NODE_MIN[data.kind].width}
        minHeight={DEFAULT_NODE_MIN[data.kind].height}
        isVisible={selected && !locked}
        keepAspectRatio={data.kind !== "text"}
        lineStyle={{ borderColor: "rgba(255, 255, 255, 0.58)", borderWidth: 1 }}
        handleStyle={{ background: "#111", borderColor: "rgba(255,255,255,0.92)", width: 10, height: 10, borderWidth: 1 }}
        onResize={(_, params) => data.onResize(id, params.width, params.height)}
        onResizeEnd={(_, params) => data.onResizeEnd(id, params.width, params.height)}
      />

      <div
        className="group relative overflow-visible rounded-xl"
        style={{
          width: shellWidth,
          height: shellHeight,
          background: data.kind === "text" ? "#171717" : "transparent",
        }}
      >
        {data.kind === "text" ? (
          <div
            className="h-full rounded-xl border bg-[#171717] transition-[outline-color,border-color] duration-150"
            style={{
              borderColor: "rgba(255,255,255,0.12)",
              outlineStyle: "solid",
              outlineWidth: 2,
              outlineColor: data.searchMatch
                ? "rgba(79,215,197,0.92)"
                : selected
                  ? "rgba(255,255,255,0.66)"
                  : "transparent",
              outlineOffset: -1,
            }}
          >
            <div className="h-full px-4 py-4">
              <textarea
                key={`${id}:${data.prompt ?? ""}`}
                defaultValue={data.prompt ?? ""}
                placeholder="写下文本内容、脚本、旁白或提示词..."
                onFocus={activateNode}
                onBlur={(event) => data.onPromptChange(id, event.currentTarget.value)}
                onMouseDown={(event) => event.stopPropagation()}
                className="nodrag h-full min-h-[132px] w-full resize-none bg-transparent text-[15px] font-medium leading-7 text-white outline-none placeholder:text-white/22"
              />
            </div>
          </div>
        ) : displayMediaUrl ? (
          <div className="absolute inset-0 overflow-visible rounded-xl">
            <div
              ref={mediaFrameRef}
              className="absolute inset-0 overflow-hidden rounded-xl border"
              style={{
                borderColor: "rgba(255,255,255,0.12)",
                outlineStyle: "solid",
                outlineWidth: 2,
                outlineColor: data.searchMatch
                  ? "rgba(79,215,197,0.92)"
                  : selected
                    ? "rgba(255,255,255,0.66)"
                    : "transparent",
                outlineOffset: -1,
                background: "#171717",
                cursor: "default",
              }}
              onPointerDown={activateNode}
            >
              <div className="h-full w-full p-1.5">
                {data.kind === "video" ? (
                  <>
                      <video
                        ref={videoRef}
                        src={displayMediaUrl}
                      className="pointer-events-none h-full w-full rounded-[16px] bg-black object-contain"
                      playsInline
                      preload="metadata"
                      controls={false}
                      controlsList="nodownload noplaybackrate nofullscreen"
                      disablePictureInPicture
                    />
                    <div className="pointer-events-none absolute inset-0 rounded-[16px] bg-gradient-to-b from-black/0 via-transparent to-black/10" />
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 p-4">
                      <div className="h-1.5 overflow-hidden rounded-full bg-white/16">
                        <div
                          className="h-full rounded-full bg-white/88 transition-[width] duration-150 ease-out"
                          style={{ width: `${videoProgress * 100}%` }}
                        />
                      </div>
                      {videoDuration > 0 ? (
                        <div className="mt-1 text-right text-[11px] tabular-nums text-white/62">
                          {Math.floor(videoDuration)}s
                        </div>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        toggleVideoPlayback();
                      }}
                      className="nodrag nopan absolute left-1/2 top-1/2 z-20 flex size-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/58 text-white shadow-[0_8px_28px_rgba(0,0,0,0.35)] backdrop-blur-md transition hover:bg-black/72"
                      aria-label={isVideoPlaying ? "暂停视频" : "播放视频"}
                    >
                      {isVideoPlaying ? <Pause className="size-6" fill="currentColor" /> : <Play className="ml-0.5 size-6" fill="currentColor" />}
                    </button>
                  </>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    ref={imageRef}
                    src={displayMediaUrl}
                    alt=""
                    draggable={false}
                    onMouseDown={activateNode}
                    className="h-full w-full rounded-[16px] bg-[#111] object-contain"
                  />
                )}
              </div>
            </div>
            <div className="pointer-events-none absolute inset-0">
              <div className="pointer-events-auto absolute right-2 top-2 z-20 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    void openFullscreen();
                  }}
                  className="nodrag nopan flex size-9 items-center justify-center rounded-lg bg-black/65 text-white transition hover:bg-black/80"
                  aria-label="全屏查看"
                >
                  <Maximize2 className="size-4" />
                </button>
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    if (hasGeneratedOutput) {
                      downloadMedia();
                      return;
                    }
                    openMediaPicker();
                  }}
                  className="nodrag nopan flex size-9 items-center justify-center rounded-lg bg-black/65 text-white transition hover:bg-black/80"
                  aria-label={hasGeneratedOutput ? "下载到本地" : "替换素材"}
                >
                  {hasGeneratedOutput ? <Download className="size-4" /> : <Upload className="size-4" />}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div
            className="flex h-full flex-col items-center justify-center rounded-xl border px-6"
            style={{
              background: "#262626",
              borderColor: "rgba(255,255,255,0.12)",
              outlineStyle: "solid",
              outlineWidth: 2,
              outlineColor: data.searchMatch
                ? "rgba(79,215,197,0.92)"
                : selected
                  ? "rgba(255,255,255,0.66)"
                  : "transparent",
              outlineOffset: -1,
            }}
          >
            <div className="mb-4 text-white/24">
              <Icon className="size-[84px]" strokeWidth={1.4} />
            </div>
            <div className="w-full max-w-[220px]">
              <div className="mb-2 text-sm text-white/45">可直接开始：</div>
              <div className="flex flex-col items-start gap-1">
                <EmptyActionButton
                  icon={<Upload className="size-4" />}
                  label="上传素材"
                  onClick={openMediaPicker}
                />
                <EmptyActionButton
                  icon={<Sparkles className="size-4" />}
                  label={data.kind === "image" ? "开始出图" : "开始出片"}
                  onClick={activateNode}
                />
              </div>
            </div>
          </div>
        )}

        {statusLabel ? (
          <div className="absolute bottom-3 left-3 z-10">
            <span className={["rounded-full border px-2 py-0.5 text-[10px] font-medium", getStatusClass(generationStatus)].join(" ")}>
              {generationStatus === "running" ? <LoaderCircle className="mr-1 inline size-3 animate-spin" /> : null}
              {statusLabel}
            </span>
          </div>
        ) : null}
        {generationStatus === "running" && data.kind === "video" ? (
          <div className="absolute bottom-8 left-3 right-3 z-10">
            <div className="h-1 overflow-hidden rounded-full bg-white/15">
              <div
                className="h-full rounded-full bg-amber-400/60 transition-[width] duration-500"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        ) : null}
      </div>

      <Handle
        type="source"
        position={Position.Right}
        className="!right-0 !top-1/2 !z-20 !h-12 !w-12 !min-h-12 !min-w-12 !translate-x-1/2 !-translate-y-1/2 !overflow-visible !border-0 !bg-transparent"
      >
        <HandleDot visible={showHandle} side="right" />
      </Handle>
    </div>
  );
}
