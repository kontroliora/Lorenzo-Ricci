// Door-delivery address -> Econt's own nomenclatures (owner, 04.12.2026) - the PURE part: no server, Next or network imports, so the
// tests run it as is. lib/econt-nomenclature.ts loads Econt's lists (places, streets, quarters); lib/econt-shipping.ts tries the
// address shapes below one by one with Econt's "validate" (which creates nothing) and keeps the first Econt accepts.
//
// Why: the checkout's free text went to Econt as "city name + post code + other" and Econt refused it when the post code was wrong
// (Русе 1001, Шумен 9785 = Тимарево), the city had a typo (Севлеиво) or the street was not one of its streets. Now:
//  - the PLACE is Econt's id: found by name (Cyrillic or Latin, typos allowed), the post code only breaks ties; a village written in
//    the address ("Шумен" + "Тимарево" + 9785) wins over the town in the "city" field when the post code or a "с." says so;
//  - the STREET / QUARTER is Econt's name when one fits (typos, "ул.", quotes, abbreviations allowed), number apart, вх/ет/ап in "other";
//  - when no street fits, the text still goes as free text ("Квартал" / "Друго"), never a refusal on our side.

// ── Lists (slim) ──────────────────────────────────────────────────────────────
/** i = Econt city id, n = name, e = Latin name, p = post code, r = region. Only the places Econt serves right now (live getCities). */
export type EcontCity = { i: number; n: string; e?: string; p?: string; r?: string };
/** A street or quarter of one place, Econt's spelling with its prefix ("ул. Зайчар", "ж.к. Младост 4"). */
export type EcontPlaceName = { n: string; e?: string };

// ── Text helpers ──────────────────────────────────────────────────────────────

const L = "[\\p{L}\\p{N}]";
/** lower case, letters and digits only, single spaces */
export const normText = (s: unknown): string =>
  String(s ?? "").toLowerCase().replace(/ѝ/g, "и").replace(/ё/g, "е").replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim();

const PLACE_PREFIX = new Set(["гр", "град", "с", "село", "gr", "grad", "s", "selo", "к", "кк", "курорт", "общ", "община", "обл", "област"]);
/** A place name for comparing: no "гр." / "с." / "selo" in front. */
export const normPlace = (s: unknown): string => {
  const w = normText(s).split(" ").filter(Boolean);
  while (w.length > 1 && PLACE_PREFIX.has(w[0])) w.shift();
  return w.join(" ");
};

/** Optimal-string-alignment distance (a swap of two letters counts 1: Севлеиво / Севлиево). */
export function editDistance(a: string, b: string, max = 3): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}
/** How many typos a name of this length may have and still be the same name. */
const allowedTypos = (n: number) => (n >= 8 ? 2 : n >= 4 ? 1 : 0);

// Latin -> Cyrillic, enough to compare "Sofiq" / "Plovdiv" / "Lulqk" with Econt's Bulgarian names (its Latin names are compared too)
const LAT2: [RegExp, string][] = [[/sht/g, "щ"], [/zh/g, "ж"], [/ch/g, "ч"], [/sh/g, "ш"], [/yu|iu/g, "ю"], [/ya|ia/g, "я"], [/ts/g, "ц"]];
const LAT1: Record<string, string> = { a: "а", b: "б", v: "в", w: "в", g: "г", d: "д", e: "е", z: "з", i: "и", j: "й", y: "й", k: "к", l: "л", m: "м", n: "н", o: "о", p: "п", r: "р", s: "с", t: "т", u: "у", f: "ф", h: "х", c: "ц", q: "я", x: "кс" };
export const latinToCyr = (s: string): string => {
  let t = s.toLowerCase();
  for (const [re, c] of LAT2) t = t.replace(re, c);
  return t.replace(/[a-z]/g, (ch) => LAT1[ch] ?? ch);
};
const hasLatin = (s: string) => /[a-z]/i.test(s);

// ── The place ─────────────────────────────────────────────────────────────────

export type CityPick = { city: EcontCity; how: "name" | "typo" | "village" | "post" } | { city: null; name: string; post?: string };

const STREET_WORD = /(?<![\p{L}\p{N}])(ул|улица|бул|булевард|пл|площад|кв|квартал|жк|жека|ж\.к|ul|ulica|str|bul|kv)(?![\p{L}])/iu;

/** The "city" field without a street someone typed into it ("гр.Раднево ул.Здравец 10" -> "гр.Раднево"). */
export function cityFieldName(city: unknown): string {
  const t = String(city ?? "").trim();
  const m = t.match(STREET_WORD);
  const head = (m && m.index! > 0 ? t.slice(0, m.index) : t).split(/[,;]/)[0];
  return head.replace(/\d+/g, " ").trim();
}

function byName(name: string, cities: EcontCity[]): { hits: EcontCity[]; typo: boolean } {
  const n = normPlace(name);
  if (!n) return { hits: [], typo: false };
  const forms = [n, ...(hasLatin(n) ? [normPlace(latinToCyr(n))] : [])];
  const exact = cities.filter((c) => forms.some((f) => normPlace(c.n) === f || normPlace(c.e ?? "") === f));
  if (exact.length) return { hits: exact, typo: false };
  let best = Infinity;
  let hits: EcontCity[] = [];
  for (const c of cities) {
    const cn = normPlace(c.n), ce = normPlace(c.e ?? "");
    for (const f of forms) {
      const max = allowedTypos(Math.min(f.length, cn.length || f.length));
      const d = Math.min(editDistance(f, cn, max), ce ? editDistance(f, ce, max) : Infinity);
      if (d > max || d > best) continue;
      if (d < best) { best = d; hits = []; }
      if (!hits.includes(c)) hits.push(c);
    }
  }
  return { hits, typo: true };
}

/** Several places with one name: the one with the order's post code, else the same post area (2 first digits), else the lowest id
 *  (Econt numbers the towns first). */
function pickOne(hits: EcontCity[], post: string): EcontCity | null {
  if (!hits.length) return null;
  if (hits.length === 1) return hits[0];
  const same = hits.filter((c) => post && c.p === post);
  if (same.length === 1) return same[0];
  const area = hits.filter((c) => post.length === 4 && String(c.p ?? "").slice(0, 2) === post.slice(0, 2));
  const pool = area.length ? area : hits;
  return [...pool].sort((a, b) => a.i - b.i)[0];
}

/** A village named in the ADDRESS text that should win over the "city" field: its post code is the order's, or it is written as
 *  "с. Име" / "село Име", or the address is nothing but its name and the city field named nothing Econt knows. Never a word after
 *  "ул." / "бул." / "кв." (a street called "Тимарево" is a street). */
function villageInAddress(address: string, post: string, cities: EcontCity[], cityKnown: EcontCity | null): EcontCity | null {
  const raw = String(address ?? "");
  const words = normText(raw).split(" ").filter(Boolean);
  if (!words.length) return null;
  const onlyName = normPlace(raw);
  const out: EcontCity[] = [];
  const byNorm = new Map<string, EcontCity[]>();
  for (const c of cities) { const k = normPlace(c.n); if (!byNorm.has(k)) byNorm.set(k, []); byNorm.get(k)!.push(c); }
  for (let len = 3; len >= 1; len--) {
    for (let i = 0; i + len <= words.length; i++) {
      const phrase = words.slice(i, i + len).join(" ");
      const list = byNorm.get(phrase);
      if (!list) continue;
      const prev = words[i - 1] ?? "";
      if (["ул", "улица", "бул", "булевард", "кв", "квартал", "жк", "жека", "пл", "площад", "ul", "ulica", "kv", "str"].includes(prev)) continue;
      const marked = ["с", "село", "s", "selo"].includes(prev);
      for (const c of list) {
        if (cityKnown && c.i === cityKnown.i) continue;
        const postOk = !!post && c.p === post;
        const sameRegion = !cityKnown || !c.r || c.r === cityKnown.r;
        if (postOk || (marked && sameRegion) || (!cityKnown && onlyName === phrase)) out.push(c);
      }
    }
    if (out.length) break;
  }
  return pickOne(out, post);
}

/**
 * Which Econt place the order goes to. `cities` = the places Econt serves now: a name that is not among them comes back as
 * { city: null, name } (Econt then says why, e.g. "Приемът е временно преустановен").
 */
export function resolveCity(o: { city?: string | null; post_code?: string | null; address?: string | null }, cities: EcontCity[]): CityPick {
  const post = String(o.post_code ?? "").replace(/\D/g, "");
  const name = cityFieldName(o.city);
  const { hits, typo } = byName(name, cities);
  // a typo is only trusted when the post code agrees (Трън is not Крън, Планиница is not Главиница, Драганово is not Раданово):
  // one typo + the same first post-code digit, two typos only with the very same post code
  const trusted = typo ? hits.filter((c) => {
    const d = Math.min(editDistance(normPlace(name), normPlace(c.n), 3), editDistance(normPlace(latinToCyr(normPlace(name))), normPlace(c.n), 3));
    const cp = String(c.p ?? "");
    return (post && cp === post) || (d <= 1 && post.length === 4 && cp[0] === post[0]);
  }) : hits;
  const fromField = pickOne(trusted, post);
  const village = villageInAddress(String(o.address ?? ""), post, cities, fromField);
  if (village) return { city: village, how: "village" };
  if (fromField) return { city: fromField, how: typo ? "typo" : "name" };
  // nothing by name: the post code alone, when exactly one served place has it
  const byPost = post ? cities.filter((c) => c.p === post) : [];
  if (byPost.length === 1) return { city: byPost[0], how: "post" };
  const bare = name.replace(/^\s*(гр|с|град|село|gr|grad|selo|s)(?:\.|\s)+/i, "").trim();
  // Latin -> Cyrillic for Econt ("draganovo" -> "Драганово"); the typed post code tells villages of one name apart
  const cyr = hasLatin(bare) ? latinToCyr(bare).replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase()) : bare;
  return { city: null, name: cyr, ...(post.length === 4 ? { post } : {}) };
}

// ── Street, number, entrance... ──────────────────────────────────────────────

export type ParsedAddress = {
  kind: "street" | "quarter" | null;   // what the text called it ("ул." / "бул." vs "кв." / "ж.к."), null = not said
  name: string;                         // the street / quarter name as typed (no prefix, no number)
  num: string;                          // the house number, "" when none
  quarter: string;                      // a quarter named besides the street ("кв.Тракия ул.Люлебургас 3")
  rest: string;                         // бл. / вх. / ет. / ап. and anything after: goes to "other"
  text: string;                         // the whole text, cleaned (quotes, spaces)
};

const QUOTES = /[“”„"«»'`’‘]/g;
const STREET_PREFIX = "(?:ул|улица|бул|булевард|пл|площад|ul|ulica|str|bul|blvd)";
const QUARTER_PREFIX = "(?:кв|квартал|ж\\s*\\.?\\s*к|жк|жека|kv|zh\\s*\\.?\\s*k)";
const DETAIL_WORD = /(?<![\p{L}])(бл|блок|вх|вход|ет|етаж|ап|апартамент|сп|bl|vh|et|ap|офис|магазин|сервиз)(?![\p{L}])\.?/iu;

/** Split a typed address into street / quarter name, number and the rest. Pure text work, no lists. */
export function parseAddress(text: unknown, cityName = ""): ParsedAddress {
  let t = String(text ?? "").replace(QUOTES, " ").replace(/(?<![\p{L}])(ул|бул|Ул|Бул|УЛ|БУЛ)(?=\p{Lu})/gu, "$1. ").replace(/\s+/g, " ").trim();
  const full = t;
  // the city written again in front ("Русе ул.Рига 35")
  const cn = normPlace(cityName);
  if (cn) {
    const re = new RegExp(`^(?:гр\\.?\\s*)?${cn.split(" ").map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+")}(?![\\p{L}])[\\s,.]*`, "iu");
    t = t.replace(re, "").trim() || t;
  }
  let quarter = "";
  let kind: ParsedAddress["kind"] = null;
  // "кв.Тракия ул.Люлебургас 3" / "Ж.к студентски град ул. Проф Атанас Иширков 11": the quarter before a street
  const qs = t.match(new RegExp(`(?<!${L})${QUARTER_PREFIX}(?!${L})\\.?\\s*(.+?)\\s*,?\\s*(?=(?<!${L})${STREET_PREFIX}(?!${L}))`, "iu"));
  if (qs) { quarter = qs[1].replace(/[,.]+$/, "").trim(); t = t.replace(qs[0], "").trim(); }
  let m = t.match(new RegExp(`(?<!${L})${STREET_PREFIX}(?!${L})\\.?\\s*(.*)$`, "iu"));
  if (m) { kind = "street"; t = m[1]; }
  else if ((m = t.match(new RegExp(`(?<!${L})${QUARTER_PREFIX}(?!${L})\\.?\\s*(.*)$`, "iu")))) { kind = "quarter"; t = m[1]; }
  // the details (бл. / вх. / ап. / офис...) go to "other" as typed
  let rest = "";
  const d = t.match(DETAIL_WORD);
  if (d && d.index! > 0) { rest = t.slice(d.index).trim(); t = t.slice(0, d.index).trim(); }
  t = t.replace(/[,;]+/g, " ").replace(/\s+/g, " ").trim();
  // "ном.34" / "№ 5" / "номер 2" -> the number
  t = t.replace(/(?<![\p{L}])(?:ном|номер|nomer|no|№)\.?\s*(?=\d)/giu, " ").replace(/\s+/g, " ").trim();
  let num = "";
  if (kind === "quarter") {
    // a quarter's number is part of its name ("Младост 4"); a number AFTER "бл." is in rest already
  } else {
    // the first number that follows words = the house number ("Георги Раковски 22", "Мадара 27"); "24, 11 August st." = number first
    const twoNums = t.match(/^(\d+)\s+(\d+(?:[а-яa-z](?![\p{L}.]))?)\s*(.*)$/iu);   // "ул. 3020 ном.34": street 3020, number 34
    const nm = twoNums ? [twoNums[0], twoNums[1], twoNums[2], twoNums[3]] : t.match(/^(.*?\p{L}.*?)\s*(\d+(?:\s?[а-яa-z](?![\p{L}.]))?)(?![\p{N}])\s*(.*)$/iu);
    if (nm) { num = nm[2].replace(/\s+/g, "").toUpperCase(); rest = [nm[3], rest].filter(Boolean).join(" ").trim(); t = nm[1].trim(); }
    else {
      const lead = t.match(/^(\d+(?:[а-яa-z](?![\p{L}.]))?)(?![\p{N}])[\s,]+(.*\p{L}.*)$/iu);
      if (lead) { num = lead[1].replace(/\s+/g, "").toUpperCase(); t = lead[2].replace(/\b(st|str)\.?$/i, "").trim(); }
    }
  }
  const name = t.replace(/[,.;:-]+$/g, "").replace(/^[,.;:-]+/g, "").trim();
  return { kind, name, num, quarter, rest: rest.replace(/^[,;\s]+/, "").trim(), text: full };
}

// ── Street / quarter -> Econt's name ─────────────────────────────────────────

const NAME_PREFIX = new Set(["ул", "улица", "бул", "булевард", "пл", "площад", "кв", "квартал", "жк", "жека", "ж", "к", "м", "местност", "ul", "bul", "kv", "zh", "k", "pl", "str"]);
/** An Econt street / quarter or a typed one, for comparing: no prefix ("ул." / "ж.к."), Latin made Cyrillic. */
export const normStreet = (s: unknown): string => {
  let t = normText(s);
  if (hasLatin(t)) t = normText(latinToCyr(t));
  const w = t.split(" ").filter(Boolean);
  while (w.length > 1 && NAME_PREFIX.has(w[0])) w.shift();
  return w.join(" ");
};
// common abbreviations in typed names
const ABBR: Record<string, string> = { ген: "генерал", кн: "княгиня", проф: "професор", акад: "академик", д: "доктор", др: "доктор", цар: "цар", св: "свети", хр: "христо", ст: "стефан", дим: "димитър", п: "", ал: "александър" };
const fullWords = (s: string) => s.split(" ").filter(Boolean).map((w) => ABBR[w] ?? w).filter(Boolean);

/** The ONE Econt street / quarter that the typed name means, or null. Exact, then one typo per 4+ letters, then "all typed words are
 *  in it" (abbreviations allowed: "КН Мария Луиза" = "бул. Княгиня Мария Луиза"). Two equally good = null (never a guess). */
export function matchPlaceName(typed: string, list: EcontPlaceName[]): EcontPlaceName | null {
  const t = normStreet(typed);
  if (!t || !list.length) return null;
  const forms = (x: EcontPlaceName) => [normStreet(x.n), normStreet(x.e ?? "")].filter(Boolean);
  const exact = list.filter((x) => forms(x).includes(t));
  if (exact.length) return exact.length === 1 ? exact[0] : null;
  let best = Infinity;
  let hits: EcontPlaceName[] = [];
  for (const x of list) {
    for (const f of forms(x)) {
      const max = allowedTypos(Math.min(t.length, f.length));
      const d = editDistance(t, f, max);
      if (d > max || d > best) continue;
      if (d < best) { best = d; hits = []; }
      if (!hits.includes(x)) hits.push(x);
    }
  }
  if (hits.length) return hits.length === 1 ? hits[0] : null;
  // every typed word (abbreviations expanded) is a word of the Econt name or the start of one, and the last words agree
  const tw = fullWords(t);
  if (!tw.length || tw.join("").length < 4) return null;
  // "в" = "васил" (an initial), "ген" = "генерал", "лулак" ~ "люляк"
  const wordHit = (w: string, ew: string[]) => ew.some((e) => e === w || ((w.length >= 3 || (w.length === 1 && tw.length > 1)) && e.startsWith(w)) || (w.length >= 5 && editDistance(w, e, 1) <= 1));
  const cont = list.filter((x) => forms(x).some((f) => { const ew = fullWords(f); return tw.every((w) => wordHit(w, ew)) && wordHit(tw[tw.length - 1], [ew[ew.length - 1]]); }));
  return cont.length === 1 ? cont[0] : null;
}

// ── The shapes Econt is asked about, best first ──────────────────────────────

/** Econt's Address without the city (the city is added by the caller). */
export type AddressShape = { street?: string; num?: string; quarter?: string; other?: string };

const join = (...p: (string | null | undefined)[]) => p.map((x) => String(x ?? "").trim()).filter(Boolean).join(", ");

/**
 * The address shapes to try, best first, no two alike:
 *  1. an Econt street + number (+ вх/ет/ап and the quarter in "other");
 *  2. an Econt quarter + the rest in "other";
 *  3. free text in "other" without "ул." (Econt reads it itself; "ул Хотолич 14" is refused, "Хотолич 14" is not);
 *  4. the text as typed in "other";
 *  5. the text as "Квартал" + "Друго" (Econt's own way to take an address it cannot find).
 */
export function addressShapes(p: ParsedAddress, streets: EcontPlaceName[], quarters: EcontPlaceName[], placeName = ""): AddressShape[] {
  const out: AddressShape[] = [];
  const add = (s: AddressShape) => {
    const clean = Object.fromEntries(Object.entries(s).filter(([, v]) => String(v ?? "").trim())) as AddressShape;
    if (!Object.keys(clean).length) return;
    const k = JSON.stringify(clean);
    if (!out.some((x) => JSON.stringify(x) === k)) out.push(clean);
  };
  // the text is only the place's own name ("Тимарево" in Тимарево): not a street of it
  const onlyPlace = !!placeName && normStreet(p.name) === normStreet(placeName) && !p.num;
  const st = p.name && p.kind !== "quarter" && !onlyPlace ? matchPlaceName(p.name, streets) : null;
  const qName = p.quarter || (p.kind === "quarter" ? p.name : "");
  const qq = qName ? matchPlaceName(qName, quarters) : null;
  if (st && p.num) add({ street: st.n, num: p.num, other: join(qq ? qq.n : p.quarter, p.rest) });
  // a typed "street" that is really a quarter (Севлиево "ул Хотолич 14" = "кв. Хоталич")
  const q2 = qq ?? (!st && p.name ? matchPlaceName(p.name, quarters) : null);
  if (q2) {
    const inQuarter = q2 === qq && p.kind !== "quarter" && p.name ? join(p.name + (p.num ? ` ${p.num}` : ""), p.rest) : join(p.num ? `№ ${p.num}` : "", p.rest);
    add({ quarter: q2.n, other: inQuarter || p.text || placeName });
  }
  // a known street without a house number: Econt takes "б.н." (без номер), never a made-up number
  if (st && !p.num) add({ street: st.n, num: "б.н.", other: join(qq ? qq.n : p.quarter, p.rest) });
  const free = join(p.quarter, [p.name, p.num].filter(Boolean).join(" "), p.rest);
  add({ other: free || p.text || placeName });
  add({ other: p.text || placeName });
  add({ quarter: (p.quarter || p.name || p.text || placeName).slice(0, 60), other: join(p.num ? `№ ${p.num}` : "", p.rest) || p.text || placeName });
  return out;
}

// ── Econt's answers ───────────────────────────────────────────────────────────

/** An "Еконт Точка" where Econt offers no "Тест" (LR-PGTWVJ3Z, 28.12.2026): the label can never be made there, only another office helps. */
export const NO_TEST_OFFICE = /само услуга Преглед|не се предлага тестване/i;
/** Econt said it does not take parcels right now (for the place / the office). */
export const SUSPENDED = /временно\s+преустановен/i;
/** Written on the parcel after 24 h of tries (lib/econt-shipping.ts): the guard then gives Деивид the task (lib/shipment-guard.ts, 11). */
export const SUSPENDED_GAVE_UP = "24 ч нови опити без успех";
/** Econt refused the receiver's e-mail. */
export const BAD_EMAIL = /e-?mail|имейл|електронна поща/i;
/** An error about the receiver's ADDRESS (another shape may pass); anything else (phone, sender, money) is not retried with another shape. */
export const ADDRESS_ERROR = /улиц|адрес|квартал|населено място|пощенски код|postal code|settlement|street|address|номер/i;

/** An e-mail Econt will take: one @, a dot in the domain, a 2+ letter ending, no spaces. Else the label goes without it. */
export function validEmail(e: unknown): string | null {
  const t = String(e ?? "").trim();
  return /^[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}$/i.test(t) && !/\.\./.test(t) ? t : null;
}
