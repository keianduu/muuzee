export type WorkSourceCandidate = {
  externalId: string;
  sourceKey: "apj_shuzo" | "tomuco";
  sourceUrl: string;
  title: string;
  titleJa: string | null;
  titleEn: string | null;
  titleOriginal: string | null;
  originalLanguage: string | null;
  artistName: string;
  venueName: string | null;
  yearText: string | null;
  createdYearFrom: number | null;
  createdYearTo: number | null;
  holdingType: "collection" | "long_term_loan" | "deposit" | "other" | null;
  presentationType: "permanent" | "temporary" | "unknown" | null;
  presentationStatus: "currently_displayed" | "not_displayed" | "unknown" | null;
  representativeScore: number | null;
  representativeReason: string;
  accessionNumber: string | null;
  creatorVerified: boolean;
  raw: Record<string, unknown>;
};

export type WorkCoverageRow = {
  artistId: string;
  artistName: string;
  artistFound: boolean;
  workFound: boolean;
  candidateCount: number;
  holdingVenueCount: number;
  venueMatchCount: number;
  yearCount: number;
  permanentCount: number;
  currentDisplayCount: number;
  sourceErrors: string[];
};
