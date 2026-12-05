import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  runTargetedMasterResolution,
  type ResolutionDependencies,
} from "../src/lib/master-resolution/worker";
import type { WikidataVenueCandidate } from "../src/lib/wikidata/types";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const stg = process.argv.includes("--stg");
const unknownArguments = process.argv.slice(2).filter((argument) => argument !== "--stg");
if (unknownArguments.length) throw new Error(`Unexpected argument: ${unknownArguments[0]}`);
if (stg) {
  if (process.env.MUUZEE_STG_PROJECT_REF !== "steibqgeoqcsfsafaqcv") {
    throw new Error("Exact Muuzee STG project confirmation is required");
  }
  if (url !== "https://steibqgeoqcsfsafaqcv.supabase.co") {
    throw new Error("Approved Muuzee STG Supabase target is required");
  }
} else if (!/^http:\/\/(127\.0\.0\.1|localhost):54321\/?$/.test(url)) {
  throw new Error("LOCAL Supabase target is required unless --stg is explicit");
}
if (!serviceRole) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required");

const db = createClient(url, serviceRole, { auth: { persistSession: false, autoRefreshToken: false } });
const prefix = `order34426-${Date.now()}`;
const created = {
  exhibitions: [] as string[],
  venues: [] as string[],
  artists: [] as string[],
  sources: [] as string[],
  runs: [] as string[],
};
const CONTROLLED_VENUE_QIDS = ["Q990344261", "Q990344262", "Q990344263", "Q990344264"];
const CONTROLLED_ARTIST_QIDS = ["Q990344271", "Q990344272"];

function invariant(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

async function one<T extends Record<string, unknown>>(table: string, values: Record<string, unknown>, columns = "*") {
  const { data, error } = await db.from(table).insert(values).select(columns).single();
  if (error || !data) throw error || new Error(`${table} fixture insert failed`);
  return data as unknown as T;
}

async function sourceIds(client: SupabaseClient) {
  const { data, error } = await client.from("data_sources").select("id,key").in("key", ["art_commons_jpsearch", "wikidata"]);
  if (error) throw error;
  return Object.fromEntries((data || []).map((row) => [row.key, row.id])) as Record<string, string>;
}

async function createExhibitionCase(label: string, venueName: string, artistName: string, structured = true, withCurrentEvidence = true) {
  const exhibition = await one<{ id: string }>("exhibitions", { slug: `${prefix}-${label}`, title: `${prefix} ${label}` }, "id");
  created.exhibitions.push(exhibition.id);
  const ids = await sourceIds(db);
  const source = await one<{ id: string }>("source_records", {
    data_source_id: ids.art_commons_jpsearch,
    external_id: `${prefix}-${label}`,
    exhibition_id: exhibition.id,
    source_url: `https://source.example/${prefix}/${label}`,
    raw_payload: {
      id: `${prefix}-${label}`,
      common: {
        title: `${prefix} ${label}`,
        location: [venueName],
        temporal: withCurrentEvidence ? ["2099-01-01", "2099-12-31"] : [],
        linkUrl: `https://source.example/${prefix}/${label}`,
      },
      "exhib-ホームページ-u": `https://museum.example/${prefix}/${label}`,
    },
  }, "id");
  created.sources.push(source.id);
  const venueMention = await one<{ id: string }>("exhibition_venue_mentions", {
    exhibition_id: exhibition.id,
    source_record_id: source.id,
    source_venue_name: venueName,
    normalized_name: `${prefix}-${label}-venue`,
    match_status: "unresolved",
    resolution_status: "pending",
  }, "id");
  const artistMention = await one<{ id: string }>("exhibition_artist_mentions", {
    exhibition_id: exhibition.id,
    source_record_id: source.id,
    source_artist_name: artistName,
    normalized_name: `${prefix}-${label}-artist`,
    extraction_method: structured ? "structured_source" : "description_text",
    match_status: "unmatched",
    resolution_status: "pending",
  }, "id");
  return { exhibitionId: exhibition.id, venueMentionId: venueMention.id, artistMentionId: artistMention.id };
}

const venueQids = new Map<string, string>();
const artistQids = new Map<string, string>();
let failVenueSearchOnce = false;

function venueCandidate(name: string, qid: string): WikidataVenueCandidate {
  return {
    id: qid,
    labelJa: name,
    labelEn: null,
    aliases: [],
    description: "日本の美術館",
    officialUrl: `https://museum.example/${qid.toLowerCase()}`,
    latitude: 35,
    longitude: 139,
    imageFileTitle: null,
    commonsCategory: null,
    wikipediaArticleTitle: null,
    countryId: "Q17",
    raw: {},
  };
}

const dependencies: ResolutionDependencies = {
  async searchVenues(name) {
    if (name.includes("Retry") && !failVenueSearchOnce) {
      failVenueSearchOnce = true;
      throw new Error("controlled provider timeout");
    }
    const qid = venueQids.get(name);
    return qid ? [venueCandidate(name, qid)] : [];
  },
  async resolveArtistNames(names) {
    return names.map((name) => {
      const qid = artistQids.get(name);
      return qid
        ? { name, status: "matched" as const, qid, candidateQids: [qid] }
        : { name, status: "not_found" as const, qid: null, candidateQids: [] };
    });
  },
  async importVenues(input, client = db) {
    const ids = await sourceIds(client);
    for (const qid of input.qids || []) {
      const name = [...venueQids.entries()].find((entry) => entry[1] === qid)?.[0];
      invariant(name, `Unknown controlled Venue ${qid}`);
      const venue = await one<{ id: string }>("venues", {
        slug: `${prefix}-${qid.toLowerCase()}`,
        name,
        normalized_name: name.normalize("NFKC").toLowerCase(),
        venue_type: "museum",
        country_code: "JP",
        publication_status: "draft",
      }, "id");
      created.venues.push(venue.id);
      const source = await one<{ id: string }>("source_records", {
        data_source_id: ids.wikidata,
        external_id: qid,
        venue_id: venue.id,
        source_url: `https://www.wikidata.org/wiki/${qid}`,
        raw_payload: { qid, fixture: prefix },
        checksum: prefix,
      }, "id");
      created.sources.push(source.id);
      await one("venue_field_sources", {
        venue_id: venue.id,
        field_name: "name",
        source: "wikidata",
        source_url: `https://www.wikidata.org/wiki/${qid}`,
        source_record_id: source.id,
        value_snapshot: name,
        is_current: true,
      }, "id");
    }
    return { errors: [] } as unknown as Awaited<ReturnType<ResolutionDependencies["importVenues"]>>;
  },
  async importArtists(input, client = db) {
    const ids = await sourceIds(client);
    for (const qid of input.qids || []) {
      const name = [...artistQids.entries()].find((entry) => entry[1] === qid)?.[0];
      invariant(name, `Unknown controlled Artist ${qid}`);
      const artist = await one<{ id: string }>("artists", {
        slug: `${prefix}-${qid.toLowerCase()}`,
        name,
        publication_status: "draft",
      }, "id");
      created.artists.push(artist.id);
      const source = await one<{ id: string }>("source_records", {
        data_source_id: ids.wikidata,
        external_id: qid,
        artist_id: artist.id,
        source_url: `https://www.wikidata.org/wiki/${qid}`,
        raw_payload: { qid, fixture: prefix },
        checksum: prefix,
      }, "id");
      created.sources.push(source.id);
      await one("artist_field_sources", {
        artist_id: artist.id,
        field_name: "name",
        source: "wikidata",
        source_url: `https://www.wikidata.org/wiki/${qid}`,
        source_record_id: source.id,
        value_snapshot: name,
        is_current: true,
      }, "id");
    }
    return { errors: [] } as unknown as Awaited<ReturnType<ResolutionDependencies["importArtists"]>>;
  },
};

async function cleanup() {
  if (created.exhibitions.length) await db.from("exhibitions").delete().in("id", created.exhibitions);
  if (created.sources.length) await db.from("source_records").delete().in("id", created.sources);
  if (created.artists.length) await db.from("artists").delete().in("id", created.artists);
  if (created.venues.length) await db.from("venues").delete().in("id", created.venues);
  if (created.runs.length) await db.from("import_runs").delete().in("id", created.runs);
}

async function cleanupStaleSyntheticFixture() {
  const controlledQids = [...CONTROLLED_VENUE_QIDS, ...CONTROLLED_ARTIST_QIDS];
  const { data: rows, error } = await db
    .from("source_records")
    .select("id,venue_id,artist_id,raw_payload")
    .in("external_id", controlledQids);
  if (error) throw error;
  const stale = (rows || []).filter((row) => {
    const fixture = row.raw_payload && typeof row.raw_payload === "object"
      ? (row.raw_payload as { fixture?: unknown }).fixture
      : null;
    return typeof fixture === "string" && fixture.startsWith("order34426-");
  });
  const sourceIds = stale.map((row) => row.id);
  const venueIds = stale.flatMap((row) => row.venue_id ? [row.venue_id] : []);
  const artistIds = stale.flatMap((row) => row.artist_id ? [row.artist_id] : []);

  await db.from("exhibitions").delete().like("slug", "order34426-%");
  if (sourceIds.length) await db.from("source_records").delete().in("id", sourceIds);
  if (artistIds.length) await db.from("artists").delete().in("id", artistIds);
  if (venueIds.length) await db.from("venues").delete().in("id", venueIds);
}

async function main() {
  await cleanupStaleSyntheticFixture();
  const beforeMedia = await db.from("media_assets").select("id", { count: "exact", head: true });
  const existingVenue = await one<{ id: string }>("venues", {
    slug: `${prefix}-existing-venue`, name: `${prefix} Existing Venue`, normalized_name: `${prefix} existing venue`, venue_type: "museum", publication_status: "draft",
  }, "id");
  const existingArtist = await one<{ id: string }>("artists", { slug: `${prefix}-existing-artist`, name: `${prefix} Existing Artist`, publication_status: "draft" }, "id");
  created.venues.push(existingVenue.id);
  created.artists.push(existingArtist.id);
  await one("venue_field_sources", { venue_id: existingVenue.id, field_name: "name", source: "manual", value_snapshot: `${prefix} Existing Venue`, review_status: "approved", is_current: true }, "id");
  await one("artist_field_sources", { artist_id: existingArtist.id, field_name: "name", source: "manual", value_snapshot: `${prefix} Existing Artist`, review_status: "approved", is_current: true }, "id");

  const names = {
    newVenueA: `${prefix} New Venue A`,
    newVenueB: `${prefix} New Venue B`,
    newArtistA: `${prefix} New Artist A`,
    newArtistB: `${prefix} New Artist B`,
  };
  venueQids.set(names.newVenueA, "Q990344261");
  venueQids.set(names.newVenueB, "Q990344262");
  artistQids.set(names.newArtistA, "Q990344271");
  artistQids.set(names.newArtistB, "Q990344272");

  const cases = [
    await createExhibitionCase("existing-existing", `${prefix} Existing Venue`, `${prefix} Existing Artist`),
    await createExhibitionCase("new-existing", names.newVenueA, `${prefix} Existing Artist`),
    await createExhibitionCase("existing-new", `${prefix} Existing Venue`, names.newArtistA),
    await createExhibitionCase("new-new", names.newVenueB, names.newArtistB),
  ];
  const scope = cases.flatMap((item) => [item.venueMentionId, item.artistMentionId]);
  const applied = await runTargetedMasterResolution({ dryRun: false, batchSize: 20, mentionIds: scope }, db, dependencies);
  if (applied.runId) created.runs.push(applied.runId);
  invariant(!applied.fatalError, `Fixture runner failed: ${applied.fatalError}`);
  invariant(applied.scanned === 8, `Expected 8 resolved mentions, got ${applied.scanned}`);
  invariant(applied.venue.resolved_existing === 2 && applied.venue.resolved_new_master === 2, `Venue existing/new matrix failed: ${JSON.stringify(applied.venue)} ${JSON.stringify(applied.items.filter((item) => item.entityType === "venue").map((item) => ({ outcome: item.outcome, reason: item.reason })))}`);
  invariant(applied.artist.resolved_existing === 2 && applied.artist.resolved_new_master === 2, `Artist existing/new matrix failed: ${JSON.stringify(applied.artist)} ${JSON.stringify(applied.items.filter((item) => item.entityType === "artist").map((item) => ({ outcome: item.outcome, reason: item.reason })))}`);

  const relationCounts = await Promise.all([
    db.from("exhibition_occurrences").select("id", { count: "exact", head: true }).in("exhibition_id", cases.map((item) => item.exhibitionId)),
    db.from("exhibition_artists").select("id", { count: "exact", head: true }).in("exhibition_id", cases.map((item) => item.exhibitionId)),
  ]);
  invariant(relationCounts[0].count === 4 && relationCounts[1].count === 4, "Canonical relation settlement matrix failed");

  const rerun = await runTargetedMasterResolution({ dryRun: false, batchSize: 20, mentionIds: scope }, db, dependencies);
  if (rerun.runId) created.runs.push(rerun.runId);
  invariant(rerun.scanned === 0 && !rerun.continuation.hasMore, "Same-checksum/resolved rerun was not idempotent");

  const insufficient = await createExhibitionCase("insufficient-evidence", `${prefix} Insufficient Venue`, `${prefix} Missing Artist`, true, false);
  venueQids.set(`${prefix} Insufficient Venue`, "Q990344263");
  const insufficientResult = await runTargetedMasterResolution({ dryRun: false, batchSize: 2, entityType: "venue", mentionIds: [insufficient.venueMentionId] }, db, dependencies);
  if (insufficientResult.runId) created.runs.push(insufficientResult.runId);
  invariant(insufficientResult.venue.eligibility_review === 1, "Insufficient Venue evidence was not isolated for review");

  const collisionArtistA = await one<{ id: string }>("artists", { slug: `${prefix}-collision-a`, name: `${prefix} Same Name`, publication_status: "draft" }, "id");
  const collisionArtistB = await one<{ id: string }>("artists", { slug: `${prefix}-collision-b`, name: `${prefix} Same Name`, publication_status: "draft" }, "id");
  created.artists.push(collisionArtistA.id, collisionArtistB.id);
  const ambiguous = await createExhibitionCase("same-name", `${prefix} Missing Venue`, `${prefix} Same Name`);
  const ambiguousResult = await runTargetedMasterResolution({ dryRun: false, batchSize: 2, entityType: "artist", mentionIds: [ambiguous.artistMentionId] }, db, dependencies);
  if (ambiguousResult.runId) created.runs.push(ambiguousResult.runId);
  invariant(ambiguousResult.artist.ambiguous === 1, "Same-name Artist collision was not isolated");

  const retryName = `${prefix} Retry Venue`;
  venueQids.set(retryName, "Q990344264");
  const retryCase = await createExhibitionCase("retry", retryName, `${prefix} Missing Artist`);
  const failed = await runTargetedMasterResolution({ dryRun: false, batchSize: 1, entityType: "venue", mentionIds: [retryCase.venueMentionId] }, db, dependencies);
  if (failed.runId) created.runs.push(failed.runId);
  invariant(failed.venue.failed === 1 && failed.continuation.hasMore, "Controlled partial failure was not resumable");
  const resumed = await runTargetedMasterResolution({ dryRun: false, batchSize: 1, entityType: "venue", mentionIds: [retryCase.venueMentionId] }, db, dependencies);
  if (resumed.runId) created.runs.push(resumed.runId);
  invariant(resumed.venue.resolved_new_master === 1 && !resumed.continuation.hasMore, "Controlled partial failure did not resume safely");

  const empty = await runTargetedMasterResolution({ dryRun: false, mentionIds: ["not-a-uuid"] }, db, dependencies);
  invariant(empty.runId === null && empty.scanned === 0, "Invalid explicit scope expanded unexpectedly");

  const bulkIds: string[] = [];
  for (let index = 0; index < 51; index += 1) {
    const fixture = await createExhibitionCase(`bulk-${index}`, `${prefix} No Candidate ${index}`, `${prefix} Ignored ${index}`);
    bulkIds.push(fixture.venueMentionId);
  }
  const firstPage = await runTargetedMasterResolution({ dryRun: false, batchSize: 50, entityType: "venue", mentionIds: bulkIds }, db, dependencies);
  if (firstPage.runId) created.runs.push(firstPage.runId);
  invariant(firstPage.scanned === 50 && firstPage.continuation.remaining === 1, "50+ continuation boundary failed");
  const secondPage = await runTargetedMasterResolution({ dryRun: false, batchSize: 50, entityType: "venue", mentionIds: bulkIds }, db, dependencies);
  if (secondPage.runId) created.runs.push(secondPage.runId);
  invariant(secondPage.scanned === 1 && secondPage.continuation.remaining === 0, "50+ resume lost or duplicated a mention");

  const afterMedia = await db.from("media_assets").select("id", { count: "exact", head: true });
  invariant(beforeMedia.count === afterMedia.count, "Image/Media mutation occurred during resolution E2E");
  const manualVenue = await db.from("venue_field_sources").select("source").eq("venue_id", existingVenue.id).eq("field_name", "name").eq("is_current", true).single();
  const manualArtist = await db.from("artist_field_sources").select("source").eq("artist_id", existingArtist.id).eq("field_name", "name").eq("is_current", true).single();
  invariant(manualVenue.data?.source === "manual" && manualArtist.data?.source === "manual", "Manual provenance was overwritten");

  process.stdout.write(`${JSON.stringify({
    fixture: "Order 344.26 Exhibition resolution E2E",
    target: stg ? "STG" : "LOCAL",
    resolvedMatrix: { venueExisting: 2, venueNew: 2, artistExisting: 2, artistNew: 2 },
    ambiguity: "isolated",
    insufficientEvidence: "isolated",
    partialFailureResume: "pass",
    continuation51: "50+1 pass",
    manualProvenance: "preserved",
    mediaMutation: 0,
  })}\n`);
}

function safeError(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  const knownAssertions: Array<[string, string]> = [
    ["fixture insert failed", "FIXTURE_INSERT"],
    ["Fixture runner failed", "RESOLUTION_RUNNER"],
    ["resolved mentions", "RESOLUTION_COUNT"],
    ["matrix failed", "RESOLUTION_MATRIX"],
    ["settlement matrix failed", "RELATION_SETTLEMENT"],
    ["idempotent", "IDEMPOTENCY"],
    ["evidence was not isolated", "ELIGIBILITY_ISOLATION"],
    ["collision was not isolated", "IDENTITY_ISOLATION"],
    ["partial failure", "RETRY_RESUME"],
    ["expanded unexpectedly", "SCOPE_GUARD"],
    ["continuation boundary", "CONTINUATION_BOUNDARY"],
    ["resume lost or duplicated", "CONTINUATION_RESUME"],
    ["Media mutation", "MEDIA_GUARD"],
    ["provenance was overwritten", "PROVENANCE_GUARD"],
  ];
  const assertion = knownAssertions.find(([fragment]) => message.includes(fragment));
  if (assertion) return `Exhibition resolution E2E failed [${assertion[1]}]; provider details suppressed`;
  const code = error && typeof error === "object" && typeof (error as { code?: unknown }).code === "string"
    ? (error as { code: string }).code
    : null;
  const safeCodes = new Set(["ECONNABORTED", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT"]);
  return code && safeCodes.has(code)
    ? `Exhibition resolution E2E failed (${code}); provider details suppressed`
    : "Exhibition resolution E2E failed; provider details suppressed";
}

let failure: unknown = null;
try {
  await main();
} catch (error) {
  failure = error;
} finally {
  try {
    await cleanup();
  } catch (error) {
    failure ||= error;
  }
}
if (failure) throw new Error(safeError(failure));
