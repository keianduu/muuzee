#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import {
  persistArtistManifest,
  validateArtistManifest,
  validateArtistManifestTarget,
} from "./lib/artist-seed-manifest-persistence.mjs";

const stg = process.argv.includes("--stg");
const prod = process.argv.includes("--prod");
if (stg && prod) throw new Error("Choose exactly one remote Artist manifest target.");
const target = prod ? "prod" : stg ? "stg" : "local";
const manifestOption = process.argv.indexOf("--manifest");
const path = resolve(manifestOption >= 0
  ? process.argv[manifestOption + 1]
  : "data/artist-acquisition/mvp-artist-seed-manifest.v4.json");
const resumeOption = process.argv.indexOf("--resume-run");
const resumeRunId = resumeOption >= 0 ? process.argv[resumeOption + 1] : undefined;
if (resumeOption >= 0 && !resumeRunId) throw new Error("--resume-run requires an import_runs UUID.");
const manifest = validateArtistManifest(JSON.parse(await readFile(path, "utf8")));
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const projectRef = target === "prod" ? process.env.MUUZEE_PROD_PROJECT_REF : process.env.MUUZEE_STG_PROJECT_REF;
validateArtistManifestTarget({ target, projectRef, supabaseUrl });
if (!serviceRole) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required.");
const db = createClient(supabaseUrl, serviceRole, { auth: { persistSession: false, autoRefreshToken: false } });
const result = await persistArtistManifest(db, manifest, { resumeRunId });
console.log(JSON.stringify({
  target: target === "prod" ? "approved-production" : target === "stg" ? "approved-stg" : "local",
  manifestScope: manifest.scope,
  manifestVersion: manifest.version,
  manifestChecksum: manifest.checksum,
  manifestCount: manifest.artists.length,
  runId: result.runId,
  inventoryCount: result.itemCount,
  stageBatches: result.stageBatches,
  stagingDurationMs: result.stagingDurationMs,
  finalizationDurationMs: result.finalizationDurationMs,
  durationMs: result.durationMs,
}));
