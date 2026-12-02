// "✎ Редактирай данни" on the order card (owner, 02.12.2026) - the PURE part (no server imports): the panel card, the server action
// and the test (npm run test:edit) use it.
//
// Only the customer's data: name, phone, e-mail, delivery (Econt office or address), note. NEVER lines, amounts or payment.
//  - The phone is stored as +359XXXXXXXXX; only a Bulgarian number is accepted.
//  - What happens to the Econt waybill is decided per parcel by parcelEditPlan:
//      no waybill yet                    -> the data is just saved;
//      waybill not accepted by Econt yet -> it is annulled and made again with the new data (after a "yes" in the panel);
//      accepted by Econt / parcel moved  -> refused: "Пратката е в Еконт. Звънни в Еконт за промяна (разпореждане)".
//  - A mixed order: one edit = the order's data = both parcels' labels.

export const PHONE_EDIT_ERROR = "Телефонът трябва да е български: 08XXXXXXXX или +3598XXXXXXXX (9 цифри след +359).";
export const IN_ECONT_MESSAGE = "Пратката е в Еконт. Звънни в Еконт за промяна (разпореждане).";
export const RELABEL_WARNING = "Товарителницата ще се направи наново с новите данни.";

/** A Bulgarian number as +359XXXXXXXXX, or null. Accepts 0XXXXXXXXX, +359 / 00359 / 359 + 9 digits; spaces, dashes, dots, brackets ignored. */
export function normalizePhoneBg(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s || /[^\d\s+()./-]/.test(s)) return null;
  if (s.includes("+") && !/^\+/.test(s.replace(/[\s()./-]/g, ""))) return null;
  let d = s.replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("359")) d = d.slice(3);
  else if (d.startsWith("0")) d = d.slice(1);
  else return null;
  if (d.startsWith("0")) d = d.slice(1);   // "+359 0888..." (the 0 typed after the code)
  return /^[2-9]\d{8}$/.test(d) ? `+359${d}` : null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export type DeliveryInput =
  | { kind: "office"; code: string }
  | { kind: "address"; city: string; address: string; post_code?: string | null };

export type EditInput = {
  name: string;
  phone: string;
  email: string;
  notes: string;
  /** null = the delivery is not changed */
  delivery: DeliveryInput | null;
};

export type CleanEdit = { name: string; phone: string; email: string | null; notes: string | null; delivery: DeliveryInput | null };

/** Checks and cleans what the person typed. { error } = shown as is. */
export function cleanEdit(input: EditInput): CleanEdit | { error: string } {
  const name = String(input.name ?? "").replace(/\s+/g, " ").trim();
  if (name.length < 2) return { error: "Въведи име на получателя." };
  if (name.length > 120) return { error: "Името е твърде дълго." };
  const phone = normalizePhoneBg(input.phone);
  if (!phone) return { error: PHONE_EDIT_ERROR };
  const email = String(input.email ?? "").trim().toLowerCase();
  if (email && !EMAIL_RE.test(email)) return { error: "Имейлът не е валиден (или го остави празен)." };
  const notes = String(input.notes ?? "").trim();
  if (notes.length > 1000) return { error: "Бележката е твърде дълга (до 1000 знака)." };
  let delivery: DeliveryInput | null = null;
  if (input.delivery?.kind === "office") {
    const code = String(input.delivery.code ?? "").trim();
    if (!/^\d{1,6}$/.test(code)) return { error: "Избери офис на Еконт от списъка." };
    delivery = { kind: "office", code };
  } else if (input.delivery?.kind === "address") {
    const city = String(input.delivery.city ?? "").replace(/\s+/g, " ").trim();
    const address = String(input.delivery.address ?? "").replace(/\s+/g, " ").trim();
    const post = String(input.delivery.post_code ?? "").trim();
    if (!city) return { error: "Въведи град за доставката до адрес." };
    if (address.length < 4) return { error: "Въведи адрес (улица, номер, вход, етаж...)." };
    if (post && !/^\d{4}$/.test(post)) return { error: "Пощенският код е 4 цифри (или го остави празен)." };
    delivery = { kind: "address", city, address, post_code: post || null };
  }
  return { name, phone, email: email || null, notes: notes || null, delivery };
}

/** The order's columns this editor may change (and nothing else). */
export type EditableOrder = {
  name: string | null; phone: string | null; email: string | null; notes: string | null;
  city: string | null; address: string | null; post_code: string | null; courier: string | null; shipping_method: string | null; econt_office_code?: string | null;
};

export const OFFICE_METHOD = "Доставка чрез Еконт до офис";
export const ADDRESS_METHOD = "Доставка чрез Еконт до адрес";

/** The delivery as one readable line (history, warnings). */
export function deliveryText(o: Pick<EditableOrder, "courier" | "city" | "address" | "post_code">, office: boolean): string {
  if (office) return `офис: ${String(o.address ?? "").trim() || "—"}${o.city && !String(o.address ?? "").includes(String(o.city)) ? `, ${o.city}` : ""}`;
  return `адрес: ${[o.city, o.address, o.post_code].map((x) => String(x ?? "").trim()).filter(Boolean).join(", ") || "—"}`;
}

export type FieldChange = { field: "name" | "phone" | "email" | "delivery" | "notes"; label: string; from: string; to: string; label_affecting: boolean };

const FIELD_LABEL: Record<FieldChange["field"], string> = { name: "име", phone: "телефон", email: "имейл", delivery: "доставка", notes: "бележка" };

/**
 * The patch for the orders row + the list of changes (old -> new) for the history.
 * office: the resolved Econt office for an office delivery ({ code, label, city }); wasOffice: the order's delivery is an office today.
 */
export function editPatch(
  before: EditableOrder, e: CleanEdit, wasOffice: boolean,
  office: { code: string; label: string; city: string | null } | null,
  opts: { chronobg?: boolean } = {},
): { patch: Record<string, unknown>; changes: FieldChange[] } {
  const patch: Record<string, unknown> = {};
  const changes: FieldChange[] = [];
  const s = (v: unknown) => String(v ?? "").trim();
  const add = (field: FieldChange["field"], from: string, to: string, affects: boolean) => changes.push({ field, label: FIELD_LABEL[field], from: from || "—", to: to || "—", label_affecting: affects });
  if (s(before.name) !== e.name) { patch.name = e.name; add("name", s(before.name), e.name, true); }
  if (s(before.phone) !== e.phone) { patch.phone = e.phone; add("phone", s(before.phone), e.phone, true); }
  if (s(before.email).toLowerCase() !== (e.email ?? "")) { patch.email = e.email; add("email", s(before.email), e.email ?? "", true); }
  if (s(before.notes) !== (e.notes ?? "")) { patch.notes = e.notes; add("notes", s(before.notes), e.notes ?? "", false); }
  if (e.delivery) {
    const oldText = deliveryText(before, wasOffice);
    if (e.delivery.kind === "office" && office) {
      const same = wasOffice && s(before.econt_office_code) === office.code;
      if (!same) {
        Object.assign(patch, { econt_office_code: office.code, courier: "econt", address: office.label, ...(office.city ? { city: office.city } : {}), post_code: null });
        if (!opts.chronobg) patch.shipping_method = OFFICE_METHOD;
        add("delivery", oldText, deliveryText({ courier: "econt", address: office.label, city: office.city, post_code: null }, true), true);
      }
    } else if (e.delivery.kind === "address") {
      const d = e.delivery;
      const same = !wasOffice && s(before.city) === d.city && s(before.address) === d.address && s(before.post_code) === s(d.post_code);
      if (!same) {
        Object.assign(patch, { courier: "home", econt_office_code: null, city: d.city, address: d.address, post_code: d.post_code ?? null, shipping_method: ADDRESS_METHOD });
        add("delivery", oldText, deliveryText({ courier: "home", city: d.city, address: d.address, post_code: d.post_code ?? null }, false), true);
      }
    }
  }
  return { patch, changes };
}

/** One history row per change: "редакция · телефон" / "0888... → +359888..." */
export const historyRow = (c: FieldChange): { old_status: string; new_status: string } => ({
  old_status: `редакция · ${c.label}`,
  new_status: `${c.from.slice(0, 220)} → ${c.to.slice(0, 220)}`,
});

// ── What happens to each parcel's Econt waybill ──

export type ParcelState = {
  id: number;
  status: string;                       // order_shipments.status
  econt_label_status?: string | null;
  econt_shipment_number?: string | null;
  tracking_number?: string | null;
  handed_over_at?: string | null;
};

/** keep = nothing to do; relabel = annul + make again; busy = being created now; in_econt = Econt has it (or it has left);
 *  unknown = it has a waybill but Econt did not say whether it has the parcel (nothing is changed then). */
export type ParcelPlan = "keep" | "relabel" | "busy" | "in_econt" | "unknown";

/** accepted: Econt says it has the parcel (sendTime); null = unknown (only asked when a label exists). */
export function parcelEditPlan(p: ParcelState, accepted: boolean | null): ParcelPlan {
  if (p.status === "cancelled") return "keep";
  if (p.status !== "pending" || p.tracking_number || p.handed_over_at) return "in_econt";
  if (p.econt_label_status === "pending") return "busy";
  if (p.econt_label_status === "created" && p.econt_shipment_number) return accepted === null ? "unknown" : accepted ? "in_econt" : "relabel";
  return "keep";
}

/** The order is already out (status) without any parcel row: treated as in Econt. */
export const ORDER_GONE = new Set(["shipped", "completed", "returning", "returned", "restocked"]);
