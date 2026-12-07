"use client";
import { type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePromo } from "@/components/promo/PromoProvider";
import { watchGiftActive } from "@/lib/watch-gift";

// Home promo hero (owner, 23.11.2026; last sale since 06.12.2026): the women's collection - clover necklace + bracelet in the
// Lorenzo Ricci box on black, the text in the black left half. Wording and the CTA come from lib/promo-phases.ts. No countdown.
// The photo (public/hero-last-collection.webp, 1920x1072) has a visible edge at ~45% of its width where the pure black meets the
// lighter backdrop; a black -> transparent gradient laid over the PHOTO (not the screen: the box below has the photo's own size)
// hides it. Box geometry + gradient per screen: app/globals.css .bf-hero-img.

export function PromoHero({ fallback }: { fallback: ReactNode }) {
  const { promo } = usePromo();
  if (!promo) return <>{fallback}</>;
  const t = promo.texts;
  // Short titles stay on one line from 640px; longer ones wrap, one step smaller, inside the black half.
  const long = t.title.length > 12;

  return (
    <section
      data-testid="hero"
      className="bf-hero relative w-full h-screen min-h-[600px] max-h-[1000px] overflow-hidden bg-black [container-type:size]"
    >
      <div className="bf-hero-img absolute">
        <Image
          src="/hero-last-collection.webp"
          alt="Колие и гривна с детелина в кутия Lorenzo Ricci"
          fill
          priority
          sizes="(max-width: 639px) 240vw, 100vw"
          className="object-cover"
        />
        <div aria-hidden className="bf-hero-fade absolute inset-0" />
      </div>

      <div className="relative z-10 h-full flex flex-col justify-start sm:justify-center px-6 sm:px-[6vw] pt-[128px] sm:pt-[96px]">
        <div className="max-w-[520px] sm:max-w-[46%] text-left">
          <p className="font-sans text-[10px] font-light tracking-[0.32em] uppercase text-white/60 mb-4 sm:mb-6">
            {t.eyebrow}
          </p>
          <h1 className={`font-serif text-white mb-4 sm:mb-5 ${long ? "text-display-lg text-balance" : "text-display-xl sm:whitespace-nowrap"}`}>{t.title}</h1>
          {t.subtitle && (
            <p className="font-sans text-sm sm:text-base font-light text-white/85 leading-relaxed tracking-wide [text-wrap:pretty]">
              {t.subtitle}
            </p>
          )}
          <div className="mt-6 sm:mt-9 flex flex-wrap gap-3">
            <Link href={t.ctaHref} className="btn-primary min-w-[220px]" data-testid="hero-bf-cta">
              {t.ctaLabel}
            </Link>
            {/* Watches + free cardholder, only while that gift runs (lib/watch-gift.ts) */}
            {t.cta2Label && t.cta2Href && watchGiftActive() && (
              <Link href={t.cta2Href} data-testid="hero-cta-watches"
                className="inline-flex items-center justify-center min-w-[220px] px-8 py-4 border border-white/70 text-white font-sans text-[11px] tracking-[0.22em] uppercase hover:bg-white hover:text-black transition-colors">
                {t.cta2Label}
              </Link>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
