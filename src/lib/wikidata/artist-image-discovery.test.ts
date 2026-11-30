import { describe, expect, it, vi } from "vitest";
import type { WikidataArtist } from "./artist-types";
import { classifyArtistImageTitle, discoverPriorityArtistImageCandidate, scoreArtistImageTitle, selectArtistImageFiles } from "./artist-image-discovery";

const artist = (overrides: Partial<WikidataArtist> = {}): WikidataArtist => ({
  qid: "Q296", name: "Claude Monet", nameEn: "Claude Monet", nameNative: null,
  aliases: [], birthDate: null, birthYear: 1840, deathDate: null, deathYear: 1926,
  nationalityCountryCode: "FR", nationalityQids: [], birthCountryCode: "FR",
  birthPlace: null, occupation: [], fieldOfWork: [], movement: [],
  imageFileTitle: "Claude Monet portrait.jpg", commonsCategory: "Claude Monet",
  wikipediaArticleTitle: "Claude Monet", wikipediaLanguage: "en", officialUrl: null,
  raw: {}, ...overrides,
});

const metadata = (fileTitle: string) => ({
  fileTitle, imageUrl: `https://upload.wikimedia.org/${fileTitle}`,
  thumbnailUrl: `https://upload.wikimedia.org/thumb/${fileTitle}`,
  sourceUrl: `https://commons.wikimedia.org/wiki/File:${fileTitle}`,
  author: "Photographer", credit: "Archive", licenseShortName: "CC BY-SA 4.0",
  licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/", usageTerms: "CC BY-SA 4.0",
  raw: {},
});

describe("artist image discovery", () => {
  it("prefers P18 and can fall back to Commons and Wikipedia", () => {
    const rows = selectArtistImageFiles({ p18: "Claude Monet portrait.jpg", commonsFiles: ["Claude Monet photograph 1899.jpg"], wikipediaFiles: ["Portrait of Claude Monet.jpg"], names: ["Claude Monet"] });
    expect(rows).toHaveLength(3); expect(rows[0].discoverySource).toBe("wikidata_p18");
  });
  it("prefers the Wikipedia lead image over the Commons category fallback", () => {
    const rows = selectArtistImageFiles({ p18: null, commonsFiles: ["Claude Monet photograph 1899.jpg"], wikipediaFiles: ["Portrait of Claude Monet.jpg"], names: ["Claude Monet"] });
    expect(rows[0].discoverySource).toBe("wikipedia_article");
  });
  it("classifies human-review candidates conservatively", () => {
    expect(classifyArtistImageTitle("Artist photograph 2020.jpg")).toBe("portrait_photo");
    expect(classifyArtistImageTitle("Artist at work in studio.jpg")).toBe("artist_at_work");
    expect(classifyArtistImageTitle("Self portrait of Artist.jpg")).toBe("self_portrait");
    expect(classifyArtistImageTitle("Portrait drawing of Artist.jpg")).toBe("portrait_artwork");
  });
  it("excludes artworks, posters, books, signatures, logos, maps and diagrams", () => {
    for (const title of ["Artist painting Water lilies.jpg", "Artist exhibition poster.jpg", "Artist signature.svg", "Artist map.png"]) expect(scoreArtistImageTitle(title, ["Artist"], "commons_category")).toBeNull();
  });
  it("deduplicates the same file across discovery routes", () => {
    expect(selectArtistImageFiles({ p18: "Artist portrait.jpg", commonsFiles: ["File:Artist portrait.jpg"], wikipediaFiles: [], names: ["Artist"] })).toHaveLength(1);
  });

  it("short-circuits Wikipedia and Commons after a valid P18 candidate", async () => {
    const getMetadata = vi.fn(async (title: string) => metadata(title));
    const getWikipediaLead = vi.fn();
    const listCommonsFiles = vi.fn();
    const result = await discoverPriorityArtistImageCandidate(artist(), { getMetadata, getWikipediaLead, listCommonsFiles });
    expect(result.candidates[0].discoverySource).toBe("wikidata_p18");
    expect(getMetadata).toHaveBeenCalledTimes(1);
    expect(getWikipediaLead).not.toHaveBeenCalled();
    expect(listCommonsFiles).not.toHaveBeenCalled();
  });

  it("falls through P18 metadata miss to the Wikipedia lead", async () => {
    const getMetadata = vi.fn(async (title: string) => title.includes("Missing") ? null : metadata(title));
    const getWikipediaLead = vi.fn(async () => "File:Claude Monet photograph.jpg");
    const listCommonsFiles = vi.fn();
    const result = await discoverPriorityArtistImageCandidate(artist({ imageFileTitle: "Missing Claude Monet portrait.jpg" }), { getMetadata, getWikipediaLead, listCommonsFiles });
    expect(result.candidates[0].discoverySource).toBe("wikipedia_article");
    expect(getWikipediaLead).toHaveBeenCalledTimes(1);
    expect(listCommonsFiles).not.toHaveBeenCalled();
  });

  it("uses Commons only after P18 and Wikipedia miss", async () => {
    const getMetadata = vi.fn(async (title: string) => metadata(title));
    const getWikipediaLead = vi.fn(async () => null);
    const listCommonsFiles = vi.fn(async () => ["File:Claude Monet photograph 1899.jpg"]);
    const result = await discoverPriorityArtistImageCandidate(artist({ imageFileTitle: null }), { getMetadata, getWikipediaLead, listCommonsFiles });
    expect(result.candidates[0].discoverySource).toBe("commons_category");
    expect(listCommonsFiles).toHaveBeenCalledTimes(1);
  });

  it("makes zero provider requests when the source payload has no hints", async () => {
    const getMetadata = vi.fn();
    const getWikipediaLead = vi.fn();
    const listCommonsFiles = vi.fn();
    const result = await discoverPriorityArtistImageCandidate(artist({ imageFileTitle: null, wikipediaArticleTitle: null, wikipediaLanguage: null, commonsCategory: null }), { getMetadata, getWikipediaLead, listCommonsFiles });
    expect(result).toMatchObject({ candidates: [], providerRequests: 0, providerResponseBytes: 0 });
    expect(getMetadata).not.toHaveBeenCalled();
  });

  it("does not convert a transient provider exception into no-candidate", async () => {
    await expect(discoverPriorityArtistImageCandidate(artist(), {
      getMetadata: vi.fn(async () => { throw new Error("429 provider unavailable"); }),
      getWikipediaLead: vi.fn(), listCommonsFiles: vi.fn(),
    })).rejects.toThrow("429 provider unavailable");
  });
});
