import { NextResponse } from "next/server";

import { getToolkits } from "@/lib/tools";

/**
 * GET /api/toolkits
 *
 * Returns the list of available toolkits from Composio with logos,
 * names, categories, and descriptions. Cached server-side.
 */
export async function GET() {
  try {
    const toolkits = await getToolkits();

    const items = toolkits
      .filter((t) => !t.noAuth)
      .map((t) => ({
        slug: t.slug,
        name: t.name,
        category: t.category,
        description: t.description,
        logo: t.logo,
      }));

    return NextResponse.json({ toolkits: items });
  } catch (error) {
    console.error("[api/toolkits] error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 }
    );
  }
}
