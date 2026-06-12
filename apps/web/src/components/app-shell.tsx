"use client";

import Link from "next/link";
import { zh } from "@/lib/zh";

// Legacy entry kept for compatibility. Main routes:
// - /projects
// - /projects/[projectId]
export function AppShell() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#0f1117] px-6 text-[#e8eaed]">
      <div className="w-full max-w-xl rounded-2xl border border-white/[0.06] bg-[#1c1f2a] p-8 shadow-sm">
        <h1 className="text-2xl font-semibold">AIGC Room</h1>
        <p className="mt-2 text-sm text-[#8b8fa3]">{zh.appShell.desc}</p>
        <div className="mt-6 flex gap-3">
          <Link
            href="/projects"
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white"
          >
            {zh.appShell.openProjects}
          </Link>
          <Link
            href="/settings"
            className="rounded-lg border border-white/10 px-4 py-2 text-sm font-medium text-[#8b8fa3]"
          >
            {zh.appShell.openSettings}
          </Link>
        </div>
      </div>
    </div>
  );
}
