"use client";
import { usePromoBadge } from "@/components/promo/PromoText";
import Image from "next/image";
import { GRID_CARD_SIZES } from "@/lib/image-loader";
import Link from "next/link";
import { useState } from "react";
import { useCanHover } from "@/lib/use-can-hover";
import type { Product } from "@/lib/types";
import { useCartStore } from "@/lib/store";
import { reviewSummary } from "@/lib/reviews";
import { useCountry } from "@/lib/country";
import { displayPrice } from "@/lib/price";
import { useGiftFor, useLeatherStock } from "@/lib/use-gifts";
import { lowStockCount, CARD_SAVINGS_CLASS, CARD_LOW_STOCK_CLASS, CARD_GIFT_CLASS } from "@/lib/home-card-hints";
import { giftDisplayName } from "@/lib/gifts";
import { bgShipsFree } from "@/lib/shipping-rules";
import { FreeShippingBadge, OnePlusOneLine, CardWarrantyLine } from "@/components/product/PriceExtras";
import { isCollectionSlug } from "@/lib/new-collection";
import { opoGroupOf, opoPriceLineBg } from "@/lib/one-plus-one";
import { savingsWithWatchGiftEur, watchGiftActive, WATCH_GIFT_TEXT } from "@/lib/watch-gift";
import { discountPct } from "@/lib/sale-campaign";

interface ProductCardProps {
  /** `sizes` of the card photos: the default fits 2-4 cards per row; one-per-row listings pass LISTING_CARD_SIZES. */
  sizes?: string;
  product: Product;
  priority?: boolean;
  learnMore?: boolean;
  reviewCount?: number;
  reviewAvg?: number;
}

export function ProductCard({ product, priority = false, learnMore = false, sizes = GRID_CARD_SIZES, reviewCount: reviewCountProp, reviewAvg: reviewAvgProp }: ProductCardProps) {
  const [hovered, setHovered] = useState(false);
  const canHover = useCanHover();
  const [added, setAdded] = useState(false);
  const [isNight, setIsNight] = useState(false);
  const { addItem } = useCartStore();

  // Live availability - a product at 0 available is shown sold-out in the grid, automatically, for every category.
  // One batched call shared by every card on the page (/api/leather-stock, same numbers as the panel's "Налични").
  // inStock: false in lib/products.ts is the owner's off switch - sold out regardless of count.
  const stockMap = useLeatherStock(true);
  const liveStock = stockMap?.[product.slug];
  const badge = usePromoBadge(product.badge); // "ЧЕРЕН ПЕТЪК" follows the promo phase (lib/promo-phases.ts)
  const isSoldOut = (typeof liveStock === "number" && liveStock <= 0) || !product.inStock;

  // Clutches carry a free gift cardholder; the badge goes away if none is left to give.
  const giftSlug = useGiftFor(product.slug, 1);
  const hasGift = giftSlug !== null;

  const isWatch = product.category === "watches";
  const price = displayPrice(product, useCountry());

  // Both hint lines on every card (homepage and listings): the saving while the struck EUR price is shown, the low-stock line from the one shared batched call.
  // Watches during the cardholder offer: the saving includes the free cardholder (+€65), also on a watch without a sale price.
  const saved = !isSoldOut && (price.original || (isWatch && watchGiftActive())) ? savingsWithWatchGiftEur(product) : null;
  const left = !isSoldOut ? lowStockCount(liveStock) : null;
  const shipsFree = !isSoldOut && bgShipsFree(product);
  const opo = isSoldOut ? undefined : opoGroupOf(product.slug); // 1+1 group: badge on the photo + line under the price

  const productSummary = reviewSummary[product.slug];
  const reviewCount = reviewCountProp ?? productSummary?.count ?? 0;
  const avgRating = reviewAvgProp ?? productSummary?.avg ?? 0;

  // Night image for watches is always images[1]
  const nightImage = isWatch ? (product.images[1] ?? product.coverImage) : null;
  // Second image for non-watch hover swap
  const secondImage = product.images[1] ?? product.coverImage;

  const handleAdd = (e: React.MouseEvent) => {
    e.preventDefault();
    addItem(product);
    setAdded(true);
    setTimeout(() => setAdded(false), 1800);
  };

  const handleNightToggle = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsNight((n) => !n);
  };

  return (
    <div
      className="group relative flex flex-col product-card-hover"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* Image container */}
      <Link href={`/products/${product.slug}`} className={`block relative overflow-hidden bg-white aspect-square ${isSoldOut ? "grayscale [&_img]:opacity-60" : ""}`}>

        {isWatch ? (
          <>
            {/* Day image - no transition class for instant switch */}
            <Image
              src={product.coverImage.src}
              alt={product.coverImage.alt}
              fill
              priority={priority}
              quality={85}
              sizes={sizes}
              className={`object-contain object-center p-4 ${isNight ? "opacity-0" : "opacity-100"}`}
            />
            {/* Night image - no transition class for instant switch */}
            {nightImage && (
              <Image
                src={nightImage.src}
                alt={nightImage.alt}
                fill
                quality={85}
                sizes={sizes}
                className={`object-contain object-center p-4 ${isNight ? "opacity-100" : "opacity-0"}`}
              />
            )}
            {/* Moon / Sun toggle button */}
            <button
              onClick={handleNightToggle}
              aria-label={isNight ? "Нощна снимка" : "Дневна снимка"}
              className="absolute top-3 right-3 z-20 w-8 h-8 [@media(pointer:coarse)]:w-11 [@media(pointer:coarse)]:h-11 rounded-full bg-white/85 backdrop-blur-sm border border-border flex items-center justify-center hover:bg-white transition-colors duration-200 shadow-sm"
            >
              {isNight ? (
                /* Sun */
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4 text-amber-500">
                  <circle cx="12" cy="12" r="4"/>
                  <line x1="12" y1="2" x2="12" y2="4"/>
                  <line x1="12" y1="20" x2="12" y2="22"/>
                  <line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/>
                  <line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/>
                  <line x1="2" y1="12" x2="4" y2="12"/>
                  <line x1="20" y1="12" x2="22" y2="12"/>
                  <line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/>
                  <line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>
                </svg>
              ) : (
                /* Moon */
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4 text-navy">
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
                </svg>
              )}
            </button>
          </>
        ) : (
          <>
            {/* Non-watch: hover image swap */}
            <Image
              src={product.coverImage.src}
              alt={product.coverImage.alt}
              fill
              priority={priority}
              quality={85}
              sizes={sizes}
              className={`object-contain object-center p-4 transition-all duration-700 ease-out ${
                hovered ? "opacity-0 scale-105" : "opacity-100 scale-100"
              }`}
            />
            {/* Hover photo: only where a mouse can hover (lib/use-can-hover.ts) - phones never see it, so they no longer download it. */}
            {(canHover || hovered) && (
              <Image
                src={secondImage.src}
                alt={secondImage.alt}
                fill
                quality={80}
                sizes={sizes}
                // Women's collection: the hover photo (on model) fills the card edge to edge - no padding, same box as photo no. 1.
                className={`${isCollectionSlug(product.slug) ? "object-cover" : "object-contain p-4"} object-center transition-all duration-700 ease-out ${
                  hovered ? "opacity-100 scale-100" : "opacity-0 scale-95"
                }`}
              />
            )}
          </>
        )}

        {/* Badges */}
        <div className="absolute top-3 left-3 flex flex-col items-start gap-1.5 z-10">
          {price.original && !isSoldOut && (
            <span data-testid="card-discount-pct-badge" className="bg-[#CC0000] text-white font-sans text-xs font-bold tracking-[0.5px] px-2 py-1 rounded whitespace-nowrap">
              -{Math.round(discountPct(product))}%
            </span>
          )}
          {badge && !isSoldOut && (
            <span className="bg-white/95 text-navy border border-navy/20 font-sans text-[9px] font-medium tracking-[0.18em] uppercase px-2.5 py-1 whitespace-nowrap">
              {badge}
            </span>
          )}
          {hasGift && !isSoldOut && (
            <span className="bg-navy text-white font-sans text-[9px] font-medium tracking-[0.18em] uppercase px-2.5 py-1 whitespace-nowrap">
              + Подарък кардхолдър
            </span>
          )}
          {/* Watch + free cardholder (lib/watch-gift.ts): same red badge as the 1+1 */}
          {isWatch && !isSoldOut && watchGiftActive() && (
            <span data-testid="card-watch-gift-badge" className="bg-[#B3121F] text-white font-sans text-[9px] font-medium tracking-[0.18em] uppercase px-2.5 py-1 whitespace-nowrap">
              {WATCH_GIFT_TEXT.badge}
            </span>
          )}
          {opo && (
            <span data-testid="card-opo-badge" className="bg-[#B3121F] text-white font-sans text-[9px] font-medium tracking-[0.18em] uppercase px-2.5 py-1 whitespace-nowrap">
              {opo.text.bg.badge}
            </span>
          )}
        </div>

        {/* Quick-add / learn-more overlay */}
        {!isSoldOut && (
          <div
            className={`absolute inset-x-0 bottom-0 bg-navy/90 backdrop-blur-sm py-3.5 px-4 transition-all duration-400 ${
              hovered ? "opacity-100 translate-y-0" : "opacity-0 translate-y-full"
            }`}
          >
            {learnMore ? (
              // Not a <Link>: this sits inside the outer image <Link> above, and an
              // <a> can't nest inside another <a> (invalid HTML - was breaking
              // hydration on every page that renders this card). Same destination,
              // so the outer Link already handles the click.
              <span className="block w-full text-center font-sans text-xs font-medium tracking-[0.22em] uppercase text-white/80 hover:text-white transition-colors duration-200">
                НАУЧИ ПОВЕЧЕ
              </span>
            ) : (
              <button
                onClick={handleAdd}
                className={`w-full font-sans text-xs font-medium tracking-[0.22em] uppercase transition-colors duration-200 ${
                  added ? "text-white" : "text-white/80 hover:text-white"
                }`}
              >
                {added ? "✓ ДОБАВЕНО" : "ДОБАВИ В КОЛИЧКАТА"}
              </button>
            )}
          </div>
        )}

        {/* Sold-out overlay - live available === 0, or switched off in lib/products.ts */}
        {isSoldOut && (
          <div className="absolute inset-0 z-[15] flex items-center justify-center bg-ivory/25">
            <span data-testid="sold-out-badge" className="font-sans text-[10px] tracking-[0.22em] uppercase bg-charcoal/90 text-white px-3 py-1.5">
              Изчерпан
            </span>
          </div>
        )}
      </Link>

      {/* Info */}
      <div className="pt-4 flex-1 flex flex-col">
        <Link href={`/products/${product.slug}`}>
          <h3 className="font-serif text-lg text-charcoal group-hover:text-navy transition-colors duration-300 mb-1">
            {product.name}
          </h3>
        </Link>

        {reviewCount > 0 && (
          <div className="flex items-center gap-1.5 mb-2">
            <div className="flex gap-px">
              {Array.from({ length: 5 }).map((_, i) => (
                <span key={i} className={`text-[11px] ${i < Math.round(avgRating) ? "text-navy" : "text-ink-faint"}`}>★</span>
              ))}
            </div>
            <span className="font-sans text-[12px] text-ink-muted">
              {avgRating.toFixed(1)} · {reviewCount} {reviewCount === 1 ? "ревю" : "ревюта"}
            </span>
          </div>
        )}

        <div className="mt-auto flex items-center gap-3">
          <span className={`font-serif text-xl ${isSoldOut ? "text-ink-muted" : "text-navy"}`}>
            {price.text}
          </span>
          {price.original && (
            <span className="font-sans text-sm text-ink-soft line-through">
              {price.original}
            </span>
          )}
        </div>

        {saved !== null && (
          <p data-testid="home-savings" className={`mt-1 ${CARD_SAVINGS_CLASS}`}>Спестявате €{saved}</p>
        )}
        {opo && <OnePlusOneLine badge={opo.text.bg.badge} line={opoPriceLineBg(product.slug)} size="card" />}
        {isCollectionSlug(product.slug) && <CardWarrantyLine text="Доживотна гаранция" />}
        {giftSlug && !isSoldOut && (
          <p data-testid="card-gift" className={`mt-1 ${CARD_GIFT_CLASS}`}>🎁 + подарък: {giftDisplayName(giftSlug)}</p>
        )}
        {shipsFree && (
          <div className="mt-1.5"><FreeShippingBadge text="Безплатна доставка" size="card" /></div>
        )}
        {left !== null && (
          <p data-testid="home-low-stock" className={`mt-1 ${CARD_LOW_STOCK_CLASS}`}>Остават {left} бр.</p>
        )}

      </div>
    </div>
  );
}
