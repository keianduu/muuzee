import { NextResponse } from "next/server";
import { runExhibitionDailySync } from "@/lib/exhibition-sync/daily-sync";
import { safeDailySyncRouteError } from "@/lib/security/safe-operational-error";

export const maxDuration = 300;

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const dryRun = body.dryRun !== false;
    const result = await runExhibitionDailySync({ dryRun, keyword: typeof body.keyword === "string" ? body.keyword : "", dateFrom: typeof body.dateFrom === "string" ? body.dateFrom : undefined, dateTo: typeof body.dateTo === "string" ? body.dateTo : undefined, sampleLimit: Number(body.sampleLimit || 20), backfillExisting: body.backfillExisting === true, externalIds: body.externalIds });
    const mentionIds = [...result.resolutionMentionIds.venue, ...result.resolutionMentionIds.artist];
    return NextResponse.json({ ...result, resolutionHandoff: { mentionIds, pendingCount: mentionIds.length } });
  } catch (error) {
    return NextResponse.json({ error: safeDailySyncRouteError(error) }, { status: 500 });
  }
}
