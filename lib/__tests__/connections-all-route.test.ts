import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  auth: vi.fn(),
  list: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: mocked.auth,
}));

vi.mock("@/lib/composio", () => ({
  composioClient: {
    connectedAccounts: {
      list: mocked.list,
    },
  },
}));

import { GET } from "@/app/api/connections/all/route";

describe("GET /api/connections/all", () => {
  beforeEach(() => {
    mocked.auth.mockReset();
    mocked.list.mockReset();
  });

  it("returns 401 when unauthenticated", async () => {
    mocked.auth.mockResolvedValue({ userId: null });

    const response = await GET();
    expect(response.status).toBe(401);
  });

  it("returns active connected toolkit slugs for authenticated user", async () => {
    mocked.auth.mockResolvedValue({ userId: "user_123" });
    mocked.list.mockResolvedValue({
      items: [
        { status: "ACTIVE", toolkit: { slug: "gmail" } },
        { status: "INACTIVE", toolkit: { slug: "slack" } },
        { status: "ACTIVE", toolkit: { slug: "gmail" } },
      ],
    });

    const response = await GET();
    expect(response.status).toBe(200);

    const body = (await response.json()) as { connected: string[] };
    expect(body.connected).toEqual(["gmail"]);
    expect(mocked.list).toHaveBeenCalledWith({ userIds: ["user_123"] });
  });
});
