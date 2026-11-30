"use client";
import Link from "next/link";
import { usePromo, useCountdown } from "@/components/promo/PromoProvider";
import { countdownCells } from "@/components/promo/countdown-cells";

// Fixed strip right under the AnnouncementBar (top-9), the whole strip links to /namalenia. Its height is --bf-h
// (app/globals.css), which also moves the Header down and is reserved in the page flow by the spacer below, so no page offset
// (pt-[116px] etc.) had to change.
// Label, end moment and colour come from the running promo phase (lib/promo-phases.ts, components/promo/PromoProvider.tsx); no
// countdown in the phase = no strip. html.bf-off / bf-day / bf-hours are set before first paint (app/layout.tsx) and by the
// provider, so a static page never shows the strip (or its colour) in the wrong state.
// The digits are filled after mount (the pages are static, so the server can't know the time); their width is reserved with
// tabular figures, so nothing jumps. No library, no network request.

function Cell({ v, unit, pulse }: { v: string; unit: string; pulse?: boolean }) {
  return (
    <span className="whitespace-nowrap">
      <span
        // A fresh key every second restarts the soft fade-in on the seconds (no blinking, off with reduced motion).
        key={pulse ? v : undefined}
        className={`inline-block tabular-nums font-bold text-white text-[13px] sm:text-[14px] tracking-[0.02em] ${pulse && !v.startsWith("-") ? "bf-pulse" : ""}`}
      >
        {v}
      </span>
      <span className="ml-[1px] text-[9px] sm:text-[10px] font-normal text-white/55">{unit}</span>
    </span>
  );
}

export function BlackFridayBar() {
  const { promo } = usePromo();
  const left = useCountdown(promo?.timerEndMs ?? null);
  if (!promo || promo.timerEndMs === null) return null;
  const t = promo.texts;

  return (
    <>
      <Link
        id="bf-bar"
        href="/namalenia"
        data-testid="bf-countdown"
        className="fixed top-9 left-0 right-0 z-[51] flex items-center justify-center gap-2.5 sm:gap-4 bg-black px-3 font-sans text-[10px] sm:text-[11px] uppercase tracking-[0.1em] sm:tracking-[0.18em] text-white whitespace-nowrap overflow-hidden transition-colors duration-500"
        style={{ height: "var(--bf-h)" }}
      >
        <span className="font-medium text-gold">
          <span className="hidden sm:inline">{t.barLabel}</span>
          <span className="sm:hidden">{t.barShort ?? "ИЗТИЧА СЛЕД"}</span>
        </span>
        <span role="timer" aria-live="off" className="flex items-baseline gap-1.5 sm:gap-2.5">
          {countdownCells(left, t.timerFormat).map((c) => (
            <Cell key={c.unit} v={c.v} unit={c.unit} pulse={c.seconds} />
          ))}
        </span>
      </Link>
      <div aria-hidden className="bf-spacer" style={{ height: "var(--bf-h)" }} />
    </>
  );
}
