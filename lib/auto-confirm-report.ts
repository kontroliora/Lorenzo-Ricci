// Авто срещу ръчно потвърдени (owner 07.12.2026), last 30 days, owner-only (Резултати). Bulgarian cash-on-delivery orders of this
// site that reached "потвърдена" or later. Auto = confirmed by the system (auto_confirm_state 'done'); manual = every other one.
// Outcome from the returns classification (return_kind, lib/econt.ts): получена = completed; неполучена = uncollected; отказана = refused.
// The % are of the FINISHED parcels (received + returned); the ones still on the way are counted apart.
import type { SupabaseClient } from "@supabase/supabase-js";
import { isRoOrder } from "./market";
import { isReturn } from "./order-status";

export type AutoReportRow = { count: number; inTransit: number; finished: number; received: number; uncollected: number; refused: number; otherReturn: number };
export type AutoReport = { since: string; auto: AutoReportRow; manual: AutoReportRow; columns: boolean };

const empty = (): AutoReportRow => ({ count: 0, inTransit: 0, finished: 0, received: 0, uncollected: 0, refused: 0, otherReturn: 0 });
const REACHED = new Set(["confirmed", "shipped", "completed", "returning", "returned", "restocked"]);

export async function autoConfirmReport(sb: SupabaseClient, days = 30): Promise<AutoReport> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const out: AutoReport = { since, auto: empty(), manual: empty(), columns: true };
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 1000) {
    const page = await sb.from("orders").select("*").gte("created_at", since).order("id", { ascending: true }).range(from, from + 999);
    if (page.error) throw new Error(page.error.message);
    rows.push(...(page.data ?? []));
    if ((page.data?.length ?? 0) < 1000) break;
  }
  out.columns = rows.length === 0 || "auto_confirm_state" in rows[0];
  for (const o of rows) {
    const st = String(o.status ?? "");
    if (!REACHED.has(st) || o.payment_method === "card" || o.excluded_from_stock || isRoOrder(o as never) || o.is_international) continue;
    if ((o.source_site ?? "lorenzo-ricci") !== "lorenzo-ricci") continue;
    const g = o.auto_confirm_state === "done" ? out.auto : out.manual;
    g.count++;
    if (st === "confirmed" || st === "shipped") { g.inTransit++; continue; }
    g.finished++;
    if (st === "completed") g.received++;
    else if (isReturn(st)) {
      if (o.return_kind === "uncollected") g.uncollected++;
      else if (o.return_kind === "refused") g.refused++;
      else g.otherReturn++;
    }
  }
  return out;
}
