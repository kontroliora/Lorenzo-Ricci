"use client";
import { useState } from "react";
import Image from "next/image";
import { getProductBySlug } from "@/lib/products";
import { useCartStore } from "@/lib/store";
import { displayPrice } from "@/lib/price";
import { useCountry } from "@/lib/country";
import { useLeatherStock } from "@/lib/use-gifts";
import { trackWithCapi, genEventId } from "@/lib/fbq";
import { watchGiftActive } from "@/lib/watch-gift";
import { SHELF } from "@/lib/storefront";

// Cardholder page (owner, 06.12.2026): the watch gift the other way round - pick one of the three Yachting watches and the watch
// goes into the cart with THIS cardholder as its free gift, exactly as if the customer had picked the cardholder on the watch's
// page (useCartStore.addItem(watch, cardholderSlug) -> CartItem.giftSlugs). No new price, cart or order rule: the watch keeps its
// own price, the cardholder stays a gift line that /api/order re-derives and reserves (lib/watch-gift.ts, lib/gifts.ts).

export const WATCH_FOR_CARDHOLDER = ["yachting-black", "yachting-blue", "yachting-white"] as const;

export function WatchForCardholder({ cardholderSlug, cardholderAvailable }: { cardholderSlug: string; cardholderAvailable: boolean }) {
  const { addItem, items } = useCartStore();
  const country = useCountry();
  const on = watchGiftActive() && SHELF.watches && cardholderAvailable;
  const stock = useLeatherStock(on);
  const [picked, setPicked] = useState<string | null>(null);
  const [added, setAdded] = useState(false);
  if (!on) return null;

  const inCart = (slug: string) => items.reduce((n, i) => n + (i.product.slug === slug ? i.quantity : 0), 0);
  const watches = WATCH_FOR_CARDHOLDER.flatMap((slug) => {
    const p = getProductBySlug(slug);
    if (!p) return [];
    const live = stock?.[slug];
    const left = typeof live === "number" ? live : p.stock ?? Infinity;
    return [{ p, available: p.inStock && left - inCart(slug) >= 1, left }];
  });
  if (!watches.some((w) => w.available)) return null;
  const sel = watches.find((w) => w.p.slug === picked && w.available) ?? null;

  const add = () => {
    if (!sel) return;
    addItem({ ...sel.p, stock: typeof sel.left === "number" && Number.isFinite(sel.left) ? sel.left : sel.p.stock }, cardholderSlug);
    setAdded(true);
    setPicked(null);
    setTimeout(() => setAdded(false), 2000);
    trackWithCapi("AddToCart", {
      content_ids: [sel.p.sku], content_name: sel.p.name, content_type: "product", value: sel.p.price, currency: "EUR", num_items: 1,
    }, genEventId("ATC"));
  };

  return (
    <div data-testid="watch-for-cardholder" className="mt-5 border border-[#2E6B3F]/25 bg-[#2E6B3F]/[0.04] p-4">
      <p className="font-sans text-[13px] font-medium text-charcoal">Вземете този портфейл за карти подарък с часовник</p>
      <p className="mt-0.5 font-sans text-[12px] leading-snug text-ink-soft">Изберете часовник – портфейлът за карти идва безплатно към него.</p>
      <div role="radiogroup" aria-label="Изберете часовник" className="mt-3 grid grid-cols-3 gap-2.5">
        {watches.map(({ p, available }) => {
          const isOn = picked === p.slug;
          return (
            <button
              key={p.slug}
              type="button"
              role="radio"
              aria-checked={isOn}
              disabled={!available}
              onClick={() => setPicked(isOn ? null : p.slug)}
              data-testid={`watch-pick-${p.slug}`}
              className={`group text-center ${available ? "cursor-pointer" : "cursor-not-allowed"}`}
            >
              <span className={`relative block aspect-square overflow-hidden bg-white border-2 transition-all duration-150 ${
                isOn ? "border-navy shadow-[0_0_0_3px_rgba(15,40,80,0.15)]" : available ? "border-border group-hover:border-navy/40" : "border-border"
              }`}>
                <Image src={p.coverImage.src} alt={p.coverImage.alt} fill quality={60} sizes="120px"
                  className={`object-contain p-1.5 ${available ? "" : "grayscale opacity-40"}`} />
                {isOn && <span aria-hidden className="absolute top-0 right-0 w-5 h-5 flex items-center justify-center bg-navy text-white text-[11px] leading-none">✓</span>}
              </span>
              <span className={`block mt-1 font-sans text-[11px] leading-tight ${isOn ? "text-navy font-medium" : available ? "text-ink-soft" : "text-ink-faint line-through"}`}>{p.name}</span>
              <span className="block font-sans text-[11px] text-ink-muted">{available ? displayPrice(p, country).text : "Изчерпан"}</span>
            </button>
          );
        })}
      </div>
      <button
        type="button"
        data-testid="watch-for-cardholder-add"
        onClick={add}
        disabled={!sel && !added}
        className={`mt-3 w-full justify-center text-center max-sm:px-3 max-sm:tracking-[0.1em] ${sel || added ? "btn-primary" : "btn-outline opacity-60 cursor-not-allowed"}`}
      >
        {added ? "✓ ДОБАВЕНО В КОЛИЧКАТА" : sel ? `Добави часовник + подарък – ${displayPrice(sel.p, country).text}` : "Изберете часовник"}
      </button>
    </div>
  );
}
