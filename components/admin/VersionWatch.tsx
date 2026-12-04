"use client";
// New version of the panel (owner, 02.12.2026). Every 60 s, when the tab comes back to the front and on a click (at most every
// 15 s) the page asks /api/version which build production serves. If it is newer than the build this page was loaded with:
//   Коко / Деивид (autoReload): the page reloads by itself, unless a form is open (something typed, a dialog, a focused field);
//   then, and always for the owner: a red bar "Има нова версия, презареди" with a button.
// Why: Vercel keeps answering an open page with its OLD deployment; on 02.12 an old tab made Econt labels with old code.
// The server refuses to make a label from an old build anyway (lib/latest-build.ts); this only gets people onto the new one.
// 04.12.2026: a tap never reloads any more - it only checks. The reload waits for a quiet screen (lib/auto-reload.ts): a reload
// between "✕ Отказва" and the reason lost Деивид's refusals.
import { useEffect, useRef, useState } from "react";
import { BUILD_ID } from "@/lib/build-version";
import { mayAutoReload } from "@/lib/auto-reload";

const EVERY_MS = 60_000;
const CLICK_MIN_GAP_MS = 15_000;
const TRY_RELOAD_EVERY_MS = 5_000;

function formOpen(): boolean {
  if (document.querySelector("dialog[open], [aria-modal='true'], [data-form-open]")) return true;
  const a = document.activeElement as HTMLElement | null;
  if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT" || a.isContentEditable)) return true;
  for (const el of Array.from(document.querySelectorAll("input, textarea"))) {
    const f = el as HTMLInputElement | HTMLTextAreaElement;
    if (f.type === "hidden" || f.type === "checkbox" || f.type === "radio" || f.disabled || f.readOnly) continue;
    if (f.value !== f.defaultValue) return true;   // something typed and not saved
  }
  return false;
}

export function VersionWatch({ autoReload }: { autoReload: boolean }) {
  const [stale, setStale] = useState(false);
  const last = useRef(0);
  const busy = useRef(false);
  const newer = useRef(false);          // production serves a newer build than this page
  const lastInput = useRef(Date.now()); // the last tap / key / scroll on this page

  useEffect(() => {
    if (BUILD_ID === "dev" || BUILD_ID.startsWith("local-")) return;   // local dev: nothing to compare with
    let stop = false;
    const check = async () => {
      if (busy.current || stop) return;
      busy.current = true; last.current = Date.now();
      try {
        // no cookies, no deployment pin: production answers with the build it serves NOW
        const r = await fetch(`/api/version?t=${Date.now()}`, { cache: "no-store", credentials: "omit" });
        const d = (await r.json().catch(() => null)) as { build?: string } | null;
        if (r.ok && d?.build && d.build !== BUILD_ID) { newer.current = true; setStale(true); }
      } catch { /* offline: try again later */ } finally { busy.current = false; }
    };
    const id = window.setInterval(() => { if (document.visibilityState === "visible") void check(); }, EVERY_MS);
    // the reload itself: only on a quiet screen with nothing open on any card (never in the middle of an action)
    const tryReload = window.setInterval(() => {
      if (!autoReload || !newer.current || document.visibilityState !== "visible") return;
      if (mayAutoReload({ formOpen: formOpen(), lastInputMs: lastInput.current, nowMs: Date.now() })) window.location.reload();
    }, TRY_RELOAD_EVERY_MS);
    const onVisible = () => { if (document.visibilityState === "visible") { lastInput.current = Date.now(); void check(); } };
    const onInput = () => { lastInput.current = Date.now(); };
    const onClick = () => { onInput(); if (Date.now() - last.current > CLICK_MIN_GAP_MS) void check(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    document.addEventListener("pointerdown", onClick, true);
    document.addEventListener("keydown", onInput, true);
    window.addEventListener("scroll", onInput, { capture: true, passive: true });
    void check();
    return () => {
      stop = true; window.clearInterval(id); window.clearInterval(tryReload);
      document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("focus", onVisible);
      document.removeEventListener("pointerdown", onClick, true); document.removeEventListener("keydown", onInput, true);
      window.removeEventListener("scroll", onInput, { capture: true });
    };
  }, [autoReload]);

  if (!stale) return null;
  return (
    <div role="alert" data-testid="version-banner" style={{ position: "sticky", top: 0, zIndex: 1000, background: "#A32D2D", color: "#fff", padding: "10px 16px", display: "flex", gap: 12, alignItems: "center", justifyContent: "center", flexWrap: "wrap", fontSize: 15, fontWeight: 600 }}>
      <span>Има нова версия, презареди</span>
      <button onClick={() => window.location.reload()} style={{ background: "#fff", color: "#A32D2D", border: 0, borderRadius: 8, padding: "6px 14px", fontWeight: 700, fontSize: 15, cursor: "pointer" }}>↻ Презареди</button>
    </div>
  );
}
