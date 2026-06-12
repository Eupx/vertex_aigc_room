import type { NodeTypes } from "reactflow";
import { GridNodeView } from "./GridNodeView";
import { ScriptNodeView } from "./ScriptNodeView";
import { WorkspaceNodeView } from "./WorkspaceNodeView";

export const WORKSPACE_NODE_TYPES = {
  workspaceNode: WorkspaceNodeView,
  scriptNode: ScriptNodeView,
  gridNode: GridNodeView,
} satisfies NodeTypes;
