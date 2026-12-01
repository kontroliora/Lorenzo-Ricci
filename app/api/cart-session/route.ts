import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";

export const runtime = "nodejs";

// Server-side write to an RLS-protected table → use the SERVICE-ROLE key, which
// bypasses RLS. The anon key is (correctly) denied writes to cart_sessions, so
// the shared anon client hit "new row violates row-level security policy". The
// service key stays server-only; the route validates input before writing.

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { sessionId, email, phone, name, items, subtotal, emailConsent, lang } = body as {
      sessionId:    string;
      email?:       string;
      phone?:       string;
      name?:        string;
      items:        unknown[];
      subtotal:     number;
      emailConsent?: boolean;
      lang?:        string;   // the site the cart belongs to: "ro" for /ro, otherwise Bulgarian
    };
    const cartLang = lang === "ro" ? "ro" : "bg";

    // { sessionId, close: true }: the checkout ended in an order the server could not tie to this cart ("Не, имам само тази" on the
    // repeat-order prompt): the cart is closed as converted, so no recovery e-mail follows. Only an open cart is touched.
    if ((body as { close?: unknown }).close === true) {
      if (!sessionId || typeof sessionId !== "string") return NextResponse.json({ ok: false }, { status: 400 });
      const { error } = await supabaseAdmin().from("cart_sessions")
        .update({ status: "converted", converted_at: new Date().toISOString() })
        .eq("session_id", sessionId).in("status", ["pending", "emailed"]);
      if (error) console.error("[CartSession] close error:", error.message);
      return NextResponse.json({ ok: !error });
    }

    const cleanEmail = email?.trim().toLowerCase() || null;
    const cleanPhone = phone?.trim() || null;

    if (!sessionId || !Array.isArray(items) || (!cleanEmail && !cleanPhone)) {
      return NextResponse.json({ ok: false }, { status: 400 });
    }
    if (cleanEmail && !cleanEmail.includes("@")) {
      return NextResponse.json({ ok: false }, { status: 400 });
    }

    // Romanian carts are stored ONLY with the customer's explicit e-mail consent (an unticked box in the /ro checkout): nothing is
    // captured, and no reminder can follow, without it.
    if (cartLang === "ro" && emailConsent !== true) {
      // Consent withdrawn (box unticked after the cart was saved): the saved cart is closed and gets no reminder.
      if (emailConsent === false) await supabaseAdmin().from("cart_sessions").update({ recovery_consent: false, status: "opted_out" }).eq("session_id", sessionId);
      return NextResponse.json({ ok: true, stored: false });
    }

    const supabase = supabaseAdmin();
    const row = {
        session_id:       sessionId,
        ...(cleanEmail ? { email: cleanEmail } : {}),
        ...(cleanPhone ? { phone: cleanPhone } : {}),
        name:             name?.trim() || null,
        items,
        subtotal:         Number(subtotal) || 0,
        // Record the customer's actual marketing-consent choice for the record.
        // The recovery send policy is decided separately (currently: send to all
        // captured carts), but storing the true value keeps the option open.
        recovery_consent: cartLang === "ro" ? true : emailConsent !== false,
        status:           "pending",
        updated_at:       new Date().toISOString(),
    };
    // A closed cart stays closed (30.11.2026): a late debounced save, or a return to the checkout after ordering, used to upsert
    // status "pending" over "converted" and the customer got the recovery e-mail after buying. So, without a read-then-write race:
    //   1. update the row only while it is still open (not converted / opted_out);
    //   2. nothing updated -> insert it as new (do nothing if the row exists);
    //   3. nothing inserted either -> the row exists and is closed: refresh its contents, never its status.
    const CLOSED = "(converted,opted_out)";
    const save = async (r: Record<string, unknown>) => {
      const open = await supabase.from("cart_sessions").update(r).eq("session_id", sessionId).not("status", "in", CLOSED).select("session_id");
      if (open.error || (open.data?.length ?? 0) > 0) return open.error;
      const ins = await supabase.from("cart_sessions").upsert(r, { onConflict: "session_id", ignoreDuplicates: true }).select("session_id");
      if (ins.error || (ins.data?.length ?? 0) > 0) return ins.error;
      const { status: _keep, ...contents } = r;
      void _keep;
      const closed = await supabase.from("cart_sessions").update(contents).eq("session_id", sessionId).in("status", ["converted", "opted_out"]);
      return closed.error;
    };
    let error = await save({ ...row, lang: cartLang });
    // The lang column comes with supabase/lang_columns.sql. Until it has run, a Bulgarian cart is stored as before; a Romanian one
    // is NOT stored at all (it could not be told apart and would get a Bulgarian reminder).
    if (error && /lang/i.test(error.message)) {
      if (cartLang === "ro") return NextResponse.json({ ok: true, stored: false });
      error = await save(row);
    }

    if (error) {
      console.error("[CartSession] upsert error:", error.message);
      return NextResponse.json({ ok: false }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
