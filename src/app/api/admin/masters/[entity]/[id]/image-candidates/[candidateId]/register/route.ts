import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { currentAdminActorId } from "@/lib/admin/admin-actor";
import { validUuid } from "@/lib/admin/http";
import { isImageOwnerEntity, registerMasterCandidateMedia } from "@/lib/admin/master-primary-image";
import { signedMediaAsset } from "@/lib/admin/media-asset-response";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { safeImageManagementRouteError } from "@/lib/security/safe-operational-error";

export async function POST(request: Request, { params }: { params: Promise<{ entity: string; id: string; candidateId: string }> }) {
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
    const asset = await signedMediaAsset(db, result.assetId);
    revalidatePath(`/admin/${entity}`);
    revalidatePath(`/admin/${entity}/${id}`);
    return NextResponse.json({ message: result.inserted ? "画像を登録し、メイン画像に設定しました。" : "登録済み画像をメイン画像に設定しました。", asset });
  } catch (error) {
    return NextResponse.json({ error: safeImageManagementRouteError(error, "Candidate registration failed safely") }, { status: 400 });
  }
}
