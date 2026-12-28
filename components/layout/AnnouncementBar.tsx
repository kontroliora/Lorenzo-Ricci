import { LanguageSwitch } from "@/components/ui/LanguageSwitch";
import { LAST_SALE_BAR } from "@/lib/promo-phases";
import { XMAS_PROMO, xmasBar } from "@/lib/xmas-promo";

// The top black bar (owner, 06.12.2026): one fixed line for the last sale, no rotation, no dates (lib/promo-phases.ts).
// XMAS_PROMO=true (lib/xmas-promo.ts): the New Year / winter line instead (by date), still no countdown and no dates.
// Phones: the same words on two short lines (one line does not fit 375px).

export function AnnouncementBar() {
  return (
    <div className="fixed top-0 left-0 right-0 z-[51] h-9 bg-charcoal flex items-center justify-center px-4 sm:px-8 overflow-hidden">
      <p
        data-testid="announcement"
        className="font-sans text-[9px] sm:text-[10px] leading-[1.35] tracking-[0.08em] sm:tracking-[0.2em] uppercase text-white font-medium text-center sm:whitespace-nowrap [text-wrap:balance]"
      >
        {XMAS_PROMO ? xmasBar() : LAST_SALE_BAR}
      </p>
      {/* Desktop only: on phones the switch lives in the menu and the footer (a switch beside the cart pushed the logo off-centre) */}
      <LanguageSwitch current="bg" className="hidden sm:flex absolute right-8 top-1/2 -translate-y-1/2 text-white" />
    </div>
  );
}
