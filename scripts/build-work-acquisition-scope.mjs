import { createClient } from "@supabase/supabase-js";
import { readFile } from "node:fs/promises";
import {
  WORK_SCOPE_EXPECTED_PRODUCTION_COUNT,
  buildWorkAcquisitionScope,
  persistWorkAcquisitionScope,
  publicWorkScopeSummary,
} from "./lib/work-acquisition-scope.mjs";

const PROD_REF = "lqinmolonctddovltujy";
const STG_REF = "steibqgeoqcsfsafaqcv";
const manifest = JSON.parse(await readFile(new URL("../data/artist-acquisition/mvp-artist-seed-manifest.v4.json", import.meta.url), "utf8"));
const target = process.argv.includes("--prod") ? "prod" : process.argv.includes("--stg") ? "stg" : "local";
const apply = process.argv.includes("--apply");
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const projectRef = target === "prod" ? process.env.MUUZEE_PROD_PROJECT_REF : target === "stg" ? process.env.MUUZEE_STG_PROJECT_REF : undefined;
const expectedRef = target === "prod" ? PROD_REF : target === "stg" ? STG_REF : null;
const api = new URL(supabaseUrl);
if (expectedRef) {
  if (projectRef !== expectedRef || api.protocol !== "https:" || api.hostname !== `${expectedRef}.supabase.co`) {
    throw new Error(`Work scope target is not the approved ${target.toUpperCase()} project.`);
  }
} else if (api.protocol !== "http:" || !/^(127\.0\.0\.1|localhost)$/.test(api.hostname)) {
  throw new Error("LOCAL Work scope generation requires a LOCAL Supabase URL.");
}
if (!serviceRole) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required.");
const db = createClient(supabaseUrl, serviceRole, { auth: { persistSession: false, autoRefreshToken: false } });

const { data: persistedManifest, error: manifestError } = await db.from("artist_seed_manifests")
  .select("id,scope,version,checksum,item_count")
  .eq("scope", manifest.scope).eq("version", manifest.version).eq("checksum", manifest.checksum).single();
if (manifestError || !persistedManifest || persistedManifest.item_count !== manifest.artists.length) {
  throw manifestError || new Error("Exact parent Artist Manifest v4 is not available.");
}

const membership = [];
for (let from = 0; from < persistedManifest.item_count; from += 500) {
  const { data, error } = await db.from("artist_seed_manifest_items")
    .select("rank,external_id,inventory_id").eq("manifest_id", persistedManifest.id)
    .order("rank", { ascending: true }).range(from, Math.min(from + 499, persistedManifest.item_count - 1));
  if (error || !data) throw error || new Error("Artist Manifest membership lookup failed.");
  membership.push(...data);
}
const inventoryById = new Map();
const inventoryIds = membership.flatMap((item) => item.inventory_id ? [item.inventory_id] : []);
for (let offset = 0; offset < inventoryIds.length; offset += 100) {
  const { data, error } = await db.from("artist_discovery_inventory")
    .select("id,state,linked_artist_id").in("id", inventoryIds.slice(offset, offset + 100));
  if (error || !data) throw error || new Error("Artist Inventory lookup failed.");
  for (const item of data) inventoryById.set(item.id, item);
}

const scope = buildWorkAcquisitionScope({
  manifest,
  membership,
  inventoryById,
  expectedCount: target === "prod" ? WORK_SCOPE_EXPECTED_PRODUCTION_COUNT : undefined,
});
const summary = publicWorkScopeSummary(scope);
if (!apply) {
  process.stdout.write(`${JSON.stringify({ target: `${target}-read-only`, persisted: false, ...summary }, null, 2)}\n`);
} else {
  const result = await persistWorkAcquisitionScope(db, scope);
  process.stdout.write(`${JSON.stringify({ target: `${target}-approved-apply`, persisted: true, ...summary, ...result }, null, 2)}\n`);
}
