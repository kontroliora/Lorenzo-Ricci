// Econt товарителници (owner, 27.11.2026) - the PURE part: no server or Next imports, so the tests run it as is.
// Builds the LabelService.createLabel body from an order, picks the Econt account, matches a CHRONOBG office text to Econt's
// office list and turns Econt's error tree into one readable Bulgarian line. lib/econt-shipping.ts does the I/O.

import { hasCardMoney, cardMoneyMissing } from "./payments";
import { isCollectionLine } from "./partner/orders";
import { orderGroups, splitOrder, type SplitOrder } from "./shipment-split";
import { validEmail, type AddressShape } from "./econt-address";
import { labelContents, CONTENTS_FALLBACK } from "./label-contents";

// ── Constants ────────────────────────────────────────────────────────────────

/** Default parcel weight per product type, kg. A line we cannot classify counts as a watch (the heavier, safe side). */
export const LABEL_WEIGHT_KG = {
  watch: 0.5,
  jewellery: 0.2,
  leather_small: 0.3,   // wallets, cardholders
  bag: 1.0,
  unknown: 0.5,
} as const;
export const LABEL_MIN_WEIGHT_KG = 0.2;
export const LABEL_DESCRIPTION = CONTENTS_FALLBACK;   // only when the kind of a product is unknown (lib/label-contents.ts)
export const LABEL_PACK_COUNT = 1;

export type EcontAccount = "lorenzo-ricci" | "chronobg" | "partner";
export const ACCOUNT_LABEL: Record<EcontAccount, string> = { "lorenzo-ricci": "Lorenzo Ricci", chronobg: "CHRONOBG", partner: "партньора" };

// ── Order shape the builder needs ───────────────────────────────────────────

type Line = { slug?: string; name?: string; quantity?: number; qty?: number; gift?: boolean; price?: number };
export type LabelOrder = {
  id: number;
  order_ref?: string | null;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  city?: string | null;
  post_code?: string | null;
  address?: string | null;
  courier?: string | null;
  shipping_method?: string | null;
  econt_office_code?: string | null;
  items?: Line[] | null;
  total?: number | null;
  status?: string | null;
  source_site?: string | null;
  external_order_id?: string | null;   // the storefront's own order number (CHRONOBG): what its customer knows
  ship_country?: string | null;
  is_international?: boolean | null;
  excluded_from_stock?: boolean | null;
  payment_method?: string | null;
  payment_status?: string | null;
  stripe_payment_intent?: string | null;
  /** A parcel of the order (order_shipments): its own cash-on-delivery amount (may be 0 for a part that is only a gift). */
  cod_override?: number | null;
  /** Lorenzo Ricci COD: false = WE pay the delivery of this parcel (the cheaper parcel of a mixed order, lib/shipment-split.ts);
   *  anything else = the receiver pays it (paymentReceiverMethod "cash"). Card: always us. */
  receiver_pays?: boolean | null;
};

/** slug -> category ("watches", "jewellery", "bracelet", "necklace", "wallets", "cardholders", "bags"). Fed by the server. */
export type CategoryOf = (slug: string) => string | undefined;

const qtyOf = (l: Line) => Math.max(1, Number(l.quantity ?? l.qty ?? 1) || 1);

export function lineWeight(l: Line, categoryOf: CategoryOf): number {
  const cat = l.slug ? categoryOf(l.slug) : undefined;
  if (cat === "watches") return LABEL_WEIGHT_KG.watch;
  if (cat === "jewellery" || cat === "bracelet" || cat === "necklace" || isCollectionLine(l)) return LABEL_WEIGHT_KG.jewellery;
  if (cat === "wallets" || cat === "cardholders") return LABEL_WEIGHT_KG.leather_small;
  if (cat === "bags") return LABEL_WEIGHT_KG.bag;
  return LABEL_WEIGHT_KG.unknown;
}

/** Parcel weight: every line (gifts too - they are in the box) x its quantity, at least LABEL_MIN_WEIGHT_KG, 2 decimals. */
export function orderWeight(o: Pick<LabelOrder, "items">, categoryOf: CategoryOf): number {
  const lines = (o.items ?? []).filter((l) => l && typeof l === "object");
  const kg = lines.reduce((s, l) => s + lineWeight(l, categoryOf) * qtyOf(l), 0);
  return Math.round(Math.max(LABEL_MIN_WEIGHT_KG, kg || LABEL_WEIGHT_KG.unknown) * 100) / 100;
}

/** Every paid line is a women's-collection piece (the partner's order). */
export function isJewelleryOnly(o: Pick<LabelOrder, "items">): boolean {
  // the ONE rule (lib/shipment-split.ts): every line (gifts too) is of the new collection
  const g = orderGroups(o);
  return g.length === 1 && g[0] === "partner";
}

// ── Sender groups (table shipping_senders, supabase/shipping_senders.sql) ─────
// Which sender (office + person) and which Econt account an order ships from. Mixed orders (watch + jewellery) are "main".
export type SenderGroup = "main" | "womens_jewelry" | "chronobg";
export const SENDER_GROUPS: { key: SenderGroup; label: string }[] = [
  { key: "main", label: "Основни (всичко без само дамски бижута)" },
  { key: "womens_jewelry", label: "Само дамски бижута" },
  { key: "chronobg", label: "CHRONOBG" },
];
export type DbAccount = "lr" | "chronobg" | "partner";
export type SenderRow = {
  sender_group: SenderGroup;
  econt_office_code: string | null;
  sender_name: string | null;
  sender_phone: string | null;
  econt_account: DbAccount;
  updated_by?: string | null;
  updated_at?: string | null;
};

export function senderGroupOf(o: Pick<LabelOrder, "source_site" | "items">): SenderGroup {
  if (o.source_site === "chronobg") return "chronobg";
  return isJewelleryOnly(o) ? "womens_jewelry" : "main";
}

/** The sender of ONE parcel (order_shipments.ship_group): Деивид's parcel = womens_jewelry, Коко's = main (CHRONOBG: its own). */
export function senderGroupOfShipment(o: Pick<LabelOrder, "source_site">, shipGroup: "partner" | "fulfillment"): SenderGroup {
  if (o.source_site === "chronobg") return "chronobg";
  return shipGroup === "partner" ? "womens_jewelry" : "main";
}

export const accountOfDb = (a: string | null | undefined): EcontAccount => (a === "chronobg" ? "chronobg" : a === "partner" ? "partner" : "lorenzo-ricci");
export const dbOfAccount = (a: EcontAccount): DbAccount => (a === "lorenzo-ricci" ? "lr" : a);

export const NO_SENDER = "Няма зададен подател за тази група";

/** Why this group's row cannot be used (never a fallback to another group), or null. */
export function senderProblem(group: SenderGroup, row: SenderRow | null | undefined): string | null {
  const label = SENDER_GROUPS.find((g) => g.key === group)?.label ?? group;
  if (!row || !String(row.econt_office_code ?? "").trim()) return `${NO_SENDER} („${label}“): липсва офис.`;
  if (!String(row.sender_name ?? "").trim()) return `${NO_SENDER} („${label}“): липсва лице за контакт (име и фамилия).`;
  if (!String(row.sender_phone ?? "").replace(/\D/g, "")) return `${NO_SENDER} („${label}“): липсва телефон на лицето за контакт.`;
  if (group === "chronobg" && row.econt_account !== "chronobg") return `Групата CHRONOBG трябва да е от акаунта на CHRONOBG.`;
  return null;
}

/** Office delivery (vs. door). The checkout writes courier 'econt' / 'home'; chronobg is always office. */
export function isOfficeDelivery(o: Pick<LabelOrder, "courier" | "shipping_method" | "source_site">): boolean {
  if (o.source_site === "chronobg") return true;
  if (o.courier === "home") return false;
  if (o.courier === "econt") return true;
  return !/адрес/i.test(String(o.shipping_method ?? ""));
}

// ── Another courier's office / locker in the address (owner, 02.12.2026) ──
// A hand-typed address that names Speedy, Box Now, DPD... is NOT an Econt office: a label made from it would go to whatever Econt
// office happens to share a word with it. Such an order gets a clear error ("Опитай пак" after an Econt office is chosen), never a label.
// whole words only ("Douglas" is not GLS, "дпд" inside a longer word is not DPD); \b does not see Cyrillic, hence the look-arounds
const OTHER_COURIER = /(?<![\p{L}\p{N}])(спиди|speedy|box\s*now|боксн?ау|бокс\s*нау|dpd|дпд|gls|cargus|sameday|евро\s*шипинг|euro\s*shipping|evropat|европат|лео\s*експрес|leo\s*express|city\s*express|сити\s*експрес)(?![\p{L}\p{N}])/iu;
export const OTHER_COURIER_ERROR = "Адресът е на офис/автомат на друг куриер (не на Еконт)";

/** The courier named in the address text, or null. Only the typed text counts: an office chosen from Econt's list is always Econt. */
export function otherCourierIn(o: Pick<LabelOrder, "address" | "shipping_method">): string | null {
  const m = `${o.address ?? ""} ${o.shipping_method ?? ""}`.match(OTHER_COURIER);
  return m ? m[1] : null;
}

/** The office code: the column, else the "(код 1234)" the checkout writes into the address. */
export function officeCodeOf(o: Pick<LabelOrder, "econt_office_code" | "address">): string | null {
  const c = String(o.econt_office_code ?? "").trim();
  if (c) return c;
  const m = String(o.address ?? "").match(/\(код\s*(\d{3,6})\)/i);
  return m ? m[1] : null;
}

/** Cash on delivery: the whole total, unless the money is already in Stripe (card / Revolut Pay through Stripe). */
export function codAmountOf(o: LabelOrder): number {
  if (hasCardMoney(o)) return 0;
  if (o.cod_override != null) return Math.round((Number(o.cod_override) || 0) * 100) / 100;
  return Math.round((Number(o.total) || 0) * 100) / 100;
}

// ── Why an order may NOT get a label (checked on the server, not only in the UI) ──

/** The order is not one to ship with Econt at all right now (not confirmed, Romanian, international, fake): skipped quietly. Every
 *  OTHER reason of labelBlockReason (no phone, no name, card money missing, COD 0...) is a real problem the team must see. */
export function notForEcont(o: LabelOrder): string | null {
  const ref = o.order_ref ?? `#${o.id}`;
  if (o.status === "cancelled") return `Поръчка ${ref} е отказана/анулирана: товарителница не се създава.`;
  if (o.status !== "confirmed") return `Поръчка ${ref} не е потвърдена (статус „${o.status ?? "—"}“): товарителница се прави само за потвърдени.`;
  if (o.ship_country === "RO" || String(o.order_ref ?? "").startsWith("LRRO-")) return `Поръчка ${ref} е румънска: тя не се изпраща с Еконт.`;
  if (o.is_international) return `Поръчка ${ref} е международна: не се изпраща с Еконт.`;
  if (o.excluded_from_stock) return `Поръчка ${ref} е маркирана като фалшива/тестова.`;
  return null;
}

export function labelBlockReason(o: LabelOrder): string | null {
  const ref = o.order_ref ?? `#${o.id}`;
  if (o.status === "cancelled") return `Поръчка ${ref} е отказана/анулирана: товарителница не се създава.`;
  if (o.status !== "confirmed") return `Поръчка ${ref} не е потвърдена (статус „${o.status ?? "—"}“): товарителница се прави само за потвърдени.`;
  if (o.ship_country === "RO" || String(o.order_ref ?? "").startsWith("LRRO-")) return `Поръчка ${ref} е румънска: тя не се изпраща с Еконт.`;
  if (o.is_international) return `Поръчка ${ref} е международна: не се изпраща с Еконт.`;
  if (o.excluded_from_stock) return `Поръчка ${ref} е маркирана като фалшива/тестова.`;
  if (o.payment_status === "refunded") return `Плащането на ${ref} е върнато в Stripe: не изпращай.`;
  if (cardMoneyMissing(o)) return `СТОП: ${ref} е с плащане с карта, но плащане няма. Провери в Stripe.`;
  if (!String(o.name ?? "").trim()) return `Поръчка ${ref} няма име на получател.`;
  if (!String(o.phone ?? "").replace(/\D/g, "")) return `Поръчка ${ref} няма телефон на получател.`;
  if (!hasCardMoney(o) && o.cod_override == null && codAmountOf(o) <= 0) return `Поръчка ${ref} е с наложен платеж, но сумата е 0.`;
  return null;
}

// ── The cash-on-delivery guard (owner, 02.12.2026): the label's amount must be what the order (or its parcel) says ──
// Recomputed from the order AS IT IS NOW (lib/shipment-split.ts splitOrder), so a parcel whose stored amount went stale (the order was
// edited after the parcel was made) never reaches Econt. Card = 0. One parcel = the whole total; two = their amounts add up to it.
const cents = (n: unknown) => Math.round((Number(n) || 0) * 100);
export function codMismatch(
  o: LabelOrder & SplitOrder,
  parcel: { ship_group: "partner" | "fulfillment"; cod_amount: number | string; shipping_amount?: number | string | null; mixed: boolean },
  label: Record<string, unknown>,
): string | null {
  const ref = o.order_ref ?? `#${o.id}`;
  const services = (label.services ?? null) as { cdAmount?: number; cdCurrency?: string } | null;
  const inLabel = cents(services?.cdAmount ?? 0);
  const eur = (c: number) => `€${(c / 100).toFixed(2)}`;
  const bad = (why: string) => `Наложеният платеж не съвпада (${ref}): ${why}. Товарителница НЕ е създадена: провери сумата на поръчката.`;
  if (services?.cdAmount != null && String(services.cdCurrency ?? "") !== "EUR") return bad(`валутата е ${services.cdCurrency ?? "—"}, а трябва EUR`);
  // the lines store "€" (checkout) or "EUR"; anything else (RON, BGN, лв) is not this label's money
  const isEur = (c: unknown) => c == null || c === "" || ["€", "EUR", "EURO"].includes(String(c).trim().toUpperCase());
  const foreign = (o.items ?? []).find((l) => l && !isEur((l as { currency?: string }).currency));
  if (foreign) return bad(`ред „${(foreign as { name?: string }).name ?? "—"}“ е във валута ${(foreign as { currency?: string }).currency}`);
  const parts = splitOrder(o);
  const fresh = parts.find((p) => p.group === parcel.ship_group);
  if (!fresh) return bad("тази пратка вече не отговаря на продуктите в поръчката");
  if (parts.length !== (parcel.mixed ? 2 : 1)) return bad(`поръчката сега е ${parts.length === 2 ? "смесена (2 пратки)" : "с 1 пратка"}, а пратката е направена ${parcel.mixed ? "като смесена" : "като единична"}`);
  if (hasCardMoney(o)) return inLabel === 0 ? null : bad(`платена е с карта, а в товарителницата има ${eur(inLabel)}`);
  const total = cents(o.total);
  const sum = parts.reduce((s, p) => s + cents(p.cod), 0);
  if (sum !== total) return bad(`пратките са общо ${eur(sum)}, а поръчката е ${eur(total)}`);
  // the GOODS of the parcel must be what the order says now (which parcel carries the delivery fee may move: mixed orders, 02.12.2026)
  const storedGoods = cents(labelCodOf(parcel)), freshGoods = cents(labelCodOf({ cod_amount: fresh.cod, shipping_amount: fresh.shipping }));
  if (storedGoods !== freshGoods) return bad(`пратката е записана със стока за ${eur(storedGoods)}, а по поръчката сега е ${eur(freshGoods)}`);
  const fee = cents(parcel.shipping_amount);
  if (parcel.mixed && fee !== 0 && fee !== cents(fresh.shipping + (parts.find((p) => p !== fresh)?.shipping ?? 0))) return bad(`пратката носи доставка ${eur(fee)}, а доставката на поръчката е ${eur(cents(o.shipping_cost))}`);
  // Lorenzo Ricci: the label collects the GOODS only (the receiver pays the delivery to Econt): the parcel's amount minus its fee
  const lr = o.source_site !== "chronobg";
  const want = lr ? cents(labelCodOf({ cod_amount: fresh.cod, shipping_amount: fresh.shipping })) : cents(fresh.cod);
  if (inLabel !== want) return bad(`в товарителницата е ${eur(inLabel)}, а трябва ${eur(want)}${lr ? " (стоката, без доставката)" : ""}`);
  const wantTotal = lr ? total - cents(Math.min(Number(o.total) || 0, Number(o.shipping_cost) || 0)) : total;
  if (!parcel.mixed && inLabel !== wantTotal) return bad(`в товарителницата е ${eur(inLabel)}, а трябва ${eur(wantTotal)}${lr ? " (сумата на поръчката без доставката)" : ""}`);
  return null;
}

// ── Sender ──────────────────────────────────────────────────────────────────

/** The sender printed on every label of OUR Econt account (owner, 02.12.2026): always the company, never Коко / Деивид by name. */
export const OUR_COMPANY = "Лоренцо Ричи ЕООД";

/**
 * Who pays Econt on a Lorenzo Ricci label (owner, 02.12.2026; the site and the checkout are unchanged):
 *  - cash on delivery: the RECEIVER pays the delivery (and the COD fee) to Econt, explicitly (paymentReceiverMethod "cash"), and the
 *    COD is the GOODS only (the parcel's amount minus its delivery fee, e.g. €104 instead of €109): the customer never pays it twice.
 *  - paid by card: the card already took the €5, so the SENDER (our account) pays: no payer field (Econt's default is the sender:
 *    tried on demo.econt.com, sender 5.21 / receiver 0; "credit" needs a contract client number), COD 0.
 *  Both are checked on Econt's own answer to "validate" (no label made) before "create" (payerProblem). CHRONOBG: untouched.
 */
export const RECEIVER_PAYS_COD = "cash";

/** The COD to put on a Lorenzo Ricci label: the goods of the parcel (its amount minus its delivery fee); 0 when paid by card. */
export function labelCodOf(parcel: { cod_amount: number | string; shipping_amount?: number | string | null }): number {
  const cod = Number(parcel.cod_amount) || 0;
  if (cod <= 0) return 0;
  return Math.max(0, Math.round((cod - (Number(parcel.shipping_amount) || 0)) * 100) / 100);
}

/** null when Econt's answer to "validate" matches the rule above; else why the label is not made. */
export function payerProblem(answer: unknown, sourceSite: string | null | undefined, cod: number, receiverPays = true): string | null {
  if (sourceSite === "chronobg") return null;
  const l = ((answer ?? {}) as { label?: { receiverDueAmount?: unknown; senderDueAmount?: unknown } }).label ?? {};
  const receiver = Number(l.receiverDueAmount ?? 0) || 0, sender = Number(l.senderDueAmount ?? 0) || 0;
  // the cheaper parcel of a mixed COD order (owner, 02.12.2026): we pay its delivery, the customer pays it only on the other one
  // and "Безплатна доставка" on a hand-made order (owner, 05.12.2026): we pay, the customer pays only the goods
  if (cod > 0 && !receiverPays) return receiver > 0.009 ? `Еконт иска от получателя €${receiver.toFixed(2)} за доставката, а тя тук е за наша сметка (безплатна доставка или по-евтината пратка на смесена поръчка): товарителница не се прави. Кажи на Давид.` : null;
  if (cod > 0 && sender > 0.009) return `Еконт иска от нас €${sender.toFixed(2)} за доставката, а при наложен платеж я плаща получателят: товарителница не се прави. Кажи на Давид.`;
  if (cod <= 0 && receiver > 0.009) return `Еконт иска от получателя €${receiver.toFixed(2)} за доставката, а поръчката е платена с карта (плащаме ние): товарителница не се прави. Кажи на Давид.`;
  return null;
}

/**
 * A CHRONOBG label must carry NOTHING of Lorenzo Ricci (owner, 02.12.2026): not our company as sender, not one of our offices, not
 * Коко's / Деивид's name or phone as the contact person. `ours` = the sender rows of our own groups (main / womens_jewelry).
 */
export function chronobgSenderLeak(sender: { client: { name: string; phones?: string[] }; agent?: { name: string; phones: string[] } | null; officeCode: string }, ours: (SenderRow | null | undefined)[]): string | null {
  const digits = (p: unknown) => String(p ?? "").replace(/\D/g, "").replace(/^359/, "0");
  const norm = (t: unknown) => String(t ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  const bad = (why: string) => `CHRONOBG: ${why}. Товарителница не се прави - поправи групата CHRONOBG в „⚙ Подател по групи“.`;
  if (/лоренцо|lorenzo|ричи|ricci/i.test(sender.client.name)) return bad(`подателят „${sender.client.name}“ е Lorenzo Ricci - Еконт акаунтът на CHRONOBG трябва да е на неговата фирма`);
  const rows = ours.filter(Boolean) as SenderRow[];
  if (rows.some((r) => String(r.econt_office_code ?? "").trim() && String(r.econt_office_code).trim() === sender.officeCode)) return bad(`офисът ${sender.officeCode} е наш (Коко / Деивид)`);
  const agentPhone = digits(sender.agent?.phones?.[0]);
  const clientPhone = digits(sender.client.phones?.[0]);
  if (rows.some((r) => { const p = digits(r.sender_phone); return !!p && (p === agentPhone || p === clientPhone); })) return bad("телефонът е на Коко / Деивид");
  if (sender.agent && rows.some((r) => norm(r.sender_name) && norm(r.sender_name) === norm(sender.agent!.name))) return bad("лицето за контакт е Коко / Деивид");
  return null;
}

/** client = the company (ours: OUR_COMPANY; CHRONOBG / partner: their Econt profile); agent = the group's contact person (Коко / Деивид)
 *  who hands the parcel over (Econt "упълномощено лице", printed after the company: "Лоренцо Ричи ЕООД, К. Петров"); officeCode = the group's office. */
export type Sender = {
  client: { name: string; phones: string[]; email?: string };
  /** The account's agreement for paying the cash on delivery out BY BANK (Econt "CD…" number, services.cdPayOptionsTemplate).
   *  Owner 04.12.2026: every Lorenzo Ricci COD label must carry it, else Econt pays the money out in cash. */
  cdAgreement?: string | null;
  agent?: { name: string; phones: string[] } | null;
  officeCode: string;
};

// ── The createLabel body ────────────────────────────────────────────────────

export type BuildResult = { label: Record<string, unknown> } | { error: string };

/** A door address already matched to Econt's lists (lib/econt-address.ts): the place (Econt id, or the name when Econt does not serve
 *  it now) and one address shape. */
export type ResolvedAddress = { city: { id: number } | { name: string; postCode?: string }; shape: AddressShape };

/** officeCode: for office delivery, the resolved receiver office (already matched for chronobg). address: for door delivery, the
 *  address matched to Econt's lists; without it the typed city name + text go as they are (never the typed post code: a wrong one
 *  made Econt refuse the label, 04.12.2026). typeOf: slug -> subcategory (bracelet / necklace), else category: the contents text. */
export function buildLabel(o: LabelOrder, sender: Sender, categoryOf: CategoryOf, officeCode: string | null, address?: ResolvedAddress | null, typeOf: CategoryOf = categoryOf): BuildResult {
  const blocked = labelBlockReason(o);
  if (blocked) return { error: blocked };
  if (!sender.officeCode) return { error: NO_SENDER };

  const label: Record<string, unknown> = {
    senderClient: sender.client,
    ...(sender.agent ? { senderAgent: sender.agent } : {}),
    senderOfficeCode: sender.officeCode,
    receiverClient: {
      name: String(o.name).trim(),
      phones: [String(o.phone).trim()],
      // the e-mail is never required by Econt: a broken one ("name@gmail") is left out, never a refused label (owner, 04.12.2026)
      ...(validEmail(o.email) ? { email: validEmail(o.email)! } : {}),
    },
    packCount: LABEL_PACK_COUNT,
    shipmentType: "PACK",
    weight: orderWeight(o, categoryOf),
    shipmentDescription: labelContents(o.items, typeOf),
    // printed on the label (Koko matches box <-> order); a CHRONOBG label carries CHRONOBG's own order number, never ours
    orderNumber: o.source_site === "chronobg" && String(o.external_order_id ?? "").trim() ? String(o.external_order_id).trim() : (o.order_ref ?? String(o.id)),
  };

  if (isOfficeDelivery(o)) {
    if (!officeCode) return { error: `Липсва офис на Еконт за поръчка ${o.order_ref ?? o.id}.` };
    label.receiverOfficeCode = officeCode;
  } else {
    const city = String(o.city ?? "").trim();
    const street = String(o.address ?? "").trim();
    if (!city || !street) return { error: `Непълен адрес за доставка (град: „${city || "—"}“, адрес: „${street || "—"}“).` };
    label.receiverAddress = address
      ? { city: { country: { code3: "BGR" }, ...address.city }, ...address.shape }
      : { city: { country: { code3: "BGR" }, name: city }, other: street };
    label.holidayDeliveryDay = "workday";   // Econt asks "which day" for door delivery before a holiday/weekend
  }

  const cod = codAmountOf(o);
  if (cod > 0) label.services = { cdAmount: cod, cdType: "get", cdCurrency: "EUR", ...(String(sender.cdAgreement ?? "").trim() ? { cdPayOptionsTemplate: String(sender.cdAgreement).trim() } : {}) };
  // Our bank-payout agreement is "по департамент": Econt wants a packing list (опис) with it (live, 04.12.2026). One entry per piece,
  // prices spread so they add up to the COD to the cent; gifts at 0.
  if (cod > 0 && String(sender.cdAgreement ?? "").trim() && o.source_site !== "chronobg") {
    label.packingListType = "digital";
    label.packingList = packingListOf(o, cod, categoryOf);
  }
  // "Преглед" и "Тест" (owner, 04.12.2026, МНОГО ВАЖНО): every Lorenzo Ricci label with cash on delivery may be opened AND tried before
  // paying (Econt: payAfterAccept / payAfterTest); paid by card: "Преглед". Checked again before Econt is asked (pregledProblem).
  if (o.source_site !== "chronobg") {
    // owner 04.12.2026 (rule 1, без изключение): BOTH on every LR label - COD, card / Revolut Pay, €0 рекламация, mixed, office, door
    label.payAfterAccept = true;
    label.payAfterTest = true;
    // SMS от Еконт до получателя (owner 07.12.2026, задължително): services.smsNotification (Econt: "SMS_NOTIFICATION", ~€0.11, paid by
    // whoever pays the delivery). The top-level label.smsNotification is IGNORED by Econt (demo 07.12.2026): it must be in services.
    label.services = { ...((label.services as Record<string, unknown> | undefined) ?? {}), smsNotification: true };
  }
  // cash on delivery: the receiver pays the delivery + COD fee to Econt (card: no field = the sender pays). CHRONOBG: untouched.
  // a mixed order's cheaper parcel (receiver_pays false): no field = we pay it (owner, 02.12.2026)
  if (cod > 0 && o.source_site !== "chronobg" && o.receiver_pays !== false) label.paymentReceiverMethod = RECEIVER_PAYS_COD;
  return { label };
}

// ── "Преглед" и "Тест" (owner, 04.12.2026) ─────────────────────────────────────
/** Labels the panel made before this time were made WITHOUT Преглед / Тест (the fields were never sent before 04.12.2026). */
export const PREGLED_SINCE = Date.parse("2026-12-04T10:05:42Z");   // 809ba39 went live: labels from then on carry them
export const PREGLED_MISSING = "СТОП: товарителница без „Преглед“ и „Тест“: не се създава.";
export const PREGLED_IGNORED = "Еконт не позволява „Преглед“ и „Тест“ за този адрес (Еконтомат): товарителница не се прави. Звънни на клиента да избере офис на Еконт (не Еконтомат) и натисни „Опитай пак“.";
/** Until this time labels WITHOUT cash on delivery (card / Revolut / €0) were made with "Преглед" only, no "Тест". Set to the deploy. */
export const TEST_ALL_SINCE = Date.parse("2026-12-04T11:00:00Z");
/** Labels with cash on delivery made before this were made WITHOUT the bank-payout agreement (8f6ef1c went live 15:28:02 UTC). */
export const BANK_SINCE = Date.parse("2026-12-04T15:28:02Z");

/** The last check before Econt is asked: a Lorenzo Ricci COD label must ask for both; card: "Преглед". null = fine. */
export function pregledProblem(label: Record<string, unknown>, sourceSite: string | null | undefined): string | null {
  if (sourceSite === "chronobg") return null;
  return label.payAfterAccept === true && label.payAfterTest === true ? null : PREGLED_MISSING;
}

/** Econt's answer says it dropped Преглед / Тест (payAfterAcceptIgnored: Еконтомат). A COD label is then not made.
 *  paidOnline (owner 05.12.2026): paid by card / Revolut Pay = no money to collect -> an Еконтомат is fine, the label is made. */
export function pregledIgnored(answer: unknown, label: Record<string, unknown>, sourceSite: string | null | undefined, paidOnline = false): string | null {
  if (sourceSite === "chronobg") return null;
  const why = String((answer as { payAfterAcceptIgnored?: unknown } | null)?.payAfterAcceptIgnored ?? "").trim();
  if (!why) return null;
  const cod = Number((label.services as { cdAmount?: unknown } | undefined)?.cdAmount ?? 0) || 0;
  return paidOnline && cod <= 0 ? null : PREGLED_IGNORED;
}

/** The опис of a COD parcel: one entry per piece (count 1), its share of the COD by list price, to the cent; gifts at 0. */
export type PackingEntry = { inventoryNum: string; description: string; weight: number; count: number; price: number };
export function packingListOf(o: Pick<LabelOrder, "items">, cod: number, categoryOf: CategoryOf): PackingEntry[] {
  const pieces: { slug: string; name: string; w: number; list: number }[] = [];
  for (const l of (o.items ?? []).filter((x) => x && typeof x === "object")) {
    const q = qtyOf(l);
    for (let i = 0; i < q; i++) pieces.push({ slug: String(l.slug ?? ""), name: String(l.name ?? "Аксесоари").slice(0, 80), w: lineWeight(l, categoryOf), list: l.gift ? 0 : Math.max(0, Number(l.price) || 0) });
  }
  const cents = Math.round(cod * 100);
  const paid = pieces.filter((p) => p.list > 0);
  if (!paid.length) return [{ inventoryNum: "", description: LABEL_DESCRIPTION, weight: LABEL_WEIGHT_KG.unknown, count: 1, price: cents / 100 }];
  const sumList = paid.reduce((t, p) => t + p.list, 0);
  let left = cents;
  const share = new Map<object, number>();
  paid.forEach((p, i) => { const c = i === paid.length - 1 ? left : Math.round((cents * p.list) / sumList); share.set(p, c); left -= c; });
  return pieces.map((p) => ({ inventoryNum: p.slug, description: p.name, weight: Math.round(p.w * 100) / 100, count: 1, price: (share.get(p) ?? 0) / 100 }));
}

// ── THE central check (owner 04.12.2026, rule 3) ───────────────────────────────
// Every Lorenzo Ricci label passes here right before Econt is asked (validate) AND right before "create". Anything wrong = the label
// is NOT made and the parcel is red in the panel. Pure: the facts come from the caller, independent of how the label was built.
export type PayloadContext = {
  sourceSite: string | null | undefined;
  account: EcontAccount;
  /** the sender office of the parcel's group as stored now (shipping_senders): Коко = main, Деивид = womens_jewelry */
  expectedOffice: string;
  /** money already taken online (card / Revolut Pay through Stripe): no cash on delivery, WE pay the delivery */
  paidOnline: boolean;
  /** cash on delivery this parcel must collect: its goods (parcel amount minus its delivery fee); 0 = nothing to collect */
  expectedCod: number;
  /** COD: the customer pays the delivery to Econt (false only for the cheaper parcel of a mixed order and "Безплатна доставка") */
  receiverPays: boolean;
  /** our bank-payout agreement for cash on delivery (Econt "CD…"); a COD label without exactly this one is refused */
  cdAgreement: string | null;
  /** agreements of OTHER accounts (CHRONOBG): never on a Lorenzo Ricci label */
  foreignAgreements?: string[];
};

/** owner 11.12.2026: the words of a stop because the COD would not be paid out by bank */
export const NP_NOT_BANK = "НП не е по банка — товарителницата е спряна";

export function validateEcontPayload(label: Record<string, unknown>, ctx: PayloadContext): string[] {
  if (ctx.sourceSite === "chronobg") return [];   // CHRONOBG: its own rules (chronobgSenderLeak)
  const bad: string[] = [];
  const c = (n: unknown) => Math.round((Number(n) || 0) * 100);
  if (label.payAfterAccept !== true || label.payAfterTest !== true) bad.push("няма „Преглед“ и „Тест“");
  if ((label.services as { smsNotification?: unknown } | undefined)?.smsNotification !== true) bad.push("няма SMS от Еконт до получателя");
  const client = (label.senderClient ?? {}) as { name?: string };
  const norm = (t: unknown) => String(t ?? "").toUpperCase().replace(/[„“"'»«]/g, "").replace(/\s+/g, " ").trim();
  if (ctx.account === "lorenzo-ricci" && norm(client.name) !== norm(OUR_COMPANY)) bad.push(`подателят е „${client.name ?? "—"}“, а трябва „${OUR_COMPANY}“`);
  if (!String(ctx.expectedOffice ?? "").trim() || String(label.senderOfficeCode ?? "") !== String(ctx.expectedOffice).trim()) bad.push(`офисът на подателя е ${String(label.senderOfficeCode ?? "—")}, а за тази група е ${ctx.expectedOffice || "—"}`);
  const sv = (label.services ?? null) as { cdAmount?: number; cdCurrency?: string; cdType?: string } | null;
  const cod = c(sv?.cdAmount);
  const payer = label.paymentReceiverMethod;
  if (ctx.paidOnline) {
    if (cod !== 0) bad.push(`платена онлайн, а има наложен платеж €${(cod / 100).toFixed(2)}`);
    if (payer != null) bad.push("платена онлайн, а доставката е за получателя (трябва за наша сметка)");
  } else if (c(ctx.expectedCod) <= 0) {
    if (cod !== 0) bad.push(`без сума за събиране, а има наложен платеж €${(cod / 100).toFixed(2)}`);
    if (payer != null) bad.push("без наложен платеж, а доставката е за получателя (трябва за наша сметка)");
  } else {
    if (cod !== c(ctx.expectedCod)) bad.push(`наложеният платеж е €${(cod / 100).toFixed(2)}, а трябва €${(c(ctx.expectedCod) / 100).toFixed(2)} (стоката)`);
    // owner 04.12.2026: the money is paid out BY BANK under our agreement, never in cash
    const tpl = String((sv as { cdPayOptionsTemplate?: string } | null)?.cdPayOptionsTemplate ?? "").trim();
    if (!String(ctx.cdAgreement ?? "").trim()) bad.push(`${NP_NOT_BANK}: няма банков шаблон за НП (Еконт профилът / ECONT_LR_CD_AGREEMENT)`);
    else if (tpl !== String(ctx.cdAgreement).trim()) bad.push(tpl ? `${NP_NOT_BANK}: шаблонът за НП е ${tpl}, а трябва ${ctx.cdAgreement}` : `${NP_NOT_BANK}: без банковия шаблон Еконт би изплатил парите в брой`);
    if (tpl && (ctx.foreignAgreements ?? []).map((x) => x.trim()).includes(tpl)) bad.push(`споразумението ${tpl} е на друг акаунт (CHRONOBG)`);
    const pl = Array.isArray(label.packingList) ? (label.packingList as PackingEntry[]) : [];
    const plSum = pl.reduce((t, e) => t + c(e.price) * (Number(e.count) || 0), 0);
    if (!pl.length) bad.push("няма опис (споразумението по департамент го изисква)");
    else if (plSum !== cod) bad.push(`описът е за €${(plSum / 100).toFixed(2)}, а наложеният платеж е €${(cod / 100).toFixed(2)}`);
    if (sv?.cdCurrency !== "EUR" || sv?.cdType !== "get") bad.push("наложеният платеж не е в EUR / за събиране");
    if (ctx.receiverPays && payer !== RECEIVER_PAYS_COD) bad.push("наложен платеж, а доставката НЕ е за получателя");
    if (!ctx.receiverPays && payer != null) bad.push("доставката на тази пратка е за наша сметка (безплатна доставка / смесена поръчка), а е сложена за получателя");
  }
  const rc = (label.receiverClient ?? {}) as { name?: string; phones?: string[] };
  if (!String(rc.name ?? "").trim() || !String(rc.phones?.[0] ?? "").replace(/\D/g, "")) bad.push("липсва име или телефон на получателя");
  if (!label.receiverOfficeCode && !label.receiverAddress) bad.push("липсва офис или адрес на получателя");
  return bad;
}
export const payloadProblemText = (bad: string[]) => `СТОП, проверка преди Еконт: ${bad.join("; ")}. Товарителница не е създадена. Кажи на Давид.`;

// ── Econt errors -> one Bulgarian line ──────────────────────────────────────

type EcontErr = { type?: string; message?: string; innerErrors?: EcontErr[] };

export function econtErrorText(e: unknown): string {
  const parts: string[] = [];
  const walk = (x: EcontErr | undefined, prefix: string) => {
    if (!x) return;
    const msg = String(x.message ?? "").trim().replace(/:\s*$/, "");
    const here = [prefix, msg].filter(Boolean).join(": ").trim();
    const inner = Array.isArray(x.innerErrors) ? x.innerErrors : [];
    if (!inner.length) { if (here) parts.push(here); return; }
    for (const i of inner) walk(i, here);
  };
  walk(e as EcontErr, "");
  const text = [...new Set(parts)].join("; ").replace(/\s+/g, " ").trim();
  return text ? `Еконт: ${text}` : "Еконт върна грешка без описание.";
}

// ── CHRONOBG office text -> Econt office code ───────────────────────────────

export type OfficeRow = { c: string; n: string; e?: string; a?: string; i: number; t?: string };
export type CityRow = { i: number; n: string; e?: string };

// Words that say nothing about WHICH office ("Офис на Еконт гр. Варна ..."). Tokens, because \b does not see Cyrillic.
const OFFICE_STOP = new Set(["офис", "еконт", "econt", "office", "еконтомат", "автомат", "на", "гр", "град", "до"]);
export const normOffice = (s: string): string =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter((w) => w && !OFFICE_STOP.has(w))
    .join(" ");

/** One office for (city, text), or null when none / more than one fit. An office code inside the text wins. */
export function matchOffice(city: string | null | undefined, text: string | null | undefined, offices: OfficeRow[], cities: CityRow[]): string | null {
  const t = String(text ?? "");
  if (OTHER_COURIER.test(t)) return null;   // another courier's office is never matched to an Econt one
  const nCity = normOffice(city ?? "");
  const cityIds = new Set(cities.filter((c) => nCity && (normOffice(c.n) === nCity || normOffice(c.e ?? "") === nCity)).map((c) => c.i));

  // A number is an office code only when the text SAYS so ("код 1164", "офис №1164", "office 1164") - a bare number is a street /
  // block number ("ул. Шипка 1164") - only one such code may be there, and when the order names a known city it must be in it.
  const codes = [...t.matchAll(/(?:код|code|офис|office|№)\s*[:№#]?\s*(\d{3,6})(?!\d)/giu)].map((m) => m[1]);
  if (new Set(codes).size === 1) {
    const hit = offices.find((o) => o.c === codes[0]);
    if (hit && (!cityIds.size || cityIds.has(hit.i))) return hit.c;
  }

  const nText = normOffice(t);
  if (!nText) return null;
  const pool = cityIds.size ? offices.filter((o) => cityIds.has(o.i)) : offices;

  // The office name with and without the city prefix ("Варна Аспарухово" / "Аспарухово").
  const names = (o: OfficeRow) => {
    const n = normOffice(o.n);
    const out = new Set([n]);
    if (nCity && n.startsWith(nCity + " ")) out.add(n.slice(nCity.length + 1));
    const e = normOffice(o.e ?? "");
    if (e) out.add(e);
    return [...out].filter(Boolean);
  };
  const textNoCity = nCity && nText.startsWith(nCity + " ") ? nText.slice(nCity.length + 1) : nText;

  const exact = pool.filter((o) => names(o).some((n) => n === nText || n === textNoCity));
  if (exact.length === 1) return exact[0].c;
  if (exact.length > 1) return null;
  // "contains" is only a guess: allowed inside the order's own city, never across the whole country
  if (!cityIds.size) return null;
  const contains = pool.filter((o) => names(o).some((n) => n.length >= 4 && (nText.includes(n) || n.includes(textNoCity) && textNoCity.length >= 4)));
  return contains.length === 1 ? contains[0].c : null;
}
