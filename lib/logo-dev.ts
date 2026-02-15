const TOOLKIT_DOMAIN_MAP: Record<string, string> = {
  gmail: "gmail.com",
  "google-sheets": "sheets.google.com",
  googlesheets: "sheets.google.com",
  slack: "slack.com",
  notion: "notion.so",
  salesforce: "salesforce.com",
  xero: "xero.com",
  github: "github.com",
};

const GENERIC_NODE_LABELS = new Set([
  "action",
  "attach",
  "click",
  "extract",
  "navigate",
  "open link",
  "open menu",
  "press",
  "search",
  "submit",
  "switch tab",
  "tab",
  "type",
]);

export type LogoDevLookup =
  | { mode: "domain"; value: string }
  | { mode: "name"; value: string };

function normalizeValue(input: string | null | undefined) {
  return (input ?? "").trim().toLowerCase();
}

function normalizeLabel(input: string | null | undefined) {
  return normalizeValue(input).replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
}

function isLikelyDomain(input: string) {
  return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(input);
}

function canUseAsBrandName(input: string) {
  if (!input || input.length < 2) return false;
  return !GENERIC_NODE_LABELS.has(normalizeLabel(input));
}

/**
 * Resolve a brand lookup strategy for logo.dev based on known toolkit slugs.
 */
export function getLogoDevLookup(options: {
  toolId?: string | null;
  kind?: string | null;
}): LogoDevLookup | null {
  const normalizedToolId = normalizeValue(options.toolId);
  if (normalizedToolId) {
    const mappedDomain = TOOLKIT_DOMAIN_MAP[normalizedToolId];
    if (mappedDomain) return { mode: "domain", value: mappedDomain };
    if (isLikelyDomain(normalizedToolId)) return { mode: "domain", value: normalizedToolId };
    if (canUseAsBrandName(normalizedToolId)) return { mode: "name", value: normalizedToolId };
  }

  const normalizedKind = normalizeValue(options.kind);
  if (normalizedKind) {
    const mappedDomain = TOOLKIT_DOMAIN_MAP[normalizedKind];
    if (mappedDomain) return { mode: "domain", value: mappedDomain };
    if (isLikelyDomain(normalizedKind)) return { mode: "domain", value: normalizedKind };
    if (canUseAsBrandName(normalizedKind)) return { mode: "name", value: normalizedKind };
  }

  return null;
}

/**
 * Build a logo.dev URL. When token is omitted it still attempts public access.
 */
export function buildLogoDevImageUrl(
  lookup: LogoDevLookup,
  options?: { token?: string | null; size?: number }
) {
  const params = new URLSearchParams({
    format: "png",
    size: String(Math.min(256, Math.max(16, Math.round(options?.size ?? 64)))),
    retina: "true",
    fallback: "404",
  });
  const token = options?.token?.trim();
  if (token) params.set("token", token);

  const baseUrl =
    lookup.mode === "domain"
      ? `https://img.logo.dev/${encodeURIComponent(lookup.value)}`
      : `https://img.logo.dev/name/${encodeURIComponent(lookup.value)}`;

  return `${baseUrl}?${params.toString()}`;
}
