"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { myNotices, readNotice, type StaffNotice } from "./staff-bell-actions";

// Деивид's bell in the panel header (owner, 02.12.2026; was in his old /partner panel): a red count of unread notices (a cancelled order
// of his), the list, a tap opens the order (?order=REF) and marks it read. Polls every 30 s while the tab is visible.
const POLL_MS = 30_000;
const when = (iso: string) => new Date(iso).toLocaleString("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });

export function StaffBell() {
  const [items, setItems] = useState<StaffNotice[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => { try { const r = await myNotices(); setItems(r.items); setUnread(r.unread); } catch { /* next tick */ } }, []);
  useEffect(() => {
    load();
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, POLL_MS);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const openOne = async (n: StaffNotice) => {
    if (!n.read) await readNotice(n.id).catch(() => {});
    window.location.href = n.orderRef ? `/lr-panel-v8m3q/orders?order=${encodeURIComponent(n.orderRef)}` : "/lr-panel-v8m3q/orders";
  };
  return (
    <div ref={box} className="relative">
      <button type="button" data-testid="staff-bell" aria-label={`Известия${unread ? `: ${unread} нови` : ""}`} onClick={() => setOpen((o) => !o)} className="relative p-1.5 text-white/70 hover:text-white">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unread > 0 && <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#E24B4A] text-white text-[11px] font-bold flex items-center justify-center">{unread > 99 ? "99+" : unread}</span>}
      </button>
      {open && (
        <div className="fixed left-3 right-3 top-[60px] sm:absolute sm:left-auto sm:right-0 sm:top-full sm:w-[360px] mt-1 max-h-[70vh] overflow-y-auto bg-[#111631] text-white rounded-xl shadow-2xl border border-white/15 z-50 font-sans">
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/10">
            <b className="text-[14px]">Известия</b>
            {unread > 0 && <button type="button" onClick={async () => { await readNotice(null).catch(() => {}); load(); }} className="text-[12px] text-white/50 underline">Маркирай всички като прочетени</button>}
          </div>
          {items.length === 0 ? <p className="px-4 py-6 text-center text-[13px] text-white/50">Няма известия.</p> : (
            <ul>{items.map((n) => (
              <li key={n.id}>
                <button type="button" onClick={() => openOne(n)} className={`w-full text-left px-4 py-3 border-b border-white/10 ${n.read ? "" : "bg-[#E24B4A]/15"}`}>
                  <p className={`text-[14px] ${n.read ? "text-white/60" : "font-bold text-[#F09595]"}`}>{n.title}</p>
                  {n.body && <p className="text-[12.5px] text-white/75 whitespace-pre-line mt-0.5">{n.body}</p>}
                  <p className="text-[11px] text-white/40 mt-1">{when(n.createdAt)}</p>
                </button>
              </li>
            ))}</ul>
          )}
        </div>
      )}
    </div>
  );
}
