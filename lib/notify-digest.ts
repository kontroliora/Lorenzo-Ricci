// Owner's notification plan (03.12.2026): only what needs him NOW goes to Telegram at once; everything else waits for the summary
// at 09:00 and 18:00 Sofia (lib/health.ts sends it). Senders that used to write to Telegram directly (label errors, repeat orders)
// put their line here instead: one row in health_status with the key "_dq:<key>" (the "_" prefix keeps it out of the health bar
// and out of the health checks' own bookkeeping). The same key twice = one line (the newer text wins). Never throws.
import type { SupabaseClient } from "@supabase/supabase-js";

export const DIGEST_QUEUE_PREFIX = "_dq:";

export async function queueDigest(sb: SupabaseClient, key: string, text: string): Promise<void> {
  try {
    const now = new Date().toISOString();
    const { error } = await sb.from("health_status").upsert(
      { key: `${DIGEST_QUEUE_PREFIX}${key}`.slice(0, 200), ok: true, title: "обобщение", detail: text.slice(0, 1500), since: now, checked_at: now, last_alerted_at: null },
      { onConflict: "key" },
    );
    if (error) console.warn("[digest] queue failed:", error.message);
  } catch (e) { console.warn("[digest] queue failed:", e instanceof Error ? e.message : e); }
}
