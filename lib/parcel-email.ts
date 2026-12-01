// "Поръчката ви ще пристигне в 2 отделни пратки" (owner, 01.12.2026): the block of the customer's order e-mail for a MIXED order
// (lib/shipment-split.ts): which lines are in which parcel and what is paid for each. Bulgarian and Romanian (formal, diacritics);
// an order of one group gets nothing (empty string). Pure: the e-mail builders call it with the order they already have.
import { splitOrder, type SplitLine } from "./shipment-split";

const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export type ParcelEmailInput = { items?: SplitLine[] | null; total?: number | null; shippingCost?: number | null; paidByCard?: boolean };

export function parcelsBlockHtml(o: ParcelEmailInput, lang: "bg" | "ro", money: (n: number) => string): string {
  const parts = splitOrder({
    items: o.items ?? [], total: o.total ?? 0, shipping_cost: o.shippingCost ?? 0,
    payment_method: o.paidByCard ? "card" : "cod", payment_status: o.paidByCard ? "paid" : "unpaid",
  });
  if (parts.length < 2) return "";
  const t = lang === "ro"
    ? { head: "Comanda dumneavoastră va sosi în 2 colete separate", part: (n: number) => `Coletul ${n}`, pay: "De plătit la livrare", paid: "Plătit cu cardul – nimic de plătit la livrare", gift: "cadou", note: "Fiecare colet are propriul număr de urmărire; le veți primi pe amândouă." }
    : { head: "Поръчката ви ще пристигне в 2 отделни пратки", part: (n: number) => `Пратка ${n}`, pay: "Сума за плащане при доставка", paid: "Платено с карта – нищо за плащане при доставка", gift: "подарък", note: "Всяка пратка има свой номер за проследяване; ще получите и двете." };
  const box = parts.map((p, i) => {
    const lines = p.items.map((l) => {
      const q = Math.max(1, Number(l.quantity ?? l.qty ?? 1) || 1);
      const name = String(l.name ?? l.slug ?? "").replace(/^ПОДАРЪК:\s*/, "");
      return `<li style="margin:2px 0">${esc(name)}${q > 1 ? ` × ${q}` : ""}${l.gift ? ` <span style="color:#047857">(${t.gift})</span>` : ""}</li>`;
    }).join("");
    return `<div style="border:1px solid #e8dfc8;padding:12px 14px;margin:10px 0 0">
      <p style="margin:0 0 6px;font-size:12px;letter-spacing:.15em;text-transform:uppercase;color:#888">${t.part(i + 1)}</p>
      <ul style="margin:0 0 8px;padding-left:18px;font-size:14px;color:#1a1a1a">${lines}</ul>
      <p style="margin:0;font-size:14px;color:#0a0e1f"><strong>${o.paidByCard ? t.paid : `${t.pay}: ${esc(money(p.cod))}`}</strong></p>
    </div>`;
  }).join("");
  return `<div style="margin:22px 0 0;padding:14px 16px;background:#faf7f1;border-left:3px solid #b08a3e">
    <p style="margin:0;font-family:Georgia,serif;font-size:16px;color:#0a0e1f">${t.head}</p>${box}
    <p style="margin:10px 0 0;font-size:12px;color:#666">${t.note}</p></div>`;
}
