import type { Node } from "reactflow";

export type NodeKind = "text" | "image" | "video" | "script" | "grid";

export type ScriptShot = {
  shotIndex: number;
  title: string;
  durationSeconds: number;
  shotType: string;
  description: string;
  firstFramePrompt: string;
  videoPrompt: string;
  imageNodeId?: string | null;
  videoNodeId?: string | null;
};

export type GridLayout = "2x2" | "3x3" | "4x4";

export type GridCell = {
  cellIndex: number;
  shotIndex: number;
  shotTitle: string;
  prompt: string;
  imageAssetId: string | null;
  imageNodeId: string | null;
  videoNodeId: string | null;
  upscaled: boolean;
};

export type StylePreset = {
  id: string;
  label: string;
  promptSuffix: string;
  description: string;
  applicableTo: NodeKind[];
};

export type GenerationHistoryEntry = {
  mediaAssetId: string;
  replacedAt?: string;
};

export type PromptSuggestion = {
  label: string;
  text: string;
};

export type VideoResolution = "720p" | "1080p" | "4K";

export type MediaAsset = {
  id: string;
  mimeType: string;
  kind: string;
  originalName: string;
  localPath: string;
  width: number | null;
  height: number | null;
  createdAt?: string;
  updatedAt?: string;
  sizeBytes?: string;
  url?: string;
  thumbnailUrl?: string | null;
};

export type CanvasNodeRecord = {
  id: string;
  canvasId: string;
  type: string;
  positionX: number;
  positionY: number;
  width: number | null;
  height: number | null;
  title: string;
  prompt: string | null;
  negativePrompt: string | null;
  modelId: string | null;
  mediaAssetId: string | null;
  generationJobId: string | null;
  metadata: Record<string, unknown> | null;
};

export type CanvasEdgeRecord = {
  id: string;
  sourceId: string;
  targetId: string;
  label: string | null;
};

export type CanvasRecord = {
  id: string;
  name: string;
  templateKey: string | null;
  nodes: CanvasNodeRecord[];
  edges: CanvasEdgeRecord[];
};

export type GenerationJob = {
  id: string;
  status: "queued" | "running" | "succeeded" | "failed";
  kind: "text" | "image" | "video";
  modelId: string;
  prompt: string;
  createdAt: string;
  estimatedCostUsd: string | null;
  errorMessage?: string | null;
  outputAsset?: MediaAsset | null;
  outputAssets?: MediaAsset[];
  outputText?: string | null;
  metadata?: Record<string, unknown> | null;
};

export type ProjectResponse = {
  id: string;
  name: string;
  description: string;
  updatedAt: string;
  canvases: CanvasRecord[];
  mediaAssets: MediaAsset[];
  jobs?: GenerationJob[];
  totalEstimatedUsd?: number;
};

export type WorkspaceNodeData = {
  kind: NodeKind;
  type: string;
  title: string;
  prompt: string | null;
  negativePrompt?: string | null;
  modelId: string | null;
  generationJobId: string | null;
  media: MediaAsset | null;
  metadata: Record<string, unknown>;
  renderWidth: number;
  renderHeight: number;
  isReferencePickerActive?: boolean;
  isReferenceSelected?: boolean;
  searchMatch?: boolean;
  searchDimmed?: boolean;
  onActivate: (nodeId: string) => void;
  onRename: (nodeId: string, value: string) => void;
  onPromptChange: (nodeId: string, value: string) => void;
  onResize: (nodeId: string, width: number, height: number) => void;
  onResizeEnd: (nodeId: string, width: number, height: number) => void;
  onOpenMediaPicker?: (nodeId: string, kind: "image" | "video") => void;
  onDownloadMedia?: (nodeId: string) => void;
  onSyncMediaDimensions?: (nodeId: string, width: number, height: number) => void;
  onReferenceSelect?: (nodeId: string) => void;
  onCreateLinkedGenerator?: (nodeId: string, kind: "image" | "video") => void;
  onDeployScript?: (nodeId: string) => void;
  onDeployGrid?: (nodeId: string) => void;
  onSplitGrid?: (nodeId: string) => void;
  onUpscaleCell?: (nodeId: string, cellIndex: number) => void;
  onConnectSelectedToThis?: (nodeId: string) => void;
  onToggleCharacterRef?: (nodeId: string) => void;
  onToggleStarred?: (nodeId: string) => void;
  onRestoreMediaVersion?: (nodeId: string, mediaAssetId: string) => void;
};

export type WorkspaceNode = Node<WorkspaceNodeData>;

export type PendingNodePatch = {
  positionX?: number;
  positionY?: number;
  width?: number | null;
  height?: number | null;
  title?: string;
  prompt?: string | null;
  negativePrompt?: string | null;
  modelId?: string | null;
  mediaAssetId?: string | null;
  metadata?: Record<string, unknown>;
};

export type SnapshotPatch = PendingNodePatch;
export type ToolMode = "select" | "pan";

export type NodeContextMenuState = {
  nodeId: string;
  x: number;
  y: number;
} | null;

export type PaneContextMenuState = {
  x: number;
  y: number;
} | null;

export type ClipboardNode = {
  type: string;
  title: string;
  prompt: string | null;
  negativePrompt: string | null;
  modelId: string | null;
  mediaAssetId: string | null;
  generationJobId: string | null;
  metadata: Record<string, unknown>;
  width: number | null;
  height: number | null;
};

export type GenerationLogLine = {
  timestamp?: string;
  stage?: string;
  jobId?: string;
  projectId?: string;
  modelId?: string;
  sampleCount?: number;
  estimatedUsd?: string | number | null;
  mode?: "mock" | "vertex";
  outputCount?: number;
  error?: string;
  [key: string]: unknown;
};

export type CanvasHistoryNode = {
  id: string;
  type: string;
  positionX: number;
  positionY: number;
  width: number | null;
  height: number | null;
  data: {
    title: string;
    prompt: string | null;
    negativePrompt: string | null;
    modelId: string | null;
    mediaAssetId: string | null;
    generationJobId: string | null;
    metadata: Record<string, unknown>;
  };
};

export type CanvasHistoryEdge = {
  id: string;
  sourceId: string;
  targetId: string;
  label: string | null;
};

export type CanvasHistorySnapshot = {
  nodes: CanvasHistoryNode[];
  edges: CanvasHistoryEdge[];
};

