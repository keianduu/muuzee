import { NextResponse } from "next/server";
import { runExhibitionDailySync } from "@/lib/exhibition-sync/daily-sync";
import { runTargetedMasterResolution } from "@/lib/master-resolution/worker";

export const maxDuration = 300;

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const dryRun = body.dryRun !== false;
    const result = await runExhibitionDailySync({ dryRun, keyword: typeof body.keyword === "string" ? body.keyword : "", dateFrom: typeof body.dateFrom === "string" ? body.dateFrom : undefined, dateTo: typeof body.dateTo === "string" ? body.dateTo : undefined, sampleLimit: Number(body.sampleLimit || 20), backfillExisting: body.backfillExisting === true });
    const mentionIds = [...result.resolutionMentionIds.venue, ...result.resolutionMentionIds.artist];
    const targetedResolution = !dryRun && mentionIds.length
      ? await runTargetedMasterResolution({ dryRun: false, batchSize: Math.min(50, mentionIds.length), mentionIds })
      : null;
    return NextResponse.json({ ...result, targetedResolution });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Daily Sync failed" }, { status: 500 });
  }
}
