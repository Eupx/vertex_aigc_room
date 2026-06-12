"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Eraser, Paintbrush, RotateCcw, X } from "lucide-react";
import type { WorkspaceNode } from "@/lib/types";
import { getAssetPreviewUrl } from "@/lib/models";

type Props = {
  open: boolean;
  baseNode: WorkspaceNode | null;
  existingMaskNode: WorkspaceNode | null;
  onClose: () => void;
  onSave: (blob: Blob) => Promise<void> | void;
};

type LoadedImage = {
  element: HTMLImageElement;
  width: number;
  height: number;
};

function hasVisibleMaskPixels(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return false;
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index] > 0 || pixels[index + 1] > 0 || pixels[index + 2] > 0) {
      return true;
    }
  }
  return false;
}

function loadImageElement(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const nextImage = new Image();
    nextImage.crossOrigin = "anonymous";
    nextImage.onload = () => resolve(nextImage);
    nextImage.onerror = () => reject(new Error("加载图片失败。"));
    nextImage.src = src;
  });
}

async function loadImageFromSource(src: string) {
  try {
    const response = await fetch(src, {
      credentials: "omit",
      mode: "cors",
      cache: "no-store",
    });
    if (!response.ok) {
      throw new Error("加载图片失败。");
    }
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    try {
      const image = await loadImageElement(objectUrl);
      return {
        element: image,
        width: image.naturalWidth || image.width,
        height: image.naturalHeight || image.height,
      } satisfies LoadedImage;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    const image = await loadImageElement(src);
    return {
      element: image,
      width: image.naturalWidth || image.width,
      height: image.naturalHeight || image.height,
    } satisfies LoadedImage;
  }
}

async function exportCanvasToBlob(canvas: HTMLCanvasElement) {
  if ("convertToBlob" in canvas && typeof canvas.convertToBlob === "function") {
    try {
      return await canvas.convertToBlob({ type: "image/png" });
    } catch {
      // fall back to toBlob below
    }
  }

  return await new Promise<Blob>((resolve, reject) => {
    try {
      canvas.toBlob((result) => {
        if (result) {
          resolve(result);
          return;
        }
        try {
          const dataUrl = canvas.toDataURL("image/png");
          fetch(dataUrl)
            .then((response) => response.blob())
            .then(resolve)
            .catch(() => reject(new Error("导出遮罩失败。")));
        } catch {
          reject(new Error("导出遮罩失败。"));
        }
      }, "image/png");
    } catch {
      reject(new Error("导出遮罩失败。"));
    }
  });
}

function paintPreviewCanvas(
  previewCanvas: HTMLCanvasElement,
  baseImage: HTMLImageElement,
  maskCanvas: HTMLCanvasElement,
  width: number,
  height: number,
) {
  previewCanvas.width = width;
  previewCanvas.height = height;

  const ctx = previewCanvas.getContext("2d");
  if (!ctx) return;

  ctx.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
  ctx.drawImage(baseImage, 0, 0, previewCanvas.width, previewCanvas.height);

  ctx.save();
  ctx.globalAlpha = 0.42;
  ctx.drawImage(maskCanvas, 0, 0, previewCanvas.width, previewCanvas.height);
  ctx.restore();

  ctx.save();
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.font = "12px sans-serif";
  ctx.fillText("??????????????????", 14, previewCanvas.height - 14);
  ctx.restore();
}

export function MaskPainterModal({ open, baseNode, existingMaskNode, onClose, onSave }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pointerActiveRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const userHasEditedRef = useRef(false);

  const [baseImage, setBaseImage] = useState<LoadedImage | null>(null);
  const [displaySize, setDisplaySize] = useState({ width: 0, height: 0 });
  const [brushSize, setBrushSize] = useState(28);
  const [tool, setTool] = useState<"draw" | "erase">("draw");
  const [saving, setSaving] = useState(false);

  const baseImageUrl = baseNode?.data.media?.url ?? getAssetPreviewUrl(baseNode?.data.media ?? null);
  const existingMaskUrl =
    existingMaskNode?.data.media?.url ?? getAssetPreviewUrl(existingMaskNode?.data.media ?? null);

  const renderPreview = useCallback(() => {
    const previewCanvas = canvasRef.current;
    const maskCanvas = maskCanvasRef.current;
    if (!previewCanvas || !maskCanvas || !baseImage || displaySize.width <= 0 || displaySize.height <= 0) {
      return;
    }

    previewCanvas.width = displaySize.width;
    previewCanvas.height = displaySize.height;

    const ctx = previewCanvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
    ctx.drawImage(baseImage.element, 0, 0, previewCanvas.width, previewCanvas.height);

    ctx.save();
    ctx.globalAlpha = 0.42;
    ctx.drawImage(maskCanvas, 0, 0, previewCanvas.width, previewCanvas.height);
    ctx.restore();

    ctx.save();
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.font = "12px sans-serif";
    ctx.fillText("白色区域会被编辑，黑色区域保持不变。", 14, previewCanvas.height - 14);
    ctx.restore();
  }, [baseImage, displaySize.height, displaySize.width]);

  useEffect(() => {
    if (!open || !baseImageUrl) {
      setBaseImage(null);
      setDisplaySize({ width: 0, height: 0 });
      maskCanvasRef.current = null;
      userHasEditedRef.current = false;
      return;
    }

    let cancelled = false;

    void (async () => {
      try {
        const loadedBase = await loadImageFromSource(baseImageUrl);
        if (cancelled) return;
        setBaseImage(loadedBase);

        const maxWidth = Math.min(window.innerWidth - 200, 820);
        const maxHeight = Math.min(window.innerHeight - 220, 500);
        const ratio = loadedBase.width / Math.max(loadedBase.height, 1);
        let width = maxWidth;
        let height = Math.round(width / ratio);
        if (height > maxHeight) {
          height = maxHeight;
          width = Math.round(height * ratio);
        }
        setDisplaySize({ width, height });

        userHasEditedRef.current = false;

        const maskCanvas = document.createElement("canvas");
        maskCanvas.width = loadedBase.width;
        maskCanvas.height = loadedBase.height;
        const maskCtx = maskCanvas.getContext("2d");
        if (!maskCtx) {
          throw new Error("无法初始化遮罩画布。");
        }
        maskCtx.fillStyle = "#000";
        maskCtx.fillRect(0, 0, maskCanvas.width, maskCanvas.height);

        if (!cancelled) {
          maskCanvasRef.current = maskCanvas;
        }

        if (existingMaskUrl) {
          try {
            const loadedMask = await loadImageFromSource(existingMaskUrl);
            if (!cancelled && !userHasEditedRef.current && !hasVisibleMaskPixels(maskCanvas)) {
              maskCtx.drawImage(loadedMask.element, 0, 0, maskCanvas.width, maskCanvas.height);
              const previewCanvas = canvasRef.current;
              if (previewCanvas) {
                paintPreviewCanvas(previewCanvas, loadedBase.element, maskCanvas, width, height);
              }
            }
          } catch {
            // keep a blank mask if loading the previous one fails
          }
        }
      } catch {
        if (!cancelled) {
          setBaseImage(null);
          setDisplaySize({ width: 0, height: 0 });
          maskCanvasRef.current = null;
        }
      }
    })();

    return () => {
      cancelled = true;
      pointerActiveRef.current = false;
      lastPointRef.current = null;
    };
  }, [baseImageUrl, existingMaskUrl, open]);

  useEffect(() => {
    renderPreview();
  }, [renderPreview]);

  const stopDrawing = useCallback(() => {
    pointerActiveRef.current = false;
    activePointerIdRef.current = null;
    lastPointRef.current = null;
  }, []);

  const drawAt = useCallback(
    (clientX: number, clientY: number) => {
      const previewCanvas = canvasRef.current;
      const maskCanvas = maskCanvasRef.current;
      if (!previewCanvas) return;
      if (!maskCanvas || displaySize.width <= 0 || displaySize.height <= 0) {
        return;
      }

      const bounds = previewCanvas.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) {
        return;
      }

      const nextX = ((clientX - bounds.left) / bounds.width) * maskCanvas.width;
      const nextY = ((clientY - bounds.top) / bounds.height) * maskCanvas.height;
      if (!Number.isFinite(nextX) || !Number.isFinite(nextY)) {
        return;
      }

      const ctx = maskCanvas.getContext("2d");
      if (!ctx) {
        return;
      }

      const scale = maskCanvas.width / bounds.width;
      const radius = Math.max(1, (brushSize * scale) / 2);

      ctx.globalCompositeOperation = "source-over";
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.lineWidth = radius * 2;
      ctx.strokeStyle = tool === "draw" ? "#fff" : "#000";
      ctx.fillStyle = tool === "draw" ? "#fff" : "#000";

      const lastPoint = lastPointRef.current;
      if (lastPoint) {
        ctx.beginPath();
        ctx.moveTo(lastPoint.x, lastPoint.y);
        ctx.lineTo(nextX, nextY);
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(nextX, nextY, radius, 0, Math.PI * 2);
      ctx.fill();

      userHasEditedRef.current = true;
      lastPointRef.current = { x: nextX, y: nextY };
      renderPreview();
    },
    [brushSize, displaySize.height, displaySize.width, renderPreview, tool],
  );

  useEffect(() => {
    if (!open || !baseImage || displaySize.width <= 0 || displaySize.height <= 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handlePointerDown = (event: PointerEvent) => {
      event.preventDefault();
      event.stopPropagation();
      pointerActiveRef.current = true;
      activePointerIdRef.current = event.pointerId;
      lastPointRef.current = null;
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // ignore
      }
      drawAt(event.clientX, event.clientY);
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (!pointerActiveRef.current) return;
      if (activePointerIdRef.current !== null && event.pointerId !== activePointerIdRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      drawAt(event.clientX, event.clientY);
    };

    const handlePointerUp = (event: PointerEvent) => {
      if (activePointerIdRef.current !== null && event.pointerId === activePointerIdRef.current) {
        try {
          canvas.releasePointerCapture(event.pointerId);
        } catch {
          // ignore
        }
      }
      stopDrawing();
    };

    const handleClick = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      lastPointRef.current = null;
      drawAt(event.clientX, event.clientY);
      stopDrawing();
    };

    canvas.addEventListener("pointerdown", handlePointerDown);
    canvas.addEventListener("pointermove", handlePointerMove);
    canvas.addEventListener("pointerup", handlePointerUp);
    canvas.addEventListener("pointercancel", handlePointerUp);
    canvas.addEventListener("click", handleClick);

    return () => {
      canvas.removeEventListener("pointerdown", handlePointerDown);
      canvas.removeEventListener("pointermove", handlePointerMove);
      canvas.removeEventListener("pointerup", handlePointerUp);
      canvas.removeEventListener("pointercancel", handlePointerUp);
      canvas.removeEventListener("click", handleClick);
    };
  }, [baseImage, displaySize.height, displaySize.width, drawAt, open, stopDrawing]);

  const clearMask = useCallback(() => {
    const maskCanvas = maskCanvasRef.current;
    if (!maskCanvas) return;
    const ctx = maskCanvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, maskCanvas.width, maskCanvas.height);
    userHasEditedRef.current = true;
    renderPreview();
  }, [renderPreview]);

  const handleSave = useCallback(async () => {
    const maskCanvas = maskCanvasRef.current;
    if (!maskCanvas) return;
    setSaving(true);
    try {
      const blob = await exportCanvasToBlob(maskCanvas);
      await onSave(blob);
    } finally {
      setSaving(false);
    }
  }, [onSave]);

  const title = useMemo(() => {
    if (!baseNode) return "遮罩画笔";
    return `遮罩画笔 · ${baseNode.data.title || "输入图片"}`;
  }, [baseNode]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 px-4 py-4 backdrop-blur-sm">
      <div className="flex max-h-[calc(100vh-32px)] w-full max-w-[1080px] flex-col overflow-hidden rounded-[24px] border border-white/10 bg-[#171412]/96 shadow-[0_30px_80px_rgba(0,0,0,0.48)] backdrop-blur-xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div>
            <div className="text-sm font-semibold text-white">{title}</div>
            <div className="mt-1 text-xs text-white/48">
              白色区域会被编辑，黑色区域保持不变。保存后会覆盖当前遮罩节点，后续可以继续修改。
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-white/58 transition hover:bg-white/10 hover:text-white"
            aria-label="关闭遮罩画笔"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto px-5 py-5 lg:grid-cols-[minmax(0,1fr)_240px]">
          <div className="flex min-h-[320px] items-center justify-center rounded-[20px] border border-white/10 bg-[#0f0d0c] p-4">
            {baseImage && displaySize.width > 0 && displaySize.height > 0 ? (
              <div
                className="relative max-h-[500px] max-w-full touch-none select-none rounded-[16px] border border-white/10 bg-black"
                style={{ width: displaySize.width, height: displaySize.height }}
              >
                <canvas
                  ref={canvasRef}
                  width={displaySize.width}
                  height={displaySize.height}
                  className="block h-full w-full rounded-[16px] touch-none"
                  style={{ cursor: tool === 'erase' ? 'cell' : 'crosshair' }}
                />
              </div>
            ) : (
              <div className="text-sm text-white/48">正在加载输入图片...</div>
            )}
          </div>

          <div className="flex max-h-[500px] min-h-0 flex-col overflow-y-auto rounded-[20px] border border-white/10 bg-white/[0.03] p-4">
            <div>
              <div className="mb-2 text-[11px] uppercase tracking-[0.14em] text-white/34">工具</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTool("draw")}
                  className={[
                    "inline-flex h-10 items-center justify-center gap-1 rounded-[12px] border text-xs transition",
                    tool === "draw"
                      ? "border-white/60 bg-white/[0.1] text-white"
                      : "border-white/10 text-white/62 hover:text-white",
                  ].join(" ")}
                >
                  <Paintbrush className="size-4" />
                  涂抹
                </button>
                <button
                  type="button"
                  onClick={() => setTool("erase")}
                  className={[
                    "inline-flex h-10 items-center justify-center gap-1 rounded-[12px] border text-xs transition",
                    tool === "erase"
                      ? "border-white/60 bg-white/[0.1] text-white"
                      : "border-white/10 text-white/62 hover:text-white",
                  ].join(" ")}
                >
                  <Eraser className="size-4" />
                  擦除
                </button>
              </div>
            </div>

            <div className="mt-4">
              <div className="mb-2 flex items-center justify-between text-[11px] uppercase tracking-[0.14em] text-white/34">
                <span>画笔大小</span>
                <span className="text-white/52">{brushSize}px</span>
              </div>
              <input
                type="range"
                min={8}
                max={96}
                step={2}
                value={brushSize}
                onChange={(event) => setBrushSize(Number(event.target.value))}
                className="w-full accent-white"
              />
            </div>

            <button
              type="button"
              onClick={clearMask}
              className="mt-4 inline-flex h-10 w-full items-center justify-center gap-2 rounded-[12px] border border-white/10 text-xs text-white/74 transition hover:border-white/18 hover:bg-white/[0.05] hover:text-white"
            >
              <RotateCcw className="size-4" />
              清空遮罩
            </button>

            <div className="mt-4 rounded-[14px] border border-white/10 bg-black/20 px-3 py-3 text-[10px] leading-5 text-white/54">
              <div className="mb-1 text-[11px] text-white/74">适用模式</div>
              <div className="space-y-1">
                <div>添加元素：白色区域是允许新增内容的位置。</div>
                <div>移除元素：把要删除的对象涂成白色。</div>
                <div>扩图：把需要扩展的边缘区域涂成白色。</div>
              </div>
            </div>

            <div className="mt-auto flex gap-2 pt-4">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-10 flex-1 items-center justify-center rounded-[12px] border border-white/10 text-sm text-white/72 transition hover:border-white/18 hover:bg-white/[0.06] hover:text-white"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={saving || !baseImage}
                className="inline-flex h-10 flex-1 items-center justify-center rounded-[12px] bg-white px-3 text-sm font-medium text-black transition hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? "保存中..." : "保存遮罩"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
