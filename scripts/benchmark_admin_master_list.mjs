import { performance } from "node:perf_hooks";

const entity = process.argv[2];
const samples = Math.max(1, Number(process.argv[3]) || 20);
if (!new Set(["venues", "artists", "works"]).has(entity)) {
  throw new Error("Usage: node scripts/benchmark_admin_master_list.mjs <venues|artists|works> [samples]");
}

const baseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!baseUrl || !serviceKey) throw new Error("Local Supabase environment is required");
const host = new URL(baseUrl).hostname;
if (host !== "127.0.0.1" && host !== "localhost") {
  throw new Error("Benchmark is LOCAL-only");
}

const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
const listSelects = {
  venues: "*,media_assets(id,is_primary,rights_status,storage_path),source_records!source_records_venue_id_fkey(id,data_sources(key),source_image_candidates(id,is_active,review_status,rights_status)),venue_external_match_candidates(id,status),exhibition_occurrences(id),collection_holdings(id)",
  artists: "*,media_assets(id,is_primary,rights_status,storage_path),source_records!source_records_artist_id_fkey(id,source_image_candidates(id,is_active,review_status,rights_status)),artist_external_match_candidates(id,status),exhibition_artists(id),work_artists(id)",
  works: "*,media_assets(id,is_primary,rights_status,storage_path),work_artists(id,artist_id,artists(id,name)),collection_holdings(id,venue_id,venues(id,name)),work_presentations(id,venue_id,presentation_type,status,venues(id,name))",
};
const oldSelects = {
  venues: "id,name,venue_type,is_active,publication_status,auto_priority_tier,manual_priority_tier,effective_priority_tier,address,latitude,longitude,description,opening_hours_text,closed_days_text,access_text,media_assets(id,is_primary,rights_status)",
  artists: "id,name,name_en,nationality_country_code,publication_status,auto_priority_tier,manual_priority_tier,effective_priority_tier,media_assets(id,is_primary,rights_status)",
  works: listSelects.works,
};

async function request(url, init) {
  const started = performance.now();
  const response = await fetch(url, init);
  const body = await response.text();
  if (!response.ok) throw new Error(`Benchmark request failed (${response.status})`);
  return { body, bytes: Buffer.byteLength(body), durationMs: performance.now() - started };
}

async function before() {
  const started = performance.now();
  let rows = 0;
  let bytes = 0;
  let requests = 0;
  for (let offset = 0; ; offset += 1000) {
    const query = new URLSearchParams({ select: oldSelects[entity], offset: String(offset), limit: "1000" });
    if (entity === "venues") query.set("merged_into_venue_id", "is.null");
    const result = await request(`${baseUrl}/rest/v1/${entity}?${query}`, { headers });
    const data = JSON.parse(result.body);
    rows += data.length;
    bytes += result.bytes;
    requests += 1;
    if (data.length < 1000) break;
  }
  return { durationMs: performance.now() - started, rows, bytes, requests };
}

async function phaseB() {
  const started = performance.now();
  const page = await request(`${baseUrl}/rest/v1/rpc/admin_list_master_ids`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ p_entity: entity, p_options: { status: "unpublished" }, p_page: 1, p_page_size: 50 }),
  });
  const pageData = JSON.parse(page.body);
  const ids = Array.isArray(pageData.ids) ? pageData.ids : [];
  let rowBytes = 0;
  let rowDurationMs = 0;
  if (ids.length) {
    const query = new URLSearchParams({ select: listSelects[entity], id: `in.(${ids.join(",")})` });
    const rows = await request(`${baseUrl}/rest/v1/${entity}?${query}`, { headers });
    rowBytes = rows.bytes;
    rowDurationMs = rows.durationMs;
  }
  return {
    durationMs: performance.now() - started,
    rows: Number(pageData.total) || 0,
    bytes: page.bytes + rowBytes,
    requests: ids.length ? 2 : 1,
    rpcMs: page.durationMs,
    pageRowsMs: rowDurationMs,
  };
}

async function phaseC() {
  const started = performance.now();
  const page = await request(`${baseUrl}/rest/v1/rpc/admin_list_master_ids`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ p_entity: entity, p_options: { status: "unpublished" }, p_page: 1, p_page_size: 50 }),
  });
  const pageData = JSON.parse(page.body);
  return {
    durationMs: performance.now() - started,
    rows: Number(pageData.total) || 0,
    pageRows: Array.isArray(pageData.rows) ? pageData.rows.length : 0,
    bytes: page.bytes,
    requests: 1,
    rpcMs: page.durationMs,
    pageRowsMs: 0,
  };
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)];
}

async function run(label, operation) {
  const cold = await operation();
  const warm = [];
  for (let index = 0; index < samples; index += 1) warm.push(await operation());
  const durations = warm.map((sample) => sample.durationMs);
  const rpcDurations = warm.map((sample) => sample.rpcMs).filter((value) => Number.isFinite(value));
  const pageDurations = warm.map((sample) => sample.pageRowsMs).filter((value) => Number.isFinite(value) && value > 0);
  return {
    label,
    coldMs: Math.round(cold.durationMs),
    samples,
    p50Ms: Math.round(percentile(durations, 0.5)),
    p95Ms: Math.round(percentile(durations, 0.95)),
    worstMs: Math.round(Math.max(...durations)),
    rows: warm[0].rows,
    requests: warm[0].requests,
    bytes: warm[0].bytes,
    rpcP95Ms: rpcDurations.length ? Math.round(percentile(rpcDurations, 0.95)) : null,
    pageFetchP95Ms: pageDurations.length ? Math.round(percentile(pageDurations, 0.95)) : null,
  };
}

console.log(JSON.stringify({
  entity,
  applicationScan: await run("application-wide scan", before),
  phaseB: await run("two-request database page", phaseB),
  phaseC: await run("one-request minimal database page", phaseC),
}));
