"use server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getAdminSession } from "@/lib/supabase/admin-db";
import { COLLECTION_PIECES } from "@/lib/new-collection";

// Лист за преброяване (owner 12.12.2026): Деивид counts the women's collection on his phone and sends it. Nothing changes in the stock
// here - each number is saved as a draft (inventory_count_drafts) that the owner applies from Инвентар ("Приложи"), where the
// database turns it into the free-to-sell number. Who may send: the owner, Павел and Деивид (fulfillment, women's jewellery).

export async function canUseCountSheet(): Promise<{ ok: boolean; email: string | null }> {
  const s = await getAdminSession().catch(() => null);
  if (!s) return { ok: false, email: null };
  const ok = s.role === "owner" || s.role === "employee" || (s.role === "fulfillment" && s.shipGroup === "womens_jewelry");
  return { ok, email: s.email };
}

export async function submitCountSheet(counts: Record<string, string>): Promise<{ ok: boolean; message: string; saved?: number }> {
  const who = await canUseCountSheet();
  if (!who.ok) return { ok: false, message: "Нямаш достъп до листа." };
  const allowed = new Set(COLLECTION_PIECES.map((p) => p.slug));
  const rows: { slug: string; counted: number; counted_by: string | null }[] = [];
  for (const [slug, raw] of Object.entries(counts ?? {})) {
    const v = String(raw ?? "").trim();
    if (!allowed.has(slug) || v === "") continue;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 99999) return { ok: false, message: `Невалидно число: ${v}` };
    rows.push({ slug, counted: n, counted_by: who.email });
  }
  if (!rows.length) return { ok: false, message: "Попълни поне едно поле." };
  const { error } = await supabaseAdmin().from("inventory_count_drafts").insert(rows);
  if (error) {
    console.error("[count-sheet] save failed:", error.message);
    return { ok: false, message: /inventory_count_drafts|does not exist|schema cache/i.test(error.message) ? "Листът още не е включен в базата (кажи на Давид)." : "Не се записа, опитай пак." };
  }
  return { ok: true, message: `Изпратено: ${rows.length} артикула. Давид ще ги прегледа.`, saved: rows.length };
}
