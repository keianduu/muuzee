import { readFileSync, writeFileSync } from "node:fs";
import { load } from "cheerio";

const version = process.argv[2] || "v4";
if (!/^v[4567]$/.test(version)) throw new Error("Evidence collection version must be v4, v5, v6, or v7.");
const INPUT = `artifacts/order3442/venue-precision-holdout.${version}.json`;
const OUTPUT = `artifacts/order3442/venue-precision-holdout-evidence.${version}.json`;

function safeUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

function clean(value, limit) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, limit);
}

async function inspect(record) {
  const url = safeUrl(record.officialUrl);
  if (!url) return { ...record, fetch: { status: "missing", finalUrl: null, httpStatus: null } };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, {
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": "MuuzeeVenueSemanticAudit/1.0 (+https://github.com/keianduu/muuzee)",
        Accept: "text/html,application/xhtml+xml",
      },
    });
    if (!response.ok) return { ...record, fetch: { status: "http_error", finalUrl: response.url, httpStatus: response.status } };
    if (!(response.headers.get("content-type") || "").includes("text/html")) {
      return { ...record, fetch: { status: "non_html", finalUrl: response.url, httpStatus: response.status } };
    }
    const body = (await response.text()).slice(0, 750_000);
    const $ = load(body);
    $("script,style,noscript,svg").remove();
    return {
      ...record,
      fetch: {
        status: "checked",
        finalUrl: response.url,
        httpStatus: response.status,
        title: clean($("title").first().text(), 300),
        description: clean($("meta[name='description']").attr("content"), 600),
        heading: clean($("h1").first().text(), 300),
        contextExcerpt: clean($("main").first().text() || $("body").text(), 900),
      },
    };
  } catch (error) {
    return { ...record, fetch: { status: error?.name === "AbortError" ? "timeout" : "unavailable", finalUrl: url.href, httpStatus: null } };
  } finally {
    clearTimeout(timer);
  }
}

async function run() {
  const input = JSON.parse(readFileSync(INPUT, "utf8"));
  const records = [];
  const queue = [...input.selected];
  const workers = Array.from({ length: 6 }, async () => {
    while (queue.length) records.push(await inspect(queue.shift()));
  });
  await Promise.all(workers);
  records.sort((left, right) => left.sampleId.localeCompare(right.sampleId));
  writeFileSync(OUTPUT, `${JSON.stringify({ methodology: input.methodology, records }, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  const counts = records.reduce((acc, record) => {
    acc[record.fetch.status] = (acc[record.fetch.status] || 0) + 1;
    return acc;
  }, {});
  process.stdout.write(`${JSON.stringify({ sampleSize: records.length, fetchStatus: counts }, null, 2)}\n`);
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : "Venue evidence collection failed.");
  process.exitCode = 1;
});
