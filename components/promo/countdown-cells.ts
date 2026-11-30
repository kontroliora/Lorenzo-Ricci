import { countdownParts } from "@/lib/promo-phases";

// Which cells a countdown shows (lib/promo-phases.ts timerFormat). `null` = before mount: the classic look shows "--" in every
// cell; the "days" look reserves the over-24-h layout (the usual case), so nothing jumps.
//   classic: 06д 11ч 05м 28с
//   days:    6 д 14 ч 22 мин (over 24 h) / 14 ч 22 мин 05 с (under)
const pad = (n: number) => String(n).padStart(2, "0");

export type Cell = { v: string; unit: string; seconds?: boolean };

export function countdownCells(left: number | null, format: "classic" | "days" = "classic"): Cell[] {
  const t = left === null ? null : countdownParts(left);
  const v = (n: number | undefined) => (n === undefined ? "--" : pad(n));
  if (format === "classic") {
    return [{ v: v(t?.d), unit: "д" }, { v: v(t?.h), unit: "ч" }, { v: v(t?.m), unit: "м" }, { v: v(t?.s), unit: "с", seconds: true }];
  }
  if (!t || t.d > 0) return [{ v: t ? String(t.d) : "-", unit: "д" }, { v: t ? String(t.h) : "--", unit: "ч" }, { v: t ? pad(t.m) : "--", unit: "мин" }];
  return [{ v: String(t.h), unit: "ч" }, { v: pad(t.m), unit: "мин" }, { v: pad(t.s), unit: "с", seconds: true }];
}
