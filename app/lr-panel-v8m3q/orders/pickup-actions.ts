"use server";
// "Звъннах" on a parcel waiting at the customer's Econt office (owner 08.12.2026, lib/pickup-calls-server.ts). Коко / Деивид only on
// THEIR parcels (the group of the parcel), the owner on every one. The history row names the person.
import { revalidatePath } from "next/cache";
import { getAdminSession } from "@/lib/supabase/admin-db";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { whoName } from "@/lib/admin-names";
import { recordPickupCall, type RecordInput } from "@/lib/pickup-calls-server";

export async function recordPickupCallAction(input: RecordInput): Promise<{ ok: boolean; message: string }> {
  const s = await getAdminSession();
  if (!s) return { ok: false, message: "Нямате достъп (влезте отново в панела)." };
  const owner = s.role === "owner";
  const person = s.role === "fulfillment" ? (s.shipGroup === "womens_jewelry" ? "Деивид" as const : "Коко" as const) : null;
  if (!owner && !person) return { ok: false, message: "Нямате достъп." };
  const r = await recordPickupCall(supabaseAdmin(), input, { email: s.email ?? null, name: person ?? whoName(s.email ?? null), person, owner });
  if (r.ok) revalidatePath("/lr-panel-v8m3q/orders");
  return r;
}
