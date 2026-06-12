import { NextResponse } from "next/server";

export async function POST(req: Request) {
  const url = new URL(req.url);
  const projectId = url.searchParams.get("projectId");
  if (!projectId) {
    return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
  }

  const incoming = await req.formData();
  const formData = new FormData();
  // Keep projectId first to match Fastify multipart field parsing.
  formData.set("projectId", projectId);
  const file = incoming.get("file");
  if (!file) {
    return NextResponse.json({ error: "Missing file" }, { status: 400 });
  }
  formData.set("file", file);

  const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4100";
  const res = await fetch(`${apiBaseUrl}/api/upload?projectId=${encodeURIComponent(projectId)}`, {
    method: "POST",
    body: formData,
  });

  const text = await res.text();
  return new NextResponse(text, {
    status: res.status,
    headers: {
      "Content-Type": res.headers.get("Content-Type") ?? "application/json",
    },
  });
}
