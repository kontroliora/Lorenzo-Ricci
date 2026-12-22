// "Анулирай поръчката" on a parcel WITHOUT a waybill (owner 22.12.2026: LR-DJUMUU5A stayed in "За изпълнение" for 10 days - Econt does
// not take the address, the customer gave up, and Коко had no button that cancels the order). Pure: the server and the tests use it.

export const NO_DELIVERY_REASON = "Еконт не доставя до адреса";

type Label = { econt_label_status?: string | null; econt_label_error?: string | null; econt_shipment_number?: string | null; tracking_number?: string | null };

/** No waybill, and none being made: 'pending' may already exist in Econt, 'created' is alive there. An annulled one is no waybill. */
export function hasNoLabel(s: Label): boolean {
  return !String(s.tracking_number ?? "").trim() && ["none", "error", "cancelled"].includes(String(s.econt_label_status ?? "none"));
}

/** What the cancel is saved with when Econt refused the address; null = the usual cancel (the customer refused). */
export function noDeliveryReason(s: Label): string | null {
  return hasNoLabel(s) && s.econt_label_status === "error" && /временно преустановен/i.test(String(s.econt_label_error ?? "")) ? NO_DELIVERY_REASON : null;
}

/** Коко cancels only his own orders and only while there is no waybill; with one, everything stays as it was (Деивид / the owner). */
export function kokoCancelBlock(s: Label & { mixed?: boolean | null }): string | null {
  if (s.mixed) return "Смесена поръчка: отказва я Деивид или Давид.";
  if (!hasNoLabel(s)) return "Поръчката има товарителница: отказ само от Деивид или Давид.";
  return null;
}
