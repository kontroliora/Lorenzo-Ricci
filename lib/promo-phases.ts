// Promo phases by date (owner, 29.11.2026): ONE place for the home hero, the countdown strip under the top bar, the product-page /
// /namalenia countdowns, the sale label and the "ЧЕРЕН ПЕТЪК" product badge. Black Friday -> Cyber week -> Christmas switch on
// their own at the moments below, without a deploy. Pure: no React, no server imports (the client provider imports it too).
//
// All moments are ISO with the Sofia offset (+02:00 = EET, winter time). They are absolute instants, so every visitor sees the
// same switch and the same countdown whatever their own time zone is.
//
// How it switches (components/promo/PromoProvider.tsx):
//   - the server renders the phase of the moment the page was built (pages are static: hourly rebuild + the 00:01 cron);
//   - in the browser the phase is picked again after mount and every 30 s (+ exactly at the next boundary), so the banner
//     changes at midnight even on an old cached page, without a reload;
//   - an inline script (PROMO_PREPAINT_JS) marks <html> before first paint, so the countdown strip never flashes the wrong state.
//
// Adding a phase: add an entry to PROMO_PHASES (start/end + texts, optional `steps` that override texts from a later moment).
// Nothing in the components has to change. Preview any phase/step with ?promoPreview=<previewKey> (see PROMO_PREVIEWS).

export type PromoTone = "normal" | "day" | "hours";

export interface PromoTexts {
  /** Small line above the hero title. */
  eyebrow: string;
  title: string;
  /** Red chip before the subtitle (omit = no chip). */
  chip?: string;
  subtitle: string;
  ctaLabel: string;
  ctaHref: string;
  /** Countdown end (ISO +02:00). Omit = no countdown anywhere (hero, strip, product page, /namalenia). */
  timerEndsAt?: string;
  /** "classic" = 06д 11ч 05м 28с (the Black Friday look); "days" = "6 д 14 ч 22 мин" over 24 h, "14 ч 22 мин 05 с" under. */
  timerFormat?: "classic" | "days";
  /** Hero: text with the countdown. */
  heroTimerLabel?: string;
  /** Strip under the top bar: desktop label / phone label; tone colours it (day / hours = dark bordeaux). */
  barLabel?: string;
  barShort?: string;
  tone?: PromoTone;
  /** Product page countdown label (under the price). */
  productTimerLabel?: string;
  /** /namalenia hero countdown label. */
  salePageLabel?: string;
  /** Sale label (home sale strip, the red badge next to "Спестявате"). Omit = the day-month table in lib/sale-campaign.ts. */
  saleLabel?: string;
  /** Replaces the catalogue badge "ЧЕРЕН ПЕТЪК" on product cards. Omit = the sale label in capitals (or no change if none). */
  badge?: string;
}

export interface PromoPhase {
  id: string;
  start: string;
  end: string;
  texts: PromoTexts;
  /** Later moments inside the phase that override some texts (each applies from `from` to the next step / the phase end). */
  steps?: { from: string; texts: Partial<PromoTexts> }[];
}

const CTA_HREF = "/jewellery#damska-kolekcia";

export const PROMO_PHASES: PromoPhase[] = [
  {
    // As it was before 29.11.2026 (the texts of the old lib/black-friday-countdown.ts) - unchanged.
    id: "blackfriday",
    start: "2026-11-20T00:00:00+02:00",
    end: "2026-11-29T23:59:59+02:00",
    texts: {
      eyebrow: "Lorenzo Ricci · Черен петък",
      title: "Черен петък",
      chip: "1+1 БЕЗПЛАТНО",
      subtitle: "Второто бижу е подарък",
      ctaLabel: "Виж офертата",
      ctaHref: CTA_HREF,
      timerEndsAt: "2026-11-29T23:59:59+02:00",
      timerFormat: "classic",
      heroTimerLabel: "Изтича след",
      barLabel: "ЧЕРЕН ПЕТЪК · ОФЕРТИТЕ ИЗТИЧАТ СЛЕД",
      barShort: "ИЗТИЧА СЛЕД",
      tone: "normal",
      productTimerLabel: "Черен петък · офертите изтичат след",
      salePageLabel: "Офертите изтичат след",
      badge: "ЧЕРЕН ПЕТЪК",
    },
    steps: [
      { from: "2026-11-29T00:00:00+02:00", texts: { barLabel: "ПОСЛЕДЕН ДЕН · ОФЕРТИТЕ ИЗТИЧАТ СЛЕД", tone: "day" } },
      { from: "2026-11-29T18:00:00+02:00", texts: { barLabel: "ПОСЛЕДНИ ЧАСОВЕ · ИЗТИЧА СЛЕД", tone: "hours" } },
    ],
  },
  {
    id: "cyberweek",
    start: "2026-11-30T00:00:00+02:00",
    end: "2026-12-06T23:59:59+02:00",
    texts: {
      eyebrow: "Lorenzo Ricci · Кибер седмица",
      title: "Кибер понеделник",
      chip: "1+1",
      subtitle: "Купи една гривна, вземи втора подарък.",
      ctaLabel: "Към колекцията",
      ctaHref: CTA_HREF,
      timerEndsAt: "2026-12-06T23:59:59+02:00",
      timerFormat: "days",
      heroTimerLabel: "Изтича след",
      barLabel: "КИБЕР ПОНЕДЕЛНИК · ОФЕРТИТЕ ИЗТИЧАТ СЛЕД",
      barShort: "ИЗТИЧА СЛЕД",
      tone: "normal",
      productTimerLabel: "Кибер понеделник · офертите изтичат след",
      salePageLabel: "Офертите изтичат след",
      saleLabel: "Кибер понеделник",
      badge: "КИБЕР ПОНЕДЕЛНИК",
    },
    steps: [
      {
        from: "2026-12-01T00:00:00+02:00",
        texts: {
          title: "Кибер седмица — до неделя",
          barLabel: "КИБЕР СЕДМИЦА · ОФЕРТИТЕ ИЗТИЧАТ СЛЕД",
          productTimerLabel: "Кибер седмица · офертите изтичат след",
          saleLabel: "Кибер седмица",
          badge: "КИБЕР СЕДМИЦА",
        },
      },
      {
        from: "2026-12-06T00:00:00+02:00",
        texts: {
          heroTimerLabel: "Последен ден",
          barLabel: "ПОСЛЕДЕН ДЕН · ОФЕРТИТЕ ИЗТИЧАТ СЛЕД",
          tone: "day",
          productTimerLabel: "Последен ден · офертите изтичат след",
          salePageLabel: "Последен ден · офертите изтичат след",
        },
      },
    ],
  },
  {
    // No countdown. Ends with the jewellery 1+1 (lib/one-plus-one.ts, group "jewellery" endsAt) - move both together.
    id: "xmas",
    start: "2026-12-07T00:00:00+02:00",
    end: "2026-12-31T23:59:59+02:00",
    texts: {
      eyebrow: "Lorenzo Ricci · Коледа",
      title: "Подаръкът, който тя ще носи всеки ден",
      subtitle: "1+1 при всички гривни — до изчерпване на количествата.",
      ctaLabel: "Към колекцията",
      ctaHref: CTA_HREF,
    },
  },
];

/** ?promoPreview=<key> -> the moment it pretends to be (the clock then runs on from there). `off` clears a stored preview. */
export const PROMO_PREVIEWS: Record<string, string> = {
  blackfriday: "2026-11-29T12:00:00+02:00",
  cybermonday: "2026-11-30T10:00:00+02:00",
  cyberweek: "2026-12-02T10:00:00+02:00",
  lastday: "2026-12-06T14:00:00+02:00",
  xmas: "2026-12-08T10:00:00+02:00",
};

export interface ResolvedPromo {
  /** "cyberweek#1" - phase id + step index (-1 = no step yet); stable key for React state / hydration. */
  key: string;
  phaseId: string;
  texts: PromoTexts;
  /** Countdown end in ms, or null when this moment has no countdown. */
  timerEndMs: number | null;
  /** Next moment the resolved texts can change (a step, the phase end, the next phase start), or null. */
  nextChangeMs: number | null;
}

const ms = (iso: string) => Date.parse(iso);
/** A phase ending "23:59:59" runs through that whole second (no gap before the next phase's 00:00:00). */
const endMs = (iso: string) => ms(iso) + 999;

/** The phase (+ step) running at `now`, or null between / after all phases. */
export function resolvePromo(now: number): ResolvedPromo | null {
  const phase = PROMO_PHASES.find((p) => now >= ms(p.start) && now <= endMs(p.end));
  const boundaries = PROMO_PHASES.flatMap((p) => [ms(p.start), endMs(p.end) + 1, ...(p.steps ?? []).map((s) => ms(s.from))]);
  const next = boundaries.filter((b) => b > now).sort((a, b) => a - b)[0] ?? null;
  if (!phase) return null;
  let idx = -1;
  (phase.steps ?? []).forEach((s, i) => { if (now >= ms(s.from)) idx = i; });
  // Steps add up: the last day keeps the title of the step before it.
  const texts: PromoTexts = Object.assign({}, phase.texts, ...(phase.steps ?? []).slice(0, idx + 1).map((s) => s.texts));
  const end = texts.timerEndsAt ? endMs(texts.timerEndsAt) : null;
  return { key: `${phase.id}#${idx}`, phaseId: phase.id, texts, timerEndMs: end !== null && now <= end ? end : null, nextChangeMs: next };
}

/** Sale label of the running phase, or undefined (lib/sale-campaign.ts then uses its own day-month table). */
export const promoSaleLabel = (now: number): string | undefined => resolvePromo(now)?.texts.saleLabel;

/** Days / hours / minutes / seconds in `msLeft` (never negative). */
export function countdownParts(msLeft: number) {
  const s = Math.max(0, Math.floor(msLeft / 1000));
  return { d: Math.floor(s / 86400), h: Math.floor((s % 86400) / 3600), m: Math.floor((s % 3600) / 60), s: s % 60 };
}

/** The catalogue badge as shown now: "ЧЕРЕН ПЕТЪК" follows the phase; any other badge is returned unchanged. */
export function promoBadge(badge: string, resolved: ResolvedPromo | null, saleLabel: string | null): string | null {
  if (badge !== "ЧЕРЕН ПЕТЪК") return badge;
  return resolved?.texts.badge ?? (saleLabel ? saleLabel.toUpperCase() : null);
}

/**
 * Inline script for <body>: marks <html> before first paint - bf-off (no countdown now: the strip and the countdowns hide),
 * bf-day / bf-hours (strip colour). Honours ?promoPreview / the stored preview, like the provider.
 */
export const PROMO_PREPAINT_JS = (() => {
  const phases = PROMO_PHASES.map((p) => {
    const steps = [{ at: ms(p.start), t: p.texts }, ...(p.steps ?? []).map((s) => ({ at: ms(s.from), t: { ...p.texts, ...s.texts } }))];
    // Each step's tone and timer end, cumulative like resolvePromo.
    let acc: Partial<PromoTexts> = {};
    return [ms(p.start), endMs(p.end), steps.map((s) => { acc = { ...acc, ...s.t }; return [s.at, acc.tone ?? "normal", acc.timerEndsAt ? endMs(acc.timerEndsAt) : 0]; })];
  });
  const previews = Object.fromEntries(Object.entries(PROMO_PREVIEWS).map(([k, v]) => [k, ms(v)]));
  return (
    `(function(){try{var P=${JSON.stringify(phases)},V=${JSON.stringify(previews)},n=Date.now(),k=null;` +
    `try{k=new URLSearchParams(location.search).get("promoPreview");if(k==="off"){sessionStorage.removeItem("promoPreview");k=null}` +
    `else if(k&&V[k])sessionStorage.setItem("promoPreview",k);else k=sessionStorage.getItem("promoPreview")}catch(e){}` +
    `if(k&&V[k])n=V[k];var c=document.documentElement.classList,tone=null;` +
    `for(var i=0;i<P.length;i++){if(n>=P[i][0]&&n<=P[i][1]){var s=P[i][2],cur=null;for(var j=0;j<s.length;j++)if(n>=s[j][0])cur=s[j];` +
    `if(cur&&cur[2]&&n<=cur[2])tone=cur[1];}}` +
    `if(!tone)c.add("bf-off");else if(tone==="hours")c.add("bf-hours");else if(tone==="day")c.add("bf-day")}catch(e){}})()`
  );
})();
