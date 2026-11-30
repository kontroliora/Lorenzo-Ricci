"use client";
import { type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePromo } from "@/components/promo/PromoProvider";
import { SaleCountdown } from "@/components/product/SaleCountdown";

// Home promo hero (owner, 23.11.2026; phases by date since 29.11.2026): the clover necklace + bracelet in the Lorenzo Ricci box on
// black, the text in the black left half. All wording, the CTA and the countdown come from the running promo phase
// (lib/promo-phases.ts: Black Friday -> Cyber week -> Christmas), picked again in the browser after mount and every 30 s
// (components/promo/PromoProvider.tsx), so it switches at midnight on a cached page too. Outside every phase `fallback` (the
// usual "Дамска колекция" hero, components/home/Hero.tsx, untouched) is drawn instead.
// The photo (public/hero-black-friday.webp, 1920x1072) has a visible edge at ~45% of its width where the pure black meets the
// lighter backdrop; a black -> transparent gradient laid over the PHOTO (not the screen: the box below has the photo's own size)
// hides it. Box geometry + gradient per screen: app/globals.css .bf-hero-img.

export function BlackFridayHero({ fallback }: { fallback: ReactNode }) {
  const { promo } = usePromo();
  if (!promo) return <>{fallback}</>;
  const t = promo.texts;
  // Short titles ("Черен петък") stay on one line from 640px as before; longer ones wrap, one step smaller, inside the black half.
  const long = t.title.length > 12;

  return (
    <section
      data-testid="hero"
      className="bf-hero relative w-full h-screen min-h-[600px] max-h-[1000px] overflow-hidden bg-black [container-type:size]"
    >
      <div className="bf-hero-img absolute">
        <Image
          src="/hero-black-friday.webp"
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
          <p className="flex flex-wrap items-center gap-x-3 gap-y-2 font-sans text-sm sm:text-base font-light text-white/85 tracking-widest uppercase">
            {t.chip && (
              <span className="font-sans text-[11px] sm:text-xs font-semibold tracking-[0.16em] bg-[#B3121F] text-white px-2.5 py-1">
                {t.chip}
              </span>
            )}
            <span>{t.subtitle}</span>
          </p>
          <SaleCountdown label={t.heroTimerLabel} className="mt-4 sm:mt-5 justify-start" />
          <Link href={t.ctaHref} className="btn-primary min-w-[220px] mt-6 sm:mt-9" data-testid="hero-bf-cta">
            {t.ctaLabel}
          </Link>
        </div>
      </div>
    </section>
  );
}
