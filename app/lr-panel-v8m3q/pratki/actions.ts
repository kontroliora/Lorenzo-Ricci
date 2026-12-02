"use server";
// "Проблеми с пратките" (owner only): "Решено" hides one problem until it changes; "Провери сега" refreshes the list (sends nothing).
import { revalidatePath } from "next/cache";
import { isOwner } from "@/lib/admin-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { resolveGuardProblem, runShipmentGuard } from "@/lib/shipment-guard-server";

export async function resolveProblem(key: string): Promise<{ ok: boolean }> {
  if (!(await isOwner())) return { ok: false };
  const ok = await resolveGuardProblem(supabaseAdmin(), String(key).slice(0, 80));
  revalidatePath("/lr-panel-v8m3q/pratki");
  return { ok };
}

export async function checkNow(): Promise<{ ok: boolean; error?: string }> {
  if (!(await isOwner())) return { ok: false, error: "Само за собственика" };
  const r = await runShipmentGuard(supabaseAdmin(), "refresh");
  revalidatePath("/lr-panel-v8m3q/pratki");
  return { ok: r.ok, error: r.error };
}
