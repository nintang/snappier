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
  "create task",
  "notify",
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

function isGenericLabel(input: string) {
  return GENERIC_NODE_LABELS.has(normalizeLabel(input));
}

/**
 * Convert a toolkit slug into a clean brand name for logo.dev's /name/ endpoint.
 * The /name/ endpoint does fuzzy brand search — "Gmail" finds Gmail,
 * "Google Docs" finds Google Docs, "Slack" finds Slack, etc.
 *
 * Examples:
 *  "gmail"          → "Gmail"
 *  "googledocs"     → "Google Docs"
 *  "googlesheets"   → "Google Sheets"
 *  "slack"          → "Slack"
 *  "notion"         → "Notion"
 *  "github"         → "Github"
 *  "google-sheets"  → "Google Sheets"
 *  "serpapi"        → "Serpapi"
 */
function slugToBrandName(slug: string): string {
  return (
    slug
      // Insert space before uppercase in camelCase: "googledocs" won't match,
      // but "googleDocs" → "google Docs"
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      // Split known compound words: "google" prefix → "Google ..."
      .replace(/^(google)(?=[a-z])/i, "$1 ")
      // Split known compound words: "microsoft" prefix → "Microsoft ..."
      .replace(/^(microsoft)(?=[a-z])/i, "$1 ")
      // Replace kebab/snake separators with spaces
      .replace(/[-_]+/g, " ")
      // Capitalize each word
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim()
  );
}

/**
 * Resolve a brand lookup for logo.dev dynamically.
 * Uses the /name/ endpoint (brand search) for all toolkit slugs.
 * Only uses /domain/ when the input is already a domain string.
 * No hardcoded maps — works with any brand name or toolkit slug.
 */
export function getLogoDevLookup(options: {
  toolId?: string | null;
  kind?: string | null;
}): LogoDevLookup | null {
  const normalizedToolId = normalizeValue(options.toolId);
  if (normalizedToolId && !isGenericLabel(normalizedToolId)) {
    if (isLikelyDomain(normalizedToolId)) {
      return { mode: "domain", value: normalizedToolId };
    }
    return { mode: "name", value: slugToBrandName(normalizedToolId) };
  }

  const normalizedKind = normalizeValue(options.kind);
  if (normalizedKind && !isGenericLabel(normalizedKind)) {
    if (isLikelyDomain(normalizedKind)) {
      return { mode: "domain", value: normalizedKind };
    }
    return { mode: "name", value: slugToBrandName(normalizedKind) };
  }

  return null;
}

/**
 * Build a logo.dev URL.
 * - Domain mode: https://img.logo.dev/{domain}
 * - Name mode:   https://img.logo.dev/name/{brand}  (fuzzy brand search)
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
