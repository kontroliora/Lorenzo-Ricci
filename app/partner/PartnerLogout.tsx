"use client";
export function PartnerLogout() {
  const out = async () => { await fetch("/api/partner/logout", { method: "POST" }); window.location.href = "/partner/login"; };
  return <button type="button" onClick={out} className="text-[14px] text-white/70 py-2 pl-3">Изход</button>;
}
