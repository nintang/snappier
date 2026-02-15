import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  auth: vi.fn(),
  authConfigsList: vi.fn(),
  link: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: mocked.auth,
}));

vi.mock("@/lib/composio", () => ({
  composioClient: {
    authConfigs: {
      list: mocked.authConfigsList,
    },
    connectedAccounts: {
      link: mocked.link,
    },
  },
}));

import { POST } from "@/app/api/connections/initiate/route";

describe("POST /api/connections/initiate", () => {
  beforeEach(() => {
    mocked.auth.mockReset();
    mocked.authConfigsList.mockReset();
    mocked.link.mockReset();
  });

  it("returns 401 when unauthenticated", async () => {
    mocked.auth.mockResolvedValue({ userId: null });

    const response = await POST(
      new Request("http://localhost/api/connections/initiate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toolId: "gmail" }),
      })
    );

    expect(response.status).toBe(401);
  });

  it("uses authenticated userId and safe returnTo path", async () => {
    mocked.auth.mockResolvedValue({ userId: "user_123" });
    mocked.authConfigsList.mockResolvedValue({ items: [{ id: "auth_cfg_1" }] });
    mocked.link.mockResolvedValue({
      id: "conn_1",
      redirectUrl: "https://composio.example/redirect",
    });

    const response = await POST(
      new Request("http://localhost/api/connections/initiate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toolId: "gmail",
          entityId: "legacy-process-id",
          returnTo: "/connections",
        }),
      })
    );

    expect(response.status).toBe(200);
    expect(mocked.link).toHaveBeenCalledWith(
      "user_123",
      "auth_cfg_1",
      { callbackUrl: "http://localhost/api/connections/callback?returnTo=%2Fconnections" }
    );
  });

  it("infers returnTo from legacy redirectUrl when returnTo is missing", async () => {
    mocked.auth.mockResolvedValue({ userId: "user_456" });
    mocked.authConfigsList.mockResolvedValue({ items: [{ id: "auth_cfg_2" }] });
    mocked.link.mockResolvedValue({
      id: "conn_2",
      redirectUrl: "https://composio.example/redirect-2",
    });

    const response = await POST(
      new Request("http://localhost/api/connections/initiate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toolId: "slack",
          redirectUrl:
            "http://localhost/api/connections/callback?entityId=legacy&returnTo=%2Fstart",
        }),
      })
    );

    expect(response.status).toBe(200);
    expect(mocked.link).toHaveBeenCalledWith(
      "user_456",
      "auth_cfg_2",
      { callbackUrl: "http://localhost/api/connections/callback?returnTo=%2Fstart" }
    );
  });
});
