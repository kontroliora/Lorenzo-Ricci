// The board's "older orders" search as a plain GET (owner 08.12.2026): as a server action it waited in line behind the board's
// "load closed orders in full" action (Next runs a page's actions one at a time), so the phone of an older order showed
// "0 резултата" for ~10 s. Same function, same session and scope rules (search-actions.ts: Коко / Деивид only their parcels).
import { NextResponse } from "next/server";
import { searchOlderOrders } from "../search-actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const u = new URL(req.url);
  const rows = await searchOlderOrders(u.searchParams.get("q") ?? "", u.searchParams.get("before") ?? "").catch(() => []);
  return NextResponse.json({ rows }, { headers: { "Cache-Control": "no-store, private" } });
}
