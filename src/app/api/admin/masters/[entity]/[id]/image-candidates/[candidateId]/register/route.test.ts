import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  actorId: "34450000-0000-4000-8000-000000000001",
  db: { marker: "db" },
  register: vi.fn(),
  signedAssetWithTimings: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/admin/admin-actor", () => ({ currentAdminActorId: vi.fn(async () => mocks.actorId) }));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: vi.fn(() => mocks.db) }));
vi.mock("@/lib/admin/master-primary-image", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin/master-primary-image")>();
  return { ...actual, registerMasterCandidateMedia: mocks.register };
});
vi.mock("@/lib/admin/media-asset-response", () => ({ signedMediaAssetWithTimings: mocks.signedAssetWithTimings }));

import { POST } from "./route";

const params = Promise.resolve({
  entity: "venues",
  id: "34450000-0000-4000-8000-000000000010",
  candidateId: "34450000-0000-4000-8000-000000000020",
});

describe("candidate image registration route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.register.mockResolvedValue({
      assetId: "34450000-0000-4000-8000-000000000030",
      inserted: true,
      timings: { candidateLookupMs: 1, rightsApprovalMs: 2, existingMediaLookupMs: 3, externalDownloadMs: 4, storageUploadMs: 5, mediaPrimaryTransactionMs: 6, totalMs: 21 },
    });
    mocks.signedAssetWithTimings.mockResolvedValue({
      asset: { id: "34450000-0000-4000-8000-000000000030", is_primary: true, rights_status: "approved" },
      timings: { assetLookupMs: 7, signedUrlMs: 8 },
    });
  });

  it("combines explicit Rights approval, Media registration, and Primary selection", async () => {
    const response = await POST(new Request("http://localhost/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ approveRights: true }),
    }), { params });

    expect(response.status).toBe(200);
    expect(mocks.register).toHaveBeenCalledWith(
      "venues",
      "34450000-0000-4000-8000-000000000010",
      "34450000-0000-4000-8000-000000000020",
      {
        actorId: mocks.actorId,
        approveRights: true,
        makePrimary: true,
        replaceExistingPrimary: true,
      },
      mocks.db,
    );
    await expect(response.json()).resolves.toMatchObject({
      asset: { is_primary: true, rights_status: "approved" },
      message: "画像を登録し、メイン画像に設定しました。",
    });
    expect(response.headers.get("server-timing")).toContain("rights;dur=2.00");
    expect(response.headers.get("server-timing")).toContain("download;dur=4.00");
    expect(response.headers.get("server-timing")).toContain("storage;dur=5.00");
    expect(response.headers.get("server-timing")).toContain("signed-url;dur=8.00");
  });

  it("does not request a second Rights approval for an already-approved Candidate", async () => {
    const response = await POST(new Request("http://localhost/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ approveRights: false }),
    }), { params });

    expect(response.status).toBe(200);
    expect(mocks.register).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ approveRights: false, makePrimary: true, replaceExistingPrimary: true }),
      mocks.db,
    );
  });

  it("rejects a non-boolean Rights confirmation without mutating state", async () => {
    const response = await POST(new Request("http://localhost/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ approveRights: "yes" }),
    }), { params });

    expect(response.status).toBe(400);
    expect(mocks.register).not.toHaveBeenCalled();
  });
});
