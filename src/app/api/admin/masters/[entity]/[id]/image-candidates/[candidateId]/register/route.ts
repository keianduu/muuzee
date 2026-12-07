import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { currentAdminActorId } from "@/lib/admin/admin-actor";
import { validUuid } from "@/lib/admin/http";
import { isImageOwnerEntity, registerMasterCandidateMedia } from "@/lib/admin/master-primary-image";
import { signedMediaAsset } from "@/lib/admin/media-asset-response";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { safeImageManagementRouteError } from "@/lib/security/safe-operational-error";

export async function POST(_: Request, { params }: { params: Promise<{ entity: string; id: string; candidateId: string }> }) {
  try {
    const { entity, id, candidateId } = await params;
    if (!isImageOwnerEntity(entity) || !validUuid(id) || !validUuid(candidateId)) throw new Error("Invalid image Candidate");
    const db = createSupabaseAdminClient();
    const result = await registerMasterCandidateMedia(entity, id, candidateId, { actorId: await currentAdminActorId() }, db);
    const asset = await signedMediaAsset(db, result.assetId);
    revalidatePath(`/admin/${entity}`);
    revalidatePath(`/admin/${entity}/${id}`);
    return NextResponse.json({ message: result.inserted ? "候補を登録画像へ追加しました。" : "この候補は登録済みです。", asset });
  } catch (error) {
    return NextResponse.json({ error: safeImageManagementRouteError(error, "Candidate registration failed safely") }, { status: 400 });
  }
}
