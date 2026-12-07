import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { validUuid } from "@/lib/admin/http";
import { setVenuePrimaryFromCandidate } from "@/lib/admin/venue-primary-image";
import { signedMediaAsset } from "@/lib/admin/media-asset-response";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { currentAdminActorId } from "@/lib/admin/admin-actor";

export async function POST(request: Request, { params }: { params: Promise<{ id: string; candidateId: string }> }) {
  try {
    const { id, candidateId } = await params;
    if (!validUuid(id) || !validUuid(candidateId)) throw new Error("Invalid ID");

    const body = await request.json().catch(() => ({})) as { approveRights?: boolean };
    const result = await setVenuePrimaryFromCandidate(id, candidateId, { replaceExisting: true, approveRights: body.approveRights === true, actorId: await currentAdminActorId() });
    const assetId = "assetId" in result ? result.assetId : null;
    const asset = assetId ? await signedMediaAsset(createSupabaseAdminClient(), assetId) : null;

    revalidatePath("/admin/venues");
    revalidatePath(`/admin/venues/${id}`);
    return NextResponse.json({ ...result, asset, message: "候補画像をPrimary画像に設定しました。" });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "候補画像の設定に失敗しました。" }, { status: 400 });
  }
}
