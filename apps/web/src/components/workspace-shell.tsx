"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import Link from "next/link";
import {
  addEdge,
  Background,
  ConnectionLineType,
  MarkerType,
  MiniMap,
  PanOnScrollMode,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  type Connection,
  type DefaultEdgeOptions,
  type Edge,
  type OnConnectStartParams,
  type ReactFlowInstance,
  type Viewport,
} from "reactflow";
import {
  ArrowLeft,
  Clapperboard,
  Copy,
  Download,
  Grid2x2,
  Image as ImageIcon,
  LayoutGrid,
  LoaderCircle,
  Library,
  MousePointer2,
  Move,
  Plus,
  Search,
  Settings2,
  Star,
  Trash2,
  Upload,
  UserRoundCheck,
  Video,
  WandSparkles,
  X,
} from "lucide-react";
import { apiFetch } from "@/lib/api";
import { WORKSPACE_NODE_TYPES } from "@/components/nodes/node-types";
import { HistorySidebar } from "@/components/panels/HistorySidebar";
import { MaskPainterModal } from "@/components/panels/MaskPainterModal";
import { NodeActionPanel } from "@/components/panels/NodeActionPanel";
import { SettingsModal } from "@/components/panels/SettingsModal";
import type {
  CanvasEdgeRecord,
  CanvasHistoryEdge,
  CanvasHistoryNode,
  CanvasHistorySnapshot,
  CanvasNodeRecord,
  GenerationLogLine,
  GridCell,
  GridLayout,
  MediaAsset,
  NodeContextMenuState,
  NodeKind,
  PendingNodePatch,
  ProjectResponse,
  PromptSuggestion,
  ScriptShot,
  ToolMode,
  VideoResolution,
  WorkspaceNode,
  WorkspaceNodeData,
} from "@/lib/types";
import {
  coerceModelIdForKind,
  estimateUsd,
  getDefaultModelId,
  IMAGE_TO_VIDEO_WORKSPACE_PRESET,
  getModelOption,
  getModelUiCaps,
  getNodeConfigDefaults,
  modelCatalog,
  normalizeModelId,
  parseRatio,
  type ImageMode,
  type ModelOption,
  type ModelUiCapability,
  type PersonGeneration,
  type SafetySetting,
  type ThinkingLevel,
  type VideoMode,
} from "@/lib/models";
import { zh } from "@/lib/zh";

import "reactflow/dist/style.css";

type NodeConfig = {
  aspectRatio: string;
  sampleCount: number;
  outputResolution: "1K" | "2K";
  videoResolution: VideoResolution;
  durationSeconds: number;
  includeAudio: boolean;
  imageMode: ImageMode;
  videoMode: VideoMode;
  personGeneration: PersonGeneration;
  safetySetting: SafetySetting;
  thinkingLevel: ThinkingLevel | null;
};

type MaskPainterState = {
  actionNodeId: string;
  baseImageNodeId: string;
  existingMaskNodeId: string | null;
} | null;

const MASK_REQUIRED_IMAGE_MODES: ImageMode[] = [
  "edit_add",
  "edit_remove",
  "edit_outpaint",
];

function formatGenerationFailureMessage(message: string) {
  if (message.includes("当前编辑模式需要额外连接 1 张遮罩图片。")) {
    return "当前编辑模式需要 1 张遮罩图片。请在控制台点击“遮罩画笔”，用白色涂出要编辑的区域后保存。";
  }

  if (
    /blocked by your current safety settings for person\/face generation/i.test(
      message,
    )
  ) {
    const supportCode = message.match(/Support codes:\s*(\d+)/i)?.[1] ?? null;
    const supportHint =
      supportCode === "17301594"
        ? "系统把输入图像判定为可能涉及未成年人/年龄不明确的人像。"
        : "系统把输入图像判定为高风险人物/人脸内容。";
    return `视频生成人像安全拦截：${supportHint} 可尝试更换为成年人特征更明确的输入图，或在控制台调整“人物生成”和“安全级别”。原始返回：${message}`;
  }

  return message;
}

type CreateMenuState = {
  x: number;
  y: number;
  flowPosition: { x: number; y: number };
  sourceNodeId: string | null;
} | null;

const DEFAULT_NODE_SIZE: Record<NodeKind, { width: number; height: number }> = {
  text: { width: 420, height: 260 },
  image: { width: 320, height: 320 },
  video: { width: 360, height: 220 },
  script: { width: 920, height: 380 },
  grid: { width: 720, height: 520 },
};
const NODE_KINDS = new Set<NodeKind>(["text", "image", "video", "script", "grid"]);
const MEDIA_NODE_TARGET_AREA = 104000;
const MEDIA_NODE_MIN_SIDE = 220;
const MEDIA_NODE_MAX_LONG_SIDE = 430;

const DRAWER_ITEMS: Array<{
  kind: NodeKind;
  title: string;
  description: string;
  icon: typeof ImageIcon;
}> = [
  {
    kind: "text",
    title: "文本节点",
    description: "编写提示词、脚本、分镜说明或对白。",
    icon: LayoutGrid,
  },
  {
    kind: "image",
    title: "图片节点",
    description: "生成图片，或把源图片直接拖入画布。",
    icon: ImageIcon,
  },
  {
    kind: "video",
    title: "视频节点",
    description: "生成动态片段、首尾帧视频，或延长已有视频。",
    icon: Video,
  },
  {
    kind: "script",
    title: "剧本节点",
    description: "分析参考图，生成完整分镜剧本方案。",
    icon: Clapperboard,
  },
  {
    kind: "grid",
    title: "分镜网格",
    description: "批量生成分镜拼版图，支持拆分和高清化。",
    icon: Grid2x2,
  },
];

const WORKFLOW_TEMPLATES = [
  {
    id: "fashion_ad",
    title: "服饰广告",
    description: "角色参考、剧本、分镜网格、首帧和视频链路。",
    nodes: [
      { kind: "text" as NodeKind, title: "广告目标", prompt: "生成一支 24 秒服饰广告，突出面料质感、剪裁和穿着场景。" },
      { kind: "script" as NodeKind, title: "分镜剧本", prompt: "" },
      { kind: "grid" as NodeKind, title: "分镜拼版", prompt: "" },
      { kind: "image" as NodeKind, title: "角色参考图", prompt: "Create a consistent fashion model reference image." },
      { kind: "video" as NodeKind, title: "成片节点", prompt: "Generate a cinematic fashion ad clip with consistent character and fabric movement." },
    ],
    edges: [
      [0, 1],
      [1, 2],
      [3, 1],
      [3, 2],
      [2, 4],
    ],
  },
  {
    id: "product_showcase",
    title: "产品展示",
    description: "产品图、背景编辑、卖点文案和视频展示。",
    nodes: [
      { kind: "image" as NodeKind, title: "产品图", prompt: "Upload or generate the clean product reference." },
      { kind: "text" as NodeKind, title: "卖点文案", prompt: "提炼产品核心卖点、材质、使用场景和目标用户。" },
      { kind: "image" as NodeKind, title: "场景主图", prompt: "Premium commercial product photography, clean background, realistic lighting." },
      { kind: "video" as NodeKind, title: "展示视频", prompt: "Slow cinematic product reveal, precise camera movement, premium advertising style." },
    ],
    edges: [
      [0, 2],
      [1, 2],
      [2, 3],
    ],
  },
  {
    id: "character_story",
    title: "人物故事",
    description: "人物设定、关键画面和连续视频镜头。",
    nodes: [
      { kind: "text" as NodeKind, title: "人物设定", prompt: "定义主角身份、情绪弧线、场景与镜头节奏。" },
      { kind: "image" as NodeKind, title: "角色参考", prompt: "Consistent character portrait reference, expressive face, realistic details." },
      { kind: "script" as NodeKind, title: "故事分镜", prompt: "" },
      { kind: "grid" as NodeKind, title: "画面板", prompt: "" },
      { kind: "video" as NodeKind, title: "故事片段", prompt: "Narrative cinematic scene with consistent character and emotional motion." },
    ],
    edges: [
      [0, 2],
      [1, 2],
      [2, 3],
      [3, 4],
    ],
  },
];

const EDGE_STYLE = {
  stroke: "rgba(79, 215, 197, 0.75)",
  strokeWidth: 1.6,
} as const;

const CREATE_MENU_WIDTH = 188;
const CREATE_MENU_HEIGHT = 170;
const MIN_CANVAS_ZOOM = 0.01;
const MAX_CANVAS_ZOOM = 100;
const AUTO_FIT_PADDING = 0.24;
const AUTO_FIT_MAX_ZOOM = 0.72;
const CANVAS_TRANSLATE_EXTENT: [[number, number], [number, number]] = [
  [-100000, -100000],
  [100000, 100000],
];
const EDGE_MARKER_END = Object.freeze({
  type: MarkerType.ArrowClosed,
  color: EDGE_STYLE.stroke,
  width: 18,
  height: 18,
});
const DEFAULT_EDGE_OPTIONS = Object.freeze({
  type: "default",
  style: EDGE_STYLE,
  markerEnd: EDGE_MARKER_END,
}) satisfies DefaultEdgeOptions;
const CANVAS_NODE_TYPES = WORKSPACE_NODE_TYPES;
let reactFlowWarnFilterInstalled = false;

function handleReactFlowError(code: string, message: string) {
  if (code === "002") {
    return;
  }
  if (typeof console !== "undefined") {
    console.warn(`[React Flow ${code}] ${message}`);
  }
}

function installReactFlowWarningFilter() {
  if (
    process.env.NODE_ENV !== "development" ||
    reactFlowWarnFilterInstalled ||
    typeof console === "undefined"
  ) {
    return;
  }

  const originalWarn = console.warn.bind(console);
  console.warn = (...args: unknown[]) => {
    const [first] = args;
    if (
      typeof first === "string" &&
      first.includes(
        "[React Flow]: It looks like you've created a new nodeTypes or edgeTypes object",
      )
    ) {
      return;
    }
    originalWarn(...args);
  };
  reactFlowWarnFilterInstalled = true;
}

installReactFlowWarningFilter();

function clampToAllowed<T>(value: T, allowed: T[], fallback: T) {
  if (allowed.includes(value)) return value;
  return allowed[0] ?? fallback;
}

function readNodeConfig(
  kind: NodeKind,
  modelId: string | null,
  metadata: Record<string, unknown>,
): NodeConfig {
  const defaults = getNodeConfigDefaults(kind);
  const caps = getModelUiCaps(modelId ?? getDefaultModelId(kind));

  return {
    aspectRatio: clampToAllowed(
      typeof metadata.aspectRatio === "string"
        ? metadata.aspectRatio
        : defaults.aspectRatio,
      caps.aspectRatios,
      defaults.aspectRatio,
    ),
    sampleCount: clampToAllowed(
      typeof metadata.sampleCount === "number"
        ? metadata.sampleCount
        : defaults.sampleCount,
      caps.sampleCounts,
      defaults.sampleCount,
    ),
    outputResolution: clampToAllowed(
      metadata.outputResolution === "2K" ? "2K" : defaults.outputResolution,
      caps.imageResolutions ?? [defaults.outputResolution],
      defaults.outputResolution,
    ),
    videoResolution: clampToAllowed(
      metadata.videoResolution === "4K" ||
        metadata.videoResolution === "1080p" ||
        metadata.videoResolution === "720p"
        ? metadata.videoResolution
        : defaults.videoResolution,
      caps.videoResolutions ?? [defaults.videoResolution],
      defaults.videoResolution,
    ),
    durationSeconds: clampToAllowed(
      typeof metadata.durationSeconds === "number"
        ? metadata.durationSeconds
        : defaults.durationSeconds,
      caps.durations ?? [defaults.durationSeconds],
      defaults.durationSeconds,
    ),
    includeAudio:
      caps.supportsAudio && typeof metadata.includeAudio === "boolean"
        ? metadata.includeAudio
        : caps.supportsAudio
          ? defaults.includeAudio
          : false,
    imageMode: clampToAllowed(
      typeof metadata.imageMode === "string"
        ? (metadata.imageMode as ImageMode)
        : defaults.imageMode,
      caps.imageModes.length ? caps.imageModes : [defaults.imageMode],
      defaults.imageMode,
    ),
    videoMode: clampToAllowed(
      typeof metadata.videoMode === "string"
        ? (metadata.videoMode as VideoMode)
        : defaults.videoMode,
      caps.videoModes.length ? caps.videoModes : [defaults.videoMode],
      defaults.videoMode,
    ),
    personGeneration:
      metadata.personGeneration === "dont_allow" ||
      metadata.personGeneration === "allow_adult" ||
      metadata.personGeneration === "allow_all"
        ? metadata.personGeneration
        : defaults.personGeneration,
    safetySetting:
      metadata.safetySetting === "block_low_and_above" ||
      metadata.safetySetting === "block_medium_and_above" ||
      metadata.safetySetting === "block_only_high" ||
      metadata.safetySetting === "block_none"
        ? metadata.safetySetting
        : defaults.safetySetting,
    thinkingLevel:
      caps.supportsThinking && typeof metadata.thinkingLevel === "string"
        ? clampToAllowed(
            metadata.thinkingLevel as ThinkingLevel,
            ["low", "high"],
            caps.defaultThinkingLevel ?? "high",
          )
        : caps.supportsThinking
          ? (caps.defaultThinkingLevel ?? "high")
          : null,
  };
}

function resolveNodeConfigForModel(
  kind: NodeKind,
  modelId: string,
  metadata: Record<string, unknown>,
  overrides?: Partial<NodeConfig>,
): NodeConfig {
  const caps = getModelUiCaps(modelId);
  const nextConfig = {
    ...readNodeConfig(kind, modelId, metadata),
    ...(overrides ?? {}),
  };

  return {
    aspectRatio: clampToAllowed(
      nextConfig.aspectRatio,
      caps.aspectRatios,
      nextConfig.aspectRatio,
    ),
    sampleCount: clampToAllowed(nextConfig.sampleCount, caps.sampleCounts, 1),
    outputResolution: clampToAllowed(
      nextConfig.outputResolution,
      caps.imageResolutions ?? [nextConfig.outputResolution],
      nextConfig.outputResolution,
    ),
    videoResolution: clampToAllowed(
      nextConfig.videoResolution,
      caps.videoResolutions ?? [nextConfig.videoResolution],
      nextConfig.videoResolution,
    ),
    durationSeconds: clampToAllowed(
      nextConfig.durationSeconds,
      caps.durations ?? [nextConfig.durationSeconds],
      nextConfig.durationSeconds,
    ),
    includeAudio: caps.supportsAudio ? nextConfig.includeAudio : false,
    imageMode: clampToAllowed(
      nextConfig.imageMode,
      caps.imageModes.length ? caps.imageModes : [nextConfig.imageMode],
      caps.imageModes[0] ?? nextConfig.imageMode,
    ),
    videoMode: clampToAllowed(
      nextConfig.videoMode,
      caps.videoModes.length ? caps.videoModes : [nextConfig.videoMode],
      caps.videoModes[0] ?? nextConfig.videoMode,
    ),
    personGeneration: nextConfig.personGeneration,
    safetySetting: nextConfig.safetySetting,
    thinkingLevel: caps.supportsThinking
      ? (nextConfig.thinkingLevel ?? caps.defaultThinkingLevel ?? "high")
      : null,
  };
}

function buildEdge(record: CanvasEdgeRecord): Edge {
  return {
    id: record.id,
    source: record.sourceId,
    target: record.targetId,
    label: record.label ?? undefined,
    ...DEFAULT_EDGE_OPTIONS,
  };
}

function applyNodeSelectionFlags(
  nextNodes: WorkspaceNode[],
  selectedNodeId: string | null,
) {
  let changed = false;

  const nodes = nextNodes.map((node) => {
    const isSelected = node.id === selectedNodeId;
    if (Boolean(node.selected) === isSelected) {
      return node;
    }
    changed = true;
    return {
      ...node,
      selected: isSelected,
    };
  });

  return changed ? nodes : nextNodes;
}

function applyEdgeSelectionFlags(
  nextEdges: Edge[],
  selectedEdgeId: string | null,
) {
  let changed = false;

  const edges = nextEdges.map((edge) => {
    const isSelected = edge.id === selectedEdgeId;
    if (Boolean(edge.selected) === isSelected) {
      return edge;
    }
    changed = true;
    return {
      ...edge,
      selected: isSelected,
    };
  });

  return changed ? edges : nextEdges;
}

function applyFlowNodePatch(
  node: WorkspaceNode,
  patch: PendingNodePatch,
): WorkspaceNode {
  const nextWidth =
    patch.width !== undefined ? (patch.width ?? undefined) : node.width;
  const nextHeight =
    patch.height !== undefined ? (patch.height ?? undefined) : node.height;
  return {
    ...node,
    position: {
      x: patch.positionX ?? node.position.x,
      y: patch.positionY ?? node.position.y,
    },
    width: nextWidth,
    height: nextHeight,
    style: {
      ...(node.style ?? {}),
      ...(nextWidth !== undefined ? { width: nextWidth } : {}),
      ...(nextHeight !== undefined ? { height: nextHeight } : {}),
    },
    data: {
      ...node.data,
      title: patch.title ?? node.data.title,
      prompt: patch.prompt !== undefined ? patch.prompt : node.data.prompt,
      negativePrompt:
        patch.negativePrompt !== undefined
          ? patch.negativePrompt
          : node.data.negativePrompt,
      modelId: patch.modelId !== undefined ? patch.modelId : node.data.modelId,
      media: patch.mediaAssetId === null ? null : node.data.media,
      renderWidth: nextWidth ?? node.data.renderWidth,
      renderHeight: nextHeight ?? node.data.renderHeight,
      metadata: patch.metadata ?? node.data.metadata,
    },
  };
}

function mergePendingNodePatch(
  previous: PendingNodePatch | undefined,
  patch: PendingNodePatch,
): PendingNodePatch {
  return {
    ...previous,
    ...patch,
    metadata: patch.metadata ?? previous?.metadata,
  };
}

function doesNodeMatchPatch(record: CanvasNodeRecord, patch: PendingNodePatch) {
  if (patch.positionX !== undefined && record.positionX !== patch.positionX)
    return false;
  if (patch.positionY !== undefined && record.positionY !== patch.positionY)
    return false;
  if (
    patch.width !== undefined &&
    (record.width ?? null) !== (patch.width ?? null)
  )
    return false;
  if (
    patch.height !== undefined &&
    (record.height ?? null) !== (patch.height ?? null)
  )
    return false;
  if (patch.title !== undefined && record.title !== patch.title) return false;
  if (
    patch.prompt !== undefined &&
    (record.prompt ?? null) !== (patch.prompt ?? null)
  )
    return false;
  if (
    patch.negativePrompt !== undefined &&
    (record.negativePrompt ?? null) !== (patch.negativePrompt ?? null)
  )
    return false;
  if (
    patch.modelId !== undefined &&
    (record.modelId ?? null) !== (patch.modelId ?? null)
  )
    return false;
  if (
    patch.mediaAssetId !== undefined &&
    (record.mediaAssetId ?? null) !== (patch.mediaAssetId ?? null)
  )
    return false;
  if (
    patch.metadata !== undefined &&
    JSON.stringify(record.metadata ?? {}) !==
      JSON.stringify(patch.metadata ?? {})
  ) {
    return false;
  }
  return true;
}

function updateProjectNodes(
  project: ProjectResponse,
  updater: (node: CanvasNodeRecord) => CanvasNodeRecord,
) {
  return {
    ...project,
    canvases: project.canvases.map((canvas, canvasIndex) =>
      canvasIndex !== 0
        ? canvas
        : {
            ...canvas,
            nodes: canvas.nodes.map(updater),
          },
    ),
  };
}

function applyProjectNodePatch(
  project: ProjectResponse,
  nodeId: string,
  patch: PendingNodePatch,
) {
  return updateProjectNodes(project, (node) =>
    node.id !== nodeId
      ? node
      : {
          ...node,
          positionX: patch.positionX ?? node.positionX,
          positionY: patch.positionY ?? node.positionY,
          width: patch.width !== undefined ? (patch.width ?? null) : node.width,
          height:
            patch.height !== undefined ? (patch.height ?? null) : node.height,
          title: patch.title ?? node.title,
          prompt:
            patch.prompt !== undefined ? (patch.prompt ?? null) : node.prompt,
          negativePrompt:
            patch.negativePrompt !== undefined
              ? (patch.negativePrompt ?? null)
              : node.negativePrompt,
          modelId:
            patch.modelId !== undefined
              ? (patch.modelId ?? null)
              : node.modelId,
          mediaAssetId:
            patch.mediaAssetId !== undefined
              ? (patch.mediaAssetId ?? null)
              : node.mediaAssetId,
          metadata: patch.metadata ?? node.metadata,
        },
  );
}

function applyProjectNodeInsert(
  project: ProjectResponse,
  record: CanvasNodeRecord,
) {
  return {
    ...project,
    canvases: project.canvases.map((canvas, canvasIndex) =>
      canvasIndex !== 0
        ? canvas
        : {
            ...canvas,
            nodes: [...canvas.nodes, record],
          },
    ),
  };
}

function applyProjectEdgeInsert(
  project: ProjectResponse,
  record: CanvasEdgeRecord,
) {
  return {
    ...project,
    canvases: project.canvases.map((canvas, canvasIndex) =>
      canvasIndex !== 0
        ? canvas
        : {
            ...canvas,
            edges: canvas.edges.some((edge) => edge.id === record.id)
              ? canvas.edges
              : [...canvas.edges, record],
          },
    ),
  };
}

function applyProjectNodeDelete(
  project: ProjectResponse,
  nodeIds: Set<string>,
) {
  return {
    ...project,
    canvases: project.canvases.map((canvas, canvasIndex) =>
      canvasIndex !== 0
        ? canvas
        : {
            ...canvas,
            nodes: canvas.nodes.filter((node) => !nodeIds.has(node.id)),
            edges: canvas.edges.filter(
              (edge) =>
                !nodeIds.has(edge.sourceId) && !nodeIds.has(edge.targetId),
            ),
          },
    ),
  };
}

function applyProjectEdgeDelete(
  project: ProjectResponse,
  edgeIds: Set<string>,
) {
  return {
    ...project,
    canvases: project.canvases.map((canvas, canvasIndex) =>
      canvasIndex !== 0
        ? canvas
        : {
            ...canvas,
            edges: canvas.edges.filter((edge) => !edgeIds.has(edge.id)),
          },
    ),
  };
}

function sanitizeMetadataForHistory(metadata: Record<string, unknown>) {
  const nextMetadata = { ...metadata };

  if (Array.isArray(nextMetadata.shots)) {
    nextMetadata.shots = nextMetadata.shots.map((item) =>
      item && typeof item === "object" && !Array.isArray(item)
        ? {
            ...(item as Record<string, unknown>),
            imageNodeId: null,
            videoNodeId: null,
          }
        : item,
    );
  }

  if (Array.isArray(nextMetadata.gridCells)) {
    nextMetadata.gridCells = nextMetadata.gridCells.map((item) =>
      item && typeof item === "object" && !Array.isArray(item)
        ? {
            ...(item as Record<string, unknown>),
            imageNodeId: null,
            videoNodeId: null,
          }
        : item,
    );
  }

  return nextMetadata;
}

function createCanvasSnapshot(
  project: ProjectResponse | null,
): CanvasHistorySnapshot | null {
  const canvas = project?.canvases[0];
  if (!canvas) return null;

  return {
    nodes: canvas.nodes.map((node) => ({
      id: node.id,
      type: node.type,
      positionX: node.positionX,
      positionY: node.positionY,
      width: node.width ?? null,
      height: node.height ?? null,
      data: {
        title: node.title,
        prompt: node.prompt ?? null,
        negativePrompt: node.negativePrompt ?? null,
        modelId: node.modelId ?? null,
        mediaAssetId: node.mediaAssetId ?? null,
        generationJobId: node.generationJobId ?? null,
        metadata: sanitizeMetadataForHistory(
          (node.metadata ?? {}) as Record<string, unknown>,
        ),
      },
    })),
    edges: canvas.edges.map((edge) => ({
      id: edge.id,
      sourceId: edge.sourceId,
      targetId: edge.targetId,
      label: edge.label ?? null,
    })),
  };
}

function cloneCanvasSnapshot(
  snapshot: CanvasHistorySnapshot,
): CanvasHistorySnapshot {
  return {
    nodes: snapshot.nodes.map((node) => ({
      ...node,
      data: {
        ...node.data,
        metadata: { ...(node.data.metadata ?? {}) },
      },
    })),
    edges: snapshot.edges.map((edge) => ({ ...edge })),
  };
}

function snapshotToNodeRecord(
  node: CanvasHistoryNode,
  canvasId: string,
): CanvasNodeRecord {
  return {
    id: node.id,
    canvasId,
    type: node.type,
    positionX: node.positionX,
    positionY: node.positionY,
    width: node.width ?? null,
    height: node.height ?? null,
    title: node.data.title,
    prompt: node.data.prompt ?? null,
    negativePrompt: node.data.negativePrompt ?? null,
    modelId: node.data.modelId ?? null,
    mediaAssetId: node.data.mediaAssetId ?? null,
    generationJobId: node.data.generationJobId ?? null,
    metadata: { ...(node.data.metadata ?? {}) },
  };
}

function snapshotToEdgeRecord(edge: CanvasHistoryEdge): CanvasEdgeRecord {
  return {
    id: edge.id,
    sourceId: edge.sourceId,
    targetId: edge.targetId,
    label: edge.label ?? null,
  };
}

function areSnapshotsEqual(
  left: CanvasHistorySnapshot | null | undefined,
  right: CanvasHistorySnapshot | null | undefined,
) {
  if (!left || !right) return false;
  return JSON.stringify(left) === JSON.stringify(right);
}

function isEditingTarget(target: EventTarget | null) {
  const element = target instanceof HTMLElement ? target : null;
  if (!element) return false;
  return Boolean(
    element.closest(
      "input, textarea, select, [contenteditable='true'], [contenteditable=''], [role='textbox']",
    ),
  );
}

function upsertProjectMediaAsset(project: ProjectResponse, asset: MediaAsset) {
  const existingIndex = project.mediaAssets.findIndex(
    (item) => item.id === asset.id,
  );
  if (existingIndex === -1) {
    return {
      ...project,
      mediaAssets: [...project.mediaAssets, asset],
    };
  }

  const nextAssets = [...project.mediaAssets];
  nextAssets[existingIndex] = asset;
  return {
    ...project,
    mediaAssets: nextAssets,
  };
}

function makeNodeTitle(kind: NodeKind): string {
  switch (kind) {
    case "text":
      return "文本节点";
    case "image":
      return "图片节点";
    case "video":
      return "视频节点";
    case "script":
      return "剧本节点";
    case "grid":
      return "分镜网格";
  }
}

function getNodeAspectRatio(
  kind: NodeKind,
  metadata: Record<string, unknown>,
  media: MediaAsset | null,
) {
  if (kind === "text" || kind === "script" || kind === "grid") {
    return DEFAULT_NODE_SIZE[kind].width / DEFAULT_NODE_SIZE[kind].height;
  }

  const metadataRole = typeof metadata.role === "string" ? metadata.role : "";
  const generationStatus =
    typeof metadata.generationStatus === "string"
      ? metadata.generationStatus
      : "";
  const mediaWidth = media?.width ?? null;
  const mediaHeight = media?.height ?? null;
  const prefersMediaAspectRatio =
    metadata.manualSize !== true &&
    mediaWidth !== null &&
    mediaHeight !== null &&
    mediaWidth > 0 &&
    mediaHeight > 0 &&
    (generationStatus === "succeeded" || metadataRole.startsWith("generated"));

  if (prefersMediaAspectRatio) {
    return mediaWidth / mediaHeight;
  }

  const ratioFromMetadata = metadata.nodeAspectRatio;
  if (
    typeof ratioFromMetadata === "number" &&
    Number.isFinite(ratioFromMetadata) &&
    ratioFromMetadata > 0
  ) {
    return ratioFromMetadata;
  }

  if (media?.width && media?.height && media.width > 0 && media.height > 0) {
    return media.width / media.height;
  }

  const [ratioW, ratioH] = parseRatio(
    metadata.aspectRatio,
    kind === "video" ? [16, 9] : [1, 1],
  );
  return ratioW / ratioH;
}

function fitNodeToAspectRatio(
  width: number,
  height: number,
  aspectRatio: number,
) {
  if (!Number.isFinite(aspectRatio) || aspectRatio <= 0) {
    return { width, height };
  }

  let nextWidth = width;
  let nextHeight = Math.round(width / aspectRatio);

  if (nextHeight > height) {
    nextHeight = height;
    nextWidth = Math.round(height * aspectRatio);
  }

  return {
    width: Math.max(1, nextWidth),
    height: Math.max(1, nextHeight),
  };
}

function getBalancedMediaDimensions(aspectRatio: number) {
  if (!Number.isFinite(aspectRatio) || aspectRatio <= 0) {
    return {
      width: DEFAULT_NODE_SIZE.image.width,
      height: DEFAULT_NODE_SIZE.image.height,
    };
  }

  let width = Math.sqrt(MEDIA_NODE_TARGET_AREA * aspectRatio);
  let height = width / aspectRatio;

  const longSide = Math.max(width, height);
  if (longSide > MEDIA_NODE_MAX_LONG_SIDE) {
    const scale = MEDIA_NODE_MAX_LONG_SIDE / longSide;
    width *= scale;
    height *= scale;
  }

  const shortSide = Math.min(width, height);
  if (shortSide < MEDIA_NODE_MIN_SIDE) {
    const scale = MEDIA_NODE_MIN_SIDE / shortSide;
    width *= scale;
    height *= scale;
  }

  return {
    width: Math.round(width),
    height: Math.round(height),
  };
}

function getNodeDimensions(
  kind: NodeKind,
  metadata: Record<string, unknown>,
  media: MediaAsset | null,
  width?: number | null,
  height?: number | null,
) {
  const fallback = DEFAULT_NODE_SIZE[kind];

  if (kind === "text" || kind === "script" || kind === "grid") {
    return {
      width: width ?? fallback.width,
      height: height ?? fallback.height,
    };
  }

  const aspectRatio = getNodeAspectRatio(kind, metadata, media);
  const manualSize = metadata.manualSize === true;

  if (manualSize && width && height) {
    return fitNodeToAspectRatio(width, height, aspectRatio);
  }

  return getBalancedMediaDimensions(aspectRatio);
}

export function WorkspaceShell({ projectId }: { projectId: string }) {
  return (
    <ReactFlowProvider>
      <WorkspaceShellInner projectId={projectId} />
    </ReactFlowProvider>
  );
}

function WorkspaceShellInner({ projectId }: { projectId: string }) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const nodeUploadInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const createMenuRef = useRef<HTMLDivElement | null>(null);
  const nodeContextMenuRef = useRef<HTMLDivElement | null>(null);
  const flowRef = useRef<ReactFlowInstance<WorkspaceNodeData> | null>(null);
  const connectSourceNodeIdRef = useRef<string | null>(null);
  const connectionCompletedRef = useRef(false);
  const pendingNodePatchesRef = useRef(new Map<string, PendingNodePatch>());
  const undoStackRef = useRef<CanvasHistorySnapshot[]>([]);
  const redoStackRef = useRef<CanvasHistorySnapshot[]>([]);
  const deployScriptNodesRef = useRef<(nodeId: string) => void>(() => undefined);
  const deployGridGenerateRef = useRef<(nodeId: string) => void>(() => undefined);
  const splitGridToNodesRef = useRef<(nodeId: string) => void>(() => undefined);
  const upscaleCellRef = useRef<(nodeId: string, cellIndex: number) => void>(() => undefined);
  const connectSelectedToNodeRef = useRef<(nodeId: string) => void>(() => undefined);
  const toggleCharacterRefRef = useRef<(nodeId: string) => void>(() => undefined);
  const toggleNodeStarredRef = useRef<(nodeId: string) => void>(() => undefined);
  const restoreMediaVersionRef = useRef<(nodeId: string, mediaAssetId: string) => void>(() => undefined);
  const restoringHistoryRef = useRef(false);
  const selectedNodeIdRef = useRef<string | null>(null);
  const selectedEdgeIdRef = useRef<string | null>(null);
  const hasAutoFramedProjectRef = useRef(false);

  const [project, setProject] = useState<ProjectResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [promptSuggestions, setPromptSuggestions] = useState<PromptSuggestion[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [actionNodeId, setActionNodeId] = useState<string | null>(null);
  const [createMenu, setCreateMenu] = useState<CreateMenuState>(null);
  const [nodeContextMenu, setNodeContextMenu] = useState<NodeContextMenuState>(null);
  const [nodeUploadTarget, setNodeUploadTarget] = useState<{
    nodeId: string;
    kind: "image" | "video";
  } | null>(null);
  const [maskPainterState, setMaskPainterState] =
    useState<MaskPainterState>(null);
  const [toolMode, setToolMode] = useState<ToolMode>("select");
  const [viewport, setViewport] = useState({ x: 0, y: 0, zoom: 1 });
  const [wrapperSize, setWrapperSize] = useState({ width: 0, height: 0 });
  const [logLines, setLogLines] = useState<GenerationLogLine[]>([]);
  const [nodes, setNodes, onNodesChange] = useNodesState<WorkspaceNodeData>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const nodeTypesRef = useRef(CANVAS_NODE_TYPES);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(null), 2800);
  }, []);

  const syncCanvasSelection = useCallback(
    (nodeId: string | null, edgeId: string | null) => {
      const previousNodeId = selectedNodeIdRef.current;
      const previousEdgeId = selectedEdgeIdRef.current;
      selectedNodeIdRef.current = nodeId;
      selectedEdgeIdRef.current = edgeId;
      if (previousNodeId !== nodeId) {
        setSelectedNodeId(nodeId);
      }
      if (previousEdgeId !== edgeId) {
        setSelectedEdgeId(edgeId);
      }
      setNodes((current: WorkspaceNode[]) => {
        const next = applyNodeSelectionFlags(current, nodeId);
        return next === current ? current : next;
      });
      setEdges((current: Edge[]) => {
        const next = applyEdgeSelectionFlags(current, edgeId);
        return next === current ? current : next;
      });
    },
    [setEdges, setNodes],
  );

  const activateNode = useCallback(
    (nodeId: string) => {
      syncCanvasSelection(nodeId, null);
    },
    [syncCanvasSelection],
  );

  const loadGenerationLogs = useCallback(async () => {
    try {
      const payload = await apiFetch<{ lines: GenerationLogLine[] }>(
        `/api/logs/generation?projectId=${projectId}&limit=40`,
      );
      setLogLines(payload.lines);
    } catch {
      setLogLines([]);
    }
  }, [projectId]);

  const reloadProject = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!options?.silent) setLoading(true);
      try {
        const nextProject = await apiFetch<ProjectResponse>(
          `/api/projects/${projectId}`,
        );
        const mergedProject = (() => {
          let patchedProject = nextProject;
          for (const [
            nodeId,
            patch,
          ] of pendingNodePatchesRef.current.entries()) {
            const record = nextProject.canvases[0]?.nodes.find(
              (node) => node.id === nodeId,
            );
            if (!record) {
              pendingNodePatchesRef.current.delete(nodeId);
              continue;
            }
            patchedProject = applyProjectNodePatch(
              patchedProject,
              nodeId,
              patch,
            );
            if (doesNodeMatchPatch(record, patch)) {
              pendingNodePatchesRef.current.delete(nodeId);
            }
          }
          return patchedProject;
        })();
        setProject(mergedProject);
        setError(null);
      } catch (nextError) {
        setError(
          nextError instanceof Error ? nextError.message : "加载项目失败。",
        );
      } finally {
        if (!options?.silent) setLoading(false);
      }
    },
    [projectId],
  );

  const pushUndoSnapshot = useCallback(() => {
    if (restoringHistoryRef.current) return;
    const snapshot = createCanvasSnapshot(project);
    if (!snapshot) return;
    const cloned = cloneCanvasSnapshot(snapshot);
    const previous = undoStackRef.current.at(-1);
    if (areSnapshotsEqual(previous, cloned)) return;
    undoStackRef.current = [...undoStackRef.current.slice(-59), cloned];
    redoStackRef.current = [];
  }, [project]);

  const patchNode = useCallback(
    async (
      nodeId: string,
      patch: PendingNodePatch,
      options?: { recordHistory?: boolean },
    ) => {
      const targetRecord = project?.canvases[0]?.nodes.find(
        (node) => node.id === nodeId,
      );
      if (targetRecord && doesNodeMatchPatch(targetRecord, patch)) {
        return;
      }
      if (options?.recordHistory !== false) {
        pushUndoSnapshot();
      }
      const previousPendingPatch = pendingNodePatchesRef.current.get(nodeId);
      const mergedPendingPatch = mergePendingNodePatch(
        previousPendingPatch,
        patch,
      );
      pendingNodePatchesRef.current.set(nodeId, mergedPendingPatch);

      setNodes((current: WorkspaceNode[]) =>
        current.map((node: WorkspaceNode) =>
          node.id === nodeId ? applyFlowNodePatch(node, patch) : node,
        ),
      );
      setProject((current) =>
        current ? applyProjectNodePatch(current, nodeId, patch) : current,
      );
      try {
        await apiFetch(`/api/nodes/${nodeId}`, {
          method: "PATCH",
          body: JSON.stringify(patch),
        });
      } catch (nextError) {
        if (previousPendingPatch) {
          pendingNodePatchesRef.current.set(nodeId, previousPendingPatch);
        } else {
          pendingNodePatchesRef.current.delete(nodeId);
        }
        showToast(
          nextError instanceof Error ? nextError.message : "保存节点修改失败。",
        );
        await reloadProject({ silent: true });
      }
    },
    [project?.canvases, pushUndoSnapshot, reloadProject, setNodes, showToast],
  );

  const handleRename = useCallback(
    (nodeId: string, value: string) => {
      void patchNode(nodeId, { title: value });
    },
    [patchNode],
  );

  const handlePromptChange = useCallback(
    (nodeId: string, value: string) => {
      void patchNode(nodeId, { prompt: value });
    },
    [patchNode],
  );

  const handleResize = useCallback(
    (nodeId: string, width: number, height: number) => {
      setNodes((current: WorkspaceNode[]) =>
        current.map((node: WorkspaceNode) =>
          node.id === nodeId
            ? {
                ...node,
                width,
                height,
                style: {
                  ...(node.style ?? {}),
                  width,
                  height,
                },
                data: {
                  ...node.data,
                  renderWidth: width,
                  renderHeight: height,
                },
              }
            : node,
        ),
      );
    },
    [setNodes],
  );

  const handleResizeEnd = useCallback(
    (nodeId: string, width: number, height: number) => {
      const targetRecord = project?.canvases[0]?.nodes.find(
        (node) => node.id === nodeId,
      );
      void patchNode(nodeId, {
        width,
        height,
        metadata: targetRecord
          ? {
              ...((targetRecord.metadata ?? {}) as Record<string, unknown>),
              manualSize: true,
              nodeAspectRatio: width / Math.max(height, 1),
            }
          : undefined,
      });
    },
    [patchNode, project?.canvases],
  );

  const mediaById = useMemo(
    () =>
      new Map(
        (project?.mediaAssets ?? []).map((asset) => [asset.id, asset] as const),
      ),
    [project?.mediaAssets],
  );

  const openNodeMediaPicker = useCallback(
    (nodeId: string, kind: "image" | "video") => {
      setNodeUploadTarget({ nodeId, kind });
      nodeUploadInputRef.current?.click();
    },
    [],
  );

  const downloadNodeMedia = useCallback(
    async (nodeId: string) => {
      const targetRecord = project?.canvases[0]?.nodes.find(
        (node) => node.id === nodeId,
      );
      const media = targetRecord?.mediaAssetId
        ? (mediaById.get(targetRecord.mediaAssetId) ?? null)
        : null;
      const assetUrl = media?.url;
      if (!media || !assetUrl) {
        showToast("当前节点没有可下载的媒体文件。");
        return;
      }

      try {
        const response = await fetch(assetUrl);
        if (!response.ok) {
          throw new Error(`下载失败（${response.status}）`);
        }
        const blob = await response.blob();
        const downloadUrl = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = downloadUrl;
        link.download =
          media.originalName || `${targetRecord?.type ?? "asset"}-${nodeId}`;
        link.rel = "noopener";
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 0);
      } catch (nextError) {
        showToast(
          nextError instanceof Error ? nextError.message : "下载媒体失败。",
        );
      }
    },
    [mediaById, project?.canvases, showToast],
  );

  const exportProjectZip = useCallback(async () => {
    try {
      const response = await fetch(`/api/backend/api/projects/${projectId}/export`, {
        cache: "no-store",
      });
      if (!response.ok) {
        throw new Error(await response.text());
      }
      const blob = await response.blob();
      const downloadUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = downloadUrl;
      link.download = `${project?.name?.trim() || "aigc-room"}-generated.zip`;
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 0);
    } catch (error) {
      showToast(error instanceof Error ? `导出失败：${error.message}` : "导出失败，请重试。");
    }
  }, [project?.name, projectId, showToast]);

  const syncNodeMediaDimensions = useCallback(
    (nodeId: string, width: number, height: number) => {
      if (
        !Number.isFinite(width) ||
        !Number.isFinite(height) ||
        width <= 0 ||
        height <= 0
      )
        return;

      const targetRecord = project?.canvases[0]?.nodes.find(
        (node) => node.id === nodeId,
      );
      if (!targetRecord) return;

      const kind = targetRecord.type as NodeKind;
      if (kind === "text" || kind === "script" || kind === "grid") return;

      const currentMetadata = (targetRecord.metadata ?? {}) as Record<
        string,
        unknown
      >;
      const nextAspectRatio = width / Math.max(height, 1);
      const currentAspectRatio =
        typeof currentMetadata.nodeAspectRatio === "number" &&
        Number.isFinite(currentMetadata.nodeAspectRatio)
          ? currentMetadata.nodeAspectRatio
          : null;
      const currentAspectLabel =
        typeof currentMetadata.aspectRatio === "string"
          ? currentMetadata.aspectRatio
          : null;
      const exactAspectLabel = `${width}:${height}`;

      if (
        currentAspectRatio !== null &&
        Math.abs(currentAspectRatio - nextAspectRatio) < 0.001 &&
        currentAspectLabel === exactAspectLabel
      ) {
        return;
      }

      const nextMetadata = {
        ...currentMetadata,
        nodeAspectRatio: nextAspectRatio,
        aspectRatio: exactAspectLabel,
      };

      const media = targetRecord.mediaAssetId
        ? (mediaById.get(targetRecord.mediaAssetId) ?? null)
        : null;
      const nextDimensions =
        currentMetadata.manualSize === true &&
        targetRecord.width &&
        targetRecord.height
          ? fitNodeToAspectRatio(
              targetRecord.width,
              targetRecord.height,
              nextAspectRatio,
            )
          : getNodeDimensions(
              kind,
              nextMetadata,
              media,
              targetRecord.width,
              targetRecord.height,
            );

      void patchNode(
        nodeId,
        {
          width: nextDimensions.width,
          height: nextDimensions.height,
          metadata: nextMetadata,
        },
        { recordHistory: false },
      );
    },
    [mediaById, patchNode, project?.canvases],
  );

  const handleDeployScriptNode = useCallback((nodeId: string) => {
    deployScriptNodesRef.current(nodeId);
  }, []);

  const handleDeployGridNode = useCallback((nodeId: string) => {
    deployGridGenerateRef.current(nodeId);
  }, []);

  const handleSplitGridNode = useCallback((nodeId: string) => {
    splitGridToNodesRef.current(nodeId);
  }, []);

  const handleUpscaleGridCell = useCallback((nodeId: string, cellIndex: number) => {
    upscaleCellRef.current(nodeId, cellIndex);
  }, []);

  const handleConnectSelectedToThisNode = useCallback((nodeId: string) => {
    connectSelectedToNodeRef.current(nodeId);
  }, []);

  const handleToggleCharacterReference = useCallback((nodeId: string) => {
    toggleCharacterRefRef.current(nodeId);
  }, []);

  const handleToggleNodeStarred = useCallback((nodeId: string) => {
    toggleNodeStarredRef.current(nodeId);
  }, []);

  const handleRestoreMediaVersion = useCallback((nodeId: string, mediaAssetId: string) => {
    restoreMediaVersionRef.current(nodeId, mediaAssetId);
  }, []);

  const buildWorkspaceNode = useCallback(
    (record: CanvasNodeRecord): WorkspaceNode => {
      const kind = record.type as NodeKind;
      const media = record.mediaAssetId
        ? (mediaById.get(record.mediaAssetId) ?? null)
        : null;
      const metadata = (record.metadata ?? {}) as Record<string, unknown>;
      const modelId =
        kind === "script" || kind === "grid"
          ? null
          : record.modelId
            ? coerceModelIdForKind(kind, record.modelId)
            : getDefaultModelId(kind);
      const dimensions = getNodeDimensions(
        kind,
        metadata,
        media,
        record.width,
        record.height,
      );

      return {
        id: record.id,
        type:
          kind === "script"
            ? "scriptNode"
            : kind === "grid"
              ? "gridNode"
              : "workspaceNode",
        position: { x: record.positionX, y: record.positionY },
        width: dimensions.width,
        height: dimensions.height,
        style: {
          width: dimensions.width,
          height: dimensions.height,
        },
        data: {
          kind: kind,
          type: kind,
          title: record.title,
          prompt: record.prompt,
          negativePrompt: record.negativePrompt,
          modelId,
          generationJobId: record.generationJobId,
          media,
          metadata,
          renderWidth: dimensions.width,
          renderHeight: dimensions.height,
          onActivate: activateNode,
          onRename: handleRename,
          onPromptChange: handlePromptChange,
          onResize: handleResize,
          onResizeEnd: handleResizeEnd,
          onOpenMediaPicker: kind === "text" ? undefined : openNodeMediaPicker,
          onDownloadMedia: kind === "text" ? undefined : downloadNodeMedia,
          onSyncMediaDimensions:
            kind === "text" ? undefined : syncNodeMediaDimensions,
          onDeployScript: kind === "script" ? handleDeployScriptNode : undefined,
          onDeployGrid: kind === "grid" ? handleDeployGridNode : undefined,
          onSplitGrid: kind === "grid" ? handleSplitGridNode : undefined,
          onUpscaleCell: kind === "grid" ? handleUpscaleGridCell : undefined,
          onConnectSelectedToThis: handleConnectSelectedToThisNode,
          onToggleCharacterRef:
            kind === "image" ? handleToggleCharacterReference : undefined,
          onToggleStarred:
            kind === "image" || kind === "video" ? handleToggleNodeStarred : undefined,
          onRestoreMediaVersion:
            kind === "image" || kind === "video" ? handleRestoreMediaVersion : undefined,
        },
      };
    },
    [
      activateNode,
      downloadNodeMedia,
      handlePromptChange,
      handleRename,
      handleConnectSelectedToThisNode,
      handleDeployGridNode,
      handleDeployScriptNode,
      handleResize,
      handleResizeEnd,
      handleSplitGridNode,
      handleToggleCharacterReference,
      handleToggleNodeStarred,
      handleRestoreMediaVersion,
      handleUpscaleGridCell,
      mediaById,
      openNodeMediaPicker,
      syncNodeMediaDimensions,
    ],
  );

  const restoreCanvasSnapshot = useCallback(
    async (snapshot: CanvasHistorySnapshot) => {
      const canvasId = project?.canvases[0]?.id;
      if (!canvasId) return false;

      const nextSnapshot = cloneCanvasSnapshot(snapshot);
      restoringHistoryRef.current = true;
      pendingNodePatchesRef.current.clear();

      try {
        await apiFetch(`/api/canvases/${canvasId}/restore`, {
          method: "POST",
          body: JSON.stringify(nextSnapshot),
        });

        const nextNodeRecords = nextSnapshot.nodes.map((node) =>
          snapshotToNodeRecord(node, canvasId),
        );
        const nextEdgeRecords = nextSnapshot.edges.map(snapshotToEdgeRecord);

        selectedNodeIdRef.current = null;
        selectedEdgeIdRef.current = null;
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
        setActionNodeId(null);
        setCreateMenu(null);
        setDrawerOpen(false);

        setProject((current) =>
          current
            ? {
                ...current,
                canvases: current.canvases.map((canvas, index) =>
                  index !== 0
                    ? canvas
                    : {
                        ...canvas,
                        nodes: nextNodeRecords,
                        edges: nextEdgeRecords,
                      },
                ),
              }
            : current,
        );
        setNodes(
          applyNodeSelectionFlags(
            nextNodeRecords.map(buildWorkspaceNode),
            null,
          ),
        );
        setEdges(applyEdgeSelectionFlags(nextEdgeRecords.map(buildEdge), null));
        return true;
      } catch (nextError) {
        showToast(
          nextError instanceof Error ? nextError.message : "恢复画布历史失败。",
        );
        await reloadProject({ silent: true });
        return false;
      } finally {
        restoringHistoryRef.current = false;
      }
    },
    [
      buildWorkspaceNode,
      project?.canvases,
      reloadProject,
      setEdges,
      setNodes,
      showToast,
    ],
  );

  const undoCanvasChange = useCallback(async () => {
    const targetSnapshot = undoStackRef.current.at(-1);
    if (!targetSnapshot) return;

    const currentSnapshot = createCanvasSnapshot(project);
    undoStackRef.current = undoStackRef.current.slice(0, -1);
    if (currentSnapshot) {
      redoStackRef.current = [
        ...redoStackRef.current.slice(-59),
        cloneCanvasSnapshot(currentSnapshot),
      ];
    }

    const restored = await restoreCanvasSnapshot(targetSnapshot);
    if (!restored) {
      undoStackRef.current = [
        ...undoStackRef.current,
        cloneCanvasSnapshot(targetSnapshot),
      ];
      if (currentSnapshot) {
        redoStackRef.current = redoStackRef.current.slice(0, -1);
      }
    }
  }, [project, restoreCanvasSnapshot]);

  const redoCanvasChange = useCallback(async () => {
    const targetSnapshot = redoStackRef.current.at(-1);
    if (!targetSnapshot) return;

    const currentSnapshot = createCanvasSnapshot(project);
    redoStackRef.current = redoStackRef.current.slice(0, -1);
    if (currentSnapshot) {
      undoStackRef.current = [
        ...undoStackRef.current.slice(-59),
        cloneCanvasSnapshot(currentSnapshot),
      ];
    }

    const restored = await restoreCanvasSnapshot(targetSnapshot);
    if (!restored) {
      redoStackRef.current = [
        ...redoStackRef.current,
        cloneCanvasSnapshot(targetSnapshot),
      ];
      if (currentSnapshot) {
        undoStackRef.current = undoStackRef.current.slice(0, -1);
      }
    }
  }, [project, restoreCanvasSnapshot]);

  useEffect(() => {
    if (!project) return;
    const canvas = project.canvases[0];
    if (!canvas) return;
    setNodes(
      applyNodeSelectionFlags(
        canvas.nodes.map(buildWorkspaceNode),
        selectedNodeIdRef.current,
      ),
    );
    setEdges(
      applyEdgeSelectionFlags(
        canvas.edges.map(buildEdge),
        selectedEdgeIdRef.current,
      ),
    );
  }, [buildWorkspaceNode, project, setEdges, setNodes]);

  useEffect(() => {
    void reloadProject();
    void loadGenerationLogs();
  }, [loadGenerationLogs, reloadProject]);

  const handleCanvasZoomIntent = useCallback(
    (deltaY: number, clientPosition?: { x: number; y: number }) => {
      if (!flowRef.current || !wrapperRef.current) {
        return;
      }

      const currentViewport = flowRef.current.getViewport();
      const nextZoom =
        deltaY < 0 ? currentViewport.zoom * 1.12 : currentViewport.zoom / 1.12;
      const clampedZoom = Math.min(
        MAX_CANVAS_ZOOM,
        Math.max(MIN_CANVAS_ZOOM, nextZoom),
      );
      if (Math.abs(clampedZoom - currentViewport.zoom) < 0.0001) {
        return;
      }

      const bounds = wrapperRef.current.getBoundingClientRect();
      const clientX = clientPosition?.x ?? bounds.left + bounds.width / 2;
      const clientY = clientPosition?.y ?? bounds.top + bounds.height / 2;
      const isInsideCanvas =
        clientX >= bounds.left &&
        clientX <= bounds.right &&
        clientY >= bounds.top &&
        clientY <= bounds.bottom;

      if (!isInsideCanvas) {
        return;
      }

      const screenX = clientX - bounds.left;
      const screenY = clientY - bounds.top;
      const anchoredFlowX =
        (screenX - currentViewport.x) / currentViewport.zoom;
      const anchoredFlowY =
        (screenY - currentViewport.y) / currentViewport.zoom;

      void flowRef.current.setViewport({
        x: screenX - anchoredFlowX * clampedZoom,
        y: screenY - anchoredFlowY * clampedZoom,
        zoom: clampedZoom,
      });
    },
    [],
  );

  useEffect(() => {
    const preventBrowserZoomWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      handleCanvasZoomIntent(event.deltaY, {
        x: event.clientX,
        y: event.clientY,
      });
    };

    const preventBrowserZoomKeys = (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      const blockedKeys = new Set(["+", "=", "-", "_", "0"]);
      const blockedCodes = new Set([
        "Equal",
        "Minus",
        "Digit0",
        "NumpadAdd",
        "NumpadSubtract",
        "Numpad0",
      ]);
      if (!blockedKeys.has(event.key) && !blockedCodes.has(event.code)) return;
      event.preventDefault();
      event.stopPropagation();
    };

    const preventGestureZoom = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };

    window.addEventListener("wheel", preventBrowserZoomWheel, {
      passive: false,
      capture: true,
    });
    document.addEventListener("wheel", preventBrowserZoomWheel, {
      passive: false,
      capture: true,
    });
    window.addEventListener("keydown", preventBrowserZoomKeys, {
      capture: true,
    });
    document.addEventListener("keydown", preventBrowserZoomKeys, {
      capture: true,
    });
    document.addEventListener("gesturestart", preventGestureZoom, {
      passive: false,
      capture: true,
    });
    document.addEventListener("gesturechange", preventGestureZoom, {
      passive: false,
      capture: true,
    });
    document.addEventListener("gestureend", preventGestureZoom, {
      passive: false,
      capture: true,
    });

    return () => {
      window.removeEventListener("wheel", preventBrowserZoomWheel, true);
      document.removeEventListener("wheel", preventBrowserZoomWheel, true);
      window.removeEventListener("keydown", preventBrowserZoomKeys, true);
      document.removeEventListener("keydown", preventBrowserZoomKeys, true);
      document.removeEventListener("gesturestart", preventGestureZoom, true);
      document.removeEventListener("gesturechange", preventGestureZoom, true);
      document.removeEventListener("gestureend", preventGestureZoom, true);
    };
  }, [handleCanvasZoomIntent]);

  useEffect(() => {
    const handleUndoRedo = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      if (isEditingTarget(event.target)) return;

      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        void undoCanvasChange();
        return;
      }
      if (key === "y" || (key === "z" && event.shiftKey)) {
        event.preventDefault();
        void redoCanvasChange();
      }
    };

    window.addEventListener("keydown", handleUndoRedo, { capture: true });
    return () => window.removeEventListener("keydown", handleUndoRedo, true);
  }, [redoCanvasChange, undoCanvasChange]);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;

    const updateSize = (width: number, height: number) => {
      const nextWidth = Math.round(width);
      const nextHeight = Math.round(height);
      setWrapperSize((current) =>
        current.width === nextWidth && current.height === nextHeight
          ? current
          : { width: nextWidth, height: nextHeight },
      );
    };

    const bounds = wrapper.getBoundingClientRect();
    updateSize(bounds.width, bounds.height);

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      updateSize(entry.contentRect.width, entry.contentRect.height);
    });

    const handleWindowResize = () => {
      const nextBounds = wrapper.getBoundingClientRect();
      updateSize(nextBounds.width, nextBounds.height);
    };

    observer.observe(wrapper);
    window.addEventListener("resize", handleWindowResize);

    return () => {
      window.removeEventListener("resize", handleWindowResize);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    hasAutoFramedProjectRef.current = false;
  }, [projectId]);

  const hasPendingJobs = useMemo(
    () =>
      (project?.jobs ?? []).some(
        (job) => job.status === "queued" || job.status === "running",
      ),
    [project?.jobs],
  );

  useEffect(() => {
    if (!hasPendingJobs) return;
    const timer = window.setInterval(() => {
      void reloadProject({ silent: true });
      void loadGenerationLogs();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [hasPendingJobs, loadGenerationLogs, reloadProject]);

  const actionNode = useMemo(
    () => nodes.find((node) => node.id === actionNodeId) ?? null,
    [actionNodeId, nodes],
  );

  useEffect(() => {
    setPromptSuggestions([]);
  }, [actionNodeId]);

  const isActionNodePending = useMemo(() => {
    if (!actionNode) return false;

    const generationStatus =
      typeof actionNode.data.metadata?.generationStatus === "string"
        ? actionNode.data.metadata.generationStatus
        : null;
    if (generationStatus === "running") {
      return true;
    }

    const generationJobId = actionNode.data.generationJobId;
    if (!generationJobId) return false;

    return (project?.jobs ?? []).some(
      (job) =>
        job.id === generationJobId &&
        (job.status === "queued" || job.status === "running"),
    );
  }, [actionNode, project?.jobs]);
  const nodesById = useMemo(
    () => new Map(nodes.map((node) => [node.id, node])),
    [nodes],
  );
  const normalizedSearchQuery = searchQuery.trim().toLowerCase();
  const searchMatchedNodeIds = useMemo(() => {
    if (!normalizedSearchQuery) return new Set<string>();
    return new Set(
      nodes
        .filter((node) => {
          const haystack = [
            node.data.title,
            node.data.prompt ?? "",
            node.data.modelId ?? "",
            typeof node.data.metadata.role === "string" ? node.data.metadata.role : "",
          ]
            .join("\n")
            .toLowerCase();
          return haystack.includes(normalizedSearchQuery);
        })
        .map((node) => node.id),
    );
  }, [nodes, normalizedSearchQuery]);
  const displayNodes = useMemo(
    () =>
      nodes.map((node) => {
        if (!normalizedSearchQuery) {
          return {
            ...node,
            data: {
              ...node.data,
              searchMatch: false,
              searchDimmed: false,
            },
          };
        }
        const searchMatch = searchMatchedNodeIds.has(node.id);
        return {
          ...node,
          data: {
            ...node.data,
            searchMatch,
            searchDimmed: !searchMatch,
          },
        };
      }),
    [nodes, normalizedSearchQuery, searchMatchedNodeIds],
  );
  const firstSearchMatch = useMemo(
    () => (normalizedSearchQuery ? nodes.find((node) => searchMatchedNodeIds.has(node.id)) ?? null : null),
    [nodes, normalizedSearchQuery, searchMatchedNodeIds],
  );

  useEffect(() => {
    const handleSearchShortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "f") {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    window.addEventListener("keydown", handleSearchShortcut);
    return () => window.removeEventListener("keydown", handleSearchShortcut);
  }, []);

  useEffect(() => {
    if (!normalizedSearchQuery || !firstSearchMatch || !flowRef.current) return;
    const timer = window.setTimeout(() => {
      flowRef.current?.setCenter(
        firstSearchMatch.position.x + (firstSearchMatch.width ?? firstSearchMatch.data.renderWidth) / 2,
        firstSearchMatch.position.y + (firstSearchMatch.height ?? firstSearchMatch.data.renderHeight) / 2,
        { zoom: Math.max(0.35, Math.min(1.05, viewport.zoom || 0.8)), duration: 220 },
      );
    }, 120);
    return () => window.clearTimeout(timer);
  }, [firstSearchMatch, normalizedSearchQuery, viewport.zoom]);

  const directInputs = useMemo(
    () =>
      actionNodeId
        ? edges
            .filter((edge) => edge.target === actionNodeId)
            .map((edge) => nodesById.get(edge.source))
            .filter((node): node is WorkspaceNode => Boolean(node))
        : [],
    [actionNodeId, edges, nodesById],
  );
  const textInputs = useMemo(
    () => directInputs.filter((node) => node.data.kind === "text"),
    [directInputs],
  );
  const imageInputs = useMemo(
    () =>
      directInputs.filter(
        (node) => node.data.kind === "image",
      ),
    [directInputs],
  );
  const videoInputs = useMemo(
    () =>
      directInputs.filter(
        (node) => node.data.kind === "video" && node.data.media,
      ),
    [directInputs],
  );

  const selectedModelId = useMemo(() => {
    if (!actionNode || actionNode.data.kind === "script" || actionNode.data.kind === "grid") {
      return null;
    }
    const rawModelId = actionNode.data.modelId ?? getDefaultModelId(actionNode.data.kind);
    return rawModelId ? coerceModelIdForKind(actionNode.data.kind, rawModelId) : null;
  }, [actionNode]);
  const selectedConfig = useMemo(
    () =>
      actionNode && selectedModelId
        ? readNodeConfig(actionNode.data.kind, selectedModelId, actionNode.data.metadata)
        : null,
    [actionNode, selectedModelId],
  );
  const selectedModel = useMemo<ModelOption | null>(
    () => (selectedModelId ? getModelOption(selectedModelId) : null),
    [selectedModelId],
  );
  const selectedCaps = useMemo<ModelUiCapability | null>(
    () => (selectedModelId ? getModelUiCaps(selectedModelId) : null),
    [selectedModelId],
  );
  const maskPainterBaseNode = useMemo(
    () =>
      maskPainterState
        ? (nodesById.get(maskPainterState.baseImageNodeId) ?? null)
        : null,
    [maskPainterState, nodesById],
  );
  const maskPainterExistingMaskNode = useMemo(
    () =>
      maskPainterState?.existingMaskNodeId
        ? (nodesById.get(maskPainterState.existingMaskNodeId) ?? null)
        : null,
    [maskPainterState, nodesById],
  );
  const estimatedCost = useMemo(() => {
    if (!selectedModel || !selectedConfig) return 0;
    return estimateUsd({
      model: selectedModel,
      sampleCount: selectedConfig.sampleCount,
      outputResolution: selectedConfig.outputResolution,
      videoResolution: selectedConfig.videoResolution,
      durationSeconds: selectedConfig.durationSeconds,
      includeAudio: selectedConfig.includeAudio,
      prompt: actionNode?.data.prompt ?? "",
    });
  }, [actionNode?.data.prompt, selectedConfig, selectedModel]);

  const actionPanelStyle = useMemo(() => {
    if (!actionNode || wrapperSize.width <= 0 || wrapperSize.height <= 0)
      return null;
    const maxAllowedWidth = Math.max(260, wrapperSize.width - 40);
    const nodeWidth =
      (typeof actionNode.width === "number"
        ? actionNode.width
        : DEFAULT_NODE_SIZE[actionNode.data.kind].width) * viewport.zoom;
    const nodeHeight =
      (typeof actionNode.height === "number"
        ? actionNode.height
        : DEFAULT_NODE_SIZE[actionNode.data.kind].height) * viewport.zoom;
    const preferredWidth =
      wrapperSize.width < 760
        ? Math.max(nodeWidth + 12, wrapperSize.width * 0.76)
        : wrapperSize.width < 1080
          ? Math.max(nodeWidth + 12, wrapperSize.width * 0.6)
          : Math.max(nodeWidth + 12, wrapperSize.width * 0.5);
    const minPanelWidth = Math.min(
      actionNode.data.kind === "text" ? 360 : 448,
      maxAllowedWidth,
    );
    const panelWidth = Math.max(
      minPanelWidth,
      Math.min(676, maxAllowedWidth, Math.round(preferredWidth)),
    );
    const nodeX = actionNode.position.x * viewport.zoom + viewport.x;
    const nodeY = actionNode.position.y * viewport.zoom + viewport.y;
    const centerX = nodeX + nodeWidth / 2;
    let left = centerX - panelWidth / 2;
    left = Math.max(16, Math.min(wrapperSize.width - panelWidth - 16, left));
    const top = nodeY + nodeHeight + 14;
    const availableHeight = Math.max(
      184,
      Math.round(wrapperSize.height - top - 18),
    );
    return {
      left,
      top,
      width: panelWidth,
      maxHeight: Math.min(312, availableHeight),
    };
  }, [
    actionNode,
    viewport.x,
    viewport.y,
    viewport.zoom,
    wrapperSize.height,
    wrapperSize.width,
  ]);

  const openMaskPainter = useCallback(() => {
    if (!actionNode || actionNode.data.kind !== "image" || !selectedConfig) {
      showToast("请先选中一个图片编辑节点。");
      return;
    }
    if (!MASK_REQUIRED_IMAGE_MODES.includes(selectedConfig.imageMode)) {
      showToast("当前模式不需要遮罩，只有添加元素、移除元素、扩图会用到遮罩。");
      return;
    }
    const baseImageNode = imageInputs[0];
    if (!baseImageNode?.data.media) {
      showToast("请先连接 1 张输入图片，再打开遮罩画笔。");
      return;
    }
    const existingMaskNode =
      imageInputs.find(
        (node, index) => index > 0 && node.data.metadata.role === "mask",
      ) ?? (imageInputs.length > 1 ? imageInputs[1] : null);
    setMaskPainterState({
      actionNodeId: actionNode.id,
      baseImageNodeId: baseImageNode.id,
      existingMaskNodeId: existingMaskNode?.id ?? null,
    });
  }, [actionNode, imageInputs, selectedConfig, showToast]);

  useEffect(() => {
    if (
      !flowRef.current ||
      !nodes.length ||
      loading ||
      hasAutoFramedProjectRef.current
    )
      return;

    hasAutoFramedProjectRef.current = true;
    window.requestAnimationFrame(() => {
      void flowRef.current?.fitView({
        padding: AUTO_FIT_PADDING,
        duration: 260,
        maxZoom: AUTO_FIT_MAX_ZOOM,
      });
    });
  }, [loading, nodes.length, projectId]);

  const historyJobs = useMemo(
    () =>
      [...(project?.jobs ?? [])]
        .sort(
          (left, right) =>
            +new Date(right.createdAt) - +new Date(left.createdAt),
        )
        .slice(0, 18),
    [project?.jobs],
  );
  const historyUploads = useMemo(
    () =>
      [...(project?.mediaAssets ?? [])]
        .filter(
          (asset) =>
            asset.localPath.includes("/uploads/") ||
            (asset.localPath.startsWith("projects/") &&
              asset.localPath.includes("/uploads/")),
        )
        .sort(
          (left, right) =>
            +new Date(right.createdAt ?? 0) - +new Date(left.createdAt ?? 0),
        )
        .slice(0, 18),
    [project?.mediaAssets],
  );

  const openCreateMenu = useCallback(
    (clientX: number, clientY: number, sourceNodeId: string | null = null) => {
      if (!wrapperRef.current) return;

      const bounds = wrapperRef.current.getBoundingClientRect();
      const flowPosition = flowRef.current?.screenToFlowPosition({
        x: clientX,
        y: clientY,
      }) ?? { x: 240, y: 180 };

      setCreateMenu({
        x: Math.min(
          Math.max(clientX - bounds.left + 10, 16),
          Math.max(16, bounds.width - CREATE_MENU_WIDTH - 16),
        ),
        y: Math.min(
          Math.max(clientY - bounds.top + 10, 84),
          Math.max(84, bounds.height - CREATE_MENU_HEIGHT - 16),
        ),
        flowPosition,
        sourceNodeId,
      });
    },
    [],
  );

  const persistEdge = useCallback(
    async (sourceId: string, targetId: string) => {
      if (!project?.canvases[0] || sourceId === targetId) return null;

      const existingEdge = project.canvases[0].edges.find(
        (edge) => edge.sourceId === sourceId && edge.targetId === targetId,
      );
      if (existingEdge) return existingEdge;

      return apiFetch<CanvasEdgeRecord>("/api/edges", {
        method: "POST",
        body: JSON.stringify({
          canvasId: project.canvases[0].id,
          sourceId,
          targetId,
          label: null,
        }),
      });
    },
    [project?.canvases],
  );

  const createNode = useCallback(
    async (
      kind: NodeKind,
      position?: { x: number; y: number },
      partial?: {
        mediaAsset?: MediaAsset | null;
        mediaAssetId?: string | null;
        title?: string;
        prompt?: string | null;
        metadata?: Record<string, unknown>;
      },
      options?: {
        sourceNodeId?: string | null;
        openPanel?: boolean;
      },
    ) => {
      const canvas = project?.canvases[0];
      if (!canvas) return;
      pushUndoSnapshot();
      const flowPosition = position ??
        flowRef.current?.screenToFlowPosition({
          x: wrapperRef.current ? wrapperRef.current.clientWidth / 2 : 320,
          y: wrapperRef.current ? wrapperRef.current.clientHeight / 2 : 240,
        }) ?? { x: 240, y: 180 };
      const defaults = getNodeConfigDefaults(kind);
      const media =
        partial?.mediaAsset ??
        (partial?.mediaAssetId
          ? (mediaById.get(partial.mediaAssetId) ?? null)
          : null);
      const metadata = {
        role: partial?.mediaAssetId
          ? "uploaded"
          : kind === "text"
            ? "manual"
            : kind === "script" || kind === "grid"
              ? kind
              : "generator",
        aspectRatio: defaults.aspectRatio,
        sampleCount: defaults.sampleCount,
        outputResolution: defaults.outputResolution,
      videoResolution: defaults.videoResolution,
      durationSeconds: defaults.durationSeconds,
      includeAudio: defaults.includeAudio,
      imageMode: defaults.imageMode,
      videoMode: defaults.videoMode,
      personGeneration: defaults.personGeneration,
      safetySetting: defaults.safetySetting,
        manualSize: false,
        ...(partial?.metadata ?? {}),
      };
      const nodeAspectRatio = getNodeAspectRatio(kind, metadata, media);
      const dimensions = getNodeDimensions(
        kind,
        { ...metadata, nodeAspectRatio },
        media,
        DEFAULT_NODE_SIZE[kind].width,
        DEFAULT_NODE_SIZE[kind].height,
      );

      const createdNode = await apiFetch<CanvasNodeRecord>("/api/nodes", {
        method: "POST",
        body: JSON.stringify({
          canvasId: canvas.id,
          type: kind,
          positionX: flowPosition.x,
          positionY: flowPosition.y,
          width: dimensions.width,
          height: dimensions.height,
          data: {
            title: partial?.title ?? makeNodeTitle(kind),
            prompt: partial?.prompt ?? "",
            negativePrompt: null,
            modelId: getDefaultModelId(kind),
            mediaAssetId: partial?.mediaAssetId ?? null,
            generationJobId: null,
            metadata: {
              ...metadata,
              nodeAspectRatio,
            },
          },
        }),
      });

      let createdEdge: CanvasEdgeRecord | null = null;
      if (options?.sourceNodeId) {
        createdEdge = await persistEdge(options.sourceNodeId, createdNode.id);
      }

      if (partial?.mediaAsset) {
        setProject((current) =>
          current
            ? upsertProjectMediaAsset(current, partial.mediaAsset as MediaAsset)
            : current,
        );
      }
      setProject((current) => {
        if (!current) return current;
        let nextProject = applyProjectNodeInsert(current, createdNode);
        if (createdEdge) {
          nextProject = applyProjectEdgeInsert(nextProject, createdEdge);
        }
        return nextProject;
      });
      setNodes((current: WorkspaceNode[]) =>
        applyNodeSelectionFlags(
          [...current, buildWorkspaceNode(createdNode)],
          createdNode.id,
        ),
      );
      if (createdEdge) {
        setEdges((current: Edge[]) => {
          if (current.some((edge) => edge.id === createdEdge.id)) {
            return applyEdgeSelectionFlags(current, null);
          }
          return applyEdgeSelectionFlags(addEdge(buildEdge(createdEdge), current), null);
        });
      }
      syncCanvasSelection(createdNode.id, null);
      setActionNodeId(options?.openPanel ? createdNode.id : null);
      setCreateMenu(null);
      setDrawerOpen(false);
      return createdNode;
    },
    [
      buildWorkspaceNode,
      mediaById,
      persistEdge,
      project?.canvases,
      pushUndoSnapshot,
      setEdges,
      setNodes,
      syncCanvasSelection,
    ],
  );

  const createWorkflowTemplate = useCallback(
    async (templateId: string) => {
      const template = WORKFLOW_TEMPLATES.find((item) => item.id === templateId);
      if (!template) return;
      const origin =
        flowRef.current?.screenToFlowPosition({
          x: wrapperRef.current ? wrapperRef.current.clientWidth / 2 - 320 : 220,
          y: wrapperRef.current ? wrapperRef.current.clientHeight / 2 - 180 : 160,
        }) ?? { x: 220, y: 160 };
      const createdIds: string[] = [];

      for (let index = 0; index < template.nodes.length; index += 1) {
        const item = template.nodes[index];
        const created = await createNode(
          item.kind,
          {
            x: origin.x + (index % 3) * 420,
            y: origin.y + Math.floor(index / 3) * 360,
          },
          {
            title: item.title,
            prompt: item.prompt,
          },
          { openPanel: false },
        );
        if (created) {
          createdIds[index] = created.id;
        }
      }

      for (const [sourceIndex, targetIndex] of template.edges) {
        const sourceId = createdIds[sourceIndex];
        const targetId = createdIds[targetIndex];
        if (!sourceId || !targetId) continue;
        const edge = await persistEdge(sourceId, targetId);
        if (!edge) continue;
        setProject((current) => (current ? applyProjectEdgeInsert(current, edge) : current));
        setEdges((current: Edge[]) =>
          current.some((item) => item.id === edge.id) ? current : addEdge(buildEdge(edge), current),
        );
      }

      setCreateMenu(null);
      setDrawerOpen(false);
      showToast(`已导入“${template.title}”模板。`);
    },
    [createNode, persistEdge, setEdges, showToast],
  );

  const connectSelectedToNode = useCallback(
    async (targetNodeId: string) => {
      const selectedNodes = nodes.filter(
        (node) => node.selected && node.id !== targetNodeId,
      );
      if (!selectedNodes.length) {
        showToast("请先在画布上框选需要连线的节点，再点击“连接选中”。");
        return;
      }

      pushUndoSnapshot();
      let successCount = 0;
      for (const node of selectedNodes) {
        try {
          const edge = await persistEdge(node.id, targetNodeId);
          if (!edge) continue;
          setProject((current) =>
            current ? applyProjectEdgeInsert(current, edge) : current,
          );
          setEdges((current: Edge[]) =>
            current.some((item) => item.id === edge.id)
              ? current
              : addEdge(buildEdge(edge), current),
          );
          successCount += 1;
        } catch {
          // Keep wiring the rest of the selection.
        }
      }

      showToast(
        successCount === selectedNodes.length
          ? `已将 ${successCount} 个节点连接到此节点。`
          : `${successCount}/${selectedNodes.length} 条连线成功。`,
      );
    },
    [nodes, persistEdge, pushUndoSnapshot, setEdges, showToast],
  );

  const toggleCharacterRef = useCallback(
    async (nodeId: string) => {
      const node = nodes.find((item) => item.id === nodeId);
      if (!node) return;
      const isReference = node.data.metadata?.characterRef === true;
      await patchNode(nodeId, {
        metadata: {
          ...node.data.metadata,
          characterRef: !isReference,
          role: !isReference ? "characterRef" : "uploaded",
        },
      });
      showToast(
        !isReference
          ? "已标记为角色参考图。部署剧本或网格时会自动连接到所有 Shot。"
          : "已取消角色参考图标记。",
      );
    },
    [nodes, patchNode, showToast],
  );

  const toggleNodeStarred = useCallback(
    async (nodeId: string) => {
      const node = nodes.find((item) => item.id === nodeId);
      if (!node) return;
      const nextStarred = node.data.metadata?.starred !== true;
      await patchNode(nodeId, {
        metadata: {
          ...node.data.metadata,
          starred: nextStarred,
        },
      });
      showToast(nextStarred ? "已收藏节点。" : "已取消收藏。");
    },
    [nodes, patchNode, showToast],
  );

  const restoreMediaVersion = useCallback(
    async (nodeId: string, mediaAssetId: string) => {
      const node = nodes.find((item) => item.id === nodeId);
      if (!node) return;
      const targetAsset = mediaById.get(mediaAssetId);
      if (!targetAsset) {
        showToast("未找到对应历史素材。");
        return;
      }

      const history = Array.isArray(node.data.metadata.generationHistory)
        ? node.data.metadata.generationHistory.filter(
            (item): item is { mediaAssetId: string; replacedAt?: string } =>
              Boolean(item) &&
              typeof item === "object" &&
              !Array.isArray(item) &&
              typeof (item as { mediaAssetId?: unknown }).mediaAssetId === "string",
          )
        : [];
      const currentAssetId = node.data.media?.id ?? null;
      const nextHistory = [
        ...(currentAssetId && currentAssetId !== mediaAssetId
          ? [{ mediaAssetId: currentAssetId, replacedAt: new Date().toISOString() }]
          : []),
        ...history.filter((item) => item.mediaAssetId !== mediaAssetId && item.mediaAssetId !== currentAssetId),
      ].slice(0, 5);

      await patchNode(nodeId, {
        mediaAssetId,
        metadata: {
          ...node.data.metadata,
          generationHistory: nextHistory,
        },
      });
      showToast("已切换到历史版本。");
    },
    [mediaById, nodes, patchNode, showToast],
  );

  const generateScript = useCallback(async () => {
    if (!actionNode || actionNode.data.kind !== "text") {
      showToast("请先双击一个文字节点再生成剧本。");
      return;
    }

    const imageUrls = imageInputs
      .map((node) => node.data.media?.url)
      .filter((url): url is string => Boolean(url));
    if (!imageUrls.length) {
      showToast("请先将已上传图片的图片节点连接到此文字节点后再生成。");
      return;
    }

    const latestPrompt =
      nodes.find((node) => node.id === actionNode.id)?.data.prompt?.trim() ?? "";
    const textContext = directInputs
      .filter((node) => node.data.kind === "text" && node.data.prompt?.trim())
      .map((node) => node.data.prompt?.trim() ?? "")
      .filter(Boolean)
      .join("\n\n");
    const userText = [latestPrompt, textContext]
      .filter(Boolean)
      .join("\n\n---创意参考---\n\n");

    showToast("正在调用 Gemini 分析图片并生成剧本方案，请稍候...");

    try {
      const result = await apiFetch<{
        ok: boolean;
        script: {
          title?: string;
          totalDurationSeconds?: number;
          shots?: ScriptShot[];
        };
      }>("/api/generate-script", {
        method: "POST",
        body: JSON.stringify({ imageUrls, userText }),
      });

      const shots = Array.isArray(result.script?.shots) ? result.script.shots : [];
      if (!shots.length) {
        throw new Error("Gemini 返回的剧本没有有效分镜。");
      }

      const scriptX = actionNode.position.x;
      const scriptY = actionNode.position.y + (actionNode.height ?? 260) + 100;
      const title = result.script.title || "广告剧本方案";
      await createNode(
        "script",
        { x: scriptX, y: scriptY },
        {
          title,
          prompt: null,
          metadata: {
            role: "script",
            scriptTitle: title,
            totalDurationSeconds:
              typeof result.script.totalDurationSeconds === "number"
                ? result.script.totalDurationSeconds
                : shots.reduce((sum, shot) => sum + (shot.durationSeconds ?? 0), 0),
            shots,
          },
        },
        { sourceNodeId: actionNode.id, openPanel: false },
      );

      showToast(
        `剧本已生成：${shots.length} 个分镜，共 ${
          result.script.totalDurationSeconds ?? shots.reduce((sum, shot) => sum + (shot.durationSeconds ?? 0), 0)
        }s。`,
      );
    } catch (error) {
      showToast(
        error instanceof Error ? `生成剧本失败：${error.message}` : "生成剧本失败，请重试。",
      );
    }
  }, [actionNode, createNode, directInputs, imageInputs, nodes, showToast]);

  const deployScriptNodes = useCallback(
    async (scriptNodeId: string) => {
      const scriptNode = nodes.find((node) => node.id === scriptNodeId);
      if (!scriptNode) return;
      const shots: ScriptShot[] = Array.isArray(scriptNode.data.metadata?.shots)
        ? (scriptNode.data.metadata.shots as ScriptShot[])
        : [];
      if (!shots.length) {
        showToast("剧本节点中没有分镜数据。");
        return;
      }

      const characterRefNodes = nodes.filter(
        (node) =>
          node.data.metadata?.characterRef === true ||
          node.data.metadata?.role === "characterRef",
      );
      const colSpacing = 380;
      const rowSpacing = 330;
      const baseX = scriptNode.position.x;
      const baseY = scriptNode.position.y + (scriptNode.height ?? 380) + 100;
      const updatedShots: ScriptShot[] = [...shots];

      for (let index = 0; index < shots.length; index += 1) {
        const shot = shots[index];
        if (!shot || shot.imageNodeId) continue;

        showToast(`正在部署第 ${index + 1}/${shots.length} 个分镜...`);
        const colX = baseX + index * colSpacing;
        const imageRecord = await createNode(
          "image",
          { x: colX, y: baseY },
          {
            title: `Shot ${shot.shotIndex} 首帧`,
            prompt: shot.firstFramePrompt,
            metadata: {
              role: "generator",
              shotIndex: shot.shotIndex,
              shotType: shot.shotType,
              imageMode: "text_to_image",
            },
          },
          { sourceNodeId: scriptNodeId, openPanel: false },
        );
        const videoRecord = await createNode(
          "video",
          { x: colX, y: baseY + rowSpacing },
          {
            title: `Shot ${shot.shotIndex} 视频`,
            prompt: shot.videoPrompt,
            metadata: {
              role: "generator",
              shotIndex: shot.shotIndex,
              videoMode: "image_to_video",
            },
          },
          { openPanel: false },
        );

        if (imageRecord && videoRecord) {
          const edge = await persistEdge(imageRecord.id, videoRecord.id);
          if (edge) {
            setProject((current) =>
              current ? applyProjectEdgeInsert(current, edge) : current,
            );
            setEdges((current: Edge[]) =>
              current.some((item) => item.id === edge.id)
                ? current
                : addEdge(buildEdge(edge), current),
            );
          }
        }

        for (const refNode of characterRefNodes) {
          for (const target of [imageRecord, videoRecord]) {
            if (!target) continue;
            const edge = await persistEdge(refNode.id, target.id);
            if (!edge) continue;
            setProject((current) =>
              current ? applyProjectEdgeInsert(current, edge) : current,
            );
            setEdges((current: Edge[]) =>
              current.some((item) => item.id === edge.id)
                ? current
                : addEdge(buildEdge(edge), current),
            );
          }
        }

        updatedShots[index] = {
          ...shot,
          imageNodeId: imageRecord?.id ?? null,
          videoNodeId: videoRecord?.id ?? null,
        };
      }

      await patchNode(scriptNodeId, {
        metadata: {
          ...scriptNode.data.metadata,
          shots: updatedShots,
        },
      });
      showToast("部署完成，分镜图片节点和视频节点已创建。");
    },
    [createNode, nodes, patchNode, persistEdge, setEdges, showToast],
  );

  const generateGridFromScript = useCallback(
    async (layout: GridLayout) => {
      if (!actionNode || actionNode.data.kind !== "script") {
        showToast("请先双击剧本节点再生成网格。");
        return;
      }
      const shots: ScriptShot[] = Array.isArray(actionNode.data.metadata?.shots)
        ? (actionNode.data.metadata.shots as ScriptShot[])
        : [];
      if (!shots.length) {
        showToast("剧本节点中没有分镜数据。");
        return;
      }

      const cols = layout === "4x4" ? 4 : layout === "3x3" ? 3 : 2;
      const cells: GridCell[] = shots.slice(0, cols * cols).map((shot, index) => ({
        cellIndex: index + 1,
        shotIndex: shot.shotIndex,
        shotTitle: shot.title,
        prompt: shot.firstFramePrompt,
        imageAssetId: null,
        imageNodeId: null,
        videoNodeId: null,
        upscaled: false,
      }));
      const gridTitle = `${String(actionNode.data.metadata?.scriptTitle ?? "分镜")} · ${layout}`;

      await createNode(
        "grid",
        { x: actionNode.position.x + (actionNode.width ?? 920) + 80, y: actionNode.position.y },
        {
          title: gridTitle,
          prompt: null,
          metadata: {
            role: "grid",
            layout,
            gridTitle,
            gridCells: cells,
            cellUrls: {},
          },
        },
        { sourceNodeId: actionNode.id, openPanel: false },
      );
      showToast(`已创建 ${layout} 网格节点（${cells.length} 格）。`);
    },
    [actionNode, createNode, showToast],
  );

  const deployGridGenerate = useCallback(
    async (gridNodeId: string) => {
      const gridNode = nodes.find((node) => node.id === gridNodeId);
      const canvasId = project?.canvases[0]?.id;
      if (!gridNode || !project?.id || !canvasId) return;

      const cells: GridCell[] = Array.isArray(gridNode.data.metadata?.gridCells)
        ? (gridNode.data.metadata.gridCells as GridCell[])
        : [];
      const layout = ((gridNode.data.metadata?.layout as GridLayout | undefined) ?? "2x2");
      if (!cells.length) {
        showToast("网格节点没有格子数据。");
        return;
      }

      showToast(`正在通过 NanoBanana 2 生成 ${layout} 分镜网格图，请稍候...`);
      try {
        const result = await apiFetch<{
          ok: boolean;
          cells: GridCell[];
          cellUrls: Record<string, string>;
        }>("/api/grid-generate", {
          method: "POST",
          body: JSON.stringify({
            projectId: project.id,
            canvasId,
            gridNodeId,
            layout,
            cells: cells.map((cell) => ({
              cellIndex: cell.cellIndex,
              shotIndex: cell.shotIndex,
              shotTitle: cell.shotTitle,
              prompt: cell.prompt,
            })),
          }),
        });
        await patchNode(gridNodeId, {
          metadata: {
            ...gridNode.data.metadata,
            gridCells: result.cells,
            cellUrls: result.cellUrls,
          },
        });
        await reloadProject({ silent: true });
        showToast(
          `网格图生成完成：${result.cells.filter((cell) => cell.imageAssetId).length} 格已生成。`,
        );
      } catch (error) {
        showToast(
          error instanceof Error ? `生成失败：${error.message}` : "网格图生成失败，请重试。",
        );
      }
    },
    [nodes, patchNode, project?.canvases, project?.id, reloadProject, showToast],
  );

  const splitGridToNodes = useCallback(
    async (gridNodeId: string) => {
      const gridNode = nodes.find((node) => node.id === gridNodeId);
      if (!gridNode) return;
      const cells: GridCell[] = Array.isArray(gridNode.data.metadata?.gridCells)
        ? (gridNode.data.metadata.gridCells as GridCell[])
        : [];
      if (!cells.some((cell) => cell.imageAssetId)) {
        showToast("请先生成网格图再拆分。");
        return;
      }

      const characterRefNodes = nodes.filter(
        (node) =>
          node.data.metadata?.characterRef === true ||
          node.data.metadata?.role === "characterRef",
      );
      const incomingSourceIds = edges
        .filter((edge) => edge.target === gridNodeId)
        .map((edge) => edge.source);
      const upstreamScriptNode =
        nodes.find(
          (node) => incomingSourceIds.includes(node.id) && node.data.kind === "script",
        ) ?? null;
      const shots: ScriptShot[] = Array.isArray(upstreamScriptNode?.data.metadata?.shots)
        ? (upstreamScriptNode.data.metadata.shots as ScriptShot[])
        : [];

      const layout = ((gridNode.data.metadata?.layout as GridLayout | undefined) ?? "2x2");
      const cols = layout === "4x4" ? 4 : layout === "3x3" ? 3 : 2;
      const colSpacing = 340;
      const rowSpacing = 300;
      const baseX = gridNode.position.x;
      const baseY = gridNode.position.y + (gridNode.height ?? 520) + 100;
      const updatedCells: GridCell[] = [...cells];

      showToast(`正在拆分 ${cells.filter((cell) => cell.imageAssetId).length} 个格子...`);

      for (let index = 0; index < cells.length; index += 1) {
        const cell = cells[index];
        if (!cell?.imageAssetId || cell.imageNodeId) continue;

        const row = Math.floor(index / cols);
        const col = index % cols;
        const x = baseX + col * colSpacing;
        const y = baseY + row * rowSpacing;
        const matchedShot = shots.find((shot) => shot.shotIndex === cell.shotIndex);
        const videoPrompt = matchedShot?.videoPrompt ?? cell.prompt;

        const imageRecord = await createNode(
          "image",
          { x, y },
          {
            title: cell.shotTitle,
            prompt: cell.prompt,
            mediaAssetId: cell.imageAssetId,
            metadata: {
              role: "generator",
              shotIndex: cell.shotIndex,
              fromGrid: gridNodeId,
            },
          },
          { sourceNodeId: gridNodeId, openPanel: false },
        );
        const videoRecord = await createNode(
          "video",
          { x, y: y + rowSpacing },
          {
            title: `${cell.shotTitle} 视频`,
            prompt: videoPrompt,
            metadata: {
              role: "generator",
              shotIndex: cell.shotIndex,
              videoMode: "image_to_video",
            },
          },
          { openPanel: false },
        );

        if (imageRecord && videoRecord) {
          const edge = await persistEdge(imageRecord.id, videoRecord.id);
          if (edge) {
            setProject((current) =>
              current ? applyProjectEdgeInsert(current, edge) : current,
            );
            setEdges((current: Edge[]) =>
              current.some((item) => item.id === edge.id)
                ? current
                : addEdge(buildEdge(edge), current),
            );
          }
        }

        for (const refNode of characterRefNodes) {
          for (const target of [imageRecord, videoRecord]) {
            if (!target) continue;
            const edge = await persistEdge(refNode.id, target.id);
            if (!edge) continue;
            setProject((current) =>
              current ? applyProjectEdgeInsert(current, edge) : current,
            );
            setEdges((current: Edge[]) =>
              current.some((item) => item.id === edge.id)
                ? current
                : addEdge(buildEdge(edge), current),
            );
          }
        }

        updatedCells[index] = {
          ...cell,
          imageNodeId: imageRecord?.id ?? null,
          videoNodeId: videoRecord?.id ?? null,
        };
      }

      await patchNode(gridNodeId, {
        metadata: { ...gridNode.data.metadata, gridCells: updatedCells },
      });
      showToast("拆分完成，格子已生成独立图片节点和视频节点。");
    },
    [createNode, edges, nodes, patchNode, persistEdge, setEdges, showToast],
  );

  const upscaleCell = useCallback(
    async (gridNodeId: string, cellIndex: number) => {
      const gridNode = nodes.find((node) => node.id === gridNodeId);
      if (!gridNode || !project?.id) return;
      const cells: GridCell[] = Array.isArray(gridNode.data.metadata?.gridCells)
        ? (gridNode.data.metadata.gridCells as GridCell[])
        : [];
      const cell = cells.find((item) => item.cellIndex === cellIndex);
      if (!cell?.imageAssetId) {
        showToast("此格子尚无图片，请先生成网格图。");
        return;
      }
      if (cell.upscaled) {
        showToast("此格子已高清化。");
        return;
      }

      showToast(`正在高清化第 ${cellIndex} 格...`);
      try {
        const newAsset = await apiFetch<{
          id: string;
          url?: string;
          localPath?: string;
        }>("/api/upscale", {
          method: "POST",
          body: JSON.stringify({
            projectId: project.id,
            imageAssetId: cell.imageAssetId,
            method: "sharp_2x",
          }),
        });
        const updatedCells = cells.map((item) =>
          item.cellIndex === cellIndex
            ? { ...item, imageAssetId: newAsset.id, upscaled: true }
            : item,
        );
        const nextCellUrls = {
          ...((gridNode.data.metadata?.cellUrls as Record<string, string> | undefined) ?? {}),
          [String(cellIndex)]:
            newAsset.url ?? (newAsset.localPath ? `${window.location.origin}/media/${newAsset.localPath}` : ""),
        };
        await patchNode(gridNodeId, {
          metadata: {
            ...gridNode.data.metadata,
            gridCells: updatedCells,
            cellUrls: nextCellUrls,
          },
        });
        if (cell.imageNodeId) {
          await patchNode(cell.imageNodeId, { mediaAssetId: newAsset.id });
        }
        await reloadProject({ silent: true });
        showToast(`第 ${cellIndex} 格高清化完成。`);
      } catch (error) {
        showToast(
          error instanceof Error ? `高清化失败：${error.message}` : "高清化失败，请重试。",
        );
      }
    },
    [nodes, patchNode, project?.id, reloadProject, showToast],
  );

  const optimizePrompt = useCallback(async () => {
    if (!actionNode || (actionNode.data.kind !== "image" && actionNode.data.kind !== "video" && actionNode.data.kind !== "text")) {
      return;
    }
    const latestPrompt =
      nodes.find((node) => node.id === actionNode.id)?.data.prompt?.trim() ?? "";
    if (!latestPrompt) {
      showToast("请先填写提示词再优化。");
      return;
    }
    try {
      const result = await apiFetch<{ ok: boolean; prompt: string }>("/api/optimize-prompt", {
        method: "POST",
        body: JSON.stringify({
          kind: actionNode.data.kind,
          prompt: latestPrompt,
        }),
      });
      const nextPrompt = result.prompt?.trim();
      if (!nextPrompt) throw new Error("Gemini 未返回可用提示词。");
      if (window.confirm("是否用优化后的 Prompt 替换当前内容？")) {
        await patchNode(actionNode.id, { prompt: nextPrompt });
      }
    } catch (error) {
      showToast(
        error instanceof Error ? `优化失败：${error.message}` : "优化失败，请重试。",
      );
    }
  }, [actionNode, nodes, patchNode, showToast]);

  const requestPromptSuggestions = useCallback(async () => {
    if (!actionNode || (actionNode.data.kind !== "image" && actionNode.data.kind !== "video" && actionNode.data.kind !== "text")) {
      return;
    }
    const latestPrompt =
      nodes.find((node) => node.id === actionNode.id)?.data.prompt?.trim() ?? "";
    try {
      const result = await apiFetch<{ ok: boolean; suggestions: PromptSuggestion[] }>("/api/prompt-suggestions", {
        method: "POST",
        body: JSON.stringify({
          kind: actionNode.data.kind,
          prompt: latestPrompt,
        }),
      });
      setPromptSuggestions(result.suggestions.slice(0, 8));
    } catch (error) {
      showToast(
        error instanceof Error ? `建议生成失败：${error.message}` : "建议生成失败，请重试。",
      );
    }
  }, [actionNode, nodes, showToast]);

  const applyPromptSuggestion = useCallback(
    async (suggestion: PromptSuggestion) => {
      if (!actionNode) return;
      const currentPrompt =
        nodes.find((node) => node.id === actionNode.id)?.data.prompt ?? "";
      const nextPrompt = `${currentPrompt.trimEnd()}${currentPrompt.trim() ? ", " : ""}${suggestion.text}`;
      await patchNode(actionNode.id, { prompt: nextPrompt });
    },
    [actionNode, nodes, patchNode],
  );

  const generateMultiAngle = useCallback(async () => {
    if (!actionNode || actionNode.data.kind !== "image" || !actionNode.data.media?.id || !project?.canvases[0]) {
      showToast("请先选中一个带图片素材的图片节点。");
      return;
    }
    const imageModel =
      modelCatalog.find(
        (model) =>
          model.kind === "image" &&
          (model.supportedImageModes as ImageMode[]).includes("image_to_image"),
      ) ??
      getModelOption(getDefaultModelId("image") ?? "");
    const modelId = imageModel?.id ? coerceModelIdForKind("image", imageModel.id) : null;
    if (!modelId) {
      showToast("没有可用的图生图模型。");
      return;
    }
    const config = readNodeConfig("image", modelId, {
      aspectRatio: actionNode.data.metadata.aspectRatio ?? "1:1",
      imageMode: "image_to_image",
      sampleCount: 1,
    });
    const basePrompt = (nodes.find((node) => node.id === actionNode.id)?.data.prompt ?? "product or character").trim();
    const variants = [
      { title: "正面视角", suffix: "front view, full product angle, consistent subject identity" },
      { title: "侧面视角", suffix: "side profile view, same subject, consistent material and proportions" },
      { title: "背面视角", suffix: "back view, same subject, matching lighting and background" },
      { title: "细节特写", suffix: "close-up detail shot, texture and craftsmanship, macro commercial photography" },
    ];

    showToast("正在创建多角度节点并加入生成队列...");
    for (let index = 0; index < variants.length; index += 1) {
      const variant = variants[index];
      const prompt = `${basePrompt}. ${variant.suffix}.`;
      const created = await createNode(
        "image",
        {
          x: actionNode.position.x + 390 + index * 360,
          y: actionNode.position.y,
        },
        {
          title: `${actionNode.data.title} · ${variant.title}`,
          prompt,
          metadata: {
            imageMode: "image_to_image",
            sampleCount: 1,
            aspectRatio: config.aspectRatio,
            outputResolution: config.outputResolution,
            fromMultiAngle: actionNode.id,
            angleLabel: variant.title,
          },
        },
        { sourceNodeId: actionNode.id, openPanel: false },
      );
      if (!created) continue;
      await apiFetch("/api/generation", {
        method: "POST",
        body: JSON.stringify({
          projectId,
          canvasId: project.canvases[0].id,
          sourceNodeId: created.id,
          targetNodeId: created.id,
          inputNodeIds: [actionNode.id],
          modelId,
          prompt,
          negativePrompt: null,
          aspectRatio: config.aspectRatio,
          outputResolution: config.outputResolution,
          width: null,
          height: null,
          durationSeconds: null,
          videoResolution: null,
          sampleCount: 1,
          includeAudio: false,
          imageAssetId: actionNode.data.media.id,
          referenceAssetIds: [],
          referenceBindings: [
            {
              nodeId: actionNode.id,
              assetId: actionNode.data.media.id,
              alias: "image1",
              role: "inputImage",
              referenceType: "asset",
            },
          ],
          textNodeIds: [],
          lastFrameAssetId: null,
          videoAssetId: null,
          operation: "edit",
          imageMode: "image_to_image",
          videoMode: null,
          thinkingLevel: config.thinkingLevel,
          addWatermark: true,
          personGeneration: config.personGeneration,
          safetySetting: config.safetySetting,
          metadata: {
            ...(created.metadata ?? {}),
            role: "generator",
            imageMode: "image_to_image",
            fromMultiAngle: actionNode.id,
            angleLabel: variant.title,
          },
        }),
      });
    }
    await Promise.allSettled([reloadProject({ silent: true }), loadGenerationLogs()]);
    showToast("多角度生成任务已提交。");
  }, [
    actionNode,
    createNode,
    loadGenerationLogs,
    nodes,
    project?.canvases,
    projectId,
    reloadProject,
    showToast,
  ]);

  useEffect(() => {
    deployScriptNodesRef.current = (nodeId) => {
      void deployScriptNodes(nodeId);
    };
    deployGridGenerateRef.current = (nodeId) => {
      void deployGridGenerate(nodeId);
    };
    splitGridToNodesRef.current = (nodeId) => {
      void splitGridToNodes(nodeId);
    };
    upscaleCellRef.current = (nodeId, cellIndex) => {
      void upscaleCell(nodeId, cellIndex);
    };
    connectSelectedToNodeRef.current = (nodeId) => {
      void connectSelectedToNode(nodeId);
    };
    toggleCharacterRefRef.current = (nodeId) => {
      void toggleCharacterRef(nodeId);
    };
    toggleNodeStarredRef.current = (nodeId) => {
      void toggleNodeStarred(nodeId);
    };
    restoreMediaVersionRef.current = (nodeId, mediaAssetId) => {
      void restoreMediaVersion(nodeId, mediaAssetId);
    };
  }, [
    connectSelectedToNode,
    deployGridGenerate,
    deployScriptNodes,
    splitGridToNodes,
    toggleCharacterRef,
    toggleNodeStarred,
    restoreMediaVersion,
    upscaleCell,
  ]);

  const connectNodes = useCallback(
    async (connection: Connection) => {
      if (
        !connection.source ||
        !connection.target ||
        connection.source === connection.target
      ) {
        return;
      }
      try {
        connectionCompletedRef.current = true;
        pushUndoSnapshot();
        const edge = await persistEdge(connection.source, connection.target);
        if (!edge) return;
        setProject((current) =>
          current ? applyProjectEdgeInsert(current, edge) : current,
        );
        setEdges((current: Edge[]) => {
          if (current.some((item) => item.id === edge.id)) return current;
          return addEdge(buildEdge(edge), current);
        });
      } catch (nextError) {
        showToast(
          nextError instanceof Error ? nextError.message : "连接节点失败。",
        );
      }
    },
    [persistEdge, pushUndoSnapshot, setEdges, showToast],
  );

  const replaceNodeMedia = useCallback(
    async (nodeId: string, kind: "image" | "video", file: File) => {
      const inferredType =
        file.type ||
        (/\.(png|jpg|jpeg|webp|gif|bmp|svg)$/i.test(file.name)
          ? "image/*"
          : /\.(mp4|mov|webm|mkv|avi)$/i.test(file.name)
            ? "video/*"
            : "");

      const nextKind = inferredType.startsWith("video/")
        ? "video"
        : inferredType.startsWith("image/")
          ? "image"
          : null;
      if (!nextKind) {
        showToast("只能替换为图片或视频素材。");
        return;
      }
      if (nextKind !== kind) {
        showToast(
          kind === "image"
            ? "图片节点只能替换为图片素材。"
            : "视频节点只能替换为视频素材。",
        );
        return;
      }

      const targetRecord = project?.canvases[0]?.nodes.find(
        (node) => node.id === nodeId,
      );
      if (!targetRecord) {
        showToast("没有找到要替换的节点。");
        return;
      }

      const form = new FormData();
      form.set("file", file);
      form.set("projectId", projectId);

      try {
        const asset = await apiFetch<MediaAsset>(
          `/api/upload?projectId=${projectId}`,
          {
            method: "POST",
            body: form,
          },
        );
        pushUndoSnapshot();

        const currentMetadata = (targetRecord.metadata ?? {}) as Record<
          string,
          unknown
        >;
        const nextMetadata = {
          ...currentMetadata,
          role: "uploaded",
          nodeAspectRatio:
            asset.width && asset.height && asset.width > 0 && asset.height > 0
              ? asset.width / asset.height
              : currentMetadata.nodeAspectRatio,
        };
        const nextDimensions =
          currentMetadata.manualSize === true &&
          targetRecord.width &&
          targetRecord.height
            ? { width: targetRecord.width, height: targetRecord.height }
            : getNodeDimensions(
                kind,
                nextMetadata,
                asset,
                targetRecord.width,
                targetRecord.height,
              );

        const patch: PendingNodePatch = {
          title: asset.originalName || file.name,
          mediaAssetId: asset.id,
          metadata: nextMetadata,
          width: nextDimensions.width,
          height: nextDimensions.height,
        };

        setProject((current) => {
          if (!current) return current;
          return upsertProjectMediaAsset(
            applyProjectNodePatch(current, nodeId, patch),
            asset,
          );
        });
        setNodes((current: WorkspaceNode[]) =>
          current.map((node: WorkspaceNode) =>
            node.id !== nodeId
              ? node
              : {
                  ...applyFlowNodePatch(node, patch),
                  width: nextDimensions.width,
                  height: nextDimensions.height,
                  style: {
                    ...(node.style ?? {}),
                    width: nextDimensions.width,
                    height: nextDimensions.height,
                  },
                  data: {
                    ...node.data,
                    title: asset.originalName || file.name,
                    media: asset,
                    renderWidth: nextDimensions.width,
                    renderHeight: nextDimensions.height,
                    metadata: nextMetadata,
                  },
                },
          ),
        );

        await apiFetch(`/api/nodes/${nodeId}`, {
          method: "PATCH",
          body: JSON.stringify(patch),
        });
        showToast("素材已替换。");
      } catch (nextError) {
        showToast(
          nextError instanceof Error ? nextError.message : "替换素材失败。",
        );
        await reloadProject({ silent: true });
      }
    },
    [
      project?.canvases,
      projectId,
      pushUndoSnapshot,
      reloadProject,
      setNodes,
      showToast,
    ],
  );

  const saveMaskFromPainter = useCallback(
    async (blob: Blob) => {
      if (!maskPainterState) {
        showToast("遮罩画笔状态已失效，请重新打开。");
        return;
      }

      const actionRecord = project?.canvases[0]?.nodes.find(
        (node) => node.id === maskPainterState.actionNodeId,
      );
      if (!actionRecord) {
        showToast("没有找到当前编辑节点。");
        return;
      }

      const file = new File(
        [blob],
        `${actionRecord.title || "mask"}-mask.png`,
        { type: "image/png" },
      );
      const form = new FormData();
      form.set("file", file);
      form.set("projectId", projectId);

      try {
        const asset = await apiFetch<MediaAsset>(
          `/api/upload?projectId=${projectId}`,
          {
            method: "POST",
            body: form,
          },
        );

        if (maskPainterState.existingMaskNodeId) {
          await replaceNodeMedia(
            maskPainterState.existingMaskNodeId,
            "image",
            file,
          );
          const existingMaskRecord = project?.canvases[0]?.nodes.find(
            (node) => node.id === maskPainterState.existingMaskNodeId,
          );
          const nextMetadata = {
            ...((existingMaskRecord?.metadata ?? {}) as Record<
              string,
              unknown
            >),
            role: "mask",
            generatedFromMaskPainter: true,
          };
          await patchNode(maskPainterState.existingMaskNodeId, {
            title: "遮罩图片",
            metadata: nextMetadata,
          });
        } else {
          const createdMaskNode = await createNode(
            "image",
            {
              x: actionRecord.positionX - 260,
              y: actionRecord.positionY + 24,
            },
            {
              mediaAsset: asset,
              mediaAssetId: asset.id,
              title: "遮罩图片",
              prompt: "",
              metadata: {
                role: "mask",
                generatedFromMaskPainter: true,
              },
            },
            { openPanel: false },
          );

          if (createdMaskNode) {
            const edge = await persistEdge(createdMaskNode.id, actionRecord.id);
            if (edge) {
              setProject((current) => {
                if (!current) return current;
                return applyProjectEdgeInsert(
                  upsertProjectMediaAsset(current, asset),
                  edge,
                );
              });
              setEdges((current: Edge[]) => {
                if (current.some((item) => item.id === edge.id)) return current;
                return addEdge(buildEdge(edge), current);
              });
            }
          }
        }

        setProject((current) =>
          current ? upsertProjectMediaAsset(current, asset) : current,
        );
        setMaskPainterState(null);
        showToast(
          "遮罩已保存并连接到当前节点。白色区域会被编辑，黑色区域保持不变。",
        );
      } catch (nextError) {
        showToast(
          nextError instanceof Error ? nextError.message : "保存遮罩失败。",
        );
      }
    },
    [
      createNode,
      maskPainterState,
      patchNode,
      persistEdge,
      project?.canvases,
      projectId,
      replaceNodeMedia,
      setEdges,
      showToast,
    ],
  );

  const uploadAssetToCanvas = useCallback(
    async (file: File, position?: { x: number; y: number }) => {
      const inferredType =
        file.type ||
        (/\.(png|jpg|jpeg|webp|gif|bmp|svg)$/i.test(file.name)
          ? "image/*"
          : /\.(mp4|mov|webm|mkv|avi)$/i.test(file.name)
            ? "video/*"
            : /\.(mp3|wav|aac|m4a|flac)$/i.test(file.name)
              ? "audio/*"
              : "");

      if (inferredType.startsWith("audio/")) {
        showToast("暂不支持将音频文件作为画布节点。");
        return;
      }
      if (
        !inferredType.startsWith("image/") &&
        !inferredType.startsWith("video/")
      ) {
        showToast("当前只能把图片或视频文件拖入画布。");
        return;
      }
      const form = new FormData();
      form.set("file", file);
      form.set("projectId", projectId);
      try {
        const asset = await apiFetch<MediaAsset>(
          `/api/upload?projectId=${projectId}`,
          {
            method: "POST",
            body: form,
          },
        );
        await createNode(
          inferredType.startsWith("video/") ? "video" : "image",
          position,
          {
            mediaAsset: asset,
            mediaAssetId: asset.id,
            title: asset.originalName || file.name,
            metadata: { role: "uploaded" },
          },
        );
      } catch (nextError) {
        showToast(
          nextError instanceof Error ? nextError.message : "上传素材失败。",
        );
      }
    },
    [createNode, projectId, showToast],
  );

  const buildGenerationPayload = useCallback(() => {
    if (!actionNode || !project?.canvases[0]) return null;
    if (actionNode.data.kind === "script" || actionNode.data.kind === "grid") {
      throw new Error("剧本和网格节点不能直接提交普通生成任务，请使用节点上的专用按钮。");
    }
    const rawModelId = actionNode.data.modelId ?? getDefaultModelId(actionNode.data.kind);
    if (!rawModelId) {
      throw new Error("当前节点没有可用生成模型。");
    }
    const requestedModelId = coerceModelIdForKind(
      actionNode.data.kind,
      normalizeModelId(rawModelId),
    );
    if (!requestedModelId) {
      throw new Error("当前节点没有可用生成模型。");
    }
    const requestedModel = getModelOption(requestedModelId);
    if (!requestedModel) {
      throw new Error("当前节点模型无效，请重新选择模型后再生成。");
    }
    const requestedCaps = getModelUiCaps(requestedModelId);
    const config = readNodeConfig(
      actionNode.data.kind,
      requestedModelId,
      actionNode.data.metadata,
    );
    const promptDraft = [
      ...textInputs
        .map((node) => node.data.prompt?.trim())
        .filter((value): value is string => Boolean(value)),
      actionNode.data.prompt?.trim() ?? "",
    ]
      .filter(Boolean)
      .join("\n\n")
      .trim();

    const imageAssetIds = imageInputs
      .map((node) => node.data.media?.id ?? "")
      .filter(Boolean);
    const videoAssetIds = videoInputs
      .map((node) => node.data.media?.id ?? "")
      .filter(Boolean);
    const imageMode =
      actionNode.data.kind === "image" ? config.imageMode : null;
    const videoMode =
      actionNode.data.kind === "video" ? config.videoMode : null;

    const prompt =
      promptDraft ||
      (() => {
        if (imageMode === "virtual_try_on")
          return "请根据连接的人物图和服装图生成自然的试穿效果。";
        if (imageMode === "image_to_image")
          return "请基于输入图片生成一张风格和主体可控的新图片。";
        if (imageMode === "edit_add")
          return "请根据要求向输入图片中添加新的元素。";
        if (imageMode === "edit_remove")
          return "请移除遮罩指定区域中的内容，并自然补全背景。";
        if (imageMode === "edit_outpaint")
          return "请在保持主体一致的前提下扩展输入图片的画面边界。";
        if (imageMode === "edit_product_background")
          return "请保留商品主体，并生成更合适的商品背景。";
        if (imageMode === "edit_mask_free" || imageMode === "image_edit") {
          return "请根据要求自然编辑输入图片。";
        }
        if (videoMode === "image_to_video")
          return "请基于输入图片生成一段自然流畅的视频。";
        if (videoMode === "first_last_frames")
          return "请根据首帧和尾帧生成一段自然过渡的视频。";
        if (videoMode === "video_extension")
          return "请在保持风格和主体一致的前提下延长输入视频。";
        if (videoMode === "reference_subject")
          return "请保持参考主体一致并生成一段风格统一的视频。";
        return "";
      })();

    if (!prompt) {
      throw new Error("请先为当前节点填写提示词，或连接上游文本节点后再生成。");
    }

    if (
      actionNode.data.kind === "image" &&
      imageMode &&
      !requestedCaps.imageModes.includes(imageMode)
    ) {
      throw new Error(
        "当前图片模型不支持所选生成模式，请切换到支持该模式的模型。",
      );
    }

    let imageAssetId: string | null = null;
    let lastFrameAssetId: string | null = null;
    let videoAssetId: string | null = null;
    let referenceAssetIds: string[] = [];
    let operation:
      | "generate"
      | "edit"
      | "summarize"
      | "interpolate"
      | "extend"
      | null = "generate";
    let referenceBindings: Array<{
      nodeId: string;
      assetId: string | null;
      alias: string;
      role: string | null;
      referenceType: "asset" | "style";
    }> = [];

    if (actionNode.data.kind === "image") {
      const bindImageAsset = (
        node: WorkspaceNode,
        index: number,
        role: string | null,
        referenceType: "asset" | "style" = "asset",
      ) => ({
        nodeId: node.id,
        assetId: node.data.media?.id ?? null,
        alias: `image${index + 1}`,
        role,
        referenceType,
      });

      if (imageMode === "text_to_image") {
        if (imageAssetIds.length > 0) {
          throw new Error(
            "文生图模式不需要图片输入，请移除输入素材或切换到图像编辑模式。",
          );
        }
      } else if (imageMode === "virtual_try_on") {
        if (imageAssetIds.length < 2) {
          throw new Error(
            "试穿模式需要 2 张图片：第 1 张为人物图，第 2 张为服装图。",
          );
        }
        imageAssetId = imageAssetIds[0] ?? null;
        referenceAssetIds = imageAssetIds.slice(1, 2);
        referenceBindings = imageInputs
          .slice(0, 2)
          .map((node, index) =>
            bindImageAsset(
              node,
              index,
              index === 0 ? "personImage" : "garmentImage",
            ),
          );
        operation = "edit";
      } else {
        if (imageAssetIds.length < 1) {
          throw new Error("当前图片编辑模式至少需要连接 1 张输入图片。");
        }
        imageAssetId = imageAssetIds[0] ?? null;
        referenceAssetIds = imageAssetIds.slice(
          1,
          Math.max(1, requestedCaps.maxReferenceImages),
        );
        referenceBindings = imageInputs
          .slice(0, Math.max(1, requestedCaps.maxReferenceImages + 1))
          .map((node, index) =>
            bindImageAsset(
              node,
              index,
              imageMode !== null &&
                MASK_REQUIRED_IMAGE_MODES.includes(imageMode) &&
                index === 1
                ? "mask"
                : imageMode === "edit_product_background" && index === 0
                  ? "productImage"
                  : index === 0
                    ? "inputImage"
                    : "referenceImage",
            ),
          );
        operation = "edit";
      }
    }

    if (actionNode.data.kind === "video") {
      if (videoMode && !requestedCaps.videoModes.includes(videoMode)) {
        throw new Error(
          "当前视频模型不支持所选生成模式，请切换到支持该模式的模型。",
        );
      }

      const bindVideoImage = (
        node: WorkspaceNode,
        index: number,
        role: string | null,
        referenceType: "asset" | "style" = "asset",
      ) => ({
        nodeId: node.id,
        assetId: node.data.media?.id ?? null,
        alias: `image${index + 1}`,
        role,
        referenceType,
      });

      if (videoMode === "video_extension") {
        if (
          !requestedModel.supportsVideoInput ||
          !requestedModel.supportsVideoExtension
        ) {
          throw new Error(
            "当前视频模型不支持视频延长，请改用支持延长的 Veo 模型。",
          );
        }
        if (videoAssetIds.length < 1) {
          throw new Error("视频延长模式需要连接 1 个视频节点。");
        }
        videoAssetId = videoAssetIds[0] ?? null;
        operation = "extend";
      } else if (videoMode === "image_to_video") {
        if (!requestedModel.supportsImageInput) {
          throw new Error("当前视频模型不支持图生视频。");
        }
        if (imageAssetIds.length < 1) {
          throw new Error("图生视频模式需要连接 1 张图片。");
        }
        imageAssetId = imageAssetIds[0] ?? null;
        referenceBindings = imageInputs
          .slice(0, 1)
          .map((node, index) => bindVideoImage(node, index, "inputImage"));
      } else if (videoMode === "first_last_frames") {
        if (!requestedModel.supportsFirstLastFrames) {
          throw new Error("当前视频模型不支持首尾帧生成。");
        }
        if (imageAssetIds.length < 2) {
          throw new Error(
            "首尾帧模式需要 2 张图片：第 1 张是首帧，第 2 张是尾帧。",
          );
        }
        imageAssetId = imageAssetIds[0] ?? null;
        lastFrameAssetId = imageAssetIds[1] ?? null;
        referenceBindings = imageInputs
          .slice(0, 2)
          .map((node, index) =>
            bindVideoImage(
              node,
              index,
              index === 0 ? "firstFrame" : "lastFrame",
            ),
          );
      } else if (videoMode === "reference_subject") {
        if (!requestedModel.supportsReferenceImages) {
          throw new Error("当前视频模型不支持参考主体模式，请改用 Veo 3.1。");
        }
        if (imageAssetIds.length < 1) {
          throw new Error("参考主体模式至少需要 1 张参考图。");
        }
        referenceAssetIds = imageAssetIds.slice(
          0,
          Math.max(1, requestedCaps.maxReferenceImages),
        );
        referenceBindings = imageInputs
          .slice(0, Math.max(1, requestedCaps.maxReferenceImages))
          .map((node, index) =>
            bindVideoImage(node, index, "subjectReference", "asset"),
          );
      } else if (videoMode === "reference_style") {
        if (!requestedModel.supportsReferenceImages) {
          throw new Error(
            "当前视频模型不支持风格参考图，请切换到支持参考图的 Veo 模型。",
          );
        }
        if (imageAssetIds.length < 1) {
          throw new Error("风格参考模式至少需要 1 张参考图。");
        }
        referenceAssetIds = imageAssetIds.slice(
          0,
          Math.max(1, requestedCaps.maxReferenceImages),
        );
        referenceBindings = imageInputs
          .slice(0, Math.max(1, requestedCaps.maxReferenceImages))
          .map((node, index) =>
            bindVideoImage(node, index, "styleReference", "style"),
          );
      } else if (
        videoMode === "video_inpaint_insert" ||
        videoMode === "video_inpaint_remove"
      ) {
        if (!requestedModel.supportsVideoInput) {
          throw new Error(
            "当前视频模型不支持视频编辑，请切换到支持视频输入的 Veo 模型。",
          );
        }
        if (videoAssetIds.length < 1) {
          throw new Error("视频编辑模式需要连接 1 段待编辑视频。");
        }
        videoAssetId = videoAssetIds[0] ?? null;
        operation = "edit";
        if (videoMode === "video_inpaint_insert") {
          if (imageAssetIds.length < 1) {
            throw new Error("视频插入模式至少需要 1 张插入图片。");
          }
          imageAssetId = imageAssetIds[0] ?? null;
        }
        referenceAssetIds = imageAssetIds.slice(
          videoMode === "video_inpaint_insert" ? 1 : 0,
          2,
        );
        referenceBindings = [
          ...imageInputs
            .slice(0, videoMode === "video_inpaint_insert" ? 2 : 1)
            .map((node, index) =>
              bindVideoImage(
                node,
                index,
                videoMode === "video_inpaint_insert"
                  ? index === 0
                    ? "insertImage"
                    : "mask"
                  : "mask",
                "asset",
              ),
            ),
        ];
      } else {
        if (imageAssetIds.length > 0 || videoAssetIds.length > 0) {
          throw new Error(
            "文生视频模式不需要输入素材，请移除输入，或切换到对应的视频模式。",
          );
        }
      }
    }

    return {
      projectId,
      canvasId: project.canvases[0].id,
      sourceNodeId: actionNode.id,
      targetNodeId: actionNode.id,
      inputNodeIds: directInputs.map((node) => node.id),
      modelId: requestedModelId,
      prompt,
      negativePrompt: actionNode.data.negativePrompt ?? null,
      aspectRatio: config.aspectRatio,
      outputResolution: config.outputResolution,
      width: null,
      height: null,
      durationSeconds:
        actionNode.data.kind === "video" ? config.durationSeconds : null,
      videoResolution:
        actionNode.data.kind === "video" ? config.videoResolution : null,
      sampleCount: config.sampleCount,
      includeAudio:
        actionNode.data.kind === "video" ? config.includeAudio : false,
      imageAssetId,
      referenceAssetIds,
      referenceBindings,
      textNodeIds: textInputs.map((node) => node.id),
      lastFrameAssetId,
      videoAssetId,
      operation,
      imageMode,
      videoMode,
      thinkingLevel:
        requestedModel.supportsThinking ? config.thinkingLevel : null,
      addWatermark: true,
      personGeneration: config.personGeneration,
      safetySetting: config.safetySetting,
      metadata: {
        ...actionNode.data.metadata,
        role: actionNode.data.kind === "text" ? "generated-text" : "generator",
        aspectRatio: config.aspectRatio,
        sampleCount: config.sampleCount,
        outputResolution: config.outputResolution,
        videoResolution: config.videoResolution,
        durationSeconds: config.durationSeconds,
        includeAudio:
          actionNode.data.kind === "video" ? config.includeAudio : false,
        imageMode,
        videoMode,
        personGeneration: config.personGeneration,
        safetySetting: config.safetySetting,
        thinkingLevel:
          requestedModel.supportsThinking ? config.thinkingLevel : null,
      },
    };
  }, [
    actionNode,
    directInputs,
    imageInputs,
    project?.canvases,
    projectId,
    textInputs,
    videoInputs,
  ]);

  const runGeneration = useCallback(async () => {
    try {
      const payload = buildGenerationPayload();
      if (!payload) {
        showToast("请先选中一个节点再开始生成。");
        return;
      }
      await apiFetch("/api/generation", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      showToast(
        `${actionNode?.data.title || makeNodeTitle(actionNode?.data.kind ?? "image")} 已加入生成队列。`,
      );
      await reloadProject({ silent: true });
      await loadGenerationLogs();
    } catch (nextError) {
      await Promise.allSettled([
        reloadProject({ silent: true }),
        loadGenerationLogs(),
      ]);
      showToast(
        nextError instanceof Error
          ? formatGenerationFailureMessage(nextError.message)
          : "提交生成任务失败。",
      );
    }
  }, [
    actionNode,
    buildGenerationPayload,
    loadGenerationLogs,
    reloadProject,
    showToast,
  ]);

  const deleteEdgeById = useCallback(async (edgeId: string) => {
    await apiFetch(`/api/edges/${edgeId}`, { method: "DELETE" });
  }, []);

  const syncDeletedEdges = useCallback(
    async (deletedEdges: Edge[]) => {
      if (!deletedEdges.length) return;
      const deletedEdgeIds = new Set(deletedEdges.map((edge) => edge.id));
      setProject((current) =>
        current ? applyProjectEdgeDelete(current, deletedEdgeIds) : current,
      );

      try {
        await Promise.all(
          deletedEdges.map(async (edge) => {
            try {
              await deleteEdgeById(edge.id);
            } catch (error) {
              const message = error instanceof Error ? error.message : "";
              if (message.includes("not found")) return;
              throw error;
            }
          }),
        );
      } catch (nextError) {
        showToast(
          nextError instanceof Error ? nextError.message : "删除连线失败。",
        );
        await reloadProject({ silent: true });
      }
    },
    [deleteEdgeById, reloadProject, showToast],
  );

  const syncDeletedNodes = useCallback(
    async (deletedNodes: WorkspaceNode[]) => {
      if (!deletedNodes.length) return;
      const deletedNodeIds = new Set(deletedNodes.map((node) => node.id));
      setProject((current) =>
        current ? applyProjectNodeDelete(current, deletedNodeIds) : current,
      );

      try {
        await Promise.all(
          deletedNodes.map((node) =>
            apiFetch(`/api/nodes/${node.id}`, {
              method: "DELETE",
            }),
          ),
        );
        if (deletedNodes.some((node) => node.id === actionNodeId)) {
          setActionNodeId(null);
        }
        if (deletedNodes.some((node) => node.id === selectedNodeId)) {
          syncCanvasSelection(null, selectedEdgeIdRef.current);
        }
      } catch (nextError) {
        showToast(
          nextError instanceof Error ? nextError.message : "删除节点失败。",
        );
        await reloadProject({ silent: true });
      }
    },
    [
      actionNodeId,
      reloadProject,
      selectedNodeId,
      showToast,
      syncCanvasSelection,
    ],
  );

  const updateSelectedConfig = useCallback(
    (patch: Partial<NodeConfig>) => {
      if (!actionNode || !selectedConfig) return;
      if (actionNode.data.kind === "script" || actionNode.data.kind === "grid") return;
      let nextModelId: string | undefined;
      let nextConfig = { ...selectedConfig, ...patch };

      if (
        actionNode.data.kind === "video" &&
        patch.videoMode === "image_to_video"
      ) {
        const presetModelId = coerceModelIdForKind(
          "video",
          IMAGE_TO_VIDEO_WORKSPACE_PRESET.modelId,
        );
        if (presetModelId) {
          nextModelId = presetModelId;
          nextConfig = resolveNodeConfigForModel(
            actionNode.data.kind,
            presetModelId,
            actionNode.data.metadata,
            {
              ...nextConfig,
              aspectRatio: IMAGE_TO_VIDEO_WORKSPACE_PRESET.aspectRatio,
              videoResolution: IMAGE_TO_VIDEO_WORKSPACE_PRESET.videoResolution,
              personGeneration: IMAGE_TO_VIDEO_WORKSPACE_PRESET.personGeneration,
              safetySetting: IMAGE_TO_VIDEO_WORKSPACE_PRESET.safetySetting,
            },
          );
        }
      }

      const nextMetadata: Record<string, unknown> = {
        ...actionNode.data.metadata,
        ...nextConfig,
      };
      const nextDimensions =
        actionNode.data.kind !== "text" && nextMetadata.manualSize !== true
          ? getNodeDimensions(
              actionNode.data.kind,
              nextMetadata,
              actionNode.data.media,
              null,
              null,
            )
          : null;
      void patchNode(actionNode.id, {
        ...(nextModelId ? { modelId: nextModelId } : {}),
        metadata: nextMetadata,
        ...(nextDimensions ?? {}),
      });
    },
    [actionNode, patchNode, selectedConfig],
  );

  const updateSelectedModel = useCallback(
    (modelId: string) => {
      if (!actionNode) return;
      if (actionNode.data.kind === "script" || actionNode.data.kind === "grid") return;
      const normalized = coerceModelIdForKind(
        actionNode.data.kind,
        normalizeModelId(modelId),
      );
      if (!normalized) return;
      const nextConfig = resolveNodeConfigForModel(
        actionNode.data.kind,
        normalized,
        actionNode.data.metadata,
      );
      const nextMetadata: Record<string, unknown> = {
        ...actionNode.data.metadata,
        ...nextConfig,
      };
      const nextDimensions =
        actionNode.data.kind !== "text" && nextMetadata.manualSize !== true
          ? getNodeDimensions(
              actionNode.data.kind,
              nextMetadata,
              actionNode.data.media,
              null,
              null,
            )
          : null;
      void patchNode(actionNode.id, {
        modelId: normalized,
        metadata: nextMetadata,
        ...(nextDimensions ?? {}),
      });
    },
    [actionNode, patchNode],
  );

  const nodeContextTarget = useMemo(
    () =>
      nodeContextMenu
        ? (nodes.find((node) => node.id === nodeContextMenu.nodeId) ?? null)
        : null,
    [nodeContextMenu, nodes],
  );

  const copyPromptToClipboard = useCallback(async () => {
    if (!nodeContextTarget?.data.prompt) {
      showToast("当前节点没有可复制的 Prompt。");
      return;
    }
    try {
      await navigator.clipboard.writeText(nodeContextTarget.data.prompt);
      showToast("Prompt 已复制。");
      setNodeContextMenu(null);
    } catch {
      showToast("复制失败，请检查浏览器剪贴板权限。");
    }
  }, [nodeContextTarget, showToast]);

  const duplicateContextNode = useCallback(async () => {
    if (!nodeContextTarget) return;
    await createNode(
      nodeContextTarget.data.kind,
      {
        x: nodeContextTarget.position.x + 36,
        y: nodeContextTarget.position.y + 36,
      },
      {
        mediaAsset: nodeContextTarget.data.media,
        mediaAssetId: nodeContextTarget.data.media?.id ?? null,
        title: `${nodeContextTarget.data.title || makeNodeTitle(nodeContextTarget.data.kind)} 副本`,
        prompt: nodeContextTarget.data.prompt,
        metadata: { ...nodeContextTarget.data.metadata, copiedFromNodeId: nodeContextTarget.id },
      },
      { openPanel: false },
    );
    setNodeContextMenu(null);
  }, [createNode, nodeContextTarget]);

  const upscaleContextImage = useCallback(async () => {
    if (!nodeContextTarget || nodeContextTarget.data.kind !== "image" || !nodeContextTarget.data.media?.id || !project?.id) {
      showToast("当前节点没有可高清化的图片。");
      return;
    }
    try {
      const asset = await apiFetch<{ id: string }>("/api/upscale", {
        method: "POST",
        body: JSON.stringify({
          projectId: project.id,
          imageAssetId: nodeContextTarget.data.media.id,
          method: "sharp_2x",
        }),
      });
      await patchNode(nodeContextTarget.id, {
        mediaAssetId: asset.id,
        metadata: { ...nodeContextTarget.data.metadata, upscaled: true },
      });
      await reloadProject({ silent: true });
      showToast("图片已高清化。");
      setNodeContextMenu(null);
    } catch (error) {
      showToast(
        error instanceof Error ? `高清化失败：${error.message}` : "高清化失败，请重试。",
      );
    }
  }, [nodeContextTarget, patchNode, project?.id, reloadProject, showToast]);

  const handleCanvasDrop = useCallback(
    (event: ReactDragEvent<HTMLDivElement>) => {
      event.preventDefault();
      const point = flowRef.current?.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      }) ?? { x: 240, y: 180 };
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        showToast("无法识别拖拽落点，请重试。");
        return;
      }
      const nodeKind = event.dataTransfer.getData(
        "application/aigc-room-node",
      ) as NodeKind | "";
      if (nodeKind && NODE_KINDS.has(nodeKind)) {
        void createNode(nodeKind, point);
        return;
      }
      const assetPayload = event.dataTransfer.getData(
        "application/aigc-room-asset",
      );
      if (assetPayload) {
        try {
          const asset = JSON.parse(assetPayload) as MediaAsset;
          void createNode(asset.kind === "video" ? "video" : "image", point, {
            mediaAsset: asset,
            mediaAssetId: asset.id,
            title: asset.originalName,
            metadata: {
              role: "history",
            },
          });
          return;
        } catch {
          showToast("历史素材拖拽数据无法解析。");
          return;
        }
      }

      Array.from(event.dataTransfer.files ?? []).forEach((file, index) => {
        void uploadAssetToCanvas(file, {
          x: point.x + index * 28,
          y: point.y + index * 18,
        });
      });
    },
    [createNode, showToast, uploadAssetToCanvas],
  );

  const handlePaneContextMenu = useCallback(
    (event: ReactMouseEvent) => {
      event.preventDefault();
      syncCanvasSelection(null, null);
      setActionNodeId(null);
      setNodeContextMenu(null);
      openCreateMenu(event.clientX, event.clientY);
    },
    [openCreateMenu, syncCanvasSelection],
  );

  const handleNodeContextMenu = useCallback(
    (event: ReactMouseEvent, node: WorkspaceNode) => {
      event.preventDefault();
      event.stopPropagation();
      syncCanvasSelection(node.id, null);
      setActionNodeId(null);
      setCreateMenu(null);
      const bounds = wrapperRef.current?.getBoundingClientRect();
      setNodeContextMenu({
        nodeId: node.id,
        x: bounds ? event.clientX - bounds.left : event.clientX,
        y: bounds ? event.clientY - bounds.top : event.clientY,
      });
    },
    [syncCanvasSelection],
  );

  useEffect(() => {
    if (!actionNodeId) return;
    if (nodes.some((node) => node.id === actionNodeId)) return;
    setActionNodeId(null);
  }, [actionNodeId, nodes]);

  useEffect(() => {
    if (!selectedNodeId) return;
    if (nodes.some((node) => node.id === selectedNodeId)) return;
    syncCanvasSelection(null, selectedEdgeIdRef.current);
  }, [nodes, selectedNodeId, syncCanvasSelection]);

  useEffect(() => {
    if (!selectedEdgeId) return;
    if (edges.some((edge) => edge.id === selectedEdgeId)) return;
    syncCanvasSelection(selectedNodeIdRef.current, null);
  }, [edges, selectedEdgeId, syncCanvasSelection]);

  useEffect(() => {
    if (!createMenu) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (createMenuRef.current?.contains(event.target as Node)) return;
      setCreateMenu(null);
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setCreateMenu(null);
      }
    };

    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleEscape);

    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleEscape);
    };
  }, [createMenu]);

  useEffect(() => {
    if (!nodeContextMenu) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (nodeContextMenuRef.current?.contains(event.target as Node)) return;
      setNodeContextMenu(null);
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setNodeContextMenu(null);
    };

    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleEscape);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleEscape);
    };
  }, [nodeContextMenu]);

  const handlePaneClick = useCallback(() => {
    syncCanvasSelection(null, null);
    setActionNodeId(null);
    setCreateMenu(null);
    setNodeContextMenu(null);
  }, [syncCanvasSelection]);

  const handleNodeClick = useCallback(
    (_event: unknown, node: WorkspaceNode) => {
      syncCanvasSelection(node.id, null);
      setActionNodeId(null);
      setCreateMenu(null);
      setNodeContextMenu(null);
    },
    [syncCanvasSelection],
  );

  const handleNodeDoubleClick = useCallback(
    (_event: unknown, node: WorkspaceNode) => {
      syncCanvasSelection(node.id, null);
      setActionNodeId(node.id);
      setCreateMenu(null);
      setNodeContextMenu(null);
    },
    [syncCanvasSelection],
  );

  const handleEdgeClick = useCallback(
    (_event: unknown, edge: Edge) => {
      syncCanvasSelection(null, edge.id);
      setActionNodeId(null);
      setCreateMenu(null);
      setNodeContextMenu(null);
    },
    [syncCanvasSelection],
  );

  const handleSelectionChange = useCallback(
    ({
      nodes: selectedNodes,
      edges: selectedEdges,
    }: {
      nodes: WorkspaceNode[];
      edges: Edge[];
    }) => {
      const nextSelectedNodeId = selectedNodes[0]?.id ?? null;
      const nextSelectedEdgeId = selectedEdges[0]?.id ?? null;
      if (
        nextSelectedNodeId === selectedNodeIdRef.current &&
        nextSelectedEdgeId === selectedEdgeIdRef.current
      ) {
        return;
      }
      syncCanvasSelection(nextSelectedNodeId, nextSelectedEdgeId);
      if (selectedEdges.length) {
        setActionNodeId(null);
      }
    },
    [syncCanvasSelection],
  );

  const handleConnectStart = useCallback(
    (_event: unknown, params: OnConnectStartParams) => {
      connectionCompletedRef.current = false;
      connectSourceNodeIdRef.current =
        params.handleType === "source" ? params.nodeId : null;
    },
    [],
  );

  const handleConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent) => {
      const sourceNodeId = connectSourceNodeIdRef.current;
      const connectionCompleted = connectionCompletedRef.current;
      connectSourceNodeIdRef.current = null;
      connectionCompletedRef.current = false;

      if (!sourceNodeId || connectionCompleted) {
        return;
      }

      const target = event.target as HTMLElement | null;
      if (
        target?.closest(".react-flow__handle") ||
        target?.closest(".react-flow__node")
      ) {
        return;
      }

      const point = "changedTouches" in event ? event.changedTouches[0] : event;
      if (!point) return;

      openCreateMenu(point.clientX, point.clientY, sourceNodeId);
    },
    [openCreateMenu],
  );

  const handleNodesDelete = useCallback(
    (deletedNodes: WorkspaceNode[]) => {
      if (deletedNodes.length) {
        pushUndoSnapshot();
      }
      void syncDeletedNodes(deletedNodes);
    },
    [pushUndoSnapshot, syncDeletedNodes],
  );

  const handleEdgesDelete = useCallback(
    (deletedEdges: Edge[]) => {
      if (deletedEdges.length) {
        pushUndoSnapshot();
      }
      void syncDeletedEdges(deletedEdges);
    },
    [pushUndoSnapshot, syncDeletedEdges],
  );

  useEffect(() => {
    const handleDeleteKey = (event: KeyboardEvent) => {
      if (event.key !== "Delete") return;

      if (isEditingTarget(event.target)) {
        return;
      }

      const nodesToDelete = nodes.filter(
        (node) => node.id === selectedNodeId || node.selected,
      );
      const edgesToDelete = edges.filter(
        (edge) => edge.id === selectedEdgeId || edge.selected,
      );

      if (!nodesToDelete.length && !edgesToDelete.length) {
        return;
      }

      event.preventDefault();
      pushUndoSnapshot();

      if (nodesToDelete.length) {
        const nodeIds = new Set(nodesToDelete.map((node) => node.id));
        syncCanvasSelection(null, null);
        setActionNodeId(null);
        setNodes((current: WorkspaceNode[]) =>
          current.filter((node: WorkspaceNode) => !nodeIds.has(node.id)),
        );
        setEdges((current: Edge[]) =>
          current.filter(
            (edge: Edge) =>
              !nodeIds.has(edge.source) && !nodeIds.has(edge.target),
          ),
        );
        void syncDeletedNodes(nodesToDelete);
        return;
      }

      if (edgesToDelete.length) {
        const edgeIds = new Set(edgesToDelete.map((edge) => edge.id));
        syncCanvasSelection(selectedNodeIdRef.current, null);
        setEdges((current: Edge[]) =>
          current.filter((edge: Edge) => !edgeIds.has(edge.id)),
        );
        void syncDeletedEdges(edgesToDelete);
      }
    };

    window.addEventListener("keydown", handleDeleteKey);
    return () => window.removeEventListener("keydown", handleDeleteKey);
  }, [
    edges,
    nodes,
    pushUndoSnapshot,
    selectedEdgeId,
    selectedNodeId,
    setEdges,
    setNodes,
    syncCanvasSelection,
    syncDeletedEdges,
    syncDeletedNodes,
  ]);

  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      if (isEditingTarget(event.target)) return;

      const items = Array.from(event.clipboardData?.items ?? []);
      const center = () =>
        flowRef.current?.screenToFlowPosition({
          x: (wrapperRef.current?.clientWidth ?? 800) / 2,
          y: (wrapperRef.current?.clientHeight ?? 600) / 2,
        });

      const imageItem = items.find((item) => item.type.startsWith("image/"));
      if (imageItem) {
        const file = imageItem.getAsFile();
        if (file) {
          void uploadAssetToCanvas(file, center() ?? undefined);
          return;
        }
      }

      for (const item of items) {
        if (item.kind !== "file") continue;
        const file = item.getAsFile();
        if (!file) continue;
        if (file.type.startsWith("video/") || /\.(mp4|mov|webm|mkv|avi)$/i.test(file.name)) {
          void uploadAssetToCanvas(file, center() ?? undefined);
          return;
        }
      }

      const textItem = items.find((item) => item.type === "text/plain");
      if (!textItem) return;

      new Promise<void>((resolve, reject) => {
        textItem.getAsString((text) => {
          const trimmed = text.trim();
          if (!trimmed) {
            resolve();
            return;
          }
          createNode("text", center() ?? undefined, {
            prompt: trimmed,
            title: trimmed.slice(0, 30) || "粘贴文本",
          })
            .then(() => resolve())
            .catch(reject);
        });
      }).catch((error: unknown) => {
        showToast(error instanceof Error ? error.message : "粘贴失败，请重试。");
      });
    };

    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [createNode, showToast, uploadAssetToCanvas]);

  const zoomTo = useCallback(
    (nextZoom: number) => {
      const clamped = Math.min(
        MAX_CANVAS_ZOOM,
        Math.max(MIN_CANVAS_ZOOM, nextZoom),
      );
      void flowRef.current?.setViewport(
        { ...viewport, zoom: clamped },
        { duration: 180 },
      );
    },
    [viewport],
  );

  const fitCanvas = useCallback(() => {
    void flowRef.current?.fitView({
      padding: AUTO_FIT_PADDING,
      duration: 220,
      maxZoom: AUTO_FIT_MAX_ZOOM,
    });
  }, []);

  return (
    <div className="min-h-screen bg-[#090c11] text-white">
      <div className="flex h-screen overflow-hidden">
        <div
          ref={wrapperRef}
          className="relative flex-1 overflow-hidden"
          onDragOver={(event) => event.preventDefault()}
          onDrop={handleCanvasDrop}
        >
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_left,rgba(243,179,61,0.12),transparent_28%),radial-gradient(circle_at_bottom_right,rgba(79,215,197,0.12),transparent_26%)]" />

          <div className="absolute left-5 top-4 z-40 flex items-center gap-3 rounded-full border border-white/10 bg-[#12161e]/92 px-4 py-2 shadow-[0_18px_60px_rgba(0,0,0,0.38)] backdrop-blur-xl">
            <Link
              href="/projects"
              className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-sm text-white/78 transition hover:bg-white/[0.08] hover:text-white"
            >
              <ArrowLeft className="size-4" />
              <span>项目</span>
            </Link>
            <div className="h-5 w-px bg-white/10" />
            <div>
              <div className="text-sm font-semibold text-white">
                {project?.name ?? "正在加载项目..."}
              </div>
              <div className="text-[11px] text-white/38">
                {project?.canvases[0]?.nodes.length ?? 0} 个节点{" "}
                {project?.jobs?.length ?? 0} 条任务
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                void exportProjectZip();
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-sm text-white/70 transition hover:bg-white/[0.08] hover:text-white"
              title="导出 generated 媒体 ZIP"
            >
              <Download className="size-4" />
              <span>导出</span>
            </button>
          </div>

          <div className="absolute left-1/2 top-4 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/10 bg-[#12161e]/92 px-3 py-2 shadow-[0_18px_60px_rgba(0,0,0,0.38)] backdrop-blur-xl">
            <button
              type="button"
              onClick={() => setToolMode("select")}
              className={[
                "inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-sm transition",
                toolMode === "select"
                  ? "bg-[#f3b33d] text-[#111318]"
                  : "bg-white/[0.04] text-white/70 hover:bg-white/[0.08] hover:text-white",
              ].join(" ")}
            >
              <MousePointer2 className="size-4" />
              <span>{zh.workspace.select}</span>
            </button>
            <button
              type="button"
              onClick={() => setToolMode("pan")}
              className={[
                "inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-sm transition",
                toolMode === "pan"
                  ? "bg-[#f3b33d] text-[#111318]"
                  : "bg-white/[0.04] text-white/70 hover:bg-white/[0.08] hover:text-white",
              ].join(" ")}
            >
              <Move className="size-4" />
              <span>{zh.workspace.pan}</span>
            </button>
            <div className="h-5 w-px bg-white/10" />
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex items-center gap-2 rounded-full bg-white/[0.04] px-3 py-1.5 text-sm text-white/70 transition hover:bg-white/[0.08] hover:text-white"
            >
              <Settings2 className="size-4" />
              <span>设置</span>
            </button>
            <div className="flex h-8 w-[220px] items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3">
              <Search className="size-4 shrink-0 text-white/38" />
              <input
                ref={searchInputRef}
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="搜索节点"
                className="h-full min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-white/30"
              />
              {normalizedSearchQuery ? (
                <span className="shrink-0 text-[11px] tabular-nums text-white/38">
                  {searchMatchedNodeIds.size}
                </span>
              ) : null}
            </div>
          </div>

          <div className="absolute left-5 top-24 z-40 rounded-[26px] border border-white/10 bg-[#12161e]/92 p-2 shadow-[0_18px_60px_rgba(0,0,0,0.38)] backdrop-blur-xl">
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => setDrawerOpen((current) => !current)}
                className={[
                  "flex h-12 w-12 items-center justify-center rounded-2xl border transition",
                  drawerOpen
                    ? "border-[#f3b33d]/65 bg-[#f3b33d]/14 text-[#f6c96d]"
                    : "border-white/10 bg-white/[0.04] text-white/70 hover:bg-white/[0.08] hover:text-white",
                ].join(" ")}
              >
                <Plus className="size-5" />
              </button>
              <button
                type="button"
                onClick={() => uploadInputRef.current?.click()}
                className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-white/70 transition hover:bg-white/[0.08] hover:text-white"
              >
                <Upload className="size-5" />
              </button>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-white/70 transition hover:bg-white/[0.08] hover:text-white"
              >
                <Settings2 className="size-5" />
              </button>
            </div>
          </div>

          {drawerOpen ? (
            <div className="absolute left-20 top-22 z-40 w-[320px] rounded-[30px] border border-white/10 bg-[#12161e]/94 p-4 shadow-[0_24px_80px_rgba(0,0,0,0.45)] backdrop-blur-xl">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <div className="text-sm font-semibold text-white">
                    添加节点
                  </div>
                  <div className="mt-1 text-xs leading-5 text-white/42">
                    把节点拖到画布中、右键空白画布，或直接拖入媒体文件。
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="rounded-full border border-white/10 bg-white/[0.04] p-2 text-white/60 transition hover:bg-white/[0.08] hover:text-white"
                >
                  <X className="size-4" />
                </button>
              </div>
              <div className="space-y-3">
                {DRAWER_ITEMS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.kind}
                      type="button"
                      draggable
                      onDragStart={(event) => {
                        event.dataTransfer.setData(
                          "application/aigc-room-node",
                          item.kind,
                        );
                        event.dataTransfer.effectAllowed = "move";
                      }}
                      onClick={() => {
                        void createNode(item.kind);
                      }}
                      className="flex w-full items-start gap-3 rounded-[24px] border border-white/10 bg-white/[0.03] px-4 py-4 text-left transition hover:border-white/16 hover:bg-white/[0.06]"
                    >
                      <div className="mt-0.5 flex h-11 w-11 items-center justify-center rounded-2xl border border-white/10 bg-[#0d1117] text-[#f3b33d]">
                        <Icon className="size-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-sm font-semibold text-white">
                            {item.title}
                          </span>
                          <span className="text-[11px] uppercase tracking-[0.24em] text-white/25">
                            拖拽
                          </span>
                        </div>
                        <p className="mt-1 text-xs leading-5 text-white/45">
                          {item.description}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
              <div className="mt-4 border-t border-white/8 pt-4">
                <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-white/35">
                  <Library className="size-4" />
                  模板
                </div>
                <div className="space-y-2">
                  {WORKFLOW_TEMPLATES.map((template) => (
                    <button
                      key={template.id}
                      type="button"
                      onClick={() => {
                        void createWorkflowTemplate(template.id);
                      }}
                      className="flex w-full items-start gap-3 rounded-[18px] border border-white/8 bg-white/[0.025] px-3 py-3 text-left transition hover:border-white/14 hover:bg-white/[0.06]"
                    >
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#0d1117] text-[#4fd7c5]">
                        <Library className="size-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-white">{template.title}</div>
                        <div className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-white/38">
                          {template.description}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : null}

          <div className="absolute bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/10 bg-[#12161e]/92 px-3 py-2 text-sm shadow-[0_18px_60px_rgba(0,0,0,0.38)] backdrop-blur-xl">
            <button
              type="button"
              onClick={() => zoomTo(viewport.zoom / 1.12)}
              className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-white/70 transition hover:bg-white/[0.08] hover:text-white"
            >
              -
            </button>
            <button
              type="button"
              onClick={fitCanvas}
              className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-2 text-xs uppercase tracking-[0.24em] text-white/60 transition hover:bg-white/[0.08] hover:text-white"
            >
              {Math.round(viewport.zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => zoomTo(viewport.zoom * 1.12)}
              className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-white/70 transition hover:bg-white/[0.08] hover:text-white"
            >
              +
            </button>
          </div>

          <input
            ref={uploadInputRef}
            type="file"
            accept="image/*,video/*,audio/*"
            multiple
            className="hidden"
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.currentTarget.value = "";
              files.forEach((file, index) => {
                const point = flowRef.current?.screenToFlowPosition({
                  x: wrapperRef.current
                    ? wrapperRef.current.clientWidth / 2 + index * 28
                    : 300,
                  y: wrapperRef.current
                    ? wrapperRef.current.clientHeight / 2 + index * 18
                    : 200,
                });
                void uploadAssetToCanvas(file, point ?? undefined);
              });
            }}
          />

          <input
            ref={nodeUploadInputRef}
            type="file"
            accept="image/*,video/*"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.currentTarget.value = "";
              if (!file || !nodeUploadTarget) {
                setNodeUploadTarget(null);
                return;
              }
              const target = nodeUploadTarget;
              setNodeUploadTarget(null);
              void replaceNodeMedia(target.nodeId, target.kind, file);
            }}
          />

          <ReactFlow
            nodes={displayNodes}
            edges={edges}
            nodeTypes={nodeTypesRef.current}
            defaultEdgeOptions={DEFAULT_EDGE_OPTIONS}
            onError={handleReactFlowError}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onInit={(instance: ReactFlowInstance<WorkspaceNodeData>) => {
              flowRef.current = instance;
              setViewport(instance.getViewport());
            }}
            onMove={(_event: unknown, nextViewport: Viewport) =>
              setViewport(nextViewport)
            }
            onPaneClick={handlePaneClick}
            onPaneContextMenu={handlePaneContextMenu}
            onNodeClick={handleNodeClick}
            onNodeContextMenu={handleNodeContextMenu}
            onNodeDoubleClick={handleNodeDoubleClick}
            onEdgeClick={handleEdgeClick}
            onSelectionChange={handleSelectionChange}
            onConnect={connectNodes}
            onConnectStart={handleConnectStart}
            onConnectEnd={handleConnectEnd}
            onNodeDragStop={(_event: unknown, node: WorkspaceNode) => {
              void patchNode(node.id, {
                positionX: node.position.x,
                positionY: node.position.y,
              });
            }}
            onSelectionDragStop={(_event: unknown, draggedNodes: WorkspaceNode[]) => {
              for (const node of draggedNodes) {
                void patchNode(
                  node.id,
                  {
                    positionX: node.position.x,
                    positionY: node.position.y,
                  },
                  { recordHistory: false },
                );
              }
            }}
            onNodesDelete={handleNodesDelete}
            onEdgesDelete={handleEdgesDelete}
            minZoom={MIN_CANVAS_ZOOM}
            maxZoom={MAX_CANVAS_ZOOM}
            translateExtent={CANVAS_TRANSLATE_EXTENT}
            panOnDrag={toolMode === "pan"}
            panOnScroll
            panOnScrollMode={PanOnScrollMode.Vertical}
            panOnScrollSpeed={0.8}
            nodesDraggable={toolMode === "select"}
            nodesConnectable={toolMode === "select"}
            elementsSelectable={toolMode === "select"}
            selectionOnDrag={toolMode === "select"}
            zoomOnScroll={false}
            zoomOnPinch={false}
            connectionLineType={ConnectionLineType.Bezier}
            deleteKeyCode={null}
          >
            <Background gap={24} size={1.2} color="rgba(255,255,255,0.08)" />
            <MiniMap
              pannable
              zoomable
              nodeColor={(node: WorkspaceNode) => {
                const kind = (node.data as WorkspaceNodeData | undefined)?.kind;
                if (kind === "script") return "#f3b33d";
                if (kind === "grid") return "#a78bfa";
                if (kind === "video") return "#fb7185";
                if (kind === "image") return "#4fd7c5";
                return "#e5e7eb";
              }}
              maskColor="rgba(4,8,14,0.62)"
              style={{
                width: 180,
                height: 120,
                right: 18,
                bottom: 18,
                background: "#11151c",
                border: "1px solid rgba(255,255,255,0.10)",
                borderRadius: 14,
              }}
            />
          </ReactFlow>

          {nodeContextMenu && nodeContextTarget ? (
            <div
              ref={nodeContextMenuRef}
              className="absolute z-[75] w-[220px] rounded-[22px] border border-white/10 bg-[#14181f]/96 p-2 shadow-[0_24px_80px_rgba(0,0,0,0.46)] backdrop-blur-xl"
              style={{
                left: Math.min(nodeContextMenu.x, Math.max(16, wrapperSize.width - 236)),
                top: Math.min(nodeContextMenu.y, Math.max(84, wrapperSize.height - 280)),
              }}
            >
              <div className="px-3 pb-2 pt-1 text-[11px] uppercase tracking-[0.22em] text-white/35">
                节点操作
              </div>
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    void duplicateContextNode();
                  }}
                  className="flex w-full items-center gap-2 rounded-[14px] px-3 py-2 text-left text-sm text-white/72 transition hover:bg-white/[0.06] hover:text-white"
                >
                  <Copy className="size-4" />
                  复制节点
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void copyPromptToClipboard();
                  }}
                  className="flex w-full items-center gap-2 rounded-[14px] px-3 py-2 text-left text-sm text-white/72 transition hover:bg-white/[0.06] hover:text-white"
                >
                  <Download className="size-4" />
                  复制 Prompt
                </button>
                {nodeContextTarget.data.kind === "image" ? (
                  <button
                    type="button"
                    onClick={() => {
                      void toggleCharacterRef(nodeContextTarget.id);
                      setNodeContextMenu(null);
                    }}
                    className="flex w-full items-center gap-2 rounded-[14px] px-3 py-2 text-left text-sm text-white/72 transition hover:bg-white/[0.06] hover:text-white"
                  >
                    <UserRoundCheck className="size-4" />
                    {nodeContextTarget.data.metadata.characterRef === true ? "取消角色参考" : "标记角色参考"}
                  </button>
                ) : null}
                {nodeContextTarget.data.kind === "image" && nodeContextTarget.data.media ? (
                  <button
                    type="button"
                    onClick={() => {
                      void upscaleContextImage();
                    }}
                    className="flex w-full items-center gap-2 rounded-[14px] px-3 py-2 text-left text-sm text-white/72 transition hover:bg-white/[0.06] hover:text-white"
                  >
                    <WandSparkles className="size-4" />
                    高清化
                  </button>
                ) : null}
                {(nodeContextTarget.data.kind === "image" || nodeContextTarget.data.kind === "video") ? (
                  <button
                    type="button"
                    onClick={() => {
                      void toggleNodeStarred(nodeContextTarget.id);
                      setNodeContextMenu(null);
                    }}
                    className="flex w-full items-center gap-2 rounded-[14px] px-3 py-2 text-left text-sm text-white/72 transition hover:bg-white/[0.06] hover:text-white"
                  >
                    <Star className="size-4" />
                    {nodeContextTarget.data.metadata.starred === true ? "取消收藏" : "收藏节点"}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setNodeContextMenu(null);
                    syncCanvasSelection(null, null);
                    void syncDeletedNodes([nodeContextTarget]);
                    setNodes((current: WorkspaceNode[]) =>
                      current.filter((node: WorkspaceNode) => node.id !== nodeContextTarget.id),
                    );
                    setEdges((current: Edge[]) =>
                      current.filter(
                        (edge: Edge) =>
                          edge.source !== nodeContextTarget.id &&
                          edge.target !== nodeContextTarget.id,
                      ),
                    );
                  }}
                  className="flex w-full items-center gap-2 rounded-[14px] px-3 py-2 text-left text-sm text-red-200 transition hover:bg-red-500/10"
                >
                  <Trash2 className="size-4" />
                  删除节点
                </button>
              </div>
            </div>
          ) : null}

          {createMenu ? (
            <div
              ref={createMenuRef}
              className="absolute z-[70] w-[188px] rounded-[24px] border border-white/10 bg-[#14181f]/96 p-2 shadow-[0_24px_80px_rgba(0,0,0,0.46)] backdrop-blur-xl"
              style={{ left: createMenu.x, top: createMenu.y }}
            >
              <div className="px-3 pb-2 pt-1 text-[11px] uppercase tracking-[0.22em] text-white/35">
                新建节点
              </div>
              <div className="space-y-1.5">
                {DRAWER_ITEMS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={`menu-${item.kind}`}
                      type="button"
                      onClick={() => {
                        void createNode(
                          item.kind,
                          createMenu.flowPosition,
                          undefined,
                          {
                            sourceNodeId: createMenu.sourceNodeId,
                            openPanel: false,
                          },
                        );
                      }}
                      className="flex w-full items-center gap-3 rounded-[18px] border border-transparent bg-white/[0.03] px-3 py-3 text-left transition hover:border-white/10 hover:bg-white/[0.06]"
                    >
                      <div className="flex h-9 w-9 items-center justify-center rounded-2xl border border-white/10 bg-[#0d1117] text-[#f3b33d]">
                        <Icon className="size-4" />
                      </div>
                      <div>
                        <div className="text-sm font-medium text-white">
                          {item.title}
                        </div>
                        <div className="mt-0.5 text-[11px] text-white/38">
                          {item.kind === "text"
                            ? "提示词 / 脚本"
                            : item.kind === "image"
                              ? "图片素材 / 出图"
                              : item.kind === "video"
                                ? "视频素材 / 出片"
                                : item.kind === "script"
                                  ? "分镜脚本"
                                  : "批量拼版"}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          <NodeActionPanel
            key={actionNode?.id ?? "no-action-node"}
            selectedNode={actionNode}
            selectedModel={selectedModel}
            selectedCaps={selectedCaps}
            selectedConfig={selectedConfig}
            directInputs={directInputs}
            estimatedCost={estimatedCost}
            pending={isActionNodePending}
            style={actionPanelStyle}
            onPromptInput={(value) => {
              if (!actionNode) return;
              setNodes((current: WorkspaceNode[]) =>
                current.map((node: WorkspaceNode) =>
                  node.id === actionNode.id
                    ? applyFlowNodePatch(node, { prompt: value })
                    : node,
                ),
              );
            }}
            onPromptCommit={(value) => {
              if (!actionNode) return;
              void patchNode(actionNode.id, { prompt: value });
            }}
            onModelChange={updateSelectedModel}
            onConfigChange={updateSelectedConfig}
            onOpenMaskPainter={openMaskPainter}
            onGenerateScript={
              actionNode?.data.kind === "text" &&
              imageInputs.some((node) => Boolean(node.data.media?.url))
                ? () => {
                    void generateScript();
                  }
                : undefined
            }
            onConnectSelectedToThis={
              actionNode
                ? () => {
                    void connectSelectedToNode(actionNode.id);
                  }
                : undefined
            }
            onToggleCharacterRef={
              actionNode?.data.kind === "image"
                ? () => {
                    void toggleCharacterRef(actionNode.id);
                  }
                : undefined
            }
            onGenerateGrid={
              actionNode?.data.kind === "script"
                ? (layout: GridLayout) => {
                    void generateGridFromScript(layout);
                  }
                : undefined
            }
            onApplyStylePreset={
              actionNode && (actionNode.data.kind === "image" || actionNode.data.kind === "video")
                ? (promptSuffix: string) => {
                    const currentPrompt =
                      nodes.find((node) => node.id === actionNode.id)?.data.prompt ?? "";
                    void patchNode(actionNode.id, {
                      prompt: `${currentPrompt.trimEnd()}${promptSuffix}`,
                    });
                  }
                : undefined
            }
            onOptimizePrompt={
              actionNode &&
              (actionNode.data.kind === "text" ||
                actionNode.data.kind === "image" ||
                actionNode.data.kind === "video")
                ? () => {
                    void optimizePrompt();
                  }
                : undefined
            }
            onGenerateMultiAngle={
              actionNode?.data.kind === "image" && Boolean(actionNode.data.media?.id)
                ? () => {
                    void generateMultiAngle();
                  }
                : undefined
            }
            promptSuggestions={promptSuggestions}
            onRequestPromptSuggestions={
              actionNode &&
              (actionNode.data.kind === "text" ||
                actionNode.data.kind === "image" ||
                actionNode.data.kind === "video")
                ? () => {
                    void requestPromptSuggestions();
                  }
                : undefined
            }
            onApplyPromptSuggestion={(suggestion) => {
              void applyPromptSuggestion(suggestion);
            }}
            onDelete={() => {
              if (!actionNode) return;
              setActionNodeId(null);
              syncCanvasSelection(null, null);
              void syncDeletedNodes([actionNode]);
              setNodes((current: WorkspaceNode[]) =>
                current.filter(
                  (node: WorkspaceNode) => node.id !== actionNode.id,
                ),
              );
              setEdges((current: Edge[]) =>
                current.filter(
                  (edge: Edge) =>
                    edge.source !== actionNode.id &&
                    edge.target !== actionNode.id,
                ),
              );
            }}
            onGenerate={() => {
              void runGeneration();
            }}
          />

          {toast ? (
            <div className="absolute left-1/2 top-4 z-[90] -translate-x-1/2 rounded-full border border-white/10 bg-[#12161e]/94 px-4 py-2 text-sm text-white shadow-[0_18px_60px_rgba(0,0,0,0.38)] backdrop-blur-xl">
              {toast}
            </div>
          ) : null}

          {error ? (
            <div className="absolute left-1/2 top-16 z-[90] -translate-x-1/2 rounded-full border border-red-500/30 bg-red-500/12 px-4 py-2 text-sm text-red-100 shadow-[0_18px_60px_rgba(0,0,0,0.38)] backdrop-blur-xl">
              {error}
            </div>
          ) : null}

          {loading ? (
            <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-[#0b0e13]/30 backdrop-blur-[2px]">
              <div className="flex items-center gap-3 rounded-full border border-white/10 bg-[#12161e]/94 px-5 py-3 text-sm text-white/70 shadow-[0_18px_60px_rgba(0,0,0,0.38)] backdrop-blur-xl">
                <LoaderCircle className="size-4 animate-spin text-[#f3b33d]" />
                <span>正在加载画布...</span>
              </div>
            </div>
          ) : null}
        </div>

        <HistorySidebar
          jobs={historyJobs}
          uploads={historyUploads}
          logs={logLines}
          projectSpendUsd={project?.totalEstimatedUsd ?? 0}
          starredNodes={nodes.filter(
            (node) =>
              (node.data.kind === "image" || node.data.kind === "video") &&
              node.data.metadata.starred === true,
          )}
          onRefresh={() => {
            void reloadProject({ silent: true });
            void loadGenerationLogs();
          }}
        />
      </div>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
      />
      <MaskPainterModal
        open={Boolean(maskPainterState)}
        baseNode={maskPainterBaseNode}
        existingMaskNode={maskPainterExistingMaskNode}
        onClose={() => setMaskPainterState(null)}
        onSave={saveMaskFromPainter}
      />
    </div>
  );
}
