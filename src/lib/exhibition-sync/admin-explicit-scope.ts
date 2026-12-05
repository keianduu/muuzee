const EXHIBITION_EXTERNAL_ID = /^exhib-[0-9]+$/;

export function normalizeAdminExplicitExhibitionScope(value: string | string[] | undefined): string[] {
  if (typeof value !== "string" || !value.trim()) return [];
  const raw = value.split(",").map((item) => item.trim());
  if (raw.length > 5 || raw.some((item) => !EXHIBITION_EXTERNAL_ID.test(item))) return [];
  const unique = [...new Set(raw)];
  return unique.length === raw.length ? unique : [];
}
