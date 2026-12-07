import { describe, expect, it, vi } from "vitest";
import { compensateUncertainMediaUpload } from "./media-storage-compensation";

function db(result: { data: { id: string } | null; error: unknown }, cleanupError: unknown = null) {
  const remove = vi.fn(async () => ({ error: cleanupError }));
  const maybeSingle = vi.fn(async () => result);
  const query = { select: vi.fn(() => query), eq: vi.fn(() => query), maybeSingle };
  return {
    client: { from: vi.fn(() => query), storage: { from: vi.fn(() => ({ remove })) } },
    remove,
  };
}

describe("uncertain Media registration compensation", () => {
  it("never removes an object referenced by a committed Media row", async () => {
    const mock = db({ data: { id: "media-1" }, error: null });
    await expect(compensateUncertainMediaUpload(mock.client as never, { ownerKey: "venue_id", ownerId: "venue-1", storagePath: "venues/venue-1/a.jpg" })).resolves.toBe("retained_registered");
    expect(mock.remove).not.toHaveBeenCalled();
  });

  it("retains the object when DB state cannot be confirmed", async () => {
    const mock = db({ data: null, error: { message: "synthetic" } });
    await expect(compensateUncertainMediaUpload(mock.client as never, { ownerKey: "venue_id", ownerId: "venue-1", storagePath: "venues/venue-1/a.jpg" })).resolves.toBe("retained_state_unknown");
    expect(mock.remove).not.toHaveBeenCalled();
  });

  it("removes only an object proven unreferenced", async () => {
    const mock = db({ data: null, error: null });
    await expect(compensateUncertainMediaUpload(mock.client as never, { ownerKey: "venue_id", ownerId: "venue-1", storagePath: "venues/venue-1/a.jpg" })).resolves.toBe("removed_unreferenced");
    expect(mock.remove).toHaveBeenCalledWith(["venues/venue-1/a.jpg"]);
  });
});
