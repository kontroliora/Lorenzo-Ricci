// "Виж като Коко / Деивид" switch (owner, 10.12.2026; lib/view-as.ts). ?as=koko | deivid | off. Only a real owner may turn it on;
// anyone may turn it off. Then -> Поръчки (what they see first).
import { NextResponse } from "next/server";
import { getAdminSessionForRead } from "@/lib/supabase/admin-db";
import { VIEW_AS_COOKIE, VIEW_AS_MAX_AGE, viewAsFromParam } from "@/lib/view-as";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const u = new URL(req.url);
  const as = viewAsFromParam(u.searchParams.get("as"));
  const s = await getAdminSessionForRead().catch(() => null);
  const realOwner = !!s && (s.role === "owner" || !!s.viewAs);
  const res = NextResponse.redirect(new URL("/lr-panel-v8m3q/orders", req.url), 303);
  res.headers.set("Cache-Control", "no-store, private");
  const opts = { path: "/lr-panel-v8m3q", httpOnly: true, sameSite: "lax" as const, secure: u.protocol === "https:" };
  if (as && realOwner) res.cookies.set(VIEW_AS_COOKIE, as, { ...opts, maxAge: VIEW_AS_MAX_AGE });
  else res.cookies.set(VIEW_AS_COOKIE, "", { ...opts, maxAge: 0 });
  return res;
}
