import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");

describe("Admin layout contract", () => {
  it("uses shared page wrappers on representative Admin screens", () => {
    expect(read("../../app/admin/page.tsx")).toContain("<AdminPage>");
    expect(read("./master-index-page.tsx")).toContain("<AdminPage>");
    expect(read("../../app/admin/exhibitions/page.tsx")).toContain("<AdminPage>");
  });

  it("separates the desktop gutter from vertical spacing ownership", () => {
    const css = read("../../app/globals.css");
    expect(css).toContain("--admin-page-gutter: 44px");
    expect(css).toContain(".admin-page { min-width: 0; display: grid; gap: var(--admin-space-6);");
    expect(css).not.toContain("--admin-space-page: 44px");
    expect(css).toContain(".admin-list-results > .list-summary { margin: 0; }");
  });

  it("keeps Drawer spacing and structure under shared ownership", () => {
    const css = read("../../app/globals.css");
    expect(css).toContain(".publication-status-card { display: grid;");
    expect(css).toContain("margin-bottom: 0;");
    expect(css).toContain("margin-top: var(--admin-space-card);");
    expect(read("./master-detail-drawer.tsx")).toContain("<AdminDrawerHeader");
    expect(read("./exhibition-detail-drawer.tsx")).toContain("<AdminDrawerHeader");
  });
});
