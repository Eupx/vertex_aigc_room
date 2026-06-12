"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { zh } from "@/lib/zh";

type ProjectCard = {
  id: string;
  name: string;
  description: string;
  updatedAt: string;
  workspaceUpdatedAt?: string;
  mediaAssets?: Array<{
    id: string;
    thumbnailUrl?: string | null;
    url?: string;
    mimeType: string;
  }>;
};

type BootstrapResponse = {
  projects: ProjectCard[];
};

function formatDateTime(value?: string) {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "--";

  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

export function ProjectsPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [projects, setProjects] = useState<ProjectCard[]>([]);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ProjectCard | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function load() {
    const res = await apiFetch<BootstrapResponse>("/api/bootstrap");
    setProjects(res.projects);
  }

  useEffect(() => {
    (async () => {
      try {
        await load();
      } finally {
        setLoading(false);
      }
    })().catch(() => {});
  }, []);

  const sorted = useMemo(() => {
    return [...projects].sort((a, b) => {
      const left = new Date(a.workspaceUpdatedAt ?? a.updatedAt).getTime();
      const right = new Date(b.workspaceUpdatedAt ?? b.updatedAt).getTime();
      return right - left;
    });
  }, [projects]);

  async function createProject() {
    const created = await apiFetch<{ id: string }>("/api/projects", {
      method: "POST",
      body: JSON.stringify({
        name: zh.common.untitled,
        description: "",
      }),
    });
    router.push(`/projects/${created.id}`);
  }

  async function deleteProject(projectId: string) {
    await apiFetch<void>(`/api/projects/${projectId}`, { method: "DELETE" });
    setProjects((prev) => prev.filter((p) => p.id !== projectId));
  }

  function startRename(project: ProjectCard) {
    setEditingProjectId(project.id);
    setEditingName(project.name?.trim() ? project.name : zh.common.untitled);
  }

  function cancelRename() {
    setEditingProjectId(null);
    setEditingName("");
  }

  async function saveRename(projectId: string) {
    const nextName = editingName.trim() || zh.common.untitled;
    await apiFetch(`/api/projects/${projectId}`, {
      method: "PATCH",
      body: JSON.stringify({ name: nextName }),
    });

    setProjects((prev) =>
      prev.map((project) =>
        project.id === projectId
          ? {
              ...project,
              name: nextName,
            }
          : project,
      ),
    );

    cancelRename();
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteProject(deleteTarget.id);
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0f1117] text-[#e8eaed]">
      <div className="mx-auto max-w-7xl px-10 py-8">
        <div className="mb-5 text-2xl font-semibold">{zh.projects.title}</div>

        <div className="rounded-2xl border border-white/[0.06] bg-[#1c1f2a] p-4 shadow-sm">
          {loading ? (
            <div className="text-sm text-[#5f6374]">{zh.projects.loading}</div>
          ) : (
            <div className="grid grid-cols-4 gap-4">
              <button
                type="button"
                onClick={() => createProject().catch((e) => alert(String(e)))}
                className="group flex h-52 flex-col overflow-hidden rounded-2xl border border-white/[0.06] bg-[#1c1f2a] text-left shadow-sm transition duration-200 hover:-translate-y-0.5 hover:border-white/10 hover:shadow-md"
              >
                <div className="flex h-[140px] items-center justify-center bg-white/[0.06] text-[#8b8fa3] transition group-hover:bg-white/10">
                  <div className="flex flex-col items-center">
                    <Plus className="mb-2 size-7" />
                    <span className="text-base font-medium">{zh.projects.newProject}</span>
                  </div>
                </div>
                <div className="px-4 py-3">
                  <div className="text-base font-medium text-[#e8eaed]">{zh.common.untitled}</div>
                  <div className="mt-1 text-xs text-slate-400">{zh.projects.createBlank}</div>
                </div>
              </button>

              {sorted.map((p) => {
                const imageThumbs = (p.mediaAssets ?? [])
                  .filter((m) => m.mimeType?.startsWith("image/"))
                  .map((m) => m.thumbnailUrl ?? m.url)
                  .filter((url): url is string => Boolean(url))
                  .slice(0, 4);
                const title = p.name?.trim() ? p.name : zh.common.untitled;
                const isEditing = editingProjectId === p.id;
                const updatedText = formatDateTime(p.workspaceUpdatedAt ?? p.updatedAt);

                return (
                  <div
                    key={p.id}
                    onClick={() => router.push(`/projects/${p.id}`)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        router.push(`/projects/${p.id}`);
                      }
                    }}
                    className="group relative h-52 overflow-hidden rounded-2xl border border-white/[0.06] bg-[#1c1f2a] text-left shadow-sm transition duration-200 hover:-translate-y-0.5 hover:border-white/10 hover:shadow-md"
                  >
                    <button
                      type="button"
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        setDeleteTarget(p);
                      }}
                      className="absolute right-3 top-3 z-20 rounded-xl bg-[#252836]/80 p-2 text-white opacity-0 transition group-hover:opacity-100"
                      aria-label={zh.projects.deleteProject}
                    >
                      <Trash2 className="size-4" />
                    </button>

                    <div className="h-[140px] w-full bg-white/[0.06]">
                      {imageThumbs.length <= 1 ? (
                        imageThumbs[0] ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={imageThumbs[0]} alt="" className="h-full w-full object-cover" />
                        ) : null
                      ) : (
                        <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-[1px] bg-[#252836]/80">
                          {imageThumbs.map((thumb, index) => (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img key={`${p.id}-${index}`} src={thumb} alt="" className="h-full w-full object-cover" />
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="px-4 py-3" onClick={(event) => event.stopPropagation()}>
                      {isEditing ? (
                        <input
                          autoFocus
                          value={editingName}
                          onChange={(event) => setEditingName(event.target.value)}
                          onBlur={() => {
                            saveRename(p.id).catch((err) => alert(String(err)));
                          }}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              saveRename(p.id).catch((err) => alert(String(err)));
                            }
                            if (event.key === "Escape") {
                              cancelRename();
                            }
                          }}
                          className="w-full rounded-lg border border-white/10 px-2 py-1 text-lg font-medium text-[#e8eaed] outline-none"
                        />
                      ) : (
                        <button
                          type="button"
                          className="max-w-full truncate text-lg font-medium text-[#e8eaed]"
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            startRename(p);
                          }}
                        >
                          {title}
                        </button>
                      )}
                      <div className="mt-1 text-xs text-[#5f6374]">{zh.projects.updated} {updatedText}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {deleteTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4">
          <div className="w-full max-w-2xl rounded-[40px] bg-[#1c1f2a] px-14 py-12 shadow-2xl">
            <div className="text-2xl font-medium leading-tight text-[#e8eaed]">
              {zh.projects.deleteConfirm}
            </div>
            <div className="mt-10 flex justify-end gap-5">
              <button
                type="button"
                className="rounded-[24px] border border-white/10 px-10 py-3 text-lg font-medium text-[#e8eaed]"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
              >
                {zh.common.cancel}
              </button>
              <button
                type="button"
                className="rounded-[24px] bg-[#ff5a5f] px-10 py-3 text-lg font-semibold text-white disabled:opacity-60"
                onClick={() => {
                  confirmDelete().catch((err) => alert(String(err)));
                }}
                disabled={deleting}
              >
                {deleting ? zh.projects.deleting : zh.common.confirm}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
