"use client";

import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import {
  ArrowUp,
  ChevronDown,
  Image as ImageIcon,
  Link2,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Music2,
  Paintbrush,
  Ratio,
  ShieldAlert,
  Sparkles,
  Trash2,
  Type,
  UserRoundCheck,
  Video,
  WandSparkles,
} from "lucide-react";
import type { GridLayout, NodeKind, PromptSuggestion, VideoResolution, WorkspaceNode } from "@/lib/types";
import {
  compareModelsForUi,
  getAssetPreviewUrl,
  modelCatalog,
  getModelUnitPriceLabel,
  type ImageMode,
  type ModelOption,
  type ModelUiCapability,
  type PersonGeneration,
  type SafetySetting,
  type ThinkingLevel,
  type VideoMode,
} from "@/lib/models";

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

type Props = {
  selectedNode: WorkspaceNode | null;
  selectedModel: ModelOption | null;
  selectedCaps: ModelUiCapability | null;
  selectedConfig: NodeConfig | null;
  directInputs: WorkspaceNode[];
  estimatedCost: number;
  pending: boolean;
  style: CSSProperties | null;
  onPromptInput: (value: string) => void;
  onPromptCommit: (value: string) => void;
  onModelChange: (value: string) => void;
  onConfigChange: (patch: Partial<NodeConfig>) => void;
  onOpenMaskPainter: () => void;
  onDelete: () => void;
  onGenerate: () => void;
  onGenerateScript?: () => void;
  onConnectSelectedToThis?: () => void;
  onToggleCharacterRef?: () => void;
  onGenerateGrid?: (layout: GridLayout) => void;
  onApplyStylePreset?: (promptSuffix: string) => void;
  onOptimizePrompt?: () => void;
  onGenerateMultiAngle?: () => void;
  promptSuggestions?: PromptSuggestion[];
  onRequestPromptSuggestions?: () => void;
  onApplyPromptSuggestion?: (suggestion: PromptSuggestion) => void;
};

const STYLE_PRESETS = [
  {
    id: "minimal_commercial",
    label: "极简商务",
    promptSuffix: ", clean white studio background, soft diffused studio lighting, minimal composition, professional commercial photography, high-end fashion editorial",
    description: "白底柔光，高端商业感",
    applicableTo: ["image", "video"] as NodeKind[],
  },
  {
    id: "street_editorial",
    label: "街头潮牌",
    promptSuffix: ", urban street backdrop, harsh directional sunlight, high contrast, editorial fashion photography, raw authentic atmosphere, concrete textures",
    description: "街头风格，硬朗光影",
    applicableTo: ["image", "video"] as NodeKind[],
  },
  {
    id: "luxury_texture",
    label: "轻奢质感",
    promptSuffix: ", warm golden hour rim light, luxury hotel interior, marble surfaces, bokeh background, cinematic depth of field, premium fashion advertising",
    description: "暖金光，奢华室内场景",
    applicableTo: ["image", "video"] as NodeKind[],
  },
  {
    id: "nature_outdoor",
    label: "自然户外",
    promptSuffix: ", natural outdoor setting, dappled sunlight through leaves, organic textures, lifestyle fashion photography, fresh and clean aesthetic",
    description: "自然光，清新户外",
    applicableTo: ["image", "video"] as NodeKind[],
  },
  {
    id: "dark_moody",
    label: "暗调质感",
    promptSuffix: ", dark moody atmosphere, dramatic single-source side lighting, deep shadows, cinematic color grading, high fashion editorial, mysterious",
    description: "暗调，戏剧性侧光",
    applicableTo: ["image", "video"] as NodeKind[],
  },
  {
    id: "flat_lay",
    label: "平铺展示",
    promptSuffix: ", flat lay product photography, overhead top-down shot, clean background, organized symmetrical composition, e-commerce style",
    description: "俯拍平铺，电商风格",
    applicableTo: ["image"] as NodeKind[],
  },
] as const;

type PanelMenu = "model" | "ratioResolution" | "count" | "duration" | "audio" | "safety" | null;

type ModeOption = {
  value: ImageMode | VideoMode;
  label: string;
};

function makeNodeTitle(kind: WorkspaceNode["data"]["kind"]) {
  if (kind === "text") return "文本节点";
  if (kind === "script") return "剧本节点";
  if (kind === "grid") return "分镜网格";
  if (kind === "video") return "视频节点";
  return "图片节点";
}

function getPromptPlaceholder(kind: WorkspaceNode["data"]["kind"], config: NodeConfig) {
  if (kind === "text") {
    return "写下文本、脚本、旁白、结构化要求或你要节点输出的内容。";
  }

  if (kind === "image") {
    return "描述你想要生成的画面内容。";
  }

  if (config.videoMode === "video_extension") {
    return "描述延长片段的动作、镜头、节奏和延续方向。";
  }
  if (config.videoMode === "first_last_frames") {
    return "描述首帧到尾帧之间的运动、镜头变化和节奏。";
  }
  return "描述你想要生成的视频内容。";
}

function getCountLabel(kind: WorkspaceNode["data"]["kind"], count: number) {
  if (kind === "video") return `${count}个`;
  if (kind === "text") return `${count}条`;
  return `${count}张`;
}

function getImageModeLabel(mode: ImageMode) {
  switch (mode) {
    case "text_to_image":
      return "文生图";
    case "image_to_image":
      return "图生图";
    case "image_edit":
      return "图像编辑";
    case "edit_add":
      return "添加元素";
    case "edit_remove":
      return "移除元素";
    case "edit_outpaint":
      return "扩图";
    case "edit_product_background":
      return "商品背景";
    case "edit_mask_free":
      return "无遮罩编辑";
    case "virtual_try_on":
      return "试穿";
    default:
      return mode;
  }
}

function getVideoModeLabel(mode: VideoMode) {
  switch (mode) {
    case "text_to_video":
      return "文生视频";
    case "image_to_video":
      return "图生视频";
    case "video_extension":
      return "视频延长";
    case "reference_subject":
      return "主体参考";
    case "reference_style":
      return "风格参考";
    case "first_last_frames":
      return "首尾帧";
    case "video_inpaint_insert":
      return "视频插入";
    case "video_inpaint_remove":
      return "视频移除";
    default:
      return mode;
  }
}

const MASK_REQUIRED_IMAGE_MODES: ImageMode[] = ["edit_add", "edit_remove", "edit_outpaint"];

function getPersonGenerationLabel(value: PersonGeneration) {
  switch (value) {
    case "dont_allow":
      return "不生成人物";
    case "allow_adult":
      return "仅成人";
    case "allow_all":
      return "允许全部";
    default:
      return value;
  }
}

function getSafetySettingLabel(value: SafetySetting) {
  switch (value) {
    case "block_low_and_above":
      return "低及以上拦截";
    case "block_medium_and_above":
      return "中及以上拦截";
    case "block_only_high":
      return "仅高风险拦截";
    case "block_none":
      return "不拦截";
    default:
      return value;
  }
}

function getRoleLabel(selectedNode: WorkspaceNode, selectedModel: ModelOption, selectedConfig: NodeConfig, directInputs: WorkspaceNode[], inputNode: WorkspaceNode) {
  if (inputNode.data.kind === "text") {
    return "文本参考";
  }

  if (inputNode.data.kind === "video") {
    if (selectedConfig.videoMode === "video_extension") return "待延长视频";
    if (selectedConfig.videoMode === "video_inpaint_insert" || selectedConfig.videoMode === "video_inpaint_remove") {
      return "待编辑视频";
    }
    return "视频素材";
  }

  const imageInputs = directInputs.filter((node) => node.data.kind === "image");
  const imageIndex = imageInputs.findIndex((node) => node.id === inputNode.id);

  if (selectedNode.data.kind === "image") {
    if (selectedConfig.imageMode === "virtual_try_on") {
      return imageIndex === 0 ? "人物图" : imageIndex === 1 ? "服装图" : "参考图";
    }
    if (selectedConfig.imageMode === "edit_product_background") {
      return imageIndex === 0 ? "商品图" : "参考图";
    }
    if (MASK_REQUIRED_IMAGE_MODES.includes(selectedConfig.imageMode)) {
      return imageIndex === 0 ? "输入图" : imageIndex === 1 ? "遮罩" : "参考图";
    }
    return imageIndex === 0 ? "输入图" : "参考图";
  }

  if (selectedNode.data.kind === "video") {
    if (selectedConfig.videoMode === "first_last_frames") {
      return imageIndex === 0 ? "首帧" : imageIndex === 1 ? "尾帧" : "参考图";
    }
    if (selectedConfig.videoMode === "reference_subject") {
      return "主体参考";
    }
    if (selectedConfig.videoMode === "reference_style") {
      return "风格参考";
    }
    if (selectedConfig.videoMode === "video_inpaint_insert") {
      return imageIndex === 0 ? "插入图" : imageIndex === 1 ? "遮罩" : "参考图";
    }
    if (selectedConfig.videoMode === "video_inpaint_remove") {
      return imageIndex === 0 ? "遮罩" : "参考图";
    }
    return imageIndex === 0 ? "输入图" : "参考图";
  }

  return "输入";
}

function getModeOptions(kind: WorkspaceNode["data"]["kind"], caps: ModelUiCapability): ModeOption[] {
  if (kind === "image") {
    return caps.imageModes.map((mode) => ({ value: mode, label: getImageModeLabel(mode) }));
  }
  if (kind === "video") {
    return caps.videoModes.map((mode) => ({ value: mode, label: getVideoModeLabel(mode) }));
  }
  return [];
}

function ModeTab({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{ fontSize: 12, lineHeight: 1.1 }}
      className={[
        "inline-flex h-7 items-center rounded-[11px] border px-2.5 text-xs font-medium transition",
        active
          ? "border-white/60 bg-white/[0.1] text-white"
          : "border-white/10 bg-white/[0.03] text-white/52 hover:border-white/18 hover:bg-white/[0.06] hover:text-white",
      ].join(" ")}
    >
      {label}
    </button>
  );
}

function ToolButton({
  label,
  active,
  onClick,
  icon,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  icon?: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{ fontSize: 11.5, lineHeight: 1.1 }}
      className={[
        "inline-flex h-7 items-center gap-1.25 rounded-[11px] border px-2 text-xs transition",
        active
          ? "border-white/55 bg-white/[0.09] text-white"
          : "border-white/10 bg-transparent text-white/82 hover:border-white/18 hover:bg-white/[0.06]",
      ].join(" ")}
    >
      {icon ? <span className="text-white/76">{icon}</span> : null}
      <span className="max-w-[136px] truncate whitespace-nowrap">{label}</span>
      <ChevronDown className="size-3 text-white/40" />
    </button>
  );
}

function ChoiceButton({ label, selected, onClick }: { label: string; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{ fontSize: 11.5, lineHeight: 1.1 }}
      className={[
        "rounded-[12px] border px-1.5 py-2 text-center text-xs font-medium transition",
        selected
          ? "border-white/70 bg-white/[0.1] text-white"
          : "border-white/10 bg-[#2b2927] text-white/62 hover:border-white/18 hover:text-white",
      ].join(" ")}
    >
      {label}
    </button>
  );
}

function ReferencePill({
  selectedNode,
  selectedModel,
  selectedConfig,
  directInputs,
  inputNode,
}: {
  selectedNode: WorkspaceNode;
  selectedModel: ModelOption;
  selectedConfig: NodeConfig;
  directInputs: WorkspaceNode[];
  inputNode: WorkspaceNode;
}) {
  const previewUrl = getAssetPreviewUrl(inputNode.data.media);
  const roleLabel = getRoleLabel(selectedNode, selectedModel, selectedConfig, directInputs, inputNode);
  const Icon = inputNode.data.kind === "text" ? Type : inputNode.data.kind === "video" ? Video : ImageIcon;

  return (
    <div className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-xs text-white/76">
      {previewUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={previewUrl} alt="" className="h-5 w-5 rounded-full object-cover" />
      ) : (
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white/[0.06] text-white/42">
          <Icon className="size-3.5" />
        </span>
      )}
      <span className="rounded-full border border-white/10 bg-black/20 px-1.5 py-0.5 text-xs leading-none text-[#f3b33d]">
        {roleLabel}
      </span>
      <span className="max-w-[116px] truncate text-white/58">{inputNode.data.title || makeNodeTitle(inputNode.data.kind)}</span>
    </div>
  );
}

function ModelListItem({
  model,
  selected,
  onClick,
}: {
  model: ModelOption;
  selected: boolean;
  onClick: () => void;
}) {
  const unitPriceLabel = getModelUnitPriceLabel(model);

  return (
    <button
      type="button"
      onClick={onClick}
      style={{ fontSize: 11.5, lineHeight: 1.2 }}
      className={[
        "flex w-full items-start justify-between gap-2 rounded-[14px] border px-2.5 py-2 text-left transition",
        selected
          ? "border-white/60 bg-white/[0.09] text-white"
          : "border-white/10 bg-[#2a2825] text-white/78 hover:border-white/18 hover:bg-white/[0.06] hover:text-white",
      ].join(" ")}
    >
      <div className="min-w-0">
        <div className="truncate text-sm font-semibold" style={{ fontSize: 13, lineHeight: "18px" }}>{model.label}</div>
        <div className="mt-0.5 text-xs leading-4 text-white/58" style={{ fontSize: 11, lineHeight: "15px" }}>
          {unitPriceLabel ?? model.priceHint}
        </div>
        {unitPriceLabel && model.priceHint ? (
          <div className="mt-0.5 text-[10px] leading-4 text-white/34">{model.priceHint}</div>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <div className="rounded-full border border-white/10 bg-black/20 px-1.5 py-0.5 text-[10px] leading-none text-white/46">
          {model.kind === "text" ? "文本" : model.kind === "image" ? "图片" : "视频"}
        </div>
        {unitPriceLabel ? (
          <div className="rounded-full border border-[#f0c86b]/20 bg-[#f0c86b]/10 px-1.5 py-0.5 text-[10px] leading-none text-[#f0c86b]">
            {unitPriceLabel}
          </div>
        ) : null}
      </div>
    </button>
  );
}

export function NodeActionPanel({
  selectedNode,
  selectedModel,
  selectedCaps,
  selectedConfig,
  directInputs,
  estimatedCost,
  pending,
  style,
  onPromptInput,
  onPromptCommit,
  onModelChange,
  onConfigChange,
  onOpenMaskPainter,
  onDelete,
  onGenerate,
  onGenerateScript,
  onConnectSelectedToThis,
  onToggleCharacterRef,
  onGenerateGrid,
  onApplyStylePreset,
  onOptimizePrompt,
  onGenerateMultiAngle,
  promptSuggestions = [],
  onRequestPromptSuggestions,
  onApplyPromptSuggestion,
}: Props) {
  const [activeMenu, setActiveMenu] = useState<PanelMenu>(null);
  const [expanded, setExpanded] = useState(false);

  const availableModels = useMemo(() => {
    const nodeKind = selectedNode?.data.kind ?? null;
    if (!nodeKind) return [];
    return [...modelCatalog.filter((model) => model.kind === nodeKind)].sort(compareModelsForUi);
  }, [selectedNode?.data.kind]);

  if (
    selectedNode &&
    (selectedNode.data.kind === "script" || selectedNode.data.kind === "grid") &&
    style
  ) {
    return (
      <div className="absolute z-50" style={style}>
        <div className="relative w-full overflow-visible rounded-[22px] border border-white/10 bg-[#24211f]/96 px-3 py-3 shadow-[0_14px_34px_rgba(0,0,0,0.42)] backdrop-blur-xl">
          <div className="flex flex-wrap items-center gap-1.5">
            {onConnectSelectedToThis ? (
              <button
                type="button"
                onClick={onConnectSelectedToThis}
                title="将画布上当前框选的节点全部连线到此节点"
                className="nodrag nopan inline-flex h-7 items-center gap-1 rounded-[11px] border border-white/10 bg-white/[0.03] px-2 text-xs text-white/65 transition hover:border-white/18 hover:bg-white/[0.06] hover:text-white"
              >
                <Link2 className="size-3.5" />
                <span>连接选中</span>
              </button>
            ) : null}

            {selectedNode.data.kind === "script" && onGenerateGrid ? (
              <select
                className="nodrag nopan h-7 cursor-pointer rounded-[11px] border border-[#8b5cf6]/40 bg-[#8b5cf6]/10 px-2 text-xs text-[#c4b5fd] transition hover:border-[#8b5cf6]/60 focus:outline-none"
                defaultValue=""
                onChange={(event) => {
                  const value = event.target.value as GridLayout | "";
                  if (!value) return;
                  onGenerateGrid(value);
                  event.currentTarget.value = "";
                }}
              >
                <option value="" disabled>
                  批量生图...
                </option>
                <option value="2x2">2x2（4格）</option>
                <option value="3x3">3x3（9格）</option>
                <option value="4x4">4x4（16格）</option>
              </select>
            ) : null}

            <button
              type="button"
              onClick={onDelete}
              className="nodrag nopan ml-auto inline-flex h-7 w-7 items-center justify-center rounded-lg text-white/56 transition hover:bg-white/[0.06] hover:text-white"
              aria-label="删除节点"
            >
              <Trash2 className="size-4" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!selectedNode || !selectedModel || !selectedCaps || !selectedConfig || !style) {
    return null;
  }

  const modeOptions = getModeOptions(selectedNode.data.kind, selectedCaps);
  const ratioLabel = selectedConfig.aspectRatio;
  const resolutionLabel =
    selectedNode.data.kind === "video"
      ? selectedConfig.videoResolution
      : selectedCaps.imageResolutions?.length
        ? selectedConfig.outputResolution
        : null;
  const ratioSummary = resolutionLabel ? `${ratioLabel} · ${resolutionLabel}` : ratioLabel;
  const durationLabel = `${selectedConfig.durationSeconds}s`;
  const countLabel = getCountLabel(selectedNode.data.kind, selectedConfig.sampleCount);
  const activeValue = selectedNode.data.kind === "image" ? selectedConfig.imageMode : selectedConfig.videoMode;
  const maskRequired = selectedNode.data.kind === "image" && MASK_REQUIRED_IMAGE_MODES.includes(selectedConfig.imageMode);
  const hasMaskInput =
    maskRequired &&
    directInputs.filter((node) => node.data.kind === "image").some((node, index) => index === 1 || node.data.metadata.role === "mask");
  const safetySummary = `${getPersonGenerationLabel(selectedConfig.personGeneration)} · ${getSafetySettingLabel(selectedConfig.safetySetting)}`;

  const renderMenu = (menu: Exclude<PanelMenu, null>) => {
    if (menu === "model") {
      return (
        <div className="space-y-1.5">
          <div className="text-xs uppercase tracking-[0.14em] text-white/34">模型</div>
          <div className="max-h-[min(58vh,336px)] space-y-1 overflow-y-auto pr-1">
            {availableModels.map((model) => (
              <ModelListItem
                key={model.id}
                model={model}
                selected={model.id === selectedModel.id}
                onClick={() => {
                  onModelChange(model.id);
                  setActiveMenu(null);
                }}
              />
            ))}
          </div>
        </div>
      );
    }

    if (menu === "ratioResolution") {
      return (
        <div className="space-y-3">
          {selectedNode.data.kind !== "text" && selectedCaps.imageResolutions?.length ? (
            <div>
              <div className="mb-1.5 text-xs uppercase tracking-[0.14em] text-white/34">分辨率</div>
              <div className="grid grid-cols-3 gap-1.25">
                {selectedCaps.imageResolutions.map((item) => (
                  <ChoiceButton
                    key={item}
                    label={item}
                    selected={selectedConfig.outputResolution === item}
                    onClick={() => onConfigChange({ outputResolution: item })}
                  />
                ))}
              </div>
            </div>
          ) : null}

          {selectedNode.data.kind === "video" && selectedCaps.videoResolutions?.length ? (
            <div>
              <div className="mb-1.5 text-xs uppercase tracking-[0.14em] text-white/34">清晰度</div>
              <div className="grid grid-cols-3 gap-1.25">
                {selectedCaps.videoResolutions.map((item) => (
                  <ChoiceButton
                    key={item}
                    label={item}
                    selected={selectedConfig.videoResolution === item}
                    onClick={() => onConfigChange({ videoResolution: item })}
                  />
                ))}
              </div>
            </div>
          ) : null}

          {selectedCaps.aspectRatios.length ? (
            <div>
              <div className="mb-1.5 text-xs uppercase tracking-[0.14em] text-white/34">比例</div>
              <div className="grid grid-cols-5 gap-1.25">
                {selectedCaps.aspectRatios.map((ratio) => (
                  <ChoiceButton
                    key={ratio}
                    label={ratio === "Auto" ? "自适应" : ratio}
                    selected={selectedConfig.aspectRatio === ratio}
                    onClick={() => onConfigChange({ aspectRatio: ratio })}
                  />
                ))}
              </div>
            </div>
          ) : null}
        </div>
      );
    }

    if (menu === "count") {
      return (
        <div className="space-y-1.5">
          <div className="text-xs uppercase tracking-[0.14em] text-white/34">生成数量</div>
          <div className="space-y-1.5">
            {selectedCaps.sampleCounts.map((count) => (
              <button
                key={count}
                type="button"
                onClick={() => {
                  onConfigChange({ sampleCount: count });
                  setActiveMenu(null);
                }}
                className={[
                  "flex w-full items-center justify-center rounded-[12px] border px-2 py-2 text-xs font-medium transition",
                  selectedConfig.sampleCount === count
                    ? "border-white/65 bg-white/[0.1] text-white"
                    : "border-white/10 bg-[#2b2927] text-white/62 hover:border-white/18 hover:text-white",
                ].join(" ")}
              >
                {getCountLabel(selectedNode.data.kind, count)}
              </button>
            ))}
          </div>
        </div>
      );
    }

    if (menu === "duration") {
      return (
        <div className="space-y-1.5">
          <div className="text-xs uppercase tracking-[0.14em] text-white/34">视频时长</div>
          <div className="space-y-1.5">
            {(selectedCaps.durations ?? [selectedConfig.durationSeconds]).map((duration) => (
              <button
                key={duration}
                type="button"
                onClick={() => {
                  onConfigChange({ durationSeconds: duration });
                  setActiveMenu(null);
                }}
                className={[
                  "flex w-full items-center justify-center rounded-[12px] border px-2 py-2 text-xs font-medium transition",
                  selectedConfig.durationSeconds === duration
                    ? "border-white/65 bg-white/[0.1] text-white"
                    : "border-white/10 bg-[#2b2927] text-white/62 hover:border-white/18 hover:text-white",
                ].join(" ")}
              >
                {duration}s
              </button>
            ))}
          </div>
        </div>
      );
    }

    if (menu === "audio") {
      return (
        <div className="space-y-1.5">
          <div className="text-xs uppercase tracking-[0.14em] text-white/34">生成音频</div>
          <div className="grid grid-cols-2 gap-1.5">
            <ChoiceButton
              label="开启"
              selected={selectedConfig.includeAudio}
              onClick={() => {
                onConfigChange({ includeAudio: true });
                setActiveMenu(null);
              }}
            />
            <ChoiceButton
              label="关闭"
              selected={!selectedConfig.includeAudio}
              onClick={() => {
                onConfigChange({ includeAudio: false });
                setActiveMenu(null);
              }}
            />
          </div>
        </div>
      );
    }

    if (menu === "safety") {
      return (
        <div className="space-y-3">
          <div>
            <div className="mb-1.5 text-xs uppercase tracking-[0.14em] text-white/34">人物生成</div>
            <div className="grid grid-cols-3 gap-1.25">
              {(["dont_allow", "allow_adult", "allow_all"] as const).map((value) => (
                <ChoiceButton
                  key={value}
                  label={getPersonGenerationLabel(value)}
                  selected={selectedConfig.personGeneration === value}
                  onClick={() => onConfigChange({ personGeneration: value })}
                />
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-xs uppercase tracking-[0.14em] text-white/34">安全级别</div>
            <div className="grid grid-cols-2 gap-1.25">
              {([
                "block_low_and_above",
                "block_medium_and_above",
                "block_only_high",
                "block_none",
              ] as const).map((value) => (
                <ChoiceButton
                  key={value}
                  label={getSafetySettingLabel(value)}
                  selected={selectedConfig.safetySetting === value}
                  onClick={() => onConfigChange({ safetySetting: value })}
                />
              ))}
            </div>
          </div>

          <div className="rounded-[12px] border border-white/10 bg-white/[0.04] px-2 py-2 text-[11px] leading-5 text-white/56">
            涉及人脸、幼态脸或年龄不明确的人像素材时，Vertex 可能直接拦截。若报人像安全错误，优先更换更明确的成年人素材。
          </div>
        </div>
      );
    }

    return null;
  };

  return (
    <div className="absolute z-50" style={style}>
      <div
        data-generator-card=""
        className="relative w-full overflow-visible rounded-[22px] border border-white/10 bg-[#24211f]/96 shadow-[0_14px_34px_rgba(0,0,0,0.42)] backdrop-blur-xl"
        style={{
          backgroundImage:
            "radial-gradient(circle at 1px 1px, rgba(255,255,255,0.05) 1px, transparent 0), linear-gradient(180deg, rgba(255,255,255,0.02), rgba(255,255,255,0))",
          backgroundSize: "18px 18px, 100% 100%",
        }}
      >
        <div className="relative flex min-h-0 w-full flex-col px-2.5 py-2">
          <div className="flex items-start justify-between gap-3">
            {modeOptions.length > 1 ? (
              <div className="flex flex-wrap gap-1.5">
                {modeOptions.map((option) => (
                  <ModeTab
                    key={option.value}
                    label={option.label}
                    active={activeValue === option.value}
                    onClick={() =>
                      selectedNode.data.kind === "image"
                        ? onConfigChange({ imageMode: option.value as ImageMode })
                        : onConfigChange({ videoMode: option.value as VideoMode })
                    }
                  />
                ))}
              </div>
            ) : <div />}
            <button
              type="button"
              onClick={() => setExpanded((current) => !current)}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-white/58 transition hover:bg-white/[0.06] hover:text-white"
              aria-label={expanded ? "收起控制面板" : "展开控制面板"}
            >
              {expanded ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
            </button>
          </div>

          {directInputs.length ? (
            <div className="mt-2.5 flex flex-wrap gap-1.25">
              {directInputs.map((inputNode) => (
                <ReferencePill
                  key={inputNode.id}
                  selectedNode={selectedNode}
                  selectedModel={selectedModel}
                  selectedConfig={selectedConfig}
                  directInputs={directInputs}
                  inputNode={inputNode}
                />
              ))}
            </div>
          ) : null}

          {maskRequired ? (
            <div className="mt-2 flex items-center justify-between gap-3 rounded-[14px] border border-white/10 bg-white/[0.04] px-3 py-2">
              <div className="min-w-0">
                <div className="text-xs font-medium text-white">遮罩画笔</div>
                <div className="mt-0.5 text-[11px] leading-5 text-white/52">
                  白色区域会被编辑，黑色区域保持不变。{hasMaskInput ? "当前已连接遮罩，可继续修改。" : "当前还没有遮罩。"}
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenMaskPainter}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[11px] border border-white/14 bg-white/[0.06] px-2.5 text-xs text-white transition hover:border-white/22 hover:bg-white/[0.1]"
              >
                <Paintbrush className="size-3.5" />
                <span>{hasMaskInput ? "编辑遮罩" : "创建遮罩"}</span>
              </button>
            </div>
          ) : null}

          <div className="relative mt-1.5 min-h-[88px] rounded-[18px] px-1">
            <textarea
              value={selectedNode.data.prompt ?? ""}
              onChange={(event) => onPromptInput(event.target.value)}
              onBlur={(event) => onPromptCommit(event.target.value)}
              className="w-full resize-none bg-transparent px-1 py-1.5 text-sm leading-6 text-white outline-none placeholder:text-white/38"
              style={{ height: expanded ? 132 : selectedNode.data.kind === "text" ? 110 : 88, fontSize: "13px", lineHeight: "21px" }}
              placeholder={getPromptPlaceholder(selectedNode.data.kind, selectedConfig)}
            />
          </div>

          {onRequestPromptSuggestions || promptSuggestions.length > 0 ? (
            <div className="mt-1.5 rounded-[14px] border border-white/8 bg-white/[0.025] px-2.5 py-2">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-[0.16em] text-white/34">
                  Prompt 助手
                </span>
                {onRequestPromptSuggestions ? (
                  <button
                    type="button"
                    onClick={onRequestPromptSuggestions}
                    disabled={pending}
                    className="nodrag nopan inline-flex h-6 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2 text-[11px] text-white/62 transition hover:bg-white/[0.08] hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Sparkles className="size-3" />
                    建议
                  </button>
                ) : null}
              </div>
              {promptSuggestions.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {promptSuggestions.map((suggestion) => (
                    <button
                      key={`${suggestion.label}:${suggestion.text}`}
                      type="button"
                      onClick={() => onApplyPromptSuggestion?.(suggestion)}
                      title={suggestion.text}
                      className="nodrag nopan max-w-full truncate rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 text-[11px] text-white/66 transition hover:bg-white/[0.08] hover:text-white"
                    >
                      {suggestion.label}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="text-[11px] leading-5 text-white/32">
                  生成关键词建议后，点击任意词条即可追加到 Prompt。
                </div>
              )}
            </div>
          ) : null}

          <div className="mt-1 flex flex-wrap items-center gap-1 border-t border-white/8 pt-1.5">
            <div className="relative">
              {activeMenu === "model" ? (
                <div className="absolute bottom-[calc(100%+6px)] left-0 z-10 w-[360px] max-w-[min(92vw,360px)] rounded-[18px] border border-white/10 bg-[#201d1b]/98 p-2 shadow-[0_20px_48px_rgba(0,0,0,0.46)] backdrop-blur-xl">
                  {renderMenu("model")}
                </div>
              ) : null}
              <ToolButton
                label={selectedModel.label}
                active={activeMenu === "model"}
                onClick={() => setActiveMenu((current) => (current === "model" ? null : "model"))}
                icon={<Sparkles className="size-4" />}
              />
            </div>

            {(selectedCaps.aspectRatios.length > 0 || (selectedNode.data.kind === "image" ? selectedCaps.imageResolutions?.length : selectedCaps.videoResolutions?.length)) ? (
              <div className="relative">
                {activeMenu === "ratioResolution" ? (
                  <div className="absolute bottom-[calc(100%+6px)] left-0 z-10 w-[min(392px,92vw)] rounded-[18px] border border-white/10 bg-[#201d1b]/98 p-2 shadow-[0_20px_48px_rgba(0,0,0,0.46)] backdrop-blur-xl">
                    {renderMenu("ratioResolution")}
                  </div>
                ) : null}
                <ToolButton
                  label={ratioSummary}
                  active={activeMenu === "ratioResolution"}
                  onClick={() => setActiveMenu((current) => (current === "ratioResolution" ? null : "ratioResolution"))}
                  icon={<Ratio className="size-4" />}
                />
              </div>
            ) : null}

            {selectedNode.data.kind === "video" && selectedCaps.durations?.length ? (
              <div className="relative">
                {activeMenu === "duration" ? (
                  <div className="absolute bottom-[calc(100%+6px)] left-0 z-10 w-[92px] rounded-[16px] border border-white/10 bg-[#201d1b]/98 p-1.5 shadow-[0_20px_48px_rgba(0,0,0,0.46)] backdrop-blur-xl">
                    {renderMenu("duration")}
                  </div>
                ) : null}
                <ToolButton
                  label={durationLabel}
                  active={activeMenu === "duration"}
                  onClick={() => setActiveMenu((current) => (current === "duration" ? null : "duration"))}
                  icon={<Video className="size-4" />}
                />
              </div>
            ) : null}

            {selectedNode.data.kind === "video" && selectedCaps.supportsAudio ? (
              <div className="relative">
                {activeMenu === "audio" ? (
                  <div className="absolute bottom-[calc(100%+6px)] left-0 z-10 w-[168px] rounded-[16px] border border-white/10 bg-[#201d1b]/98 p-1.5 shadow-[0_20px_48px_rgba(0,0,0,0.46)] backdrop-blur-xl">
                    {renderMenu("audio")}
                  </div>
                ) : null}
                <ToolButton
                  label={selectedConfig.includeAudio ? "有音频" : "静音"}
                  active={activeMenu === "audio"}
                  onClick={() => setActiveMenu((current) => (current === "audio" ? null : "audio"))}
                  icon={<Music2 className="size-4" />}
                />
              </div>
            ) : null}

            {selectedNode.data.kind === "video" ? (
              <div className="relative">
                {activeMenu === "safety" ? (
                  <div className="absolute bottom-[calc(100%+6px)] left-0 z-10 w-[min(360px,92vw)] rounded-[18px] border border-white/10 bg-[#201d1b]/98 p-2 shadow-[0_20px_48px_rgba(0,0,0,0.46)] backdrop-blur-xl">
                    {renderMenu("safety")}
                  </div>
                ) : null}
                <ToolButton
                  label={safetySummary}
                  active={activeMenu === "safety"}
                  onClick={() => setActiveMenu((current) => (current === "safety" ? null : "safety"))}
                  icon={<ShieldAlert className="size-4" />}
                />
              </div>
            ) : null}

            <div className="relative">
              {activeMenu === "count" ? (
                <div className="absolute bottom-[calc(100%+6px)] right-0 z-10 w-[84px] rounded-[16px] border border-white/10 bg-[#201d1b]/98 p-1.5 shadow-[0_20px_48px_rgba(0,0,0,0.46)] backdrop-blur-xl">
                  {renderMenu("count")}
                </div>
              ) : null}
              {selectedCaps.sampleCounts.length > 1 ? (
                <ToolButton
                  label={countLabel}
                  active={activeMenu === "count"}
                  onClick={() => setActiveMenu((current) => (current === "count" ? null : "count"))}
                />
              ) : (
                <div className="inline-flex h-7 items-center rounded-[11px] border border-white/10 px-2 text-xs text-white/74">
                  {countLabel}
                </div>
              )}
            </div>

            <div className="ml-auto flex items-center gap-1">
              {selectedConfig.thinkingLevel ? (
                <span className="rounded-full border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-xs text-white/58">
                  思考 {selectedConfig.thinkingLevel === "high" ? "高" : "低"}
                </span>
              ) : null}
              {onConnectSelectedToThis ? (
                <button
                  type="button"
                  onClick={onConnectSelectedToThis}
                  title="将画布上当前框选的节点全部连线到此节点"
                  className="nodrag nopan inline-flex h-7 items-center gap-1 rounded-[11px] border border-white/10 bg-white/[0.03] px-2 text-xs text-white/65 transition hover:border-white/18 hover:bg-white/[0.06] hover:text-white"
                >
                  <Link2 className="size-3.5" />
                  <span>连接选中</span>
                </button>
              ) : null}
              {onGenerateScript ? (
                <button
                  type="button"
                  onClick={onGenerateScript}
                  disabled={pending}
                  className="nodrag nopan inline-flex h-7 items-center gap-1.5 rounded-[11px] border border-[#f3b33d]/40 bg-[#f3b33d]/10 px-2.5 text-xs text-[#f3b33d] transition hover:border-[#f3b33d]/60 hover:bg-[#f3b33d]/16 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Sparkles className="size-3.5" />
                  <span>生成剧本</span>
                </button>
              ) : null}
              {onToggleCharacterRef ? (
                <button
                  type="button"
                  onClick={onToggleCharacterRef}
                  title={
                    selectedNode.data.metadata?.characterRef
                      ? "取消角色参考图标记"
                      : "标记为角色参考图"
                  }
                  className={[
                    "nodrag nopan inline-flex h-7 items-center gap-1 rounded-[11px] border px-2 text-xs transition",
                    selectedNode.data.metadata?.characterRef
                      ? "border-pink-400/40 bg-pink-400/10 text-pink-300 hover:border-pink-400/60"
                      : "border-white/10 bg-white/[0.03] text-white/60 hover:border-white/18 hover:text-white",
                  ].join(" ")}
                >
                  <UserRoundCheck className="size-3.5" />
                  <span>{selectedNode.data.metadata?.characterRef ? "角色参考中" : "设为角色参考"}</span>
                </button>
              ) : null}
              {onOptimizePrompt ? (
                <button
                  type="button"
                  onClick={onOptimizePrompt}
                  disabled={pending}
                  className="nodrag nopan inline-flex h-7 items-center gap-1.5 rounded-[11px] border border-white/10 bg-white/[0.03] px-2 text-xs text-white/65 transition hover:border-white/18 hover:bg-white/[0.06] hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                  title="使用 Gemini 优化当前提示词"
                >
                  <WandSparkles className="size-3.5" />
                  <span>优化</span>
                </button>
              ) : null}
              {onGenerateMultiAngle ? (
                <button
                  type="button"
                  onClick={onGenerateMultiAngle}
                  disabled={pending}
                  className="nodrag nopan inline-flex h-7 items-center gap-1.5 rounded-[11px] border border-[#4fd7c5]/35 bg-[#4fd7c5]/10 px-2 text-xs text-[#4fd7c5] transition hover:border-[#4fd7c5]/55 hover:bg-[#4fd7c5]/16 disabled:cursor-not-allowed disabled:opacity-50"
                  title="基于当前图片批量生成正面、侧面、背面和特写"
                >
                  <ImageIcon className="size-3.5" />
                  <span>多角度</span>
                </button>
              ) : null}
              {onApplyStylePreset && (selectedNode.data.kind === "image" || selectedNode.data.kind === "video") ? (
                <select
                  className="nodrag nopan h-7 cursor-pointer rounded-[11px] border border-white/10 bg-white/[0.03] px-2 text-xs text-white/65 transition hover:border-white/18 focus:outline-none"
                  defaultValue=""
                  onChange={(event) => {
                    const value = event.target.value;
                    if (!value) return;
                    onApplyStylePreset(value);
                    event.currentTarget.value = "";
                  }}
                >
                  <option value="" disabled>
                    风格预设...
                  </option>
                  {STYLE_PRESETS.filter((preset) => preset.applicableTo.includes(selectedNode.data.kind)).map((preset) => (
                    <option key={preset.id} value={preset.promptSuffix} title={preset.description}>
                      {preset.label}
                    </option>
                  ))}
                </select>
              ) : null}
              <span className="text-[11px] text-[#f0c86b]">约 ${estimatedCost.toFixed(4)}</span>
              <button
                type="button"
                onClick={onDelete}
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-white/56 transition hover:bg-white/[0.06] hover:text-white"
                aria-label="删除节点"
              >
                <Trash2 className="size-4" />
              </button>
              <button
                type="button"
                onClick={onGenerate}
                disabled={pending}
                className="inline-flex h-8 items-center justify-center rounded-[12px] bg-[#d0d0d0] px-2.5 text-[#111] transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
                aria-label="生成"
              >
                {pending ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
