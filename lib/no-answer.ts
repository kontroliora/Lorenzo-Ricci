// "Не вдига" (panel, app/lr-panel-v8m3q/orders/actions.ts). Kept out of the "use server" file so the tests can run it.
import type { SupabaseClient } from "@supabase/supabase-js";

// ONE press = ONE attempt (audit 07.12.2026): the card sends the attempt count it showed; the write happens only while the order still
// has exactly that count (compare-and-set), so a double click or two people at once count ONE attempt and send ONE e-mail. The audit
// trigger logs the attempt with the presser, as the old mark_no_answer did. Without a count (an old screen) a press within
// NO_ANSWER_DOUBLE_MS of the last one is treated as the same press.
export const NO_ANSWER_DOUBLE_MS = 15_000;
export async function noAnswerOnce(supabase: SupabaseClient, id: number, shown?: number | null, now = Date.now()): Promise<{ counted: boolean; error?: string }> {
  const { data, error } = await supabase.from("orders").select("call_attempts, call_attempt_times, last_attempt_at, status").eq("id", id).maybeSingle();
  if (error || !data) return { counted: false, error: error?.message ?? "Поръчката не е намерена." };
  const row = data as { call_attempts: number | null; call_attempt_times: string[] | null; last_attempt_at: string | null; status: string };
  const n = Number(row.call_attempts ?? 0);
  if (shown != null && n !== shown) return { counted: false };                                            // counted already
  if (shown == null && row.last_attempt_at && now - Date.parse(row.last_attempt_at) < NO_ANSWER_DOUBLE_MS) return { counted: false };
  const nowIso = new Date(now).toISOString();
  const times = [...(Array.isArray(row.call_attempt_times) ? row.call_attempt_times : []), nowIso];
  const { data: hit, error: upErr } = await supabase.from("orders")
    .update({ call_attempts: n + 1, call_state: "no_answer", last_attempt_at: nowIso, call_attempt_times: times })
    .eq("id", id).eq("call_attempts", n).select("id");
  if (upErr) return { counted: false, error: upErr.message };
  return { counted: !!hit?.length };
}

