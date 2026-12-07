import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { currentAdminActorId } from "@/lib/admin/admin-actor";
import { isImageOwnerEntity, setMasterPrimaryFromCandidate } from "@/lib/admin/master-primary-image";
import { signedMediaAsset } from "@/lib/admin/media-asset-response";
import { safeImageManagementRouteError } from "@/lib/security/safe-operational-error";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function POST(_: Request, { params }: { params: Promise<{ entity: string; id: string; candidateId: string }> }) {
  try {
    const { entity, id, candidateId } = await params;
    if (!isImageOwnerEntity(entity)) throw new Error("Unknown entity");
    const result = await setMasterPrimaryFromCandidate(entity, id, candidateId, {
      replaceExisting: true,
      actorId: await currentAdminActorId(),
    });
    const assetId = "assetId" in result ? result.assetId : null;
    const asset = assetId ? await signedMediaAsset(createSupabaseAdminClient(), assetId) : null;
    revalidatePath(`/admin/${entity}`);
    revalidatePath(`/admin/${entity}/${id}`);
    return NextResponse.json({ ...result, asset, message: "Rights確認済みのPrimary画像を設定しました。" });
  } catch (error) {
    return NextResponse.json({ error: safeImageManagementRouteError(error, "Primary image failed safely") }, { status: 400 });
  }
}
