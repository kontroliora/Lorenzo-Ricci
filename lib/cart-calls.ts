import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "./supabase-admin";
import type { CartCallState } from "./abandoned-carts";

// Writing the result of phoning an abandoned cart, shared by the admin panel (Изоставени колички) and the partner (/partner ->
// Колички): one record per cart, so whoever calls next sees what the other did and nobody phones the same customer twice.
//   will_order ("Поръча") -> stays in the list, marked, until the real order (same phone / e-mail) makes it vanish;
//   declined ("Не иска") and wrong_number ("Грешен номер") -> leave the list for good;
//   no_answer ("Не вдига") -> counted atomically, the 3rd one hides the cart.
// `by` = who did it ('партньор', 'Коко' or the admin's e-mail). Every press is ALSO one row of cart_call_log (who, what, when: the
// audit trail, like order_status_log for orders); the log is best effort - before supabase/cart_calls_log.sql has run it is skipped.
// "Грешен номер" is stored on the cart as call_state 'declined' (the SQL does not touch cart_sessions' check), the log keeps
// 'wrong_number'. `logDb` = adminDb() for a panel user: its x-lr-actor header lets the log's trigger stamp the real user id
// (by_uid); the partner has no Supabase user, so his rows go through the plain service role with by_uid null.
// Returns an error text for the screen, null on success.

export const CART_OUTCOMES: CartCallState[] = ["will_order", "declined", "no_answer", "wrong_number"];

async function logCall(db: SupabaseClient, id: string, outcome: CartCallState, by: string): Promise<void> {
  const { error } = await db.from("cart_call_log").insert({ cart_id: id, outcome, by_who: by });
  if (error) console.warn("[carts] cart_call_log skipped:", error.message);
}
const NEEDS_SQL = "Първо пусни SQL файла supabase/cart_sessions_calls.sql в Supabase (добавя колоните за обажданията).";
const NEEDS_NOTE_SQL = "Първо пусни SQL файла supabase/cart_sessions_notes.sql в Supabase (добавя бележките).";

export async function recordCartCall(id: string, outcome: CartCallState, by: string, logDb?: SupabaseClient): Promise<string | null> {
  const err = await writeCartCall(id, outcome, by);
  if (!err) await logCall(logDb ?? supabaseAdmin(), id, outcome, by);
  return err;
}

async function writeCartCall(id: string, outcome: CartCallState, by: string): Promise<string | null> {
  if (!CART_OUTCOMES.includes(outcome) || !id) return "Невалидно действие.";
  const admin = supabaseAdmin();
  const now = new Date().toISOString();
  const withBy = async (patch: Record<string, unknown>, q: (p: Record<string, unknown>) => PromiseLike<{ error: { message: string } | null; data?: unknown }>) => {
    const r = await q({ ...patch, call_by: by });
    return r.error && /call_by/.test(r.error.message) ? q(patch) : r;   // before cart_sessions_notes.sql: write without "who"
  };
  const patch: Record<string, unknown> = { call_state: outcome === "wrong_number" ? "declined" : outcome, last_call_at: now };
  if (outcome !== "no_answer") {
    const { error } = await withBy(patch, (p) => admin.from("cart_sessions").update(p).eq("id", id));
    if (error) { console.error("[carts] call update error:", error.message); return /call_state|last_call_at|column/i.test(error.message) ? NEEDS_SQL : error.message; }
    return null;
  }
  // compare-and-set on the attempts counter: two presses at once can never count twice
  for (let attempt = 0; attempt < 3; attempt++) {
    const cur = await admin.from("cart_sessions").select("id, call_attempts").eq("id", id).limit(1);
    if (cur.error) { console.error("[carts] call read error:", cur.error.message); return /call_attempts|column/i.test(cur.error.message) ? NEEDS_SQL : cur.error.message; }
    if (!cur.data?.length) return "Количката не е намерена.";
    const attempts = Number((cur.data[0] as { call_attempts?: number | null }).call_attempts ?? 0) || 0;
    const upd = await withBy({ ...patch, call_attempts: attempts + 1 }, (p) => admin.from("cart_sessions").update(p).eq("id", id).eq("call_attempts", attempts).select("id"));
    if (upd.error) { console.error("[carts] no-answer update error:", upd.error.message); return /call_attempts|call_state|column/i.test(upd.error.message) ? NEEDS_SQL : upd.error.message; }
    if (((upd.data as unknown[] | undefined)?.length ?? 0) > 0) return null;
  }
  return "Не успях да запиша обаждането (две натискания едновременно). Опитай пак.";
}

export async function saveCartNote(id: string, note: string, by: string): Promise<string | null> {
  if (!id) return "Невалидно действие.";
  const text = note.trim().slice(0, 1000);
  const { error } = await supabaseAdmin().from("cart_sessions")
    .update({ call_note: text || null, call_note_at: new Date().toISOString(), call_note_by: by }).eq("id", id);
  if (error) { console.error("[carts] note error:", error.message); return /call_note/.test(error.message) ? NEEDS_NOTE_SQL : error.message; }
  return null;
}
