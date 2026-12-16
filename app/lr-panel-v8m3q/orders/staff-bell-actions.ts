"use server";
// Деивид's bell in the owner's panel (owner, 02.12.2026): the notices of lib/partner/cancel-notify.ts (a cancelled order of his), the
// same rows his old /partner bell shows (partner_notifications, keyed by his e-mail). Only the signed-in user's OWN rows: the e-mail
// comes from the session, never from the browser.
import { getAdminSession, getAdminSessionForRead } from "@/lib/supabase/admin-db";
import { supabaseAdmin } from "@/lib/supabase-admin";

export type StaffNotice = { id: number; orderRef: string | null; title: string; body: string; read: boolean; createdAt: string };

async function myEmail(read = false): Promise<string | null> {
  const s = await (read ? getAdminSessionForRead() : getAdminSession());
  return s?.email ? s.email.trim().toLowerCase() : null;
}

export async function myNotices(): Promise<{ items: StaffNotice[]; unread: number }> {
  const email = await myEmail(true);
  if (!email) return { items: [], unread: 0 };
  const sb = supabaseAdmin();
  const [list, unread] = await Promise.all([
    sb.from("partner_notifications").select("id, order_ref, title, body, read_at, created_at").eq("partner_email", email).order("created_at", { ascending: false }).limit(30),
    sb.from("partner_notifications").select("id", { count: "exact", head: true }).eq("partner_email", email).is("read_at", null),
  ]);
  if (list.error) { console.error("[staff-bell]", list.error.message); return { items: [], unread: 0 }; }
  return {
    items: (list.data ?? []).map((r) => ({ id: Number(r.id), orderRef: r.order_ref ?? null, title: String(r.title ?? ""), body: String(r.body ?? ""), read: !!r.read_at, createdAt: String(r.created_at ?? "") })),
    unread: unread.count ?? 0,
  };
}

/** id: one notice; null: all of mine. */
export async function readNotice(id: number | null): Promise<void> {
  const email = await myEmail();
  if (!email) return;
  let q = supabaseAdmin().from("partner_notifications").update({ read_at: new Date().toISOString() }).eq("partner_email", email).is("read_at", null);
  if (typeof id === "number" && Number.isInteger(id)) q = q.eq("id", id);
  const { error } = await q;
  if (error) console.error("[staff-bell] read:", error.message);
}
