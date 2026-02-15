import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  auth: vi.fn(),
  list: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: mocked.auth,
}));

vi.mock("@/lib/composio", () => ({
  composioClient: {
    connectedAccounts: {
      list: mocked.list,
      delete: mocked.delete,
    },
  },
}));

import { POST } from "@/app/api/connections/disconnect/route";

describe("POST /api/connections/disconnect", () => {
  beforeEach(() => {
    mocked.auth.mockReset();
    mocked.list.mockReset();
    mocked.delete.mockReset();
  });

  it("returns 401 when unauthenticated", async () => {
    mocked.auth.mockResolvedValue({ userId: null });

    const response = await POST(
      new Request("http://localhost/api/connections/disconnect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toolId: "gmail" }),
      })
    );

    expect(response.status).toBe(401);
  });

  it("returns 400 when toolId is missing", async () => {
    mocked.auth.mockResolvedValue({ userId: "user_123" });

    const response = await POST(
      new Request("http://localhost/api/connections/disconnect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      })
    );

    expect(response.status).toBe(400);
  });

  it("deletes all toolkit accounts for the authenticated user", async () => {
    mocked.auth.mockResolvedValue({ userId: "user_123" });
    mocked.list.mockResolvedValue({
      items: [
        { id: "acc_1", toolkit: { slug: "gmail" } },
        { id: "acc_2", toolkit: { slug: "gmail" } },
        { id: "acc_3", toolkit: { slug: "slack" } },
      ],
    });
    mocked.delete
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error("delete failed"));

    const response = await POST(
      new Request("http://localhost/api/connections/disconnect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toolId: "gmail" }),
      })
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      toolId: string;
      deletedCount: number;
      failedCount: number;
    };
    expect(body).toEqual({ toolId: "gmail", deletedCount: 1, failedCount: 1 });
    expect(mocked.list).toHaveBeenCalledWith({
      userIds: ["user_123"],
      toolkitSlugs: ["gmail"],
    });
    expect(mocked.delete).toHaveBeenCalledTimes(2);
    expect(mocked.delete).toHaveBeenNthCalledWith(1, "acc_1");
    expect(mocked.delete).toHaveBeenNthCalledWith(2, "acc_2");
  });
});
