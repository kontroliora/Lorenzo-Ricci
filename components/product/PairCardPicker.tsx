"use client";
import Image from "next/image";
import type { PickOption } from "@/components/product/OnePlusOnePicker";

// Yachting "2 for €99" (lib/one-plus-one.ts, pairsOnly): the second watch is picked from a few LARGE cards (photo + colour), not the
// small squares of the jewellery picker - there are only 2-3 colours, and on a phone each card must be easy to see and to tap.
// The page's own colour is one of the cards (the same watch twice is allowed). A colour that can't be had (sold out, or not enough
// left) is greyed out, marked "Изчерпан" and not clickable. Used on the product page and in the cart (an odd watch).

export function PairCardPicker({
  title, options, selected, onSelect, soldOutLabel = "Изчерпан", testId = "yachting-pair", sub,
}: {
  title: string;
  options: PickOption[];
  selected: string | null;
  onSelect: (slug: string) => void;
  soldOutLabel?: string;
  testId?: string;
  /** A short line under the title (the cart: "Двата за €99"). */
  sub?: string;
}) {
  const cols = options.length >= 3 ? "grid-cols-3" : "grid-cols-2";
  return (
    <div data-testid={testId} className="mt-5 scroll-mt-24">
      <p className="font-sans text-[14px] sm:text-[15px] font-semibold text-charcoal">{title}</p>
      {sub && <p className="font-sans text-[12.5px] text-ink-soft mt-0.5">{sub}</p>}
      <div role="radiogroup" aria-label={title} className={`mt-3 grid ${cols} gap-2.5 sm:gap-3`}>
        {options.map((o) => {
          const on = selected === o.slug;
          return (
            <button
              key={o.slug}
              type="button"
              role="radio"
              aria-checked={on}
              aria-disabled={!o.available}
              disabled={!o.available}
              onClick={() => onSelect(o.slug)}
              data-testid={`${testId}-${o.slug}`}
              className={`relative flex flex-col items-stretch text-left bg-white border-2 transition-all duration-150 ${
                on
                  ? "border-navy shadow-[0_0_0_3px_rgba(15,40,80,0.15)]"
                  : o.available ? "border-border hover:border-navy/50 cursor-pointer" : "border-border cursor-not-allowed"
              }`}
            >
              <span className="relative block w-full aspect-square">
                <Image
                  src={o.image.src}
                  alt={o.image.alt}
                  fill
                  quality={70}
                  sizes="(max-width: 640px) 33vw, 180px"
                  className={`object-contain p-2 ${o.available ? "" : "grayscale opacity-40"}`}
                />
              </span>
              <span className={`block px-2 pb-2.5 pt-1 text-center font-sans text-[13px] sm:text-[14px] leading-tight ${
                on ? "text-navy font-semibold" : o.available ? "text-charcoal" : "text-ink-faint line-through"
              }`}>
                {o.name}
              </span>
              {!o.available && (
                <span className="block -mt-1.5 pb-2 text-center font-sans text-[11px] text-ink-muted">{soldOutLabel}</span>
              )}
              {on && (
                <span aria-hidden className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full flex items-center justify-center bg-navy text-white text-[13px] leading-none">✓</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
