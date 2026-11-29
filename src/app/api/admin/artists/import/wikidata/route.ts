import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { importWikidataArtists } from "@/lib/wikidata/artist-importer";
import { resolveWikidataArtistNames } from "@/lib/wikidata/artist-discovery";
import { HOSTED_WIKIDATA_FULL_SYNC_ERROR, shouldRejectHostedWikidataFullSync } from "@/lib/wikidata/runtime-policy";
import { ARTIST_INITIAL_ACQUISITION_DISABLED, isArtistInitialAcquisitionEnabled } from "@/lib/admin/artist-initial-acquisition-capability";
import { runArtistInitialAcquisition } from "@/lib/wikidata/artist-initial-acquisition";

export const maxDuration = 300;

export async function GET() {
  try {
    const db = createSupabaseAdminClient();
    const { data, error } = await db.from("import_runs").select("id,status,metrics,started_at,finished_at").eq("operation_type", "wikidata_artist_import").order("started_at", { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    return NextResponse.json(data || null);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Progress lookup failed" }, { status: 400 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    if (body.mode === "manifest_inventory") {
      if (!isArtistInitialAcquisitionEnabled()) {
        return NextResponse.json(ARTIST_INITIAL_ACQUISITION_DISABLED, { status: 403 });
      }
      const db = createSupabaseAdminClient();
      const result = await runArtistInitialAcquisition(db, {
        manifestId: String(body.manifestId || ""),
        manifestVersion: String(body.manifestVersion || ""),
        manifestChecksum: String(body.manifestChecksum || ""),
        manifestRankMin: Number(body.manifestRankMin),
        manifestRankMax: Number(body.manifestRankMax),
        limit: Number(body.count) || 50,
      });
      revalidatePath("/admin/artists");
      revalidatePath("/admin/imports");
      return NextResponse.json(result);
    }
    if (shouldRejectHostedWikidataFullSync(body.mode)) {
      return NextResponse.json(HOSTED_WIKIDATA_FULL_SYNC_ERROR, { status: 409 });
    }
    const requestedNames = Array.isArray(body.names) ? body.names.map(String).slice(0, 100) : [];
    const resolutions = requestedNames.length ? await resolveWikidataArtistNames(requestedNames) : [];
    const directQids = Array.isArray(body.qids) ? body.qids.map(String).filter((value: string) => /^Q\d+$/.test(value)).slice(0, 100) : [];
    const qids = directQids.length ? directQids : resolutions.flatMap((item) => item.qid ? [item.qid] : []);
    if (requestedNames.length && !qids.length) return NextResponse.json({ resolutions, imported: 0 });
    const result = await importWikidataArtists({
      mode: body.mode === "full" ? "full" : "count",
      count: Number(body.count) || 20,
      offset: Number.isFinite(Number(body.offset)) ? Number(body.offset) : undefined,
      qids,
    });
    revalidatePath("/admin/artists");
    return NextResponse.json({ ...result, resolutions });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Wikidata Artist Import failed" }, { status: 400 });
  }
}
