import { spawn } from "node:child_process";
import process from "node:process";
import {
  allowlistedCanaryResult,
  parseSupabaseSecretKeyPayload,
  safeProviderError,
} from "./lib/safe-provider-error.mjs";

const STG_PROJECT_REF = "steibqgeoqcsfsafaqcv";
const STG_URL = `https://${STG_PROJECT_REF}.supabase.co`;
const STG_VERCEL_PROJECT = "muuzee-stg";
const STG_VERCEL_SCOPE = "keiando-humcatnets-projects";

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("Supabase key response was not valid JSON.");
  }
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: process.cwd(),
      env: options.env || process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({
      code,
      stdout: Buffer.concat(stdout).toString("utf8"),
      stderr: Buffer.concat(stderr).toString("utf8"),
    }));
    child.stdin.end(options.stdin || "");
  });
}

async function main() {
  const mode = process.argv[2];
  const expectedName = process.env.MUUZEE_STG_SECRET_KEY_NAME || "";
  if (!expectedName) throw new Error("MUUZEE_STG_SECRET_KEY_NAME is required.");
  const payload = await readStdin();
  const secret = parseSupabaseSecretKeyPayload(payload, expectedName);

  if (mode === "update-vercel") {
    const result = await run("npx", [
      "vercel", "env", "update", "SUPABASE_SERVICE_ROLE_KEY",
      "--environment", "production",
      "--project", STG_VERCEL_PROJECT,
      "--scope", STG_VERCEL_SCOPE,
      "--type", "secret",
      "--yes",
    ], { stdin: `${secret}\n` });
    if (result.code !== 0) throw Object.assign(new Error("Vercel environment update failed."), { code: "PROVIDER_FAILURE" });
    process.stdout.write(`${JSON.stringify({ project: STG_VERCEL_PROJECT, key: "SUPABASE_SERVICE_ROLE_KEY", target: "production", updated: true })}\n`);
    return;
  }

  if (mode === "run-canary") {
    const env = {
      ...process.env,
      NEXT_PUBLIC_SUPABASE_URL: STG_URL,
      SUPABASE_SERVICE_ROLE_KEY: secret,
      MUUZEE_STG_PROJECT_REF: STG_PROJECT_REF,
    };
    const result = await run("npx", [
      "vite-node", "-c", "vitest.config.ts", "scripts/run-exhibition-resolution-local-e2e.ts", "--stg",
    ], { env });
    if (result.code !== 0) {
      const classification = result.stderr.match(/Exhibition resolution E2E failed \[([A-Z_]+)\]/)?.[1] || "PROCESS_EXIT";
      throw Object.assign(new Error("STG canary failed."), { code: classification });
    }
    let parsed;
    try {
      parsed = JSON.parse(result.stdout.trim());
    } catch {
      throw new Error("STG canary returned invalid JSON.");
    }
    process.stdout.write(`${JSON.stringify(allowlistedCanaryResult(parsed))}\n`);
    return;
  }

  throw new Error("Expected update-vercel or run-canary mode.");
}

try {
  await main();
} catch (error) {
  fail(safeProviderError("Safe STG credential operation", error));
}
