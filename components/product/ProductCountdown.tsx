"use client";
import { usePromo, useCountdown } from "@/components/promo/PromoProvider";
import { countdownCells } from "@/components/promo/countdown-cells";

// The promo countdown on the product page: under the price ("page") and in the sticky add-to-cart bar ("bar"). Light background,
// dark digits. End moment, label and format come from the running promo phase (lib/promo-phases.ts); no countdown = nothing
// (and html.bf-off hides it before first paint on an older page, app/globals.css .bf-sale).

export function ProductCountdown({ variant = "page" }: { variant?: "page" | "bar" }) {
  const { promo } = usePromo();
  const left = useCountdown(promo?.timerEndMs ?? null);
  if (!promo || promo.timerEndMs === null) return null;
  const cells = countdownCells(left, promo.texts.timerFormat);
  const days = promo.texts.timerFormat === "days";

  if (variant === "bar") {
    // Phones: ~90px next to the button, so no label and no seconds; from 640px the label and the seconds too.
    return (
      <p data-testid="bar-countdown" role="timer" className="bf-sale mt-1 font-sans text-[11px] leading-none text-[#B3121F] whitespace-nowrap overflow-hidden">
        <span className="hidden sm:inline font-medium">{promo.texts.heroTimerLabel ?? "Изтича след"} </span>
        <span className="tabular-nums font-semibold">
          {cells.map((c, i) => (
            <span key={c.unit} className={c.seconds ? "hidden sm:inline" : undefined}>
              {i > 0 ? " " : ""}{c.v}{days ? " " : ""}{c.unit}
            </span>
          ))}
        </span>
      </p>
    );
  }

  return (
    <p data-testid="product-countdown" role="timer"
      className="bf-sale mt-3 flex flex-wrap items-baseline gap-x-2.5 gap-y-1 font-sans text-[12.5px] text-[#B3121F]">
      <span className="whitespace-nowrap font-medium tracking-[0.04em] uppercase text-[11.5px]">{promo.texts.productTimerLabel}</span>
      <span className="flex items-baseline gap-2">
        {cells.map((c) => (
          <span key={c.unit} className="whitespace-nowrap">
            <span className="tabular-nums font-semibold text-navy text-[15px]">{c.v}</span>
            <span className={`${days ? "ml-[3px]" : "ml-[2px]"} text-[11px] text-ink-muted`}>{c.unit}</span>
          </span>
        ))}
      </span>
    </p>
  );
}
