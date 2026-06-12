import { WorkspaceShell } from "@/components/workspace-shell";

export default async function ProjectWorkspace({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  return <WorkspaceShell projectId={projectId} />;
}

