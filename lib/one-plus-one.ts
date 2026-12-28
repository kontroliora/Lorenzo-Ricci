// "1+1 groups": buy two products of a group, the cheaper one is free (3 -> pay 2, 4 -> pay 2, ...). ONE place for the rule, so
// the carts, the product pages, /api/order, /api/order-ro, Stripe, the e-mails and the panel all compute the same numbers.
// Pure (no React, no server imports, no catalog import): a group is just a set of product slugs plus its switches and wording.
//
//   - every group is counted on its own, never mixed: 1 cardholder + 1 item of another group = no 1+1;
//   - the 1+1 is part of the cart's "set discounts" (lib/bundles.ts calcBundleDiscount, lib/ro/pricing.ts roBundleDiscount), so
//     free delivery (judged on the goods after it) and the card -5% (taken after it, same €25 cap) follow automatically;
//   - a group's items never take a promo code (the 1+1 is their promotion);
//   - `fixedPrice`: while the group runs, every product of it sells at this EUR price with NO struck-through price (EU Omnibus:
//     not a sale) - applied to the catalog in lib/products.ts. Turning the group off brings back the catalog's own prices.
//
//   - a group without `fixedPrice` (the jewellery: €109 / €115) keeps its catalog prices: two items cost the dearer one, and its
//     wording (`line`) gets no price. The product-page "add 2" button shows the pair's price (opoPairPrice).
//
// Adding a group: add an entry to ONE_PLUS_ONE_GROUPS - nothing else has to change.

import { NEW_COLLECTION_SLUGS, COLLECTION_PIECES } from "./new-collection";

export type OpoLang = "bg" | "ro";

export interface OnePlusOneGroup {
  id: string;
  slugs: ReadonlySet<string>;
  /** The on/off switch. false = the products sell at their catalog prices again and no 1+1 applies. */
  enabled: boolean;
  /** Optional last moment of the offer (ISO with offset, e.g. Sofia time "+02:00"). */
  endsAt?: string;
  /** EUR price of every product of the group while it runs (replaces price / originalPrice / sale badge). */
  fixedPrice?: number;
  /** true = the fixedPrice stays after the 1+1 is switched off (single items at that price, no struck price, no free second). */
  keepPriceWhenOff?: boolean;
  /** A group without a fixed price: the cheapest a pair can cost (its lowest price), for "2 от €109" in the top bar. */
  fromPrice?: number;
  /** "2 for X" instead of "the cheaper one free": every two units cost this EUR amount together (sale items included - the group's
   *  struck price is shown per pair, 2 x originalPrice). An odd unit pays its own price. EUR only: such a group is BG-only. */
  pairPrice?: number;
  /** true = sold only in twos on the site: the product page adds a pair, the checkout and /api/order refuse an odd count. */
  pairsOnly?: boolean;
  /** true = the BG shop only: the RO site (lei) never sees the group. */
  bgOnly?: boolean;
  text: Record<OpoLang, {
    badge: string;
    /** The line under the price; `price` is the group's fixed price formatted for the market (e.g. "€65" / "341 lei"). A group
     *  without a fixed price gets empty strings: its wording must not use them. */
    line: (price: { one: string; half: string }) => string;
    /** The cart's "Често поръчвано заедно" title while the cart holds this group: `odd` = the next item is free,
     *  `even` = two more and one of them is free. */
    crossSell: { odd: string; even: string };
    /** The home-page banner above the group's row: the badge, then this ("2 картодържателя ... за €65"). */
    banner: (price: { one: string }) => string;
    /** The banner's button (to the group's listing). */
    cta: string;
    /** The top black bar's line (desktop / phone). */
    bar: (price: { one: string }) => { desktop: string; mobile: string };
    /** Product page: the heading over the second-item picker. */
    pickTitle: string;
    /** Product page: the add button with a second item picked; `one` = what the two cost (the dearer one). */
    addPair: (price: { one: string }) => string;
    /** The short name under a picker / cart-nudge thumbnail. */
    shortName: (name: string) => string;
  }>;
}

// ─── Groups ──────────────────────────────────────────────────────────────────

/** SWITCH: true = cardholders at €65 with 1+1. false = no 1+1: each cardholder sells alone at €65 (keepPriceWhenOff), no struck
 *  price, no badge / banner / bar / second box. Off since 14.11.2026 (owner); it stays off after the watches' free cardholder
 *  ended on 19.12.2026. BG + RO (the RO price is the same €65 in lei). */
export const CARDHOLDER_ONE_PLUS_ONE = false;

/** SWITCH: true = the 2026 jewellery collection's 1+1 (its own group: never mixed with the cardholders). */
export const JEWELLERY_ONE_PLUS_ONE = true;

/** SWITCH (owner, 28.12.2026): Yachting watches only in twos - any two colours (or the same twice) for €99 together, struck €280
 *  (2 x €140). BG only. false = each watch sells alone at its catalog price again (€59). */
export const YACHTING_PAIR = true;
export const YACHTING_SLUGS = ["yachting-black", "yachting-blue", "yachting-white"] as const;

// 'Lorenzo Ricci "Ambra"' -> "Ambra"; "Колие Verdis – Злато" -> "Verdis Злато" (the photo tells necklace from bracelet).
const quotedModel = (name: string): string => name.match(/"([^"]+)"/)?.[1] ?? name;
const jewelleryModel = (name: string): string => name.replace(/^\S+\s+/, "").replace(/\s+–\s+/, " ");

export const CARDHOLDER_SLUGS = [
  "cardholder-ambra", "cardholder-bianco", "cardholder-valentina", "cardholder-zaffiro", "cardholder-onice", "cardholder-giada",
  "cardholder-cremisi", "cardholder-perla", "cardholder-topazio", "cardholder-marina", "cardholder-panna",
] as const;

export const ONE_PLUS_ONE_GROUPS: OnePlusOneGroup[] = [
  {
    id: "cardholders",
    slugs: new Set<string>(CARDHOLDER_SLUGS),
    enabled: CARDHOLDER_ONE_PLUS_ONE,
    fixedPrice: 60, // 01.12.2026 (owner): €65 -> €60 when delivery became a paid €5
    keepPriceWhenOff: true,
    text: {
      bg: {
        badge: "1+1 БЕЗПЛАТНО",
        line: ({ one, half }) => `2 картодържателя за ${one} – по ${half} на брой. Един за Вас, един за подарък.`,
        crossSell: { odd: "Добавете още един картодържател – безплатно", even: "Добавете още 2 картодържателя – единият е безплатен" },
        banner: ({ one }) => `2 картодържателя от крокодилска кожа за ${one}`,
        cta: "Към картодържателите",
        bar: ({ one }) => ({ desktop: `1+1 на картодържатели – 2 за ${one}`, mobile: `1+1 картодържатели – 2 за ${one}` }),
        pickTitle: "Изберете втория – безплатно:",
        addPair: ({ one }) => `Добави 2 в количката – ${one}`,
        shortName: quotedModel,
      },
      ro: {
        badge: "1+1 GRATUIT",
        line: ({ one, half }) => `2 port-carduri pentru ${one} – ${half} bucata. Unul pentru dumneavoastră, unul cadou.`,
        crossSell: { odd: "Adăugați încă un port-card – gratuit", even: "Adăugați încă 2 port-carduri – unul este gratuit" },
        banner: ({ one }) => `2 port-carduri din piele de crocodil pentru ${one}`,
        cta: "Vedeți port-cardurile",
        bar: ({ one }) => ({ desktop: `1+1 la port-carduri – 2 pentru ${one}`, mobile: `1+1 port-carduri – ${one}` }), // short: the BG · RO switch sits beside it on phones
        pickTitle: "Alegeți-l pe al doilea – gratuit:",
        addPair: ({ one }) => `Adaugă 2 în coș – ${one}`, // same voice as the page's "ADAUGĂ ÎN COȘ"
        shortName: quotedModel,
      },
    },
  },
  {
    // The 2026 women's collection (lib/new-collection.ts): any 2 pieces, the cheaper one free. No fixed price (€109 / €115).
    id: "jewellery",
    slugs: NEW_COLLECTION_SLUGS,
    enabled: JEWELLERY_ONE_PLUS_ONE,
    fromPrice: Math.min(...COLLECTION_PIECES.map((p) => p.price)), // €109: two pieces cost the dearer one, so "2 от", never "2 за"
    // No end date (owner, 06.12.2026): runs while there is stock (was endsAt 31.12.2026 23:59 Sofia).
    text: {
      bg: {
        badge: "1+1 БЕЗПЛАТНО",
        line: () => "Второто бижу е подарък",
        crossSell: { odd: "Добавете още едно бижу – безплатно", even: "Добавете още 2 бижута – едното е безплатно" },
        banner: () => "Второто бижу от дамската колекция е подарък",
        cta: "Към бижутата",
        bar: ({ one }) => ({ desktop: `1+1 на новите бижута – 2 от ${one}`, mobile: `1+1 нови бижута – 2 от ${one}` }),
        pickTitle: "Изберете второто бижу – безплатно:",
        addPair: ({ one }) => `Добави 2 в количката – ${one}`,
        shortName: jewelleryModel,
      },
      ro: {
        badge: "1+1 GRATUIT",
        line: () => "A doua bijuterie este cadou",
        crossSell: { odd: "Adăugați încă o bijuterie – gratuit", even: "Adăugați încă 2 bijuterii – una este gratuită" },
        banner: () => "A doua bijuterie din colecția pentru femei este cadou",
        cta: "Vedeți bijuteriile",
        bar: ({ one }) => ({ desktop: `1+1 la noile bijuterii – 2 de la ${one}`, mobile: `1+1 bijuterii – de la ${one}` }), // short: the BG · RO switch sits beside it on phones
        pickTitle: "Alegeți a doua bijuterie – gratuit:",
        addPair: ({ one }) => `Adaugă 2 în coș – ${one}`,
        shortName: jewelleryModel,
      },
    },
  },
  {
    // Yachting (owner, 28.12.2026): two watches for €99 together, only in twos, BG only. Unit prices stay the catalog's €59 / ~~€140~~;
    // the pair's saving (2 x €59 - €99 = €19) is a discount line like every 1+1, so /api/order, Stripe, Econt's COD and the panel follow.
    id: "yachting",
    slugs: new Set<string>(YACHTING_SLUGS),
    enabled: YACHTING_PAIR,
    pairPrice: 99,
    pairsOnly: true,
    bgOnly: true,
    text: {
      bg: {
        badge: "1+1 · 2 за €99",
        line: () => "2 часовника Yachting за €99 общо",
        crossSell: { odd: "Избери втори часовник – безплатно", even: "Добави още 2 часовника – двата за €99" },
        banner: () => "2 часовника Yachting за €99",
        cta: "Към часовниците",
        bar: () => ({ desktop: "1+1 Yachting – 2 часовника за €99", mobile: "1+1 Yachting – 2 за €99" }),
        pickTitle: "Избери втори часовник – безплатно",
        addPair: ({ one }) => `Добави 2 в количката – ${one}`,
        shortName: (name: string) => name.replace(/^Yachting\s+/, ""),
      },
      // Never shown (bgOnly); the type wants both languages.
      ro: {
        badge: "1+1", line: () => "", crossSell: { odd: "", even: "" }, banner: () => "", cta: "", bar: () => ({ desktop: "", mobile: "" }),
        pickTitle: "", addPair: () => "", shortName: (name: string) => name,
      },
    },
  },
];

// ─── Lookups ─────────────────────────────────────────────────────────────────

export const groupActive = (g: OnePlusOneGroup, now: Date = new Date(), lang: OpoLang = "bg"): boolean =>
  g.enabled && !(g.bgOnly && lang === "ro") && (!g.endsAt || now.getTime() <= Date.parse(g.endsAt));

/** The running group a product belongs to, or undefined. `lang` "ro": the Romanian site (BG-only groups left out). */
export const opoGroupOf = (slug: string | undefined | null, now?: Date, lang: OpoLang = "bg"): OnePlusOneGroup | undefined =>
  slug ? ONE_PLUS_ONE_GROUPS.find((g) => g.slugs.has(slug) && groupActive(g, now, lang)) : undefined;

/** A running "2 for X" group sold only in twos (Yachting), or undefined. */
export const opoPairsOnlyGroupOf = (slug: string | undefined | null, now?: Date): OnePlusOneGroup | undefined => {
  const g = opoGroupOf(slug, now);
  return g && g.pairsOnly && typeof g.pairPrice === "number" ? g : undefined;
};

/** The id of a group's discount line in the cart ("1+1:cardholders"). */
export const opoLineId = (groupId: string): string => `1+1:${groupId}`;
export const isOpoLineId = (id: string | undefined): boolean => !!id && id.startsWith("1+1:");

/**
 * The catalog product as it sells while its group runs with a fixed price: that price, no struck-through price, no sale badge
 * (the 1+1 badge is drawn by the cards and pages). Anything else is returned unchanged.
 */
export function withOnePlusOnePrice<T extends { slug: string; price: number; originalPrice?: number; badge?: string }>(p: T): T {
  const fixed = fixedPriceOf(p.slug);
  if (fixed === undefined) return p;
  return { ...p, price: fixed, originalPrice: undefined, badge: undefined };
}

/** The EUR price a group fixes for a product: while the group runs, or after it with keepPriceWhenOff (the cardholders' €65). */
function fixedPriceOf(slug: string, now?: Date): number | undefined {
  const g = ONE_PLUS_ONE_GROUPS.find((x) => x.slugs.has(slug) && typeof x.fixedPrice === "number" && (groupActive(x, now) || x.keepPriceWhenOff));
  return g?.fixedPrice;
}

/** True when the product's price is set by a 1+1 group (running, or kept after it): price overrides and sale badges must not touch it. */
export const opoFixesPrice = (slug: string): boolean => fixedPriceOf(slug) !== undefined;

// ─── Maths ───────────────────────────────────────────────────────────────────

/** One cart line as the 1+1 sees it: unit price in the cart's currency (EUR with cents, or whole lei). */
export type OpoLine = { slug: string; unit: number; quantity: number; onSale?: boolean };

const round2 = (n: number): number => Math.round(n * 100) / 100;

function unitsOf(g: OnePlusOneGroup, lines: OpoLine[]): number[] {
  const units: number[] = [];
  for (const l of lines) {
    if (!g.slugs.has(l.slug) || (l.onSale && g.pairPrice === undefined) || !(l.unit > 0)) continue;
    const q = Math.max(0, Math.min(Math.floor(l.quantity), 1000));
    for (let i = 0; i < q; i++) units.push(l.unit);
  }
  return units;
}

/** Of every two units the cheaper is free: with 2n or 2n+1 units, the n cheapest. */
function freeOf(units: number[]): number {
  const sorted = [...units].sort((a, b) => b - a);
  const free = Math.floor(sorted.length / 2);
  return round2(sorted.slice(sorted.length - free).reduce((s, u) => s + u, 0));
}

/** "2 for X": the dearest units paired off, each pair costing `pair` (never more than the two together). */
function pairOf(units: number[], pair: number): number {
  const sorted = [...units].sort((a, b) => b - a);
  let d = 0;
  for (let i = 0; i + 1 < sorted.length; i += 2) d += Math.max(0, sorted[i] + sorted[i + 1] - pair);
  return round2(d);
}

/** A group's saving on these lines: "the cheaper one free", or "2 for X". */
const groupDiscount = (g: OnePlusOneGroup, lines: OpoLine[]): number =>
  typeof g.pairPrice === "number" ? pairOf(unitsOf(g, lines), g.pairPrice) : freeOf(unitsOf(g, lines));

/** The 1+1 of every running group, each counted on its own. `ignoreSchedule`: the maths alone (reading back a saved order).
 *  `lang` "ro": lines in lei from the Romanian site - BG-only ("2 for €X") groups never apply. */
export function onePlusOne(lines: OpoLine[], opts: { now?: Date; ignoreSchedule?: boolean; lang?: OpoLang } = {}): { total: number; groups: { id: string; discount: number }[] } {
  const groups: { id: string; discount: number }[] = [];
  for (const g of ONE_PLUS_ONE_GROUPS) {
    if (g.bgOnly && opts.lang === "ro") continue;
    if (!opts.ignoreSchedule && !groupActive(g, opts.now)) continue;
    const discount = groupDiscount(g, lines);
    if (discount > 0) groups.push({ id: g.id, discount });
  }
  return { total: round2(groups.reduce((s, g) => s + g.discount, 0)), groups };
}

/**
 * Display only (the cart drawer's "Безплатно" row): how many units of each line the 1+1 makes free - the same n cheapest units as
 * freeOf, ties going to the later line (the piece added last is "the free one"). Index-aligned with `lines`; totals never use this.
 */
export function opoFreeUnits(lines: OpoLine[], now?: Date): number[] {
  const out = lines.map(() => 0);
  for (const g of ONE_PLUS_ONE_GROUPS) {
    if (!groupActive(g, now) || typeof g.pairPrice === "number") continue; // "2 for X": no free unit (opoPairLineDiscounts)
    const units: { line: number; unit: number }[] = [];
    lines.forEach((l, line) => {
      if (!g.slugs.has(l.slug) || l.onSale || !(l.unit > 0)) return;
      const q = Math.max(0, Math.min(Math.floor(l.quantity), 1000));
      for (let i = 0; i < q; i++) units.push({ line, unit: l.unit });
    });
    const sorted = units.sort((a, b) => b.unit - a.unit || a.line - b.line);
    for (const u of sorted.slice(sorted.length - Math.floor(sorted.length / 2))) out[u.line] += 1;
  }
  return out;
}

/**
 * Display only (the cart lines of a "2 for X" group): the EUR saving that falls on each line, index-aligned with `lines` - each
 * paired unit carries its share of the pair's saving (by price), so two €59 Yachting watches read €49,50 + €49,50 = €99.
 * Totals never use this (onePlusOne does).
 */
export function opoPairLineDiscounts(lines: OpoLine[], now?: Date): number[] {
  const out = lines.map(() => 0);
  for (const g of ONE_PLUS_ONE_GROUPS) {
    if (!groupActive(g, now) || typeof g.pairPrice !== "number") continue;
    const units: { line: number; unit: number }[] = [];
    lines.forEach((l, line) => {
      if (!g.slugs.has(l.slug) || !(l.unit > 0)) return;
      const q = Math.max(0, Math.min(Math.floor(l.quantity), 1000));
      for (let i = 0; i < q; i++) units.push({ line, unit: l.unit });
    });
    units.sort((a, b) => b.unit - a.unit || a.line - b.line);
    for (let i = 0; i + 1 < units.length; i += 2) {
      const a = units[i], b = units[i + 1];
      const d = Math.max(0, a.unit + b.unit - g.pairPrice);
      out[a.line] += (d * a.unit) / (a.unit + b.unit);
      out[b.line] += (d * b.unit) / (a.unit + b.unit);
    }
  }
  return out.map(round2);
}

/** Groups sold only in twos that the cart holds an odd number of (the checkout and /api/order refuse such a cart). */
export function opoOddPairs(lines: OpoLine[], now?: Date): OnePlusOneGroup[] {
  return ONE_PLUS_ONE_GROUPS.filter((g) => g.pairsOnly && groupActive(g, now) && unitsOf(g, lines).length % 2 === 1);
}

/** The message for a cart with an odd number of a pairs-only group's items. */
export const opoOddPairsMessage = (g: OnePlusOneGroup): string =>
  g.id === "yachting"
    ? "Часовниците Yachting се продават по два – 2 за €99. Изберете втори часовник в количката."
    : "Тези продукти се продават по два. Добавете още един в количката.";

/**
 * The cart's "Често поръчвано заедно" while it holds items of a running group: that group, and whether its count is odd (the next
 * item is free) or even (two more, one of them free). Several groups in the cart: the one whose next item is free first, then the
 * newest group (last in ONE_PLUS_ONE_GROUPS). undefined = no running group in the cart (the usual suggestions).
 */
export function opoCrossSell(lines: OpoLine[], now?: Date, lang: OpoLang = "bg"): { group: OnePlusOneGroup; odd: boolean } | undefined {
  const present = ONE_PLUS_ONE_GROUPS
    .map((g, i) => ({ g, i, n: groupActive(g, now, lang) ? unitsOf(g, lines).length : 0 }))
    .filter((x) => x.n > 0)
    .sort((a, b) => (b.n % 2) - (a.n % 2) || b.i - a.i);
  return present.length ? { group: present[0].g, odd: present[0].n % 2 === 1 } : undefined;
}

/**
 * Which of the group's products to suggest: not in the cart, `available` (in the shop, in stock - the caller's live check), the
 * closest to what the cart holds first (most shared slug parts: "necklace-verdis-gold" -> its bracelet / other metal first),
 * otherwise the group's own order. At most `max`.
 */
export function opoSuggestions(group: OnePlusOneGroup, cartSlugs: string[], available: (slug: string) => boolean, max = 3): string[] {
  const inCart = new Set(cartSlugs);
  const parts = cartSlugs.filter((s) => group.slugs.has(s)).map((s) => new Set(s.split("-")));
  const score = (slug: string) => Math.max(0, ...parts.map((ps) => slug.split("-").filter((x) => ps.has(x)).length));
  return [...group.slugs]
    .filter((slug) => !inCart.has(slug) && available(slug))
    .map((slug, i) => ({ slug, i, s: score(slug) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, max)
    .map((x) => x.slug);
}

/** Items of a running group never take a promo code. */
export const opoExcludedFromPromo = (slug: string): boolean => !!opoGroupOf(slug);

/**
 * The 1+1 part of a SAVED order (e-mails, panel), from its own lines (they carry slug + the charged unit price) and the order's
 * total discount (lines - goods after discounts - promo). An order whose discounts don't cover it (placed while the offer was off)
 * shows none.
 */
export function onePlusOneOfOrder(
  items: { slug?: unknown; price?: unknown; quantity?: unknown; qty?: unknown; gift?: unknown }[],
  orderDiscount: number,
): number {
  const lines: OpoLine[] = items
    .filter((i) => !i.gift && typeof i.slug === "string")
    .map((i) => ({ slug: String(i.slug), unit: Number(i.price ?? 0), quantity: Number(i.quantity ?? i.qty ?? 1) }));
  const free = onePlusOne(lines, { ignoreSchedule: true }).total;
  return free > 0 && orderDiscount + 0.01 >= free ? free : 0;
}

// ─── Wording helpers ─────────────────────────────────────────────────────────

const eur = (n: number): string => `€${Number.isInteger(n) ? n : n.toFixed(2).replace(".", ",")}`;

/** The running cardholder group (home banner, top bar, product-page picker), or undefined while it is off / over. */
export const cardholderOpo = (now?: Date): OnePlusOneGroup | undefined => {
  const g = ONE_PLUS_ONE_GROUPS.find((x) => x.id === "cardholders");
  return g && groupActive(g, now) && typeof g.fixedPrice === "number" ? g : undefined;
};

/** A group's price as the BG site writes it: its fixed price ("€65"), or the cheapest pair of a group without one ("€109"). */
export const opoPriceBg = (g: OnePlusOneGroup): string => eur(g.fixedPrice ?? g.fromPrice ?? 0);

/** The running groups for the top bar's rotation, newest first (the new jewellery, then the cardholders). */
export const opoBarGroups = (now?: Date): OnePlusOneGroup[] =>
  ONE_PLUS_ONE_GROUPS.filter((g) => groupActive(g, now) && typeof (g.fixedPrice ?? g.fromPrice) === "number").reverse();

/** What a pair costs with the 1+1 (the cheaper one free = the dearer price; a "2 for X" group: X), in the cart's own unit (EUR,
 *  or lei - a "2 for X" group is BG-only, so `g` is passed only by the BG site). */
export const opoPairPrice = (a: number, b: number, g?: OnePlusOneGroup): number =>
  typeof g?.pairPrice === "number" ? Math.min(g.pairPrice, a + b) : Math.max(a, b);

/** The pair price as the BG site writes it ("€115"). */
export const opoPairPriceBg = (a: number, b: number, g?: OnePlusOneGroup): string => eur(opoPairPrice(a, b, g));

/** The line under the price for a product of a running group (BG site, EUR). A group without a fixed price: its plain line. */
export function opoPriceLineBg(slug: string): string | null {
  const g = opoGroupOf(slug);
  if (!g) return null;
  if (typeof g.fixedPrice !== "number") return g.text.bg.line({ one: "", half: "" });
  return g.text.bg.line({ one: eur(g.fixedPrice), half: eur(g.fixedPrice / 2) });
}
