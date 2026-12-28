import Image from "next/image";
import Link from "next/link";
import { XMAS_HERO, xmasEyebrow } from "@/lib/xmas-promo";

// Christmas home hero (owner, 14.12.2026; shown while XMAS_PROMO=true, lib/xmas-promo.ts). The photo public/hero-xmas.webp
// (1920x1086, WebP q97) is the last-sale necklace + bracelet in the Lorenzo Ricci box, restaged on bordeaux silk with fir, berries,
// a gold bow and candles (Higgsfield, owner's pick no. 5 of 5). Same box geometry as the last-sale hero (.bf-hero-img); the left of
// the photo is empty bordeaux for the text, and a bordeaux fade (.xm-hero-fade) blends it into the ground. No animation, no snow.

export function XmasHero() {
  const t = XMAS_HERO;
  return (
    <section
      data-testid="hero"
      className="xm-hero relative w-full h-screen min-h-[600px] max-h-[1000px] overflow-hidden [container-type:size]"
    >
      <div className="bf-hero-img absolute">
        <Image
          src="/hero-xmas.webp"
          alt="Колие и гривна с детелина в кутия Lorenzo Ricci с коледна украса"
          fill
          priority
          sizes="(max-width: 639px) 240vw, 100vw"
          className="object-cover"
        />
        <div aria-hidden className="xm-hero-fade absolute inset-0" />
      </div>

      <div className="relative z-10 h-full flex flex-col justify-start sm:justify-center px-6 sm:px-[6vw] pt-[148px] sm:pt-[96px]">
        <div className="max-w-[520px] sm:max-w-[44%] text-left">
          <p className="font-sans text-[10px] font-light tracking-[0.32em] uppercase text-[#d9bf7a]/80 mb-4 sm:mb-6">
            {xmasEyebrow()}
          </p>
          <span aria-hidden className="block w-12 h-px bg-[#c9a84c]/70 mb-5 sm:mb-7" />
          <h1 className="font-serif text-white text-display-lg text-balance mb-4 sm:mb-5">{t.title}</h1>
          <p className="font-sans text-sm sm:text-base font-light text-white/85 leading-relaxed tracking-wide [text-wrap:pretty]">
            {t.subtitle}
          </p>
          <div className="mt-6 sm:mt-9">
            <Link href={t.ctaHref} className="xm-cta inline-flex items-center justify-center min-w-[220px] px-8 py-4 font-sans text-[11px] font-medium tracking-[0.22em] uppercase transition-colors" data-testid="hero-xmas-cta">
              {t.ctaLabel}
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
