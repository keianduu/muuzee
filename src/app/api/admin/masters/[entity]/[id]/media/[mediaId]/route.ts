import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { validUuid } from "@/lib/admin/http";
import { isMasterEntity, MASTER_CONFIGS } from "@/lib/admin/master-config";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { currentAdminActorId } from "@/lib/admin/admin-actor";
import { reviewRegisteredMediaRights, setRegisteredMediaPrimary } from "@/lib/admin/image-management-transition";
import { safeImageManagementRouteError } from "@/lib/security/safe-operational-error";

export async function PATCH(request: Request, { params }: { params: Promise<{ entity: string; id: string; mediaId: string }> }) {
  try {
    const { entity, id, mediaId } = await params;
    if (!isMasterEntity(entity) || !validUuid(id) || !validUuid(mediaId)) throw new Error("Invalid ID");
    const body = await request.json() as { action?: string };
    const actorId = await currentAdminActorId();
    const db = createSupabaseAdminClient();
    let asset;
    if (body.action === "approve_rights") asset = await reviewRegisteredMediaRights(db, entity, id, mediaId, "approved", actorId, "explicit_admin_review");
    else if (body.action === "revoke_rights") asset = await reviewRegisteredMediaRights(db, entity, id, mediaId, "needs_review", actorId, "rights_revalidation_required");
    else if (body.action === "set_primary") asset = await setRegisteredMediaPrimary(db, entity, id, mediaId, actorId);
    else throw new Error("Unsupported action");
    revalidatePath(`/admin/${entity}`); revalidatePath(`/admin/${entity}/${id}`);
    return NextResponse.json({ message: body.action === "set_primary" ? "メイン画像を変更しました。" : "Rights状態を更新しました。", asset });
  } catch (error) { return NextResponse.json({ error: safeImageManagementRouteError(error, "Media transition failed safely") }, { status: 400 }); }
}

export async function DELETE(_: Request, { params }: { params: Promise<{ entity: string; id: string; mediaId: string }> }) {
  try {
    const { entity, id, mediaId } = await params;
    if (!isMasterEntity(entity) || !validUuid(id) || !validUuid(mediaId)) throw new Error("Invalid ID");
    const config = MASTER_CONFIGS[entity]; const db = createSupabaseAdminClient();
    const { data, error } = await db.from("media_assets").select("storage_path").eq("id", mediaId).eq(config.ownerKey, id).single();
    if (error) throw error;
    const { error: deleteError } = await db.from("media_assets").delete().eq("id", mediaId).eq(config.ownerKey, id); if (deleteError) throw deleteError;
    const { error: storageError } = await db.storage.from("exhibition-images").remove([data.storage_path]); if (storageError) throw storageError;
    revalidatePath(`/admin/${entity}`); revalidatePath(`/admin/${entity}/${id}`);
    return NextResponse.json({ message: "画像を削除しました。", removedAssetId: mediaId });
  } catch (error) { return NextResponse.json({ error: safeImageManagementRouteError(error, "Media delete failed safely") }, { status: 400 }); }
}
