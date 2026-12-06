import { supabaseAdmin } from "@/lib/supabase-admin";
import { CART_KEEP_DAYS, ordersNeededSince, selectAbandoned, sessionsWithOrders, type AbandonedCart, type CartRow, type OrderRef, type SessionContact } from "@/lib/abandoned-carts";

// Server only. cart_sessions has no policy for the panel's login (only the capture API writes it with the service key), so the panel
// reads it with the service key too; the page it is called from sits behind the panel's login (middleware.ts).
// The "1-24 h / older" split is NOT done here: the screen's clock keeps ticking, so the client splits with cartSection().
export async function getAbandonedCarts(nowMs = Date.now()): Promise<AbandonedCart[]> {
  const sb = supabaseAdmin();
  // The list's own rules in the query FIRST (12.11.2026): reading "the newest 600 rows" and filtering afterwards lost every cart older
  // than the last 600 sessions written (busy hours fill that in under 2 h). selectAbandoned() still applies every rule.
  const since = new Date(nowMs - CART_KEEP_DAYS * 86_400_000).toISOString();
  const carts = await sb.from("cart_sessions").select("*")
    .in("status", ["pending", "emailed"]).not("phone", "is", null).neq("phone", "")
    .gte("updated_at", since).or("lang.is.null,lang.neq.ro")
    .order("updated_at", { ascending: false }).limit(1000);
  if (carts.error) throw new Error(carts.error.message);
  const rows = (carts.data ?? []) as CartRow[];
  if (rows.length === 0) return [];
  // Every order (any status, fakes too) with its phone / e-mail: a customer who ordered after the cart was started is not "abandoned".
  // The payment fields let selectAbandoned apply countsAsOrderForCart (an unpaid card attempt is not an order, it gives the badge).
  // Only orders at or after the oldest cart's start can matter; paged by 1000 (the API returns at most 1000 rows per request, so the old
  // .limit(3000) silently stopped at 1000 - with ~860 orders in 14 days that was about to hide orders).
  const starts = rows.map((r) => Date.parse(r.created_at ?? r.updated_at ?? "")).filter(Number.isFinite);
  const from = starts.length === rows.length ? new Date(Math.min(...starts)).toISOString() : null;
  const orders: OrderRef[] = [];
  for (let off = 0; ; off += 1000) {
    let q = sb.from("orders").select("phone, email, created_at, status, payment_method, payment_status, stripe_payment_intent");
    if (from) q = q.gte("created_at", from);
    const page = await q.order("created_at", { ascending: false }).order("id", { ascending: true }).range(off, off + 999);
    if (page.error) throw new Error(page.error.message);
    orders.push(...((page.data ?? []) as OrderRef[]));
    if ((page.data?.length ?? 0) < 1000 || off >= 20_000) break;
  }
  return selectAbandoned(rows, orders, nowMs);
}

/**
 * Recovery e-mail guard: which of these carts belong to a customer who ordered (same e-mail or phone, any status) at or after the cart's
 * start minus 48 h (lib/abandoned-carts.ts sessionsWithOrders)? Those carts are marked converted (converted_at = now) so they never come
 * back, and their session_ids are returned for the sender to skip. ONE read of orders for all sessions (from the earliest cart start -
 * 48 h, paged by 1000): matched by phoneCore here, because a phone is stored as typed ("0888 123 456", "+359888123456" ...) and an exact
 * .in() on the column misses the spaced ones. Throws when orders cannot be read: the caller must NOT send blind.
 */
export async function convertCartsOfCustomersWhoOrdered(sessions: SessionContact[], nowMs = Date.now()): Promise<Set<string>> {
  if (sessions.length === 0) return new Set();
  const sb = supabaseAdmin();
  const sinceMs = ordersNeededSince(sessions);
  // Paged by 1000: the API returns at most 1000 rows per request (886 orders in the 14 days up to 30.11.2026 - the November sale tops it).
  const orders: OrderRef[] = [];
  for (let from = 0; ; from += 1000) {
    let q = sb.from("orders").select("phone, email, created_at, status, payment_method, payment_status, stripe_payment_intent");
    if (sinceMs !== null) q = q.gte("created_at", new Date(sinceMs).toISOString());
    const page = await q.order("created_at", { ascending: false }).order("id", { ascending: true }).range(from, from + 999);
    if (page.error) throw new Error(page.error.message);
    orders.push(...((page.data ?? []) as OrderRef[]));
    if ((page.data?.length ?? 0) < 1000 || from >= 20_000) break;
  }
  const hit = sessionsWithOrders(sessions, orders);
  if (hit.size > 0) {
    const { error } = await sb.from("cart_sessions")
      .update({ status: "converted", converted_at: new Date(nowMs).toISOString() })
      .in("session_id", [...hit]);
    if (error) console.error("[AbandonedCart] marking ordered carts converted failed:", error.message);
  }
  return hit;
}

/**
 * The same rule for ONE cart, read right before its e-mail goes out (owner 07.12.2026): closes the gap between the batch check above
 * and the send (an order placed in those seconds - auto-confirmed, waiting or called, any status). Orders since the cart's start - 48 h,
 * by e-mail or phone. A read error counts as "ordered" (no e-mail: the safe side).
 */
export async function orderedSinceCart(s: SessionContact): Promise<boolean> {
  try {
    const since = ordersNeededSince([s]);
    let q = supabaseAdmin().from("orders").select("phone, email, created_at, status, payment_method, payment_status, stripe_payment_intent");
    if (since !== null) q = q.gte("created_at", new Date(since).toISOString());
    const { data, error } = await q.order("created_at", { ascending: false }).limit(1000);
    if (error) return true;
    return sessionsWithOrders([s], (data ?? []) as OrderRef[]).has(s.session_id);
  } catch { return true; }
}
