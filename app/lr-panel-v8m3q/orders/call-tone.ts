import type { CallColor } from "@/lib/call-plan";

// The call colours of "За обаждане" (owner 08.12.2026, lib/call-plan.ts). Also used by the grouped card.
export const CALL_TONE: Record<CallColor, { bg: string; border: string; pillBg: string; text: string; icon: string; strong: boolean }> = {
  red:    { bg: "rgba(163,45,45,0.16)",  border: "#E24B4A", pillBg: "#A32D2D", text: "#fff", icon: "🔴", strong: true },
  yellow: { bg: "rgba(250,199,117,0.09)", border: "#FAC775", pillBg: "rgba(250,199,117,0.18)", text: "#FAC775", icon: "🟡", strong: true },
  decide: { bg: "rgba(239,159,39,0.10)", border: "#EF9F27", pillBg: "rgba(239,159,39,0.2)", text: "#F5C27A", icon: "⚠", strong: true },
  new:    { bg: "rgba(151,196,89,0.06)", border: "#97C459", pillBg: "rgba(151,196,89,0.15)", text: "#C0DD97", icon: "✆", strong: true },
  grey:   { bg: "rgba(255,255,255,0.025)", border: "rgba(255,255,255,0.14)", pillBg: "rgba(255,255,255,0.07)", text: "rgba(255,255,255,0.6)", icon: "⏳", strong: false },
};
