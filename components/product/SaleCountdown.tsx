"use client";
import { usePromo, useCountdown } from "@/components/promo/PromoProvider";
import { countdownCells } from "@/components/promo/countdown-cells";

// The countdown in the /namalenia hero and in the home promo hero. End moment, label and format come from the running promo phase
// (lib/promo-phases.ts); no phase with a countdown = nothing. html.bf-off (pre-paint check, app/layout.tsx) hides it before first
// paint on a page built earlier (app/globals.css .bf-sale). Digits are filled after mount; tabular figures keep their width.

export function SaleCountdown({ label, className = "mt-4 justify-center" }: {
  /** Text before the digits (default: the phase's /namalenia wording). */
  label?: string;
  /** Margin / alignment (default: centred, as in the /namalenia hero). */
  className?: string;
} = {}) {
  const { promo } = usePromo();
  const left = useCountdown(promo?.timerEndMs ?? null);
  if (!promo || promo.timerEndMs === null) return null;
  const days = promo.texts.timerFormat === "days";

  return (
    <p
      data-testid="sale-countdown"
      role="timer"
      className={`bf-sale ${className} flex flex-wrap items-baseline gap-x-3 gap-y-1 font-sans text-[13px] sm:text-sm font-light text-white/80`}
    >
      <span className="whitespace-nowrap">{label ?? promo.texts.salePageLabel ?? "Офертите изтичат след"}</span>
      <span className={`flex items-baseline ${days ? "gap-2.5 sm:gap-3" : "gap-2 sm:gap-2.5"}`}>
        {countdownCells(left, promo.texts.timerFormat).map((c) => (
          <span key={c.unit} className="whitespace-nowrap">
            <span className="tabular-nums font-semibold text-white text-[17px] sm:text-[20px] tracking-[0.02em]">{c.v}</span>
            <span className={`${days ? "ml-1" : "ml-[2px]"} text-[11px] sm:text-xs text-white/65`}>{c.unit}</span>
          </span>
        ))}
      </span>
    </p>
  );
}
