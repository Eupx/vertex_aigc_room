"use client";

import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { apiBaseUrl } from "@/lib/api";
import { modelCatalog } from "@/lib/models";

type RuntimeSettings = {
  googleCloudProject?: string;
  googleCloudLocation?: string;
  vertexGcsBucket?: string;
  mockVertex?: boolean;
  vertexModelOverrides?: Record<string, string>;
};

type SettingsResponse = {
  settings: RuntimeSettings;
  hasCredentials: boolean;
  credentialsPath: string;
};

type Props = {
  open: boolean;
  onClose: () => void;
};

const DEFAULT_SETTINGS: RuntimeSettings = {
  googleCloudProject: "",
  googleCloudLocation: "us-central1",
  vertexGcsBucket: "",
  mockVertex: true,
  vertexModelOverrides: {},
};

export function SettingsModal({ open, onClose }: Props) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [hasCredentials, setHasCredentials] = useState(false);
  const [credentialsPath, setCredentialsPath] = useState("");
  const [settings, setSettings] = useState<RuntimeSettings>(DEFAULT_SETTINGS);

  const models = useMemo(() => modelCatalog, []);

  const refreshSettings = async () => {
    const response = await fetch(`${apiBaseUrl}/api/settings`, { cache: "no-store" });
    if (!response.ok) throw new Error(await response.text());
    const payload = (await response.json()) as SettingsResponse;
    setSettings({
      ...DEFAULT_SETTINGS,
      ...payload.settings,
      vertexModelOverrides: payload.settings.vertexModelOverrides ?? {},
    });
    setHasCredentials(payload.hasCredentials);
    setCredentialsPath(payload.credentialsPath);
  };

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError(null);
    refreshSettings()
      .catch((nextError) => {
        setError(nextError instanceof Error ? nextError.message : "加载运行时设置失败。");
      })
      .finally(() => {
        setLoading(false);
      });
  }, [open]);

  const saveSettings = async () => {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`${apiBaseUrl}/api/settings/vertex`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          googleCloudProject: settings.googleCloudProject ?? "",
          googleCloudLocation: settings.googleCloudLocation ?? "us-central1",
          vertexGcsBucket: settings.vertexGcsBucket ?? "",
          mockVertex: Boolean(settings.mockVertex),
          vertexModelOverrides: settings.vertexModelOverrides ?? {},
        }),
      });
      if (!response.ok) {
        throw new Error(await response.text());
      }
      await refreshSettings();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : "保存运行时设置失败。");
    } finally {
      setSaving(false);
    }
  };

  const uploadServiceAccount = async (file: File) => {
    const form = new FormData();
    form.set("file", file);
    const response = await fetch(`${apiBaseUrl}/api/settings/service-account`, {
      method: "POST",
      body: form,
    });
    if (!response.ok) {
      throw new Error(await response.text());
    }
    await refreshSettings();
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/55 px-4 backdrop-blur-sm" onClick={onClose}>
      <div
        className="libtv-panel w-full max-w-3xl overflow-hidden rounded-[28px] border border-white/12 bg-[#14171e]/95 shadow-[0_32px_120px_rgba(0,0,0,0.55)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/8 px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-white">设置</h2>
            <p className="mt-1 text-sm text-white/45">配置项目、区域、GCS 存储桶、服务账号以及模型映射。</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-white/10 bg-white/5 p-2 text-white/70 transition hover:bg-white/10 hover:text-white"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="max-h-[72vh] overflow-y-auto px-6 py-5">
          {loading ? (
            <div className="flex h-56 items-center justify-center text-sm text-white/50">正在加载运行时设置...</div>
          ) : (
            <div className="space-y-6">
              <section className="grid gap-3 md:grid-cols-2">
                <label className="space-y-2 text-sm text-white/70">
                  <span>Google Cloud 项目</span>
                  <input
                    value={settings.googleCloudProject ?? ""}
                    onChange={(event) => setSettings((current) => ({ ...current, googleCloudProject: event.target.value }))}
                    className="w-full rounded-2xl border border-white/10 bg-[#0d1015] px-4 py-3 text-sm text-white outline-none transition focus:border-[#f3b33d]"
                    placeholder="请输入项目 ID"
                  />
                </label>
                <label className="space-y-2 text-sm text-white/70">
                  <span>区域</span>
                  <input
                    value={settings.googleCloudLocation ?? "us-central1"}
                    onChange={(event) => setSettings((current) => ({ ...current, googleCloudLocation: event.target.value }))}
                    className="w-full rounded-2xl border border-white/10 bg-[#0d1015] px-4 py-3 text-sm text-white outline-none transition focus:border-[#f3b33d]"
                    placeholder="us-central1"
                  />
                </label>
                <label className="space-y-2 text-sm text-white/70 md:col-span-2">
                  <span>GCS 存储桶</span>
                  <input
                    value={settings.vertexGcsBucket ?? ""}
                    onChange={(event) => setSettings((current) => ({ ...current, vertexGcsBucket: event.target.value }))}
                    className="w-full rounded-2xl border border-white/10 bg-[#0d1015] px-4 py-3 text-sm text-white outline-none transition focus:border-[#f3b33d]"
                    placeholder="例如：gs://your-vertex-bucket"
                  />
                </label>
                <label className="md:col-span-2 flex items-center gap-3 rounded-2xl border border-white/8 bg-white/[0.03] px-4 py-3 text-sm text-white/70">
                  <input
                    type="checkbox"
                    checked={Boolean(settings.mockVertex)}
                    onChange={(event) => setSettings((current) => ({ ...current, mockVertex: event.target.checked }))}
                    className="size-4 accent-[#f3b33d]"
                  />
                  <span>启用模拟 Vertex 模式</span>
                </label>
              </section>

              <section className="rounded-[24px] border border-white/8 bg-white/[0.03] p-4">
                <div className="mb-3 flex items-center justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-semibold text-white">服务账号</h3>
                    <p className="mt-1 text-xs text-white/45">上传 Google 服务账号 JSON 后，可以启用真实 Vertex 请求。</p>
                  </div>
                  <span className={`rounded-full px-3 py-1 text-xs ${hasCredentials ? "bg-emerald-500/18 text-emerald-200" : "bg-amber-500/18 text-amber-200"}`}>
                    {hasCredentials ? "已配置" : "未配置"}
                  </span>
                </div>
                <p className="mb-3 text-xs text-white/45">路径：{credentialsPath || "暂无"}</p>
                <input
                  type="file"
                  accept="application/json,.json"
                  className="block w-full cursor-pointer rounded-2xl border border-dashed border-white/15 bg-[#0d1015] px-4 py-4 text-sm text-white/65"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    uploadServiceAccount(file).catch((nextError) => {
                      setError(nextError instanceof Error ? nextError.message : "上传服务账号失败。");
                    });
                  }}
                />
              </section>

              <section className="rounded-[24px] border border-white/8 bg-white/[0.03] p-4">
                <div className="mb-4">
                  <h3 className="text-sm font-semibold text-white">模型映射</h3>
                  <p className="mt-1 text-xs text-white/45">为每个画布模型预设覆盖实际调用的 Vertex 模型 ID。</p>
                </div>
                <div className="space-y-3">
                  {models.map((model) => (
                    <label key={model.id} className="block space-y-2 text-sm text-white/70">
                      <span>{model.label} <span className="text-white/35">({model.id})</span></span>
                      <input
                        value={settings.vertexModelOverrides?.[model.id] ?? model.vertexModel}
                        onChange={(event) =>
                          setSettings((current) => ({
                            ...current,
                            vertexModelOverrides: {
                              ...(current.vertexModelOverrides ?? {}),
                              [model.id]: event.target.value,
                            },
                          }))
                        }
                        className="w-full rounded-2xl border border-white/10 bg-[#0d1015] px-4 py-3 text-sm text-white outline-none transition focus:border-[#f3b33d]"
                      />
                    </label>
                  ))}
                </div>
              </section>
            </div>
          )}

          {error ? (
            <div className="mt-4 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-100">
              {error}
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-white/8 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/70 transition hover:bg-white/10 hover:text-white"
          >
            关闭
          </button>
          <button
            type="button"
            onClick={() => {
              void saveSettings();
            }}
            disabled={saving || loading}
            className="rounded-full bg-[#f3b33d] px-5 py-2 text-sm font-semibold text-[#111318] transition hover:bg-[#ffd07a] disabled:opacity-50"
          >
            {saving ? "保存中..." : "保存设置"}
          </button>
        </div>
      </div>
    </div>
  );
}
