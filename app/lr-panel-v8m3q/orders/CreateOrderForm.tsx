"use client";
import { useState, useTransition, useEffect } from "react";
import { allProducts as products } from "@/lib/products";
import { NEW_COLLECTION_SLUGS } from "@/lib/new-collection"; // the whole catalogue, as before the shop window was narrowed (lib/storefront.ts)
import { usePriceOverrides } from "@/lib/use-price-overrides";
import { calcBundleDiscount, bundleLineText } from "@/lib/bundles";
import { opoGroupOf } from "@/lib/one-plus-one";
import { isOnSale, eurText } from "@/lib/price";
import type { Product } from "@/lib/types";
import type { AdminOrder } from "@/lib/orders";
import { isPaidCard } from "@/lib/payments";
import { variantsOf } from "@/lib/product-variants";
import { createManualOrder } from "./actions";

const field: React.CSSProperties = {
  width: "100%", background: "rgba(255,255,255,0.05)", border: "0.5px solid rgba(255,255,255,0.12)",
  borderRadius: 8, padding: "9px 12px", color: "#fff", fontSize: 13,
};
const label: React.CSSProperties = {
  display: "block", color: "rgba(255,255,255,0.45)", fontSize: 10, letterSpacing: "0.14em",
  textTransform: "uppercase", marginBottom: 6,
};

// "Създай подобна" (owner, 29.11.2026): the form opens filled from an existing order. Only what the catalogue still sells is
// copied (slug + quantity; prices are TODAY's, as for any manual order); gift lines and lines without a known product are
// listed under the products instead, so nothing disappears silently.
export function draftFromOrder(o: AdminOrder) {
  const items: { slug: string; quantity: number }[] = [];
  const skipped: string[] = [];
  for (const it of o.items ?? []) {
    const slug = String(it.slug ?? "");
    const qty = Math.max(1, Number(it.quantity ?? it.qty ?? 1) || 1);
    if (it.gift) { skipped.push(`${it.name ?? slug} (подарък)`); continue; }
    if (!slug || !products.some((p) => p.slug === slug)) { skipped.push(String(it.name ?? slug ?? "?")); continue; }
    const same = items.find((x) => x.slug === slug);
    if (same) same.quantity += qty; else items.push({ slug, quantity: qty });
  }
  const home = o.courier === "home" || /адрес/i.test(o.shipping_method ?? "");
  return {
    name: o.name ?? "", phone: o.phone ?? "", email: o.email ?? "", city: o.city ?? "",
    courier: (home ? "home" : "econt") as "econt" | "home",
    address: o.address ?? "",
    items, skipped,
    ref: o.order_ref ?? `#${o.id}`,
  };
}

// "Направи поръчка" on an abandoned cart (owner, 02.12.2026): the same form, filled with the cart's name, phone, e-mail and products.
// Not "подобна" (no order number to refer to): the title says it comes from a cart and the note is pre-filled.
export type CartDraft = { name: string; phone: string; email: string; items: { slug: string; name: string; quantity: number }[] };
export function draftFromCart(c: CartDraft) {
  const items: { slug: string; quantity: number }[] = [];
  const skipped: string[] = [];
  for (const it of c.items) {
    const qty = Math.max(1, Number(it.quantity) || 1);
    if (!it.slug || !products.some((p) => p.slug === it.slug)) { skipped.push(it.name || it.slug || "?"); continue; }
    const same = items.find((x) => x.slug === it.slug);
    if (same) same.quantity += qty; else items.push({ slug: it.slug, quantity: qty });
  }
  return { name: c.name, phone: c.phone, email: c.email, city: "", courier: "econt" as "econt" | "home", address: "", items, skipped, ref: "" };
}

// onlyNewCollection: Деивид (owner, 02.12.2026) may put only pieces of the new women's collection in an order (the server checks it too).
export function CreateOrderForm({ onClose, from, fromCart, onlyNewCollection = false, staff = false }: { onClose: () => void; from?: AdminOrder; fromCart?: CartDraft; onlyNewCollection?: boolean; staff?: boolean }) {
  const picker = onlyNewCollection ? products.filter((p) => NEW_COLLECTION_SLUGS.has(p.slug)) : products;
  const draft = from ? draftFromOrder(from) : fromCart ? draftFromCart(fromCart) : null;
  const [pending, start] = useTransition();
  const [msg, setMsg]         = useState("");
  const [name, setName]       = useState(draft?.name ?? "");
  const [phone, setPhone]     = useState(draft?.phone ?? "");
  const [email, setEmail]     = useState(draft?.email ?? "");
  const [city, setCity]       = useState(draft?.city ?? "");
  const [courier, setCourier] = useState<"econt" | "home">(draft?.courier ?? "econt");
  const [address, setAddress] = useState(draft?.address ?? "");
  // Only slug + quantity live in state. Every price is derived below from the live
  // catalogue, so the form can never show (or send) a price the shop isn't charging.
  const [items, setItems]     = useState<{ slug: string; quantity: number }[]>(draft?.items ?? []);
  const [total, setTotal]     = useState("");
  const [manualTotal, setManualTotal] = useState(false);
  const [notes, setNotes]     = useState(fromCart && !from ? "От изоставена количка (по телефона)" : "");
  const [status, setStatus]   = useState<"new" | "confirmed">("new");
  // Замяна по рекламация: клиентът не плаща нищо, но стоката реално излиза.
  const [replacement, setReplacement] = useState(false);
  const [replacesRef, setReplacesRef] = useState(draft?.ref ?? "");
  // Имейл потвърждение към клиента: само при отметка (по подразбиране изключено).
  const [sendEmail, setSendEmail] = useState(false);
  // Безплатна доставка (owner, 05.12.2026): ЕДИНСТВЕНИЯТ случай, в който доставката в Еконт е за наша сметка (обикновено наша грешка).
  const [freeShipping, setFreeShipping] = useState(false);
  // "Създай подобна": the old order can be cancelled as a duplicate (owner, 05.12.2026: OFF by default - he often sends something MORE to
  // the same customer; tick it only when the new order replaces the old one) - only while it is still open
  // (За обаждане / За изпълнение) and not paid by card; a sent / delivered / returned / cancelled one stays as it is.
  const srcOpen = !!from && (from.status === "new" || from.status === "confirmed") && !isPaidCard(from);
  const [cancelSource, setCancelSource] = useState(false);
  // Изчерпани (owner 09.12.2026): the picker offers pieces at stock 0 too (e.g. a returned piece not yet entered), labelled "изчерпан",
  // with a yellow warning but no block. The server reserves only what is in stock (the count never goes below 0) and writes
  // "Добавен изчерпан продукт" to the order's history. A slug with no inventory row is sold without a cap (as on the site).
  const [stock, setStock] = useState<Record<string, number>>({});
  useEffect(() => {
    fetch("/api/leather-stock", { cache: "no-store" }).then((r) => r.json()).then((m) => { if (m && typeof m === "object") setStock(m); }).catch(() => {});
  }, []);
  const left = (slug: string): number | null => (slug in stock ? Math.max(0, Number(stock[slug]) || 0) : null);

  // The same prices the website shows: the catalogue already carries the 1+1 fixed
  // prices (lib/products.ts), and this hook layers today's sale overrides on top
  // (/api/price-overrides). Until the fetch lands it returns the catalogue price, so
  // the form starts correct and only gets sharper — and the server prices the order
  // again on submit, so what is saved is right whatever the browser had.
  const withSale = usePriceOverrides();
  const livePrice = (slug: string): Product | undefined => {
    const p = products.find((x) => x.slug === slug);
    return p ? withSale(p) : undefined;
  };

  const lines = items
    .map((i) => ({ product: livePrice(i.slug), quantity: i.quantity }))
    .filter((l): l is { product: Product; quantity: number } => !!l.product);

  const gross = lines.reduce((s, l) => s + l.product.price * l.quantity, 0);
  // Сетове и 1+1 — точно сметката на количката (lib/bundles.ts).
  const { totalDiscount, active } = calcBundleDiscount(lines);
  const goods = Math.round(Math.max(0, gross - totalDiscount) * 100) / 100;
  // Наложен платеж = САМО стоката (owner 06.12.2026), както при поръчките от сайта: доставката (€5) клиентът я плаща на Еконт
  // (платец получател). При „Безплатна доставка" същото НП, доставката е за наша сметка; при рекламация 0. Сървърът записва
  // доставката отделно (shipping_cost), а товарителницата взима НП = total − shipping_cost = тази сума.
  const due = goods > 0 ? goods : 0;

  // Пре-попълни сумата с авто-изчислената (цена × количество), докато не бъде
  // редактирана ръчно. Изтриване на полето връща авто-режима. Пази срещу
  // случайно въвеждане на единична цена вместо общата (бъгът от LR-IRC30C).
  useEffect(() => {
    if (!manualTotal) setTotal(due > 0 ? due.toFixed(2) : "");
  }, [due, manualTotal]);

  const totalNum = total.trim() && !isNaN(parseFloat(total)) ? parseFloat(total) : due;
  const underGoods = due > 0 && manualTotal && totalNum < due - 0.01;

  const addProduct = (slug: string) => {
    if (!picker.some((x) => x.slug === slug)) return;
    setItems((cur) => cur.some((i) => i.slug === slug)
      ? cur.map((i) => i.slug === slug ? { ...i, quantity: i.quantity + 1 } : i)
      : [...cur, { slug, quantity: 1 }]);
  };
  const setQty = (slug: string, q: number) =>
    setItems((cur) => q < 1 ? cur.filter((i) => i.slug !== slug) : cur.map((i) => i.slug === slug ? { ...i, quantity: q } : i));
  // Смяна на вариант (Злато -> Черно): the line keeps its quantity; if that variant is already in the basket the two merge.
  const swapVariant = (slug: string, to: string) =>
    setItems((cur) => {
      if (slug === to) return cur;
      const line = cur.find((i) => i.slug === slug);
      if (!line) return cur;
      const rest = cur.filter((i) => i.slug !== slug);
      return rest.some((i) => i.slug === to)
        ? rest.map((i) => i.slug === to ? { ...i, quantity: i.quantity + line.quantity } : i)
        : cur.map((i) => i.slug === slug ? { ...i, slug: to } : i);
    });

  const submit = () => start(async () => {
    setMsg("");
    if (replacement && !replacesRef.trim()) { setMsg("Напиши номера на старата поръчка (напр. LR-AB12CD)."); return; }
    const r = await createManualOrder({
      name, phone, email, city, courier, address,
      items: lines.map((l) => ({
        slug: l.product.slug, name: l.product.name, sku: l.product.sku,
        price: l.product.price, currency: l.product.currency, quantity: l.quantity,
      })),
      // null = let the server price it (catalogue + today's promotions). A number only
      // when the owner typed one, so a discount they meant is never overwritten.
      total: replacement ? 0 : (manualTotal ? totalNum : null),
      replacementFor: replacement ? replacesRef.trim() : null,
      createdFrom: draft?.ref || null,
      cancelSourceId: from && srcOpen && cancelSource ? from.id : null,
      sendEmail: sendEmail && !!email.trim(),
      freeShipping: !replacement && freeShipping,
      notes, status,
    });
    if (r.ok) { if (r.warning) window.alert(`${r.message}. ${r.warning}`); onClose(); }
    else setMsg(r.message);
  });

  return (
    <div
      onClick={onClose}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 100, display: "flex", alignItems: "flex-start", justifyContent: "center", overflowY: "auto", padding: "24px 16px" }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ width: "100%", maxWidth: 460, background: "#0d1220", border: "0.5px solid rgba(255,255,255,0.12)", borderRadius: 14, padding: "20px 22px", display: "flex", flexDirection: "column", gap: 14 }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ color: "#fff", fontSize: 16, fontWeight: 500 }}>{draft?.ref ? `Създай подобна на ${draft.ref}` : draft ? "Поръчка от изоставена количка" : "+ Създай ръчна поръчка"}</span>
          <button onClick={onClose} style={{ background: "none", border: "none", color: "rgba(255,255,255,0.4)", fontSize: 22, cursor: "pointer", lineHeight: 1 }}>×</button>
        </div>

        <div>
          <span style={label}>Две имена</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Иван Иванов" style={field} />
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          <div style={{ flex: 1 }}><span style={label}>Телефон</span><input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0888 123 456" inputMode="tel" style={field} /></div>
          <div style={{ flex: 1 }}><span style={label}>Град</span><input value={city} onChange={(e) => setCity(e.target.value)} placeholder="София" style={field} /></div>
        </div>
        <div>
          <span style={label}>Имейл (по желание)</span>
          <input value={email} onChange={(e) => setEmail(e.target.value.trim())} placeholder="klient@abv.bg" inputMode="email" style={field} />
        </div>

        <div>
          <span style={label}>Доставка</span>
          <div style={{ display: "flex", gap: 8 }}>
            {(["econt", "home"] as const).map((c) => (
              <button key={c} onClick={() => setCourier(c)}
                style={{ flex: 1, padding: "9px 10px", borderRadius: 8, fontSize: 12, cursor: "pointer",
                  border: `1px solid ${courier === c ? "#85B7EB" : "rgba(255,255,255,0.12)"}`,
                  background: courier === c ? "rgba(133,183,235,0.12)" : "rgba(255,255,255,0.04)",
                  color: courier === c ? "#85B7EB" : "rgba(255,255,255,0.6)" }}>
                {c === "econt" ? "Еконт до офис" : "Личен адрес"}
              </button>
            ))}
          </div>
          <input value={address} onChange={(e) => setAddress(e.target.value)}
            placeholder={courier === "econt" ? "Кой офис на Еконт…" : "Точен адрес…"} style={{ ...field, marginTop: 8 }} />
        </div>

        <div>
          <span style={label}>Продукти (резервира наличност)</span>
          <select onChange={(e) => { addProduct(e.target.value); e.target.value = ""; }} value="" style={{ ...field, cursor: "pointer" }}>
            <option value="">+ добави продукт…</option>
            {picker.map((p) => withSale(p)).map((p) => (
              <option key={p.slug} value={p.slug} style={{ color: "#000" }}>
                {p.name} — {eurText(p.price, p.currency)}{isOnSale(p) ? ` (промо, беше ${eurText(p.originalPrice!, p.currency)})` : ""}{opoGroupOf(p.slug) ? " · 1+1" : ""}{left(p.slug) === 0 ? " · изчерпан" : ""}
              </option>
            ))}
          </select>
          {draft && draft.skipped.length > 0 && (
            <p style={{ color: "#FAC775", fontSize: 11, margin: "8px 0 0", lineHeight: 1.45 }}>
              ⚠ Не са копирани (няма ги в каталога или са подарък): {draft.skipped.join(", ")}. Добави ги ръчно, ако трябват.
            </p>
          )}
          {lines.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8 }}>
              {lines.map(({ product: p, quantity }) => (
                <div key={p.slug} style={{ display: "flex", alignItems: "center", gap: 8, background: "rgba(255,255,255,0.03)", borderRadius: 8, padding: "6px 10px" }}>
                  <span style={{ flex: 1, color: "#fff", fontSize: 13, minWidth: 0 }}>
                    {variantsOf(p.slug).length > 1 ? (
                      <select value={p.slug} onChange={(e) => swapVariant(p.slug, e.target.value)} title="Смени варианта"
                        style={{ background: "rgba(255,255,255,0.06)", border: "0.5px solid rgba(255,255,255,0.18)", borderRadius: 6, color: "#fff", fontSize: 13, padding: "3px 6px", maxWidth: "100%", cursor: "pointer" }}>
                        {variantsOf(p.slug).map((v) => <option key={v.slug} value={v.slug} style={{ color: "#000" }}>{v.name}</option>)}
                      </select>
                    ) : p.name}
                    {opoGroupOf(p.slug) && (
                      <span style={{ color: "#C9A7F5", fontSize: 10, marginLeft: 6, letterSpacing: "0.08em" }}>1+1</span>
                    )}
                    {isOnSale(p) && (
                      <span style={{ color: "#97C459", fontSize: 11, marginLeft: 6 }}>
                        промо {eurText(p.price, p.currency)} · <s style={{ color: "rgba(255,255,255,0.35)" }}>{eurText(p.originalPrice!, p.currency)}</s>
                      </span>
                    )}
                  </span>
                  <button onClick={() => setQty(p.slug, quantity - 1)} style={qtyBtn}>−</button>
                  <span style={{ color: "#fff", fontSize: 13, minWidth: 18, textAlign: "center" }}>{quantity}</span>
                  <button onClick={() => setQty(p.slug, quantity + 1)} style={qtyBtn}>+</button>
                  <span style={{ color: "rgba(255,255,255,0.55)", fontSize: 12, minWidth: 52, textAlign: "right" }}>{(p.price * quantity).toFixed(2)} {p.currency}</span>
                </div>
              ))}
              {lines.filter(({ product: p, quantity }) => { const n = left(p.slug); return n !== null && quantity > n; }).map(({ product: p, quantity }) => (
                <p key={`so-${p.slug}`} data-testid="soldout-warning" style={{ color: "#FAC775", fontSize: 11, margin: 0, lineHeight: 1.45, background: "rgba(250,199,117,0.08)", border: "0.5px solid rgba(250,199,117,0.3)", borderRadius: 8, padding: "6px 10px" }}>
                  ⚠ {p.name}: {left(p.slug) === 0 ? "Наличност 0" : `Наличност ${left(p.slug)}, а добавяш ${quantity}`} — сигурен ли си, че е налично физически? Наличността остава 0, а в историята се записва „добавен изчерпан продукт".
                </p>
              ))}
              {active.length > 0 && (
                <div style={{ background: "rgba(151,196,89,0.08)", border: "0.5px solid rgba(151,196,89,0.25)", borderRadius: 8, padding: "6px 10px", display: "flex", flexDirection: "column", gap: 3 }}>
                  {active.map((b) => (
                    <div key={b.id} style={{ display: "flex", justifyContent: "space-between", color: "#97C459", fontSize: 12 }}>
                      <span>{bundleLineText(b)}</span><span>−{b.discount.toFixed(2)} €</span>
                    </div>
                  ))}
                  <div style={{ display: "flex", justifyContent: "space-between", color: "rgba(255,255,255,0.55)", fontSize: 11, borderTop: "0.5px solid rgba(255,255,255,0.08)", paddingTop: 3 }}>
                    <span>стока {gross.toFixed(2)} € − отстъпки</span><span>{goods.toFixed(2)} €</span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* "Рекламация" (owner 04.12.2026: easy to see, one tick): nothing collected, delivery ours, linked to the old order */}
        <div data-testid="complaint-tick" style={{ background: replacement ? "rgba(201,167,245,0.12)" : "rgba(255,255,255,0.02)", border: `1px solid ${replacement ? "rgba(201,167,245,0.55)" : "rgba(255,255,255,0.18)"}`, borderRadius: 10, padding: "12px 14px" }}>
          <label style={{ display: "flex", alignItems: "center", gap: 10, color: "#fff", fontSize: 15, fontWeight: 600, cursor: "pointer" }}>
            <input type="checkbox" checked={replacement} onChange={(e) => setReplacement(e.target.checked)} style={{ width: 20, height: 20 }} />
            Рекламация (замяна)
            <span style={{ color: "rgba(255,255,255,0.5)", fontSize: 12, fontWeight: 400 }}>клиентът не плаща нищо, доставката е за наша сметка</span>
          </label>
          {replacement && (
            <>
              <input
                value={replacesRef}
                onChange={(e) => setReplacesRef(e.target.value.toUpperCase())}
                placeholder="Номер на старата поръчка, напр. LR-AB12CD"
                style={{ ...field, marginTop: 8 }}
              />
              <p style={{ color: "rgba(255,255,255,0.4)", fontSize: 11, margin: "6px 0 0", lineHeight: 1.45 }}>
                Без наложен платеж (0), доставката я плащаме ние{staff ? "" : ", оборотът не се пипа"}. Стоката пак излиза от наличността, защото реално я изпращаш.
                На старата поръчка заведи рекламация с изход <b>„Замяна · нова стока"</b>.
              </p>
            </>
          )}
        </div>

        <div style={{ display: replacement ? "none" : "block" }}>
          <label style={{ display: "flex", alignItems: "flex-start", gap: 8, color: freeShipping ? "#F0A855" : "rgba(255,255,255,0.75)", fontSize: 12, cursor: "pointer", marginBottom: 10 }}>
            <input type="checkbox" checked={freeShipping} onChange={(e) => setFreeShipping(e.target.checked)} style={{ marginTop: 2 }} />
            <span>
              Безплатна доставка (за наша сметка)
              <span style={{ display: "block", color: "rgba(255,255,255,0.4)", fontSize: 11, marginTop: 2, lineHeight: 1.4 }}>
                Само когато грешката е наша (напр. пропусната вещ). Клиентът плаща само стоката, доставката в Еконт я плащаме ние. Във всички други случаи доставката е за клиента.
              </span>
            </span>
          </label>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <span style={label}>Сума за наложен платеж</span>
            {manualTotal && (
              <button onClick={() => setManualTotal(false)}
                style={{ background: "none", border: "none", color: "#85B7EB", fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", cursor: "pointer", padding: 0 }}>
                ↺ авто ({due.toFixed(2)} €)
              </button>
            )}
          </div>
          <input
            value={total}
            onChange={(e) => { const v = e.target.value; setTotal(v); setManualTotal(v.trim() !== ""); }}
            placeholder={due > 0 ? `${due.toFixed(2)}` : "0.00"}
            inputMode="decimal"
            style={{ ...field, borderColor: underGoods ? "rgba(240,149,149,0.65)" : "rgba(255,255,255,0.12)" }}
          />
          {underGoods ? (
            <p style={{ color: "#F0A855", fontSize: 11, margin: "6px 0 0", lineHeight: 1.4 }}>
              ⚠️ Под изчислената сума (стоката = <b>{due.toFixed(2)} €</b>). Разлика −{(due - totalNum).toFixed(2)} €. Ако е нарочна отстъпка — ОК; иначе натисни „↺ авто".
            </p>
          ) : (
            <p style={{ color: "rgba(255,255,255,0.35)", fontSize: 11, margin: "6px 0 0" }}>
              {freeShipping
                ? "Само стоката, с промоциите и 1+1. Доставката е за наша сметка."
                : "Само стоката, с промоциите и 1+1. Доставката я плаща клиентът в Еконт."}
              {manualTotal ? " (въведена ръчно)" : ""}
            </p>
          )}
        </div>

        {draft?.ref && (
          <p style={{ color: "rgba(255,255,255,0.45)", fontSize: 11, margin: 0 }}>
            В бележката автоматично се записва „Създадена от {draft.ref}“.
          </p>
        )}
        {from && srcOpen && (
          <p style={{ color: "#F0A855", fontSize: 11.5, margin: 0, lineHeight: 1.45 }}>
            ⚠ Старата {from.order_ref ?? ""} още е отворена ({from.status === "new" ? "За обаждане" : "За изпълнение"}). Ако новата я заменя, откажи старата, иначе ще тръгнат две пратки.
          </p>
        )}
        {from && srcOpen && (
          <label data-testid="cancel-source" style={{ display: "flex", alignItems: "flex-start", gap: 8, color: cancelSource ? "#F0A855" : "rgba(255,255,255,0.75)", fontSize: 12, cursor: "pointer" }}>
            <input type="checkbox" checked={cancelSource} onChange={(e) => setCancelSource(e.target.checked)} style={{ marginTop: 2 }} />
            <span>
              Откажи старата {from.order_ref ?? ""} като дубликат
              <span style={{ display: "block", color: "rgba(255,255,255,0.4)", fontSize: 11, marginTop: 2, lineHeight: 1.4 }}>
                Сложи отметка само ако новата поръчка ЗАМЕНЯ старата (същата пратка, пратена наново). Тогава стоката на старата се връща в наличността, а етикетът ѝ се анулира, ако Еконт не го е приел. Ако пращаш нещо допълнително на същия клиент, остави без отметка.
              </span>
            </span>
          </label>
        )}
        {from && !srcOpen && from.order_ref && (
          <p style={{ color: "rgba(255,255,255,0.45)", fontSize: 11, margin: 0 }}>
            Старата {from.order_ref} остава както е ({isPaidCard(from) && (from.status === "new" || from.status === "confirmed") ? "платена с карта: откажи я от картата ѝ, ако трябва" : "вече е изпратена, приключена или отказана"}).
          </p>
        )}

        <div>
          <span style={label}>Бележка</span>
          <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="напр. от Viber / Instagram" style={field} />
        </div>

        <div>
          <span style={label}>Начален статус</span>
          <div style={{ display: "flex", gap: 8 }}>
            {([["new", "За обаждане"], ["confirmed", "Вече говорих — потвърдена"]] as const).map(([s, lbl]) => (
              <button key={s} onClick={() => setStatus(s)}
                style={{ flex: 1, padding: "9px 10px", borderRadius: 8, fontSize: 12, cursor: "pointer",
                  border: `1px solid ${status === s ? "#97C459" : "rgba(255,255,255,0.12)"}`,
                  background: status === s ? "rgba(151,196,89,0.12)" : "rgba(255,255,255,0.04)",
                  color: status === s ? "#97C459" : "rgba(255,255,255,0.6)" }}>
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <label style={{ display: "flex", alignItems: "center", gap: 8, color: email.trim() ? "rgba(255,255,255,0.75)" : "rgba(255,255,255,0.35)", fontSize: 12, cursor: email.trim() ? "pointer" : "default" }}>
          <input type="checkbox" checked={sendEmail && !!email.trim()} disabled={!email.trim()} onChange={(e) => setSendEmail(e.target.checked)} />
          Изпрати имейл потвърждение на клиента{email.trim() ? "" : " (няма имейл)"}
        </label>

        {msg && <p style={{ color: "#F09595", fontSize: 12, margin: 0 }}>{msg}</p>}

        <button disabled={pending} onClick={submit}
          style={{ background: "#0F6E56", color: "#fff", border: "none", borderRadius: 8, padding: "11px", fontSize: 13, fontWeight: 500, cursor: "pointer", opacity: pending ? 0.6 : 1 }}>
          {pending ? "Създавам…" : "Създай поръчката"}
        </button>
      </div>
    </div>
  );
}

const qtyBtn: React.CSSProperties = {
  width: 26, height: 26, borderRadius: 6, border: "0.5px solid rgba(255,255,255,0.15)",
  background: "rgba(255,255,255,0.05)", color: "#fff", fontSize: 15, cursor: "pointer", lineHeight: 1,
};
