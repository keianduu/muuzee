import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { currentAdminActorId } from "@/lib/admin/admin-actor";
import { validUuid } from "@/lib/admin/http";
import { isImageOwnerEntity, registerMasterCandidateMedia } from "@/lib/admin/master-primary-image";
import { signedMediaAssetWithTimings } from "@/lib/admin/media-asset-response";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { safeImageManagementRouteError } from "@/lib/security/safe-operational-error";

function serverTimingEntry(name: string, duration: number | undefined) {
  const safeDuration = Number.isFinite(duration) ? Math.max(0, duration || 0) : 0;
  return `${name};dur=${safeDuration.toFixed(2)}`;
}

export async function POST(request: Request, { params }: { params: Promise<{ entity: string; id: string; candidateId: string }> }) {
  const routeStartedAt = performance.now();
  try {
    const { entity, id, candidateId } = await params;
    if (!isImageOwnerEntity(entity) || !validUuid(id) || !validUuid(candidateId)) throw new Error("Invalid image Candidate");
    const body = await request.json().catch(() => ({})) as { approveRights?: unknown };
    if (body.approveRights !== undefined && typeof body.approveRights !== "boolean") throw new Error("Invalid Rights confirmation");
    const db = createSupabaseAdminClient();
    const result = await registerMasterCandidateMedia(entity, id, candidateId, {
      actorId: await currentAdminActorId(),
      approveRights: body.approveRights === true,
      makePrimary: true,
      replaceExistingPrimary: true,
    }, db);
    const signed = await signedMediaAssetWithTimings(db, result.assetId);
    revalidatePath(`/admin/${entity}`);
    revalidatePath(`/admin/${entity}/${id}`);
    const serverTiming = [
      serverTimingEntry("candidate", result.timings?.candidateLookupMs),
      serverTimingEntry("rights", result.timings?.rightsApprovalMs),
      serverTimingEntry("existing-media", result.timings?.existingMediaLookupMs),
      serverTimingEntry("download", result.timings?.externalDownloadMs),
      serverTimingEntry("storage", result.timings?.storageUploadMs),
      serverTimingEntry("media-primary", result.timings?.mediaPrimaryTransactionMs),
      serverTimingEntry("asset", signed.timings.assetLookupMs),
      serverTimingEntry("signed-url", signed.timings.signedUrlMs),
      serverTimingEntry("total", performance.now() - routeStartedAt),
    ].join(", ");
    return NextResponse.json(
      { message: result.inserted ? "画像を登録し、メイン画像に設定しました。" : "登録済み画像をメイン画像に設定しました。", asset: signed.asset },
      { headers: { "Server-Timing": serverTiming } },
    );
  } catch (error) {
    return NextResponse.json({ error: safeImageManagementRouteError(error, "Candidate registration failed safely") }, { status: 400 });
  }
}
