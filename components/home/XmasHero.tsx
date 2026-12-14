import Image from "next/image";
import Link from "next/link";
import { XMAS_HERO } from "@/lib/xmas-promo";

// Christmas home hero (owner, 13.12.2026; shown while XMAS_PROMO=true, lib/xmas-promo.ts). The same necklace + bracelet photo as
// the last-sale hero (public/hero-last-collection.webp) and the same box geometry (.bf-hero-img), on a deep bordeaux ground; the
// Christmas elements (pine sprigs, a gold ribbon, a small gift box, warm candle light) are SVG / CSS laid AROUND the photo, never
// over the jewellery, and the photo pixels are not changed. No animation, no snow. Styles: app/globals.css .xm-*.

/** Tiny deterministic random (same SVG on every render). */
function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

/** A pine sprig: a curved stem with needles on both sides, dark green with a few gold-touched needles. viewBox 0 0 240 240. */
function PineSprig({ seed, className }: { seed: number; className?: string }) {
  const r = rng(seed);
  const needles: { x1: number; y1: number; x2: number; y2: number; gold: boolean; w: number }[] = [];
  // Main stem: quadratic from (20,220) via (90,90) to (225,20); two side stems.
  const stems = [
    { p0: [20, 220], p1: [95, 95], p2: [225, 22], len: 30 },
    { p0: [78, 138], p1: [70, 80], p2: [52, 30], len: 21 },
    { p0: [128, 86], p1: [165, 100], p2: [215, 112], len: 20 },
  ];
  const paths: string[] = [];
  for (const st of stems) {
    const [x0, y0] = st.p0, [x1, y1] = st.p1, [x2, y2] = st.p2;
    paths.push(`M${x0} ${y0} Q${x1} ${y1} ${x2} ${y2}`);
    for (let t = 0.04; t <= 0.98; t += 0.026) {
      const x = (1 - t) ** 2 * x0 + 2 * (1 - t) * t * x1 + t * t * x2;
      const y = (1 - t) ** 2 * y0 + 2 * (1 - t) * t * y1 + t * t * y2;
      const dx = 2 * (1 - t) * (x1 - x0) + 2 * t * (x2 - x1);
      const dy = 2 * (1 - t) * (y1 - y0) + 2 * t * (y2 - y1);
      const a = Math.atan2(dy, dx);
      const L = st.len * (1 - t * 0.45) * (0.85 + r() * 0.3);
      for (const side of [-1, 1]) {
        const b = a + side * (0.62 + r() * 0.32);
        needles.push({ x1: x, y1: y, x2: x + Math.cos(b) * L, y2: y + Math.sin(b) * L, gold: r() < 0.09, w: 1.3 + r() * 0.7 });
      }
    }
  }
  const id = `pg${seed}`;
  return (
    <svg viewBox="0 0 240 240" className={className} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#0f2b1d" />
          <stop offset="1" stopColor="#2f5a3f" />
        </linearGradient>
      </defs>
      {paths.map((d, i) => <path key={i} d={d} fill="none" stroke="#3b2a18" strokeWidth={i ? 1.6 : 2.4} strokeLinecap="round" />)}
      {needles.map((n, i) => (
        <line key={i} x1={n.x1} y1={n.y1} x2={n.x2} y2={n.y2} stroke={n.gold ? "#c9a84c" : `url(#${id})`}
          strokeOpacity={n.gold ? 0.8 : 1} strokeWidth={n.w} strokeLinecap="round" />
      ))}
    </svg>
  );
}

/** A small gift box, bordeaux with a gold ribbon and bow. viewBox 0 0 200 200. */
function GiftBox({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 200" className={className} aria-hidden>
      <defs>
        <linearGradient id="xmBoxFront" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#6a1424" />
          <stop offset="1" stopColor="#2c0710" />
        </linearGradient>
        <linearGradient id="xmBoxSide" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#3a0a14" />
          <stop offset="1" stopColor="#1c0408" />
        </linearGradient>
        <linearGradient id="xmGold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#8a6a22" />
          <stop offset=".45" stopColor="#e8d5a3" />
          <stop offset=".7" stopColor="#c9a84c" />
          <stop offset="1" stopColor="#7a5c1c" />
        </linearGradient>
      </defs>
      {/* body: front + side + lid */}
      <path d="M30 92 L138 92 L138 186 L30 186 Z" fill="url(#xmBoxFront)" />
      <path d="M138 92 L176 76 L176 168 L138 186 Z" fill="url(#xmBoxSide)" />
      <path d="M24 78 L144 78 L144 96 L24 96 Z" fill="#7a1a2c" />
      <path d="M144 78 L182 62 L182 80 L144 96 Z" fill="#40101a" />
      <path d="M24 78 L62 62 L182 62 L144 78 Z" fill="#8c2236" />
      {/* ribbon bands */}
      <path d="M78 96 L90 96 L90 186 L78 186 Z" fill="url(#xmGold)" />
      <path d="M78 78 L90 78 L90 96 L78 96 Z" fill="url(#xmGold)" />
      <path d="M78 78 L116 62 L128 62 L90 78 Z" fill="url(#xmGold)" />
      <path d="M138 128 L176 112 L176 122 L138 138 Z" fill="url(#xmGold)" opacity=".85" />
      {/* bow */}
      <path d="M102 70 C 70 34, 46 52, 66 70 C 76 78, 92 74, 102 70 Z" fill="url(#xmGold)" />
      <path d="M102 70 C 126 30, 160 42, 140 64 C 130 74, 112 72, 102 70 Z" fill="url(#xmGold)" />
      <path d="M100 72 C 92 88, 84 100, 74 108" stroke="url(#xmGold)" strokeWidth="5" fill="none" strokeLinecap="round" />
      <path d="M104 72 C 114 88, 124 98, 136 104" stroke="url(#xmGold)" strokeWidth="5" fill="none" strokeLinecap="round" />
      <ellipse cx="102" cy="70" rx="8" ry="6" fill="#d9bf7a" />
    </svg>
  );
}

/** A loose gold satin ribbon. viewBox 0 0 400 120. */
function GoldRibbon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 400 120" className={className} aria-hidden preserveAspectRatio="none">
      <defs>
        <linearGradient id="xmRib" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#7a5c1c" stopOpacity="0" />
          <stop offset=".18" stopColor="#9a7b2c" />
          <stop offset=".42" stopColor="#e8d5a3" />
          <stop offset=".6" stopColor="#b8943e" />
          <stop offset=".82" stopColor="#e2cb8c" />
          <stop offset="1" stopColor="#8a6a22" />
        </linearGradient>
      </defs>
      <path d="M0 96 C 80 70, 150 118, 230 88 S 350 40, 400 58" fill="none" stroke="url(#xmRib)" strokeWidth="9" strokeLinecap="round" />
      <path d="M0 104 C 80 80, 150 126, 230 96 S 350 50, 400 66" fill="none" stroke="#f3e6bf" strokeOpacity=".25" strokeWidth="1.2" />
    </svg>
  );
}

export function XmasHero() {
  const t = XMAS_HERO;
  return (
    <section
      data-testid="hero"
      className="xm-hero relative w-full h-screen min-h-[600px] max-h-[1000px] overflow-hidden [container-type:size]"
    >
      <div className="bf-hero-img absolute">
        <Image
          src="/hero-last-collection.webp"
          alt="Колие и гривна с детелина в кутия Lorenzo Ricci, коледен подарък"
          fill
          priority
          sizes="(max-width: 639px) 240vw, 100vw"
          className="object-cover"
        />
        {/* The photo's black dissolves into the bordeaux ground; warm candle light over the spotlight */}
        <div aria-hidden className="xm-hero-fade absolute inset-0" />
        <div aria-hidden className="xm-hero-candle absolute inset-0" />
        {/* Christmas elements around the jewellery (positions in % of the photo; app/globals.css .xm-*) */}
        <PineSprig seed={7} className="xm-sprig-tr absolute" />
        <PineSprig seed={19} className="xm-sprig-bl absolute" />
        <GoldRibbon className="xm-ribbon absolute" />
        <GiftBox className="xm-gift absolute" />
      </div>

      <div className="relative z-10 h-full flex flex-col justify-start sm:justify-center px-6 sm:px-[6vw] pt-[148px] sm:pt-[96px]">
        <div className="max-w-[520px] sm:max-w-[44%] text-left">
          <p className="font-sans text-[10px] font-light tracking-[0.32em] uppercase text-[#d9bf7a]/80 mb-4 sm:mb-6">
            {t.eyebrow}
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
