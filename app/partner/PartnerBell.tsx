"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PartnerNotification } from "@/app/api/partner/notifications/route";

// The bell in his header (owner, 01.12.2026): a red count of unread notices (a cancelled order, lib/partner/cancel-notify.ts),
// a list, and a tap opens the order and marks the notice read. Polls every 30 s while the tab is visible (no Realtime: he has
// no Supabase account, the table is closed to the browser). Not signed in / preview: the bell stays hidden.
const POLL_MS = 30_000;
const when = (iso: string) => new Date(iso).toLocaleString("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

export function PartnerBell({ sample }: { sample?: PartnerNotification[] }) {
  const [items, setItems] = useState<PartnerNotification[] | null>(sample ?? null);
  const [unread, setUnread] = useState(sample ? sample.filter((n) => !n.read).length : 0);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/partner/notifications", { cache: "no-store" });
      if (!r.ok) return;
      const j = (await r.json()) as { items: PartnerNotification[]; unread: number };
      setItems(j.items); setUnread(j.unread);
    } catch { /* offline: try again on the next tick */ }
  }, []);

  useEffect(() => {
    if (sample) return;   // the dev preview: sample notices, no server
    load();
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, POLL_MS);
    const onVis = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, [load, sample]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const markRead = (body: { id: number } | { all: true }) =>
    fetch("/api/partner/notifications", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive: true }).catch(() => {});

  const openOne = async (n: PartnerNotification) => {
    if (!n.read) await markRead({ id: n.id });
    window.location.href = n.orderRef ? `/partner?order=${encodeURIComponent(n.orderRef)}` : "/partner";
  };

  if (items === null) return null;
  return (
    <div ref={box} className="relative">
      <button type="button" aria-label={`Известия${unread ? `: ${unread} нови` : ""}`} onClick={() => setOpen((o) => !o)} className="relative p-2 text-white/80">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unread > 0 && <span data-testid="bell-count" className="absolute -top-0.5 -right-0.5 min-w-[19px] h-[19px] px-1 rounded-full bg-[#E24B4A] text-white text-[11px] font-bold flex items-center justify-center">{unread > 99 ? "99+" : unread}</span>}
      </button>
      {open && (
        <div className="fixed left-3 right-3 top-[52px] sm:absolute sm:left-auto sm:right-0 sm:top-full sm:w-[360px] mt-1 max-h-[70vh] overflow-y-auto bg-white text-[#0a0e1f] rounded-xl shadow-2xl border border-[#e3d9c4] z-50">
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#efe7d6]">
            <b className="text-[14px]">Известия</b>
            {unread > 0 && <button type="button" onClick={async () => { await markRead({ all: true }); load(); }} className="text-[12px] text-[#6b6456] underline">Маркирай всички като прочетени</button>}
          </div>
          {items.length === 0 ? <p className="px-4 py-6 text-center text-[13px] text-[#6b6456]">Няма известия.</p> : (
            <ul>
              {items.map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => openOne(n)} className={`w-full text-left px-4 py-3 border-b border-[#efe7d6] ${n.read ? "bg-white" : "bg-red-50"}`}>
                    <p className={`text-[14px] ${n.read ? "font-semibold text-[#6b6456]" : "font-bold text-red-800"}`}>{!n.read && <span className="inline-block w-2 h-2 rounded-full bg-[#E24B4A] mr-1.5 align-middle" />}{n.title}</p>
                    {n.body && <p className="text-[12.5px] text-[#3d382f] whitespace-pre-line mt-0.5">{n.body}</p>}
                    <p className="text-[11px] text-[#6b6456] mt-1">{when(n.createdAt)}</p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
