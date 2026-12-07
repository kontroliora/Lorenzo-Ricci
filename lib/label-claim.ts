// The claim before an Econt label is made (lib/econt-shipping.ts createShipmentLabelInner): ONE conditional UPDATE moves the parcel to
// 'pending' only from none / error / cancelled (or a 'pending' older than staleMs, on a retry). Two calls at once (a double click on
// "Потвърди", two people, the cron) -> exactly one gets "claimed"; the others read "busy" or "already" and make no label.
import type { SupabaseClient } from "@supabase/supabase-js";

export type Claim =
  | { kind: "claimed" }
  | { kind: "already"; number: string; pdf: string }
  | { kind: "busy" }
  | { kind: "changed" }
  | { kind: "error"; message: string };

export async function claimLabel(sb: SupabaseClient, shipmentId: number, opts: { retryStale?: boolean; staleMs: number; now?: number }): Promise<Claim> {
  const staleBefore = new Date((opts.now ?? Date.now()) - opts.staleMs).toISOString();
  const claimable = opts.retryStale
    ? `econt_label_status.in.(none,error,cancelled),and(econt_label_status.eq.pending,updated_at.lt.${staleBefore})`
    : "econt_label_status.in.(none,error,cancelled)";
  const { data: claimed, error } = await sb.from("order_shipments")
    // a NEW label is not printed yet (a cancelled one may have been): printed_at goes back to null with the claim
    .update({ econt_label_status: "pending", econt_label_error: null, econt_shipment_number: null, econt_label_pdf_url: null, printed_at: null })
    .eq("id", shipmentId).eq("status", "pending").or(claimable).select("id");
  if (error) return { kind: "error", message: error.message };
  if (claimed?.length) return { kind: "claimed" };
  const { data: now } = await sb.from("order_shipments").select("econt_label_status, econt_shipment_number, econt_label_pdf_url").eq("id", shipmentId).maybeSingle();
  const r = now as { econt_label_status?: string | null; econt_shipment_number?: string | null; econt_label_pdf_url?: string | null } | null;
  if (r?.econt_label_status === "created" && r.econt_shipment_number) return { kind: "already", number: r.econt_shipment_number, pdf: r.econt_label_pdf_url ?? "" };
  if (r?.econt_label_status === "pending") return { kind: "busy" };
  return { kind: "changed" };
}
