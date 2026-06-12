"use client";

import { useCallback, type MouseEvent } from "react";
import { Handle, Position, type NodeProps } from "reactflow";
import { Grid2x2, Image as ImageIcon, Scissors, Sparkles, WandSparkles } from "lucide-react";
import type { GridCell, GridLayout, WorkspaceNodeData } from "@/lib/types";

function getCols(layout: GridLayout) {
  return layout === "4x4" ? 4 : layout === "3x3" ? 3 : 2;
}

export function GridNodeView({ id, data, selected }: NodeProps<WorkspaceNodeData>) {
  const layout = (data.metadata?.layout as GridLayout | undefined) ?? "2x2";
  const cols = getCols(layout);
  const cells: GridCell[] = Array.isArray(data.metadata?.gridCells)
    ? (data.metadata.gridCells as GridCell[])
    : [];
  const cellUrls = (data.metadata?.cellUrls ?? {}) as Record<string, string>;
  const generatedCount = cells.filter((cell) => Boolean(cell.imageAssetId)).length;
  const splitCount = cells.filter((cell) => Boolean(cell.imageNodeId)).length;

  const handleActivate = useCallback(() => data.onActivate(id), [data, id]);
  const handleGenerate = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      data.onDeployGrid?.(id);
    },
    [data, id],
  );
  const handleSplit = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      data.onSplitGrid?.(id);
    },
    [data, id],
  );
  const handleUpscale = useCallback(
    (event: MouseEvent<HTMLButtonElement>, cellIndex: number) => {
      event.stopPropagation();
      data.onUpscaleCell?.(id, cellIndex);
    },
    [data, id],
  );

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
        <Grid2x2 className="size-[13px] shrink-0 text-[#a78bfa]" />
        <span className="max-w-[260px] truncate text-[13px]">{data.title || "分镜网格"}</span>
        <span className="shrink-0 whitespace-nowrap text-[11px] text-white/30">
          {layout} · {generatedCount}/{cells.length || cols * cols} 已生成
        </span>
      </div>

      <div
        className="flex h-full w-full flex-col overflow-hidden rounded-xl border"
        style={{
          background: "#141821",
          borderColor: data.searchMatch
            ? "rgba(79,215,197,0.82)"
            : selected
              ? "rgba(167,139,250,0.68)"
              : "rgba(255,255,255,0.09)",
          outline: data.searchMatch
            ? "2px solid rgba(79,215,197,0.35)"
            : selected
              ? "2px solid rgba(167,139,250,0.30)"
              : "2px solid transparent",
          outlineOffset: -1,
        }}
      >
        <div className="flex flex-none items-center justify-between gap-3 border-b border-white/[0.07] px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <Grid2x2 className="size-4 shrink-0 text-[#a78bfa]" />
            <span className="truncate text-sm font-semibold text-white">
              {typeof data.metadata?.gridTitle === "string" ? data.metadata.gridTitle : "分镜网格"}
            </span>
            <span className="shrink-0 whitespace-nowrap rounded-full border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[11px] text-white/35">
              {generatedCount} 生成 · {splitCount} 拆分
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleGenerate}
              disabled={!cells.length}
              className="nodrag nopan inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#a78bfa] px-3 text-xs font-medium text-[#101018] transition hover:bg-[#c4b5fd] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Sparkles className="size-3.5" />
              一键生成
            </button>
            <button
              type="button"
              onClick={handleSplit}
              disabled={generatedCount === 0}
              className="nodrag nopan inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-xs font-medium text-white/70 transition hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Scissors className="size-3.5" />
              拆分节点
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-auto p-3">
          <div className="grid h-full min-h-[360px] gap-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {(cells.length ? cells : Array.from({ length: cols * cols }, (_, index) => ({
              cellIndex: index + 1,
              shotIndex: -1,
              shotTitle: `Cell ${index + 1}`,
              prompt: "",
              imageAssetId: null,
              imageNodeId: null,
              videoNodeId: null,
              upscaled: false,
            } satisfies GridCell))).map((cell) => {
              const url = cellUrls[String(cell.cellIndex)] ?? cellUrls[cell.cellIndex as unknown as string] ?? null;
              return (
                <div key={cell.cellIndex} className="relative overflow-hidden rounded-lg border border-white/[0.07] bg-[#0b0f15]">
                  {url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={url} alt="" draggable={false} className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full min-h-[92px] flex-col items-center justify-center gap-2 px-2 text-center text-white/26">
                      <ImageIcon className="size-7" />
                      <span className="line-clamp-2 text-[11px] leading-4">{cell.shotTitle}</span>
                    </div>
                  )}
                  <div className="absolute inset-x-0 top-0 flex items-center justify-between gap-1 bg-black/48 px-2 py-1 text-[10px] text-white/82 backdrop-blur-sm">
                    <span className="truncate">#{cell.cellIndex} {cell.shotTitle}</span>
                    {cell.upscaled ? <span className="shrink-0 text-emerald-300">2x</span> : null}
                  </div>
                  {cell.imageAssetId ? (
                    <button
                      type="button"
                      onClick={(event) => handleUpscale(event, cell.cellIndex)}
                      disabled={cell.upscaled}
                      className="nodrag nopan absolute bottom-2 right-2 inline-flex size-8 items-center justify-center rounded-lg bg-black/62 text-white transition hover:bg-black/78 disabled:cursor-not-allowed disabled:opacity-35"
                      title={cell.upscaled ? "已高清化" : "高清化此格"}
                      aria-label={cell.upscaled ? "已高清化" : "高清化此格"}
                    >
                      <WandSparkles className="size-4" />
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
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
