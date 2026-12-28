// What is in the parcel, in words, for the Econt label (owner 29.12.2026: "Колие и 2 гривни" instead of "Аксесоари").
// The ONE place for this text: buildLabel (lib/econt-shipping-core.ts) calls it for every label, automatic or by hand.
//   - the kind comes from the product's subcategory / category in the catalogue; only without one: the slug, then the name
//   - only the kind and the count: never a model, gold / silver or a price
//   - gifts and second pieces count (they are in the box); the caller passes the items of ONE parcel
//   - a kind we cannot tell = "аксесоар"; it never stops a label
// Pure.

export const CONTENTS_FALLBACK = "Аксесоари";
/** Econt takes any length (demo validate, 29.12.2026: 5 000 characters pass); the printed label has room for about two lines. */
export const CONTENTS_MAX = 100;
/** Labels made before this keep the text they were made with (the SMS update in econt-shipping.ts re-sends a label). */
export const CONTENTS_SINCE = Date.parse("2026-12-28T19:14:00Z");

type Kind = "watch" | "necklace" | "bracelet" | "ring" | "earrings" | "bag" | "wallet" | "cardholder" | "other";
type ContentsLine = { slug?: string; name?: string; quantity?: number; qty?: number };

// in the order they are written; [one, many] ("Обеци" are a pair)
const WORDS: Record<Kind, [string, string]> = {
  watch: ["часовник", "часовника"],
  necklace: ["колие", "колиета"],
  bracelet: ["гривна", "гривни"],
  ring: ["пръстен", "пръстена"],
  earrings: ["обеци", "чифта обеци"],
  bag: ["чанта", "чанти"],
  wallet: ["портфейл", "портфейла"],
  cardholder: ["картодържател", "картодържателя"],
  other: ["аксесоар", "аксесоара"],
};
const ORDER = Object.keys(WORDS) as Kind[];

const SET: Kind[] = ["necklace", "bracelet"];
const BY_TYPE: Record<string, Kind[]> = {
  watch: ["watch"], watches: ["watch"],
  necklace: ["necklace"], necklaces: ["necklace"],
  bracelet: ["bracelet"], bracelets: ["bracelet"],
  ring: ["ring"], rings: ["ring"],
  earring: ["earrings"], earrings: ["earrings"],
  bag: ["bag"], bags: ["bag"], clutch: ["bag"], clutches: ["bag"],
  wallet: ["wallet"], wallets: ["wallet"],
  cardholder: ["cardholder"], cardholders: ["cardholder"],
  set: SET, sets: SET,
  // "jewellery" alone says nothing about the piece: the slug / name decide
};

const BY_TEXT: [Kind, RegExp][] = [
  ["cardholder", /cardholder|card-holder|кардхолд|картодърж|(портфейл|калъф) за карти/],
  ["wallet", /wallet|портфейл|портмоне/],
  ["watch", /watch|часовни/],
  ["necklace", /necklace|колие|колиета|огърли|синджир/],
  ["bracelet", /bracelet|гривн/],
  ["earrings", /earring|обец|обиц/],
  ["ring", /(^|[^a-zа-я])rings?([^a-zа-я]|$)|пръстен/],
  ["bag", /(^|[^a-zа-я])bags?([^a-zа-я]|$)|clutch|чант|клъч/],
];
function kindsInText(text: string): Kind[] {
  const t = text.toLowerCase();
  const hits = BY_TEXT.map(([k, re]) => ({ k, at: t.search(re) })).filter((h) => h.at >= 0);
  if (!hits.length) return [];
  if (SET.every((k) => hits.some((h) => h.k === k))) return SET;   // a set sold as one product
  // the first one named is the product ("Кардхолдър Ambra (безплатно) към клъч Torino" = a cardholder)
  return [hits.reduce((a, b) => (b.at < a.at ? b : a)).k];
}

function kindsOf(l: ContentsLine, typeOf: (slug: string) => string | undefined): Kind[] {
  const slug = String(l.slug ?? "").trim();
  const known = slug ? BY_TYPE[String(typeOf(slug) ?? "").trim().toLowerCase()] : undefined;
  if (known) return known;
  for (const text of [slug, String(l.name ?? "")]) { const k = kindsInText(text); if (k.length) return k; }
  return ["other"];
}

/** "Колие и 2 гривни". `items` = the lines of ONE parcel; `typeOf` = slug -> the product's subcategory, else its category. */
export function labelContents(items: unknown, typeOf: (slug: string) => string | undefined): string {
  try {
    const count = new Map<Kind, number>();
    for (const l of (Array.isArray(items) ? items : []) as ContentsLine[]) {
      if (!l || typeof l !== "object") continue;
      const q = Math.max(1, Math.floor(Number(l.quantity ?? l.qty ?? 1)) || 1);
      for (const k of kindsOf(l, typeOf)) count.set(k, (count.get(k) ?? 0) + q);
    }
    const kinds = ORDER.filter((k) => count.has(k));
    if (!kinds.length || (kinds.length === 1 && kinds[0] === "other")) return CONTENTS_FALLBACK;
    const parts = kinds.map((k) => { const n = count.get(k)!; return n === 1 ? WORDS[k][0] : `${n} ${WORDS[k][1]}`; });
    const join = (p: string[]) => (p.length === 1 ? p[0] : `${p.slice(0, -1).join(", ")} и ${p[p.length - 1]}`);
    let text = join(parts);
    for (let i = parts.length - 1; text.length > CONTENTS_MAX && i > 0; i--) text = `${parts.slice(0, i).join(", ")} и др.`;
    return text.length > CONTENTS_MAX ? CONTENTS_FALLBACK : text.charAt(0).toUpperCase() + text.slice(1);
  } catch { return CONTENTS_FALLBACK; }
}
