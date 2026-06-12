"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { apiBaseUrl } from "@/lib/api";
import { modelCatalog } from "@aigc-room/shared";
import { zh } from "@/lib/zh";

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

export default function SettingsPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasCredentials, setHasCredentials] = useState(false);
  const [credentialsPath, setCredentialsPath] = useState("");
  const [settings, setSettings] = useState<RuntimeSettings>({
    googleCloudProject: "",
    googleCloudLocation: "us-central1",
    vertexGcsBucket: "",
    mockVertex: false,
    vertexModelOverrides: {},
  });

  const models = useMemo(() => modelCatalog, []);

  const refreshSettings = async () => {
    const response = await fetch(`${apiBaseUrl}/api/settings`);
    if (!response.ok) throw new Error(await response.text());
    const payload = (await response.json()) as SettingsResponse;
    setSettings((prev) => ({
      ...prev,
      ...payload.settings,
      vertexModelOverrides: payload.settings.vertexModelOverrides ?? {},
    }));
    setHasCredentials(payload.hasCredentials);
    setCredentialsPath(payload.credentialsPath);
  };

  useEffect(() => {
    (async () => {
      try {
        await refreshSettings();
      } catch (err) {
        setError(err instanceof Error ? err.message : zh.settings.loadFailed);
      } finally {
        setLoading(false);
      }
    })().catch(() => {});
  }, []);

  const saveSettings = async () => {
    const payload: RuntimeSettings = {
      googleCloudProject: settings.googleCloudProject ?? "",
      googleCloudLocation: settings.googleCloudLocation ?? "us-central1",
      vertexGcsBucket: settings.vertexGcsBucket ?? "",
      mockVertex: Boolean(settings.mockVertex),
      vertexModelOverrides: settings.vertexModelOverrides ?? {},
    };
    const response = await fetch(`${apiBaseUrl}/api/settings/vertex`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error(await response.text());
    await refreshSettings();
  };

  const uploadServiceAccount = async (file: File) => {
    const form = new FormData();
    form.set("file", file);
    const response = await fetch(`${apiBaseUrl}/api/settings/service-account`, {
      method: "POST",
      body: form,
    });
    if (!response.ok) throw new Error(await response.text());
    await refreshSettings();
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0f1117] text-[#8b8fa3]">
        {zh.common.loading}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0f1117] px-6 py-8 text-[#e8eaed]">
      <div className="mx-auto max-w-5xl">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-semibold">{zh.settings.title}</h1>
            <p className="mt-1 text-sm text-[#8b8fa3]">{zh.settings.subtitle}</p>
          </div>
          <Link
            href="/projects"
            className="rounded-lg border border-white/10 bg-[#1c1f2a] px-4 py-2 text-sm"
          >
            {zh.settings.backToProjects}
          </Link>
        </div>

        <section className="mb-6 rounded-2xl border border-white/[0.06] bg-[#1c1f2a] p-5 shadow-sm">
          <div className="mb-3 text-lg font-medium">{zh.settings.runtime}</div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <label className="text-sm">
              <div className="mb-1 text-[#8b8fa3]">{zh.settings.project}</div>
              <input
                value={settings.googleCloudProject ?? ""}
                onChange={(event) =>
                  setSettings((prev) => ({ ...prev, googleCloudProject: event.target.value }))
                }
                className="w-full rounded-lg border border-white/10 bg-[#252836] px-3 py-2 text-[#e8eaed] outline-none focus:border-indigo-500"
              />
            </label>
            <label className="text-sm">
              <div className="mb-1 text-[#8b8fa3]">{zh.settings.location}</div>
              <input
                value={settings.googleCloudLocation ?? "us-central1"}
                onChange={(event) =>
                  setSettings((prev) => ({ ...prev, googleCloudLocation: event.target.value }))
                }
                className="w-full rounded-lg border border-white/10 bg-[#252836] px-3 py-2 text-[#e8eaed] outline-none focus:border-indigo-500"
              />
            </label>
            <label className="text-sm md:col-span-2">
              <div className="mb-1 text-[#8b8fa3]">{zh.settings.bucket}</div>
              <input
                value={settings.vertexGcsBucket ?? ""}
                onChange={(event) =>
                  setSettings((prev) => ({ ...prev, vertexGcsBucket: event.target.value }))
                }
                className="w-full rounded-lg border border-white/10 bg-[#252836] px-3 py-2 text-[#e8eaed] outline-none focus:border-indigo-500"
              />
            </label>
            <label className="flex items-center gap-2 text-sm md:col-span-2">
              <input
                type="checkbox"
                checked={Boolean(settings.mockVertex)}
                onChange={(event) =>
                  setSettings((prev) => ({ ...prev, mockVertex: event.target.checked }))
                }
              />
              {zh.settings.mockMode}
            </label>
          </div>
          <button
            type="button"
            onClick={() => {
              saveSettings().catch((err) => setError(String(err)));
            }}
            className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white"
          >
            {zh.settings.save}
          </button>
        </section>

        <section className="mb-6 rounded-2xl border border-white/[0.06] bg-[#1c1f2a] p-5 shadow-sm">
          <div className="mb-3 text-lg font-medium">{zh.settings.modelOverrides}</div>
          <div className="space-y-3">
            {models.map((model) => (
              <label key={model.id} className="block text-sm">
                <div className="mb-1 font-medium text-[#8b8fa3]">{model.id}</div>
                <input
                  value={settings.vertexModelOverrides?.[model.id] ?? model.vertexModel}
                  onChange={(event) =>
                    setSettings((prev) => ({
                      ...prev,
                      vertexModelOverrides: {
                        ...(prev.vertexModelOverrides ?? {}),
                        [model.id]: event.target.value,
                      },
                    }))
                  }
                  className="w-full rounded-lg border border-white/10 bg-[#252836] px-3 py-2 text-[#e8eaed] outline-none focus:border-indigo-500"
                />
              </label>
            ))}
          </div>
        </section>

        <section className="rounded-2xl border border-white/[0.06] bg-[#1c1f2a] p-5 shadow-sm">
          <div className="mb-3 text-lg font-medium">{zh.settings.serviceAccount}</div>
          <div className="mb-3 text-sm text-[#8b8fa3]">
            {zh.settings.status}: {hasCredentials ? zh.settings.configured : zh.settings.notConfigured}
            {zh.common.separator}
            {zh.settings.path}:{" "}
            {credentialsPath || zh.settings.notAvailable}
          </div>
          <input
            type="file"
            accept="application/json,.json"
            className="block w-full cursor-pointer rounded-lg border border-white/10 px-3 py-2 text-sm"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              uploadServiceAccount(file).catch((err) => setError(String(err)));
            }}
          />
        </section>

        {error ? (
          <div className="mt-4 rounded-lg bg-red-900/20 px-3 py-2 text-sm text-red-400">{error}</div>
        ) : null}
      </div>
    </div>
  );
}
