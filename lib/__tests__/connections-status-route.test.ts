import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({
  auth: vi.fn(),
  isToolConnected: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: mocked.auth,
}));

vi.mock("@/lib/composio", () => ({
  isToolConnected: mocked.isToolConnected,
}));

import { GET } from "@/app/api/connections/status/route";

describe("GET /api/connections/status", () => {
  beforeEach(() => {
    mocked.auth.mockReset();
    mocked.isToolConnected.mockReset();
  });

  it("returns 401 when unauthenticated", async () => {
    mocked.auth.mockResolvedValue({ userId: null });
    const response = await GET(new Request("http://localhost/api/connections/status?toolId=gmail"));
    expect(response.status).toBe(401);
  });

  it("returns 400 when toolId is missing", async () => {
    mocked.auth.mockResolvedValue({ userId: "user_123" });
    const response = await GET(new Request("http://localhost/api/connections/status"));
    expect(response.status).toBe(400);
  });

  it("checks status using authenticated user id", async () => {
    mocked.auth.mockResolvedValue({ userId: "user_123" });
    mocked.isToolConnected.mockResolvedValue(true);

    const response = await GET(
      new Request("http://localhost/api/connections/status?toolId=googlesheets")
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { toolId: string; connected: boolean };
    expect(body).toEqual({ toolId: "googlesheets", connected: true });
    expect(mocked.isToolConnected).toHaveBeenCalledWith("user_123", "googlesheets");
  });
});
