"use client";
import Image from "next/image";

// "Избери си подаръка" inside the cart (owner, 01.12.2026): a watch or a clutch whose free cardholder is not chosen yet shows its
// choice HERE, above "Продължи към плащане", instead of a pop-up between the cart and the checkout. The button is never blocked:
// without a choice the order goes on exactly as before (the server's own rule for a missing gift). The drawer owns the cart and the
// suggestions (in stock, not used up by the cart); this is the view only.

export type GiftChoice = { slug: string; name: string; image: { src: string; alt: string }; priceText: string };

export function CartGiftChooser({ title, sub, choices, freeText, onChoose }: {
  title: string;
  sub: string;
  choices: GiftChoice[];
  freeText: string;
  onChoose: (slug: string) => void;
}) {
  if (choices.length === 0) return null;
  return (
    <div data-testid="cart-gift-chooser" className="mt-4 border border-[#2F6B3B]/40 bg-[#F2F8F3] p-3.5">
      <p className="font-sans text-[10px] tracking-[0.2em] uppercase text-gold-dark font-medium">Подарък</p>
      <p className="mt-0.5 font-sans text-[14px] font-semibold text-navy">{title}</p>
      <p className="mt-1 font-sans text-[12px] leading-snug text-ink-soft">{sub}</p>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {choices.slice(0, 3).map((c) => (
          <button
            key={c.slug}
            type="button"
            data-testid={`gift-choose-${c.slug}`}
            onClick={() => onChoose(c.slug)}
            className="group min-w-0 text-center"
            title={c.name}
          >
            <span className="relative block w-full aspect-square overflow-hidden bg-white border border-border group-hover:border-navy">
              <Image src={c.image.src} alt={c.image.alt} fill quality={60} sizes="96px" className="object-contain p-1" />
            </span>
            <span className="block mt-1 font-sans text-[11px] leading-tight text-charcoal break-words">{c.name}</span>
            <span className="block font-sans text-[10px]"><span className="text-ink-muted line-through">{c.priceText}</span> <span className="text-[#2F6B3B] font-semibold">{freeText}</span></span>
            <span className="mt-1 block bg-navy py-1.5 font-sans text-[10px] tracking-[0.12em] uppercase text-white group-hover:bg-navy-light">Избери</span>
          </button>
        ))}
      </div>
    </div>
  );
}
