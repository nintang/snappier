import { describe, expect, it } from "vitest";

import { GET } from "@/app/api/connections/callback/route";

describe("GET /api/connections/callback", () => {
  it("redirects to safe internal returnTo path", async () => {
    const response = await GET(
      new Request("http://localhost/api/connections/callback?returnTo=%2Fconnections")
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost/connections");
  });

  it("falls back to legacy entityId routing", async () => {
    const response = await GET(
      new Request("http://localhost/api/connections/callback?entityId=process-123")
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost/connect/process-123");
  });

  it("prevents open redirects and falls back to /connections", async () => {
    const response = await GET(
      new Request(
        "http://localhost/api/connections/callback?returnTo=https%3A%2F%2Fevil.example%2Fsteal"
      )
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost/connections");
  });
});
