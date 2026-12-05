import { NextResponse } from "next/server";
import { runTargetedMasterResolution } from "@/lib/master-resolution/worker";
import { safeTargetedResolutionError } from "@/lib/security/safe-operational-error";

export const maxDuration = 300;

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const result = await runTargetedMasterResolution({
      dryRun: body.dryRun !== false,
      batchSize: Number(body.batchSize || 10),
      entityType: ["venue", "artist"].includes(body.entityType) ? body.entityType : "all",
      mentionIds: Array.isArray(body.mentionIds) ? body.mentionIds.filter((value: unknown): value is string => typeof value === "string") : undefined,
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: safeTargetedResolutionError(error) }, { status: 500 });
  }
}
