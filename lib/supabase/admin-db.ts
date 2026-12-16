import { cache } from "react";
import { createClient as createSupabase, type SupabaseClient } from "@supabase/supabase-js";
import { cookies, headers } from "next/headers";
import { createClient as createSessionClient } from "./server";
import { supabaseAdmin } from "../supabase-admin";
import { staffGroupOf, type StaffGroup } from "../staff-scope";
import { VIEW_AS_COOKIE, VIEW_AS_EMAIL, viewAsGroup } from "../view-as";

// The admin panel's database client (owner, 09.11.2026). Customer data (orders, order_status_log, cart_sessions, newsletter ...)
// has NO policy for "authenticated" any more (supabase/rls_lockdown.sql): a panel login can no longer read or change it straight
// through the public API with its own token. The panel's server code reads and writes it with the SERVICE ROLE instead, after
// checking here that the signed-in user is in admin_users.
//
// Who did it stays recorded: every request carries the admin's user id in the "x-lr-actor" header, and the database functions
// that used auth.uid() (the order history triggers, is_owner(), mark_no_answer ...) now call lr_actor_uid(), which is auth.uid()
// or - for the service role only - that header. So order_status_log still shows the admin's e-mail, and owner_revenue() still
// answers only the owner.

export type AdminSession = {
  userId: string; email: string | null; role: "owner" | "employee" | "fulfillment";
  /** fulfillment only: whose orders (lib/staff-scope.ts). Коко = 'koko', Деивид = 'womens_jewelry'; null for owner / employee. */
  shipGroup: StaffGroup | null;
  /** "Виж като" (lib/view-as.ts): the real owner previewing this staff member's panel; null otherwise. Read-only while set. */
  viewAs: StaffGroup | null;
};

/** The signed-in admin of this request, with "Виж като" applied (lib/view-as.ts). Cached per request. */
const readSession = cache(async (): Promise<AdminSession | null> => {
  const session = await createSessionClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return null;
  // ship_group comes from supabase/staff_groups.sql; before it runs the column is missing -> read the role alone (fulfillment = Коко)
  let res = await supabaseAdmin().from("admin_users").select("role, ship_group").eq("user_id", user.id).maybeSingle();
  if (res.error && /ship_group/.test(res.error.message)) res = await supabaseAdmin().from("admin_users").select("role").eq("user_id", user.id).maybeSingle() as typeof res;
  const { data, error } = res;
  if (error || !data) return null;
  const rawRole = (data as { role: string }).role;
  const role: AdminSession["role"] = rawRole === "owner" ? "owner" : rawRole === "fulfillment" ? "fulfillment" : "employee";
  // "Виж като Коко / Деивид": only a REAL owner; the panel then sees him as that staff member (read-only, see getAdminSession)
  if (role === "owner") {
    const as = viewAsGroup((await cookies()).get(VIEW_AS_COOKIE)?.value);
    if (as) return { userId: user.id, email: VIEW_AS_EMAIL[as], role: "fulfillment", shipGroup: as, viewAs: as };
  }
  const shipGroup = role === "fulfillment" ? staffGroupOf((data as { ship_group?: string | null }).ship_group) : null;
  return { userId: user.id, email: user.email ?? null, role, shipGroup, viewAs: null };
});

/** Is this request a server action (a button press), not a page render / GET? */
async function inServerAction(): Promise<boolean> {
  try { return (await headers()).has("next-action"); } catch { return false; }
}

/**
 * The signed-in admin of this request, or null. Cached per request.
 * "Виж като" (owner previewing Коко / Деивид): pages render as that staff member, but every server action gets null = refused,
 * so no button can change anything. Reading actions use getAdminSessionForRead().
 */
export const getAdminSession = cache(async (): Promise<AdminSession | null> => {
  const s = await readSession();
  if (s?.viewAs && (await inServerAction())) return null;
  return s;
});

/** getAdminSession() for actions that only READ (board loading, search, tasks, bell, office list): allowed while previewing. */
export const getAdminSessionForRead = readSession;

/** Service-role client acting for the signed-in admin (x-lr-actor). Throws when nobody / a non-admin is signed in. */
export const adminDb = cache(async (): Promise<SupabaseClient> => {
  const admin = await readSession();
  if (!admin) throw new Error("Нямате достъп (влезте отново в панела).");
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").replace(/\s/g, "");
  // "Виж като": reads only - every write (insert / update / delete / rpc) is dropped as an empty success, so a page that writes
  // while rendering (a "seen" mark, a print log) changes nothing and does not break
  const fetchFn: typeof fetch | undefined = admin.viewAs
    ? (input, init) => {
      const m = String(init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
      return m === "GET" || m === "HEAD" ? fetch(input, init) : Promise.resolve(new Response(null, { status: 204 }));
    }
    : undefined;
  return createSupabase(url, key, { auth: { persistSession: false }, global: { headers: { "x-lr-actor": admin.userId }, ...(fetchFn ? { fetch: fetchFn } : {}) } });
});
