import { access, readFile } from "node:fs/promises";
import { constants } from "node:fs";
import { resolve } from "node:path";

async function readJson(path) {
  return JSON.parse(await readFile(resolve(path), "utf8"));
}

function optionValue(argv, name) {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : null;
}

export async function incrementalManifestOptions(argv, defaults = {}) {
  const incremental = argv.includes("--incremental");
  const revision = argv.includes("--revision");
  if (!incremental && !revision) return { incremental: false, revision: false, output: defaults.output, version: defaults.version };
  const output = optionValue(argv, "--output");
  const version = optionValue(argv, "--version");
  const requested = Number(optionValue(argv, incremental ? "--additional" : "--max"));
  if (!output || !version || !Number.isInteger(requested) || requested < 1 || requested > 5_000) {
    throw new Error(`${incremental ? "Incremental" : "Revision"} manifest requires --output, --version, and ${incremental ? "--additional" : "--max"} 1..5000`);
  }
  try {
    await access(resolve(output), constants.F_OK);
    if (revision && argv.includes("--replace-draft")) {
      const existing = await readJson(output);
      if (existing.version !== version) throw new Error("Draft replacement version does not match existing output");
    } else {
      throw new Error(`Refusing to overwrite existing incremental manifest: ${resolve(output)}`);
    }
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const acquiredPath = optionValue(argv, "--acquired-qids");
  const excludedPath = optionValue(argv, "--exclude-qids");
  const coveragePath = optionValue(argv, "--cumulative-coverage");
  const allowedPath = optionValue(argv, "--allowed-qids");
  const acquiredQids = acquiredPath ? await readJson(acquiredPath) : [];
  const excludeQids = excludedPath ? await readJson(excludedPath) : [];
  const cumulativeCoverage = coveragePath ? await readJson(coveragePath) : null;
  const allowedQids = allowedPath ? await readJson(allowedPath) : null;
  if (!Array.isArray(acquiredQids) || !Array.isArray(excludeQids) || (allowedQids !== null && !Array.isArray(allowedQids))) {
    throw new Error("Acquired and excluded QID inputs must be JSON arrays");
  }
  return {
    incremental,
    revision,
    output: resolve(output),
    version,
    maxArtists: requested,
    acquiredQids,
    excludeQids,
    cumulativeCoverage,
    allowedQids,
  };
}
