import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { assertHttpUrl, nullableText, validUuid } from "@/lib/admin/http";
import { assertCandidateImageUrl, downloadCandidateImage } from "@/lib/admin/candidate-image";
import { isMasterEntity, MASTER_CONFIGS } from "@/lib/admin/master-config";
import { getMasterMedia } from "@/lib/admin/master-repository";
import { signedMediaAsset } from "@/lib/admin/media-asset-response";
import { shouldSetManualMediaPrimary } from "@/lib/admin/media-asset-state";
import { assertManualImageRightsConfirmed } from "@/lib/admin/primary-image-policy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { currentAdminActorId } from "@/lib/admin/admin-actor";
import { IMAGE_MANAGEMENT_POLICY_VERSION } from "@/lib/admin/image-management-transition";
import { compensateUncertainMediaUpload } from "@/lib/admin/media-storage-compensation";
import { safeImageManagementRouteError } from "@/lib/security/safe-operational-error";

const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const MAX_BYTES = 20 * 1024 * 1024;

export async function GET(_: Request, { params }: { params: Promise<{ entity: string; id: string }> }) {
  try {
    const { entity, id } = await params;
    if (!isMasterEntity(entity) || !validUuid(id)) throw new Error("Invalid master");
    const result = await getMasterMedia(entity, id);
    if (!result.data) return NextResponse.json({ error: result.error || "画像が見つかりません。" }, { status: 404 });
    return NextResponse.json(result.data);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "画像の取得に失敗しました。" }, { status: 400 });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ entity: string; id: string }> }) {
  let uploadedPath: string | null = null;
  let uploadOwner: { ownerKey: string; ownerId: string } | null = null;
  let db: ReturnType<typeof createSupabaseAdminClient> | null = null;
  try {
    const { entity, id } = await params;
    if (!isMasterEntity(entity) || !validUuid(id)) throw new Error("Invalid master");
    const config = MASTER_CONFIGS[entity]; const form = await request.formData();
    const fileValue = form.get("file");
    const file = fileValue instanceof File && fileValue.size ? fileValue : null;
    const imageUrlValue = nullableText(form.get("image_url"));
    if (!file && !imageUrlValue) throw new Error("画像ファイルまたは画像URLを指定してください。");

    let uploadBody: File | Buffer;
    let contentType: string;
    let extension: string;
    let originalFilename: string;
    if (file) {
      if (!ALLOWED_TYPES.has(file.type) || file.size > MAX_BYTES) throw new Error("JPEG / PNG / WebP / GIF（20MB以下）のみ対応です。");
      uploadBody = file;
      contentType = file.type;
      extension = file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
      originalFilename = file.name;
    } else {
      const imageUrl = assertCandidateImageUrl(imageUrlValue!, null);
      const downloaded = await downloadCandidateImage(imageUrl, 30_000);
      uploadBody = downloaded.bytes;
      contentType = downloaded.contentType;
      extension = downloaded.extension;
      originalFilename = decodeURIComponent(imageUrl.pathname.split("/").pop() || `remote-image.${extension}`).slice(0, 255);
    }
    const sourceType = nullableText(form.get("source_type")); if (!sourceType) throw new Error("Source typeは必須です。");
    const rightsStatus = assertManualImageRightsConfirmed(form.get("rights_confirmed"));
    const sourceUrl = nullableText(form.get("source_url")) || (!file ? imageUrlValue : null); assertHttpUrl(sourceUrl, "Source URL");
    uploadedPath = `${entity}/${id}/${randomUUID()}.${extension}`;
    db = createSupabaseAdminClient();
    uploadOwner = { ownerKey: config.ownerKey, ownerId: id };
    const { count: registeredCount, error: countError } = await db.from("media_assets").select("id", { count: "exact", head: true }).eq(config.ownerKey, id);
    if (countError) throw countError;
    const { error: uploadError } = await db.storage.from("exhibition-images").upload(uploadedPath, uploadBody, { contentType, upsert: false });
    if (uploadError) throw uploadError;
    const primary = shouldSetManualMediaPrimary(registeredCount);
    const { data: transition, error } = await db.rpc("admin_register_media_asset", {
      p_entity: entity,
      p_owner_id: id,
      p_asset: { kind: "image", storage_path: uploadedPath, original_filename: originalFilename, source_type: sourceType, source_url: sourceUrl, credit: nullableText(form.get("credit")), usage_note: nullableText(form.get("usage_note")), rights_status: rightsStatus, valid_until: nullableText(form.get("valid_until")) },
      p_candidate_id: null,
      p_make_primary: primary,
      p_replace_primary: false,
      p_actor_id: await currentAdminActorId(),
      p_policy_version: IMAGE_MANAGEMENT_POLICY_VERSION,
    });
    if (error) throw error;
    const result = transition as { id?: string; inserted?: boolean };
    if (!result?.id) throw new Error("画像を保存できませんでした。");
    if (result.inserted === false) await db.storage.from("exhibition-images").remove([uploadedPath]);
    uploadedPath = null;
    const asset = await signedMediaAsset(db, result.id);
    revalidatePath(`/admin/${entity}`); revalidatePath(`/admin/${entity}/${id}`);
    return NextResponse.json({ message: `${config.label}画像を保存しました。`, asset });
  } catch (error) {
    if (uploadedPath && uploadOwner && db) {
      await compensateUncertainMediaUpload(db, { ...uploadOwner, storagePath: uploadedPath });
    }
    return NextResponse.json({ error: safeImageManagementRouteError(error, "Upload failed safely") }, { status: 400 });
  }
}
