import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { validUuid } from "@/lib/admin/http";

const DECISIONS = new Set(["keep", "review", "exclude"]);

function localRequest(request: Request) {
  const host = new URL(request.url).hostname;
  return host === "localhost" || host === "127.0.0.1";
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!localRequest(request)) return NextResponse.json({ error: "Eligibility overrideはLOCAL運用に限定されています。" }, { status: 403 });
    const { id } = await params;
    if (!validUuid(id)) throw new Error("Invalid Venue ID");
    const body = await request.json() as { decision?: string; reason?: string };
    if (!body.decision || !DECISIONS.has(body.decision)) throw new Error("Invalid eligibility decision");
    const db = createSupabaseAdminClient();
    const eventKey = `human:${id}:${crypto.randomUUID()}`;
    const { error } = await db.rpc("record_venue_eligibility_decision", {
      p_venue_id: id,
      p_source_key: "manual",
      p_external_id: id,
      p_decision: body.decision,
      p_reason_code: "human_reevaluation",
      p_evidence: { operatorNote: String(body.reason || "").slice(0, 1000) },
      p_policy_version: "2026-12-01.2",
      p_manifest_checksum: "8703a05c6fe768ff343191fa78bf401f2386838a256b969ec0650414fda64416",
      p_decision_origin: "human_override",
      p_event_key: eventKey,
    });
    if (error) throw error;
    revalidatePath("/admin/venues");
    return NextResponse.json({ message: "LOCAL eligibility判定を履歴へ追加しました。" });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Eligibility update failed" }, { status: 400 });
  }
}
