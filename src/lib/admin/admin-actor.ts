import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function currentAdminActorId() {
  const client = await createSupabaseServerClient();
  const { data, error } = await client.auth.getClaims();
  const subject = data?.claims?.sub;
  if (error || typeof subject !== "string" || !/^[0-9a-f-]{36}$/i.test(subject)) {
    throw new Error("Admin監査主体を確認できませんでした。");
  }
  return subject;
}
