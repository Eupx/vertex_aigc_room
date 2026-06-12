"use client";

import { useCallback, type MouseEvent } from "react";
import { Handle, Position, type NodeProps } from "reactflow";
import { Clapperboard, Download, Zap } from "lucide-react";
import type { ScriptShot, WorkspaceNodeData } from "@/lib/types";

function ShotRow({ shot }: { shot: ScriptShot }) {
  const deployed = Boolean(shot.imageNodeId);

  return (
    <tr className="border-t border-white/[0.06] transition-colors hover:bg-white/[0.025]">
      <td className="whitespace-nowrap px-3 py-2 font-mono text-xs tabular-nums text-white/42">
        {String(shot.shotIndex).padStart(2, "0")}
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-xs text-white/56">
        {shot.durationSeconds}s
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-xs text-white/40">
        {shot.shotType}
      </td>
      <td className="max-w-[160px] truncate px-3 py-2 text-xs text-white/75" title={shot.description}>
        {shot.description}
      </td>
      <td className="max-w-[210px] truncate px-3 py-2 font-mono text-[10px] text-[#4fd7c5]/75" title={shot.firstFramePrompt}>
        {shot.firstFramePrompt}
      </td>
      <td className="max-w-[210px] truncate px-3 py-2 font-mono text-[10px] text-[#f3b33d]/75" title={shot.videoPrompt}>
        {shot.videoPrompt}
      </td>
      <td className="whitespace-nowrap px-3 py-2">
        <span
          className={[
            "rounded-full border px-1.5 py-0.5 text-[10px]",
            deployed
              ? "border-emerald-500/25 bg-emerald-500/15 text-emerald-300"
              : "border-white/10 bg-white/[0.04] text-white/28",
          ].join(" ")}
        >
          {deployed ? "已部署" : "待部署"}
        </span>
      </td>
    </tr>
  );
}

export function ScriptNodeView({ id, data, selected }: NodeProps<WorkspaceNodeData>) {
  const shots: ScriptShot[] = Array.isArray(data.metadata?.shots) ? (data.metadata.shots as ScriptShot[]) : [];
  const totalDuration = shots.reduce((sum, shot) => sum + (shot.durationSeconds ?? 0), 0);
  const deployedCount = shots.filter((shot) => Boolean(shot.imageNodeId)).length;
  const isFullyDeployed = shots.length > 0 && deployedCount === shots.length;

  const handleActivate = useCallback(() => data.onActivate(id), [data, id]);
  const handleDeploy = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      data.onDeployScript?.(id);
    },
    [data, id],
  );
  const handleExportTimeline = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const payload = {
      title: typeof data.metadata?.scriptTitle === "string" ? data.metadata.scriptTitle : data.title,
      totalDurationSeconds: totalDuration,
      shots: shots.map((shot) => ({
        shotIndex: shot.shotIndex,
        title: shot.title,
        durationSeconds: shot.durationSeconds,
        imageNodeId: shot.imageNodeId ?? null,
        videoNodeId: shot.videoNodeId ?? null,
        firstFramePrompt: shot.firstFramePrompt,
        videoPrompt: shot.videoPrompt,
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${data.title || "script"}-timeline.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  return (
    <div
      className={["relative transition-opacity", data.searchMatch ? "animate-pulse" : ""].join(" ")}
      style={{
        width: data.renderWidth,
        height: data.renderHeight,
        opacity: data.searchDimmed ? 0.28 : 1,
      }}
      onPointerDown={handleActivate}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!left-0 !top-1/2 !z-20 !h-12 !w-12 !-translate-x-1/2 !-translate-y-1/2 !border-0 !bg-transparent"
      />

      <div className="absolute left-0 flex items-center gap-2 text-white/55" style={{ top: -28, zIndex: 10 }}>
        <Clapperboard className="size-[13px] shrink-0 text-[#f3b33d]" />
        <span className="max-w-[260px] truncate text-[13px]">{data.title || "剧本节点"}</span>
        <span className="shrink-0 whitespace-nowrap text-[11px] text-white/30">
          {shots.length} 个分镜 · {totalDuration}s
          {deployedCount > 0 && !isFullyDeployed ? ` · ${deployedCount}/${shots.length} 已部署` : ""}
        </span>
      </div>

      <div
        className="flex h-full w-full flex-col overflow-hidden rounded-xl border"
        style={{
          background: "#161a22",
          borderColor: data.searchMatch
            ? "rgba(79,215,197,0.82)"
            : selected
              ? "rgba(243,179,61,0.65)"
              : "rgba(255,255,255,0.09)",
          outline: data.searchMatch
            ? "2px solid rgba(79,215,197,0.35)"
            : selected
              ? "2px solid rgba(243,179,61,0.30)"
              : "2px solid transparent",
          outlineOffset: -1,
        }}
      >
        <div className="flex flex-none items-center justify-between gap-3 border-b border-white/[0.07] px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <Clapperboard className="size-4 shrink-0 text-[#f3b33d]" />
            <span className="truncate text-sm font-semibold text-white">
              {typeof data.metadata?.scriptTitle === "string" ? data.metadata.scriptTitle : "广告剧本方案"}
            </span>
            <span className="shrink-0 whitespace-nowrap rounded-full border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[11px] text-white/35">
              {shots.length} Shot · {totalDuration}s
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleExportTimeline}
              disabled={!shots.length}
              className="nodrag nopan inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-xs font-medium text-white/70 transition hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Download className="size-3.5" />
              导出时间线
            </button>
            <button
              type="button"
              onClick={handleDeploy}
              disabled={isFullyDeployed || !shots.length}
              className={[
                "nodrag nopan inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition active:scale-95",
                isFullyDeployed || !shots.length
                  ? "cursor-not-allowed border border-white/10 bg-white/[0.03] text-white/25"
                  : "bg-[#f3b33d] text-[#111] hover:bg-[#f7cc6a]",
              ].join(" ")}
            >
              <Zap className="size-3.5" />
              {isFullyDeployed ? "已全部部署" : deployedCount > 0 ? "继续部署" : "一键部署"}
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-auto">
          {shots.length === 0 ? (
            <div className="flex h-full items-center justify-center p-4 text-sm text-white/25">
              暂无分镜数据
            </div>
          ) : (
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="sticky top-0 z-10 bg-[#161a22]">
                  {["Shot", "时长", "景别", "画面描述", "首帧 Prompt", "视频 Prompt", "状态"].map((label) => (
                    <th key={label} className="border-b border-white/[0.06] px-3 py-2 text-[10px] font-normal uppercase tracking-[0.16em] text-white/28">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shots.map((shot) => (
                  <ShotRow key={shot.shotIndex} shot={shot} />
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        className="!right-0 !top-1/2 !z-20 !h-12 !w-12 !translate-x-1/2 !-translate-y-1/2 !border-0 !bg-transparent"
      />
    </div>
  );
}
