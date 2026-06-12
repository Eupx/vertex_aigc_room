const apiBaseUrl =
  process.env.NEXT_PUBLIC_API_BASE_URL ??
  (typeof window !== "undefined" ? "/api/backend" : "http://127.0.0.1:3000/api/backend");

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const hasBody =
    init?.body !== undefined &&
    init?.body !== null &&
    !(init.body instanceof FormData);

  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      ...init,
      headers: {
        ...(hasBody ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
      cache: "no-store",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "未知网络错误";
    throw new Error(`网络请求失败：${message}`);
  }

  if (!response.ok) {
    const text = await response.text();
    let parsedMessage: string | null = null;

    if (text.trim()) {
      try {
        const parsed = JSON.parse(text) as { error?: string; message?: string };
        parsedMessage = parsed.error || parsed.message || null;
      } catch {
        parsedMessage = null;
      }
    }

    throw new Error(parsedMessage || text || `请求失败，状态码：${response.status}`);
  }

  if (response.status === 204 || response.status === 205) {
    return undefined as T;
  }

  const text = await response.text();
  if (!text.trim()) {
    return undefined as T;
  }

  return JSON.parse(text) as T;
}

export { apiBaseUrl };
