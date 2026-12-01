// Деивид moves from the old /partner panel into the owner's panel (owner, 02.12.2026). The switch is his ACCOUNT, not a setting:
// once admin_users has a fulfillment row with ship_group 'womens_jewelry' (supabase/staff_groups.sql + scripts/create-deivid-account.mjs),
//   - his e-mails' "Отвори поръчката" goes to the panel (/lr-panel-v8m3q/orders?order=REF; a MIXED order -> "За пращане днес",
//     since Коко calls the mixed ones and Деивид only ships his parcel of them);
//   - the old /partner sign-in sends him to the panel's sign-in (the old panel itself is kept, removed later).
// Before that account exists everything stays as it was (the /partner links), so he is never sent to a door he cannot open.
import { supabaseAdmin } from "../supabase-admin";
import { SITE_ORIGIN } from "../meta-capi";

let cache: { at: number; on: boolean } | null = null;
const TTL_MS = 60_000;

/** Is Деивид's account in the owner's panel there? Never throws (a read problem = "not yet"). */
export async function deividInMainPanel(): Promise<boolean> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.on;
  let on = false;
  try {
    const { data, error } = await supabaseAdmin().from("admin_users").select("user_id").eq("role", "fulfillment").eq("ship_group", "womens_jewelry").limit(1);
    on = !error && !!data?.length;
  } catch { on = false; }
  cache = { at: Date.now(), on };
  return on;
}

export const panelOrderUrl = (ref: string) => `${SITE_ORIGIN}/lr-panel-v8m3q/orders?order=${encodeURIComponent(ref)}`;
export const panelShipTodayUrl = () => `${SITE_ORIGIN}/lr-panel-v8m3q/orders?status=to_fulfil`;   // "За изпълнение" (was /za-prashtane)
export const PANEL_LOGIN = "/lr-panel-v8m3q/login";

/** The link of his e-mails for this order: old /partner until his panel account exists, then the panel. */
export async function deividOrderUrl(ref: string, mixed: boolean, oldUrl: string): Promise<string> {
  if (!(await deividInMainPanel())) return oldUrl;
  return mixed ? panelShipTodayUrl() : panelOrderUrl(ref);
}
