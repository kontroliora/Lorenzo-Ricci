"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { PROMO_PREVIEWS, resolvePromo, type ResolvedPromo } from "@/lib/promo-phases";
import { campaignLabel } from "@/lib/sale-campaign";

// The running promo phase for every client component (lib/promo-phases.ts). One provider in app/layout.tsx.
//   - First render = the moment the server rendered the page (`initialAt`), so server and client HTML match (no hydration
//     mismatch); right after mount it switches to the real moment (or the ?promoPreview one).
//   - Re-checked every 30 s and exactly at the next boundary, so midnight switches without a reload, even on an old cached page.
//   - ?promoPreview=cybermonday|cyberweek|lastday|xmas|blackfriday pretends the clock is at that moment (it then runs on);
//     kept for the tab in sessionStorage, so it survives navigation and reloads. ?promoPreview=off clears it.

let offsetMs = 0;
/** "Now" for promo purposes: the real clock, shifted while a preview is on. Absolute instant, so the visitor's time zone is irrelevant. */
export const promoNow = (): number => Date.now() + offsetMs;

function readPreviewOffset(): number {
  try {
    const q = new URLSearchParams(window.location.search).get("promoPreview");
    if (q === "off") sessionStorage.removeItem("promoPreview");
    else if (q && PROMO_PREVIEWS[q]) sessionStorage.setItem("promoPreview", q);
    const k = q === "off" ? null : sessionStorage.getItem("promoPreview");
    return k && PROMO_PREVIEWS[k] ? Date.parse(PROMO_PREVIEWS[k]) - Date.now() : 0;
  } catch {
    return 0;
  }
}

interface PromoState {
  promo: ResolvedPromo | null;
  /** Sale label now (the phase's own, else lib/sale-campaign.ts's table), or null. */
  saleLabel: string | null;
  /** Re-pick the phase now (a countdown that just reached zero calls it). */
  refresh: () => void;
}

const stateAt = (at: number) => ({ promo: resolvePromo(at), saleLabel: campaignLabel(new Date(at)) });
const sig = (s: ReturnType<typeof stateAt>) => `${s.promo?.key ?? "-"}|${s.saleLabel ?? "-"}`;

const PromoContext = createContext<PromoState>({ ...stateAt(Date.now()), refresh: () => {} });

export function PromoProvider({ initialAt, children }: { initialAt: number; children: ReactNode }) {
  const [state, setState] = useState(() => stateAt(initialAt));

  const refresh = useCallback(() => {
    const next = stateAt(promoNow());
    setState((cur) => (sig(cur) === sig(next) ? cur : next));
  }, []);

  useEffect(() => {
    offsetMs = readPreviewOffset();
    refresh();
    const id = setInterval(refresh, 30_000);
    return () => clearInterval(id);
  }, [refresh]);

  // Exactly at the next boundary as well (the 30 s check is the safety net, e.g. after the tab slept).
  useEffect(() => {
    const at = state.promo?.nextChangeMs ?? resolvePromo(promoNow())?.nextChangeMs;
    if (!at) return;
    const wait = at - promoNow() + 50;
    if (wait <= 0 || wait > 2 ** 31 - 1) return;
    const id = setTimeout(refresh, wait);
    return () => clearTimeout(id);
  }, [state, refresh]);

  // <html> classes for the countdown strip and the countdowns' CSS (app/globals.css): same rule as PROMO_PREPAINT_JS.
  useEffect(() => {
    const c = document.documentElement.classList;
    const p = state.promo;
    const on = !!p && p.timerEndMs !== null;
    c.toggle("bf-off", !on);
    c.toggle("bf-hours", on && p!.texts.tone === "hours");
    c.toggle("bf-day", on && p!.texts.tone === "day");
  }, [state]);

  const value = useMemo(() => ({ ...state, refresh }), [state, refresh]);
  return <PromoContext.Provider value={value}>{children}</PromoContext.Provider>;
}

export const usePromo = () => useContext(PromoContext);

/** Milliseconds left to `endMs` on the promo clock, ticking every second; null before mount (digits show "--"). */
export function useCountdown(endMs: number | null): number | null {
  const { refresh } = usePromo();
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (endMs === null) return setLeft(null);
    const tick = () => {
      const ms = endMs - promoNow();
      setLeft(Math.max(0, ms));
      if (ms <= 0) refresh();
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [endMs, refresh]);
  return left;
}
