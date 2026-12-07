import { describe, expect, it } from "vitest";
import { assertLocalTarget, MAX_SAMPLE_SIZE, parseWorkImageEvidenceHtml } from "./analyze-work-image-source-sample.mjs";

describe("bounded LOCAL Works image source sample", () => {
  it("accepts only LOCAL Supabase targets", () => {
    expect(assertLocalTarget("http://127.0.0.1:54321").hostname).toBe("127.0.0.1");
    expect(() => assertLocalTarget("https://production.supabase.co")).toThrow("LOCAL-only");
    expect(MAX_SAMPLE_SIZE).toBe(20);
  });

  it("extracts public image evidence separately from Rights evidence", () => {
    const evidence = parseWorkImageEvidenceHtml(`
      <html><head>
        <meta property="og:image" content="/images/work.jpg">
      </head><body><main><a rel="license" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a><p class="credit">Museum / Artist</p></main></body></html>
    `, "https://collection.example/works/1");
    expect(evidence).toMatchObject({
      imageUrl: "https://collection.example/images/work.jpg",
      licenseIdentifier: "CC BY 4.0",
      licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
      rightsMetadataPresent: true,
    });
  });

  it("does not treat a displayed image as usage permission", () => {
    const evidence = parseWorkImageEvidenceHtml('<meta property="og:image" content="https://images.example/work.jpg">', "https://collection.example/works/1");
    expect(evidence.imageUrl).toBe("https://images.example/work.jpg");
    expect(evidence.rightsMetadataPresent).toBe(false);
  });
});
