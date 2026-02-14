import { saveProcessResult, type ProcessPayload } from "@/lib/process-store";
import { randomUUID } from "crypto";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
  const body = (await request.json()) as Partial<ProcessPayload>;

  if (!body.note || !body.startedAt || !body.completedAt) {
    return NextResponse.json(
      { error: "Missing required fields" },
      { status: 400 }
    );
  }

  const processId = randomUUID();
  saveProcessResult(processId, {
    note: body.note,
    startedAt: body.startedAt,
    completedAt: body.completedAt,
    sourceTabId: body.sourceTabId ?? null,
  });

  return NextResponse.json({ processId });
}
