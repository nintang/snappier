export type CachedToolkit = {
  slug: string;
  name: string;
  category: string;
  description: string;
  logo: string;
  appUrl: string | null;
  patterns: RegExp[];
  noAuth: boolean;
};

const CACHE_TTL_MS = 5 * 60 * 1000;
let cachedToolkits: CachedToolkit[] | null = null;
let cachedAt = 0;

function escapeRegex(str: string) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function derivePatterns(toolkit: {
  slug: string;
  name: string;
  appUrl: string | null;
}): RegExp[] {
  const patterns: RegExp[] = [];

  // Derive pattern from app_url hostname
  if (toolkit.appUrl) {
    try {
      const hostname = new URL(toolkit.appUrl).hostname.toLowerCase();
      if (hostname) {
        patterns.push(new RegExp(escapeRegex(hostname), "i"));
      }
    } catch {
      // invalid URL, skip
    }
  }

  // Add slug as word-boundary pattern
  if (toolkit.slug.length >= 3) {
    patterns.push(new RegExp(`\\b${escapeRegex(toolkit.slug)}\\b`, "i"));
  }

  // Add name as word-boundary pattern (if different from slug)
  const nameLower = toolkit.name.toLowerCase();
  if (nameLower !== toolkit.slug && toolkit.name.length >= 3) {
    patterns.push(new RegExp(`\\b${escapeRegex(toolkit.name)}\\b`, "i"));
  }

  return patterns;
}

async function fetchFromComposio(): Promise<CachedToolkit[]> {
  const { composioClient } = await import("@/lib/composio");
  const items = await composioClient.toolkits.get({
    limit: 1000,
    sortBy: "alphabetically",
  });

  return items.map((item) => ({
    slug: item.slug,
    name: item.name,
    category: item.meta.categories?.[0]?.name ?? "Other",
    description: item.meta.description ?? "",
    logo: item.meta.logo ?? "",
    appUrl: item.meta.appUrl ?? null,
    patterns: derivePatterns({
      slug: item.slug,
      name: item.name,
      appUrl: item.meta.appUrl ?? null,
    }),
    noAuth: item.noAuth ?? false,
  }));
}

export async function getToolkits(): Promise<CachedToolkit[]> {
  const now = Date.now();
  if (cachedToolkits && now - cachedAt < CACHE_TTL_MS) {
    return cachedToolkits;
  }

  try {
    cachedToolkits = await fetchFromComposio();
    cachedAt = now;
    return cachedToolkits;
  } catch (error) {
    // If we have stale cache, return it rather than failing
    if (cachedToolkits) return cachedToolkits;
    console.error("[tools] Failed to fetch toolkits from Composio:", error);
    return [];
  }
}

/**
 * Server-only: detect tools from a process payload using cached Composio toolkits.
 * Do NOT import this from client components — it transitively loads @composio/core.
 */
export async function detectToolsForProcess(
  payload: import("@/lib/process-store").ProcessPayload,
  maxTools = 6,
) {
  const { detectToolsFromProcess } = await import("@/lib/process-presenter");
  const toolkits = await getToolkits();
  return detectToolsFromProcess(payload, toolkits, maxTools);
}

export async function getToolkitBySlug(
  slug: string
): Promise<CachedToolkit | undefined> {
  const toolkits = await getToolkits();
  return toolkits.find((t) => t.slug === slug);
}

/**
 * Derive toolkit slugs from a list of URLs by matching against
 * dynamically-fetched toolkit patterns.
 */
export async function deriveToolkitSlugsFromUrls(
  urls: string[]
): Promise<string[]> {
  const toolkits = await getToolkits();
  const slugs = new Set<string>();
  const blob = urls.join(" ");

  for (const toolkit of toolkits) {
    if (toolkit.patterns.some((pattern) => pattern.test(blob))) {
      slugs.add(toolkit.slug);
    }
  }

  return Array.from(slugs);
}

/**
 * Return a compact summary of available toolkit slugs + descriptions
 * for use in LLM-based toolkit selection.
 */
export async function getToolkitCatalogForLLM(): Promise<
  Array<{ slug: string; name: string; description: string }>
> {
  const toolkits = await getToolkits();
  return toolkits.map((t) => ({
    slug: t.slug,
    name: t.name,
    description: t.description.slice(0, 120),
  }));
}
