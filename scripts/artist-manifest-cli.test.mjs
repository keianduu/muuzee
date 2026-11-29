import { describe, expect, it } from "vitest";
import { mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { incrementalManifestOptions } from "./lib/artist-manifest-cli.mjs";

describe("Artist incremental manifest CLI", () => {
  it("loads explicit acquired/excluded/coverage inputs without treating historical membership as acquired", async () => {
    const dir = await mkdtemp(join(tmpdir(), "muuzee-artist-cli-"));
    await writeFile(join(dir, "acquired.json"), '["Q1"]');
    await writeFile(join(dir, "excluded.json"), '["Q2"]');
    await writeFile(join(dir, "coverage.json"), '{"categories":{"must_have":10},"regions":{"japan":3}}');
    const result = await incrementalManifestOptions([
      "--incremental", "--output", join(dir, "next.json"), "--version", "2026-11-29.4",
      "--additional", "1000", "--acquired-qids", join(dir, "acquired.json"),
      "--exclude-qids", join(dir, "excluded.json"), "--cumulative-coverage", join(dir, "coverage.json"),
    ]);
    expect(result).toMatchObject({ version: "2026-11-29.4", maxArtists: 1000, acquiredQids: ["Q1"], excludeQids: ["Q2"] });
    expect(result.cumulativeCoverage.categories.must_have).toBe(10);
  });

  it("refuses to overwrite an existing output", async () => {
    const dir = await mkdtemp(join(tmpdir(), "muuzee-artist-cli-"));
    const output = join(dir, "manifest.json");
    await writeFile(output, "{}");
    await expect(incrementalManifestOptions([
      "--incremental", "--output", output, "--version", "next", "--additional", "1",
    ])).rejects.toThrow("Refusing to overwrite");
  });
});
