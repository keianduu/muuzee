import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { currentAdminActorId } from "@/lib/admin/admin-actor";
import { IMAGE_MANAGEMENT_POLICY_VERSION, reviewCandidateRights } from "@/lib/admin/image-management-transition";
import { isImageOwnerEntity } from "@/lib/admin/master-primary-image";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function POST(request: Request, { params }: { params: Promise<{ entity: string }> }) {
  try {
    const { entity } = await params;
    if (!isImageOwnerEntity(entity)) throw new Error("Invalid image owner entity");
    const body = await request.json() as { candidateIds?: string[]; policyVersion?: string; evidenceUrl?: string; reason?: string; confirmScope?: boolean };
    const candidateIds = [...new Set(body.candidateIds || [])];
    if (!body.confirmScope) throw new Error("対象集合の明示的な確認が必要です。");
    if (!candidateIds.length || candidateIds.length > 100 || candidateIds.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) throw new Error("Candidate scope must contain 1 to 100 explicit IDs");
    const result = await reviewCandidateRights(createSupabaseAdminClient(), entity, candidateIds, "approved", await currentAdminActorId(), { evidenceUrl: body.evidenceUrl || null, reason: body.reason || "explicit_scoped_bulk_review", scopeSize: candidateIds.length }, body.policyVersion || IMAGE_MANAGEMENT_POLICY_VERSION);
    revalidatePath(`/admin/${entity}`);
    return NextResponse.json({ message: `${result.reviewed}件のRightsを確認済みにしました。`, ...result });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Bulk Rights review failed" }, { status: 400 });
  }
}
