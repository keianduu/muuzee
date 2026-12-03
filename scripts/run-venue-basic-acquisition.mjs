import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import {
  runVenueBasicAcquisition,
  validateVenueBasicTarget,
} from "./lib/venue-basic-acquisition.mjs";

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function integerOption(name, fallback) {
  const value = Number(option(name, String(fallback)));
  if (!Number.isSafeInteger(value)) throw new Error(`${name} must be an integer`);
  return value;
}

const target = process.argv.includes("--prod") ? "prod" : process.argv.includes("--stg") ? "stg" : "local";
const apply = process.argv.includes("--apply");
const expectComplete = process.argv.includes("--expect-complete");
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
if (!supabaseUrl || !serviceRole) throw new Error("Supabase URL and service role are required");
validateVenueBasicTarget({ target, supabaseUrl, apply });
if (target !== "local" && !process.argv.includes(`--${target}`)) throw new Error(`Exact --${target} confirmation is required`);
if (target === "prod" && apply && !process.argv.includes("--approved-order-34425")) {
  throw new Error("Production apply requires --approved-order-34425");
}
const start = integerOption("--start", 0);
const limit = integerOption("--limit", 5);
const manifest = JSON.parse(readFileSync("data/venue-coverage/venue-acquisition-manifest.v2.json", "utf8"));
const db = createClient(supabaseUrl, serviceRole, { auth: { persistSession: false, autoRefreshToken: false } });
const result = await runVenueBasicAcquisition(db, manifest, { target, apply, expectComplete, start, limit });
process.stdout.write(`${JSON.stringify(result)}\n`);
