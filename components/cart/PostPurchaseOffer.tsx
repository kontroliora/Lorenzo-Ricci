"use client";
import { useRef, useState } from "react";
import Image from "next/image";
import { getProductBySlug } from "@/lib/products";
import { usePriceOverrides } from "@/lib/use-price-overrides";
import { useLeatherStock } from "@/lib/use-gifts";
import { collectionFreeRanking, pieceLive } from "@/lib/new-collection";
import { POST_PURCHASE_COUNT, POST_PURCHASE_DISCOUNT, addonPrice } from "@/lib/post-purchase";
import { eurText } from "@/lib/price";
import { trackFbEvent } from "@/lib/fbq";

// "Поръчката е получена" (cash on delivery only): 3 women's collection pieces, each added to the SAME order with one tap at
// POST_PURCHASE_DISCOUNT off (lib/post-purchase.ts, /api/order-addon). The server decides; this only shows and asks. A successful
// addition fires its own Meta Purchase for the added amount, with the server's event id "<ref>-addon-<n>" (CAPI sends the same id).

type Props = {
  orderRef: string;
  token: string;
  orderSlugs: string[];
  onAdded: (newTotal: number) => void;
};

export function PostPurchaseOffer({ orderRef, token, orderSlugs, onAdded }: Props) {
  const applyOverride = usePriceOverrides();
  const stock = useLeatherStock(true);
  const [added, setAdded] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string>("");
  const [locked, setLocked] = useState(false);
  // The three pieces are picked once (first render with stock), so the row does not reshuffle after an addition.
  const picks = useRef<string[] | null>(null);

  if (!stock) return null;
  const held = [...orderSlugs, ...added];
  const canAdd = (slug: string) => {
    const p = getProductBySlug(slug);
    return !!p && p.inStock && pieceLive(slug) && (stock[slug] ?? p.stock ?? 0) > 0;
  };
  if (!picks.current) picks.current = collectionFreeRanking(orderSlugs, canAdd, new Set(orderSlugs)).slice(0, POST_PURCHASE_COUNT);
  const list = picks.current;
  if (list.length === 0) return null;

  const add = async (slug: string) => {
    if (busy || locked) return;
    setBusy(slug); setError("");
    try {
      const res = await fetch("/api/order-addon", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ref: orderRef, token, slug }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.ok) {
        setError(typeof body?.error === "string" ? body.error : "Не успяхме да добавим продукта. Моля, опитайте отново.");
        if (body?.code === "locked" || body?.code === "expired" || body?.code === "card") setLocked(true);
        return;
      }
      setAdded((a) => [...a, slug]);
      onAdded(Number(body.total));
      // Its own Purchase: the added amount only, event id from the server (CAPI uses the same one) - never the order's own ref.
      trackFbEvent("Purchase", {
        value: Number(body.value), currency: "EUR", content_ids: [body.sku], contents: [{ id: body.sku, quantity: 1 }],
        content_type: "product", order_id: orderRef,
      }, String(body.eventId));
    } catch {
      setError("Възникна грешка при свързването. Моля, опитайте отново.");
    } finally {
      setBusy(null);
    }
  };

  const pct = Math.round(POST_PURCHASE_DISCOUNT * 100);
  return (
    <div data-testid="post-purchase" className="w-full rounded-[8px] border border-navy/20 bg-[#F7F8FB] p-4 text-left">
      <p className="font-sans text-[14px] font-semibold text-navy">Добавете към поръчката си с −{pct}%</p>
      <p className="mt-0.5 font-sans text-[12px] text-ink-muted">Пристига в същата пратка – без нова доставка и без да попълвате данните отново.</p>
      <div className="mt-3 flex flex-col gap-3">
        {list.map((slug) => {
          const raw = getProductBySlug(slug);
          if (!raw) return null;
          const p = applyOverride(raw);
          const price = addonPrice(p.price);
          const isAdded = added.includes(slug);
          const available = isAdded || canAdd(slug);
          return (
            <div key={slug} data-testid={`pp-${slug}`} className="flex items-start gap-3">
              <div className="relative h-16 w-16 flex-shrink-0 overflow-hidden border border-border bg-white">
                <Image src={p.coverImage.src} alt={p.coverImage.alt} fill quality={60} sizes="64px" className="object-contain p-0.5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-sans text-[13px] leading-snug text-navy">{p.name}</p>
                <p className="mt-0.5 flex gap-2 font-sans text-[12px]">
                  <span className="text-ink-muted line-through">{eurText(p.price)}</span>
                  <span className="font-semibold text-[#2F6B3B]">{eurText(price)}</span>
                </p>
                {isAdded ? (
                  <p data-testid={`pp-added-${slug}`} className="mt-1.5 font-sans text-[12px] font-semibold text-[#2F6B3B]">✓ Добавено към поръчката</p>
                ) : (
                  <button
                    type="button"
                    disabled={!available || locked || !!busy}
                    onClick={() => add(slug)}
                    data-testid={`pp-add-${slug}`}
                    className="mt-1.5 w-full min-h-[40px] bg-navy px-3 py-2 font-sans text-[12px] text-white transition-colors hover:bg-navy-light disabled:opacity-40"
                  >
                    {busy === slug ? "Добавяме…" : `Добави към поръчката си – ${eurText(price)}`}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {error && <p data-testid="pp-error" className="mt-3 font-sans text-[12px] leading-snug text-[#B42318]">{error}</p>}
      {held.length > orderSlugs.length && !error && (
        <p className="mt-3 font-sans text-[12px] text-ink-soft">Сумата за наложен платеж е обновена.</p>
      )}
    </div>
  );
}
