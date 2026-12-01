import { readFileSync, writeFileSync } from "node:fs";

const manifest = JSON.parse(readFileSync("artifacts/order3442/venue-eligibility-manifest.v3.json", "utf8"));
const benchmark = JSON.parse(readFileSync("data/venue-eligibility/venue-quality-benchmark.v3.json", "utf8"));

function normalize(value) {
  return String(value || "").normalize("NFKC").toLowerCase().replace(/[\s・･\-–—_'’\"“”()（）［］\[\]]+/g, "");
}

const byQid = new Map(manifest.records.flatMap((record) => record.qids.map((qid) => [qid, record])));
const byName = new Map();
for (const record of manifest.records) {
  for (const value of [record.name, record.nameEn]) {
    const key = normalize(value);
    if (key) byName.set(key, [...(byName.get(key) || []), record]);
  }
}

function evaluate(item) {
  const qid = item.qid ? byQid.get(item.qid) : null;
  const names = byName.get(normalize(item.name)) || [];
  const record = qid || (names.length === 1 ? names[0] : null);
  return {
    ...item,
    present: Boolean(record),
    matchBasis: qid ? "qid" : names.length === 1 ? "normalized_name" : "none",
    decision: record?.decision || "missing",
    reasonCode: record?.reasonCode || null,
    note: "Coverage evidence only; this match never authorizes identity linking.",
  };
}

const japan = benchmark.japan.map(evaluate);
const output = {
  policyVersion: manifest.policyVersion,
  generatedAt: new Date().toISOString(),
  methodology: "Curated official-facility benchmark across Japanese regions and art categories. Overseas is a seed scope proposal, not broad coverage KPI.",
  japan: {
    total: japan.length,
    present: japan.filter((item) => item.present).length,
    keep: japan.filter((item) => item.decision === "keep").length,
    review: japan.filter((item) => item.decision === "review").length,
    exclude: japan.filter((item) => item.decision === "exclude").length,
    missing: japan.filter((item) => !item.present).length,
    records: japan,
  },
  overseasCuratedProposal: benchmark.overseasCuratedProposal,
};
writeFileSync("data/venue-eligibility/venue-coverage-gaps.v3.json", `${JSON.stringify(output, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
process.stdout.write(`${JSON.stringify({
  japan: { total: output.japan.total, present: output.japan.present, keep: output.japan.keep, review: output.japan.review, exclude: output.japan.exclude, missing: output.japan.missing },
  overseasCuratedProposal: output.overseasCuratedProposal.length,
}, null, 2)}\n`);
