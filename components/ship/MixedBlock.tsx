// The big orange "СМЕСЕНА · 2 пратки" label + its lines (lib/mixed-view.ts). Same look on the light screens („За изпълнение“, Деивид's
// panel) and on the dark order card.
import type { MixedInfo } from "@/lib/mixed-view";

export function MixedBlock({ info, dark = false }: { info: Pick<MixedInfo, "badge" | "lines">; dark?: boolean }) {
  return (
    <div data-testid="mixed-block" style={{ margin: "8px 0 0", padding: "10px 12px", borderRadius: 10, border: "2px solid #E8730C", background: dark ? "rgba(232,115,12,0.12)" : "#fff1e3" }}>
      <div data-testid="mixed-badge" style={{ display: "inline-block", padding: "4px 12px", borderRadius: 8, background: "#E8730C", color: "#fff", fontSize: 18, fontWeight: 800, letterSpacing: "0.04em" }}>
        {info.badge}
      </div>
      {info.lines.map((l, i) => (
        <p key={i} style={{ margin: "6px 0 0", fontSize: dark ? 13 : 16, fontWeight: i === 0 ? 700 : 500, color: dark ? "#fff" : "#4a2a00" }}>{l}</p>
      ))}
    </div>
  );
}
