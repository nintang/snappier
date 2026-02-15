export function normalizeReturnToPath(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  let candidate = trimmed;
  try {
    candidate = decodeURIComponent(trimmed);
  } catch {
    // keep original value if decoding fails
  }

  if (!candidate.startsWith("/")) return null;
  if (candidate.startsWith("//")) return null;
  if (candidate.includes("\\") || candidate.includes("\0")) return null;

  return candidate;
}

export function inferReturnToFromLegacyRedirectUrl(
  redirectUrl: string | null | undefined,
  requestUrl: string
): string | null {
  if (typeof redirectUrl !== "string" || !redirectUrl.trim()) {
    return null;
  }

  try {
    const requestOrigin = new URL(requestUrl).origin;
    const parsed = new URL(redirectUrl, requestOrigin);

    const explicitReturnTo = normalizeReturnToPath(parsed.searchParams.get("returnTo"));
    if (explicitReturnTo) return explicitReturnTo;

    if (parsed.origin !== requestOrigin) return null;
    const fallbackPath = normalizeReturnToPath(`${parsed.pathname}${parsed.search}`);
    if (!fallbackPath) return null;
    if (fallbackPath.startsWith("/api/connections/callback")) return null;
    return fallbackPath;
  } catch {
    return null;
  }
}

export function buildConnectionsCallbackUrl(requestUrl: string, returnTo: string | null): string {
  const callback = new URL("/api/connections/callback", requestUrl);
  if (returnTo) {
    callback.searchParams.set("returnTo", returnTo);
  }
  return callback.toString();
}
