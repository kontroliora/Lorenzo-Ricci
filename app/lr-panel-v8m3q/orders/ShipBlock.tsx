"use client";
import { useState } from "react";
import { ShipToday, type ShipApi } from "@/components/ship/ShipToday";
import { CallCarts } from "@/components/carts/CallCarts";
import type { ShipRow, ShipSender } from "@/lib/ship-today";
import type { CallCartApi, CallCartView } from "@/lib/call-carts";
import { MatchPanel } from "./MatchPanel";

// "За изпълнение" = the packing view (owner, 02.12.2026; was the separate "За пращане днес" page): create labels, print (no "Пакетирано и
// предадено" since 02.12.2026: Econt acceptance moves it), the parcels list. One block per sender group: Коко / Деивид get ONLY their own (the server actions take the group from
// the session); the owner switches between Коко (Княжево) and Деивид (Ракитово). Nothing here decides anything: lib/ship-today.ts does.
export type ShipBlockData = {
  key: "main" | "womens_jewelry";
  label: string;
  initial: { rows: ShipRow[]; sender: ShipSender };
  api: ShipApi;
  carts: CallCartView[];
  cartApi: CallCartApi;
};

const Light = ({ children }: { children: React.ReactNode }) => (
  <div style={{ background: "#f5f0e8", borderRadius: 14, color: "#0a0e1f", overflow: "hidden" }}>{children}</div>
);

function Switch({ blocks, on, set }: { blocks: ShipBlockData[]; on: string; set: (k: ShipBlockData["key"]) => void }) {
  if (blocks.length < 2) return null;
  return (
    <div role="group" aria-label="Чии пратки" data-testid="ship-switch" style={{ display: "flex", gap: 6, padding: 4, borderRadius: 12, border: "1px solid rgba(255,255,255,0.15)", background: "rgba(255,255,255,0.03)" }}>
      {blocks.map((b) => (
        <button key={b.key} type="button" onClick={() => set(b.key)} aria-pressed={on === b.key}
          style={{ flex: 1, padding: "9px 10px", borderRadius: 9, border: "none", cursor: "pointer", fontSize: 14, fontWeight: 700, background: on === b.key ? "#fff" : "transparent", color: on === b.key ? "#0a0e1f" : "rgba(255,255,255,0.6)" }}>
          {b.label} · {b.initial.rows.length}
        </button>
      ))}
    </div>
  );
}

/** The packing view of "За изпълнение". owner: the switch + the yellow "no contact person" banner. */
export function ShipBlock({ blocks, owner }: { blocks: ShipBlockData[]; owner: boolean }) {
  const [on, setOn] = useState(blocks[0]?.key ?? "main");
  const b = blocks.find((x) => x.key === on) ?? blocks[0];
  if (!b) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }} data-testid="ship-block">
      <Switch blocks={blocks} on={on} set={setOn} />
      <Light><ShipToday key={b.key} api={b.api} initial={b.initial} owner={owner} embedded afterSteps={<MatchPanel light />} /></Light>
    </div>
  );
}

/** "ИЗОСТАВЕНИ КОЛИЧКИ" at the bottom of "За обаждане" (Коко / Деивид: their own; the owner: per group, with the same switch). */
export function CartsBlock({ blocks }: { blocks: ShipBlockData[] }) {
  const [on, setOn] = useState(blocks[0]?.key ?? "main");
  const b = blocks.find((x) => x.key === on) ?? blocks[0];
  if (!b) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 8 }} data-testid="carts-block">
      {blocks.length > 1 && (
        <div role="group" aria-label="Чии колички" style={{ display: "flex", gap: 6 }}>
          {blocks.map((x) => (
            <button key={x.key} type="button" onClick={() => setOn(x.key)} aria-pressed={on === x.key}
              style={{ padding: "6px 12px", borderRadius: 16, cursor: "pointer", fontSize: 12, border: `0.5px solid ${on === x.key ? "#fff" : "rgba(255,255,255,0.2)"}`, background: on === x.key ? "#fff" : "transparent", color: on === x.key ? "#0a0e1f" : "rgba(255,255,255,0.6)" }}>
              Колички · {x.label} · {x.carts.length}
            </button>
          ))}
        </div>
      )}
      <Light><CallCarts key={`carts-${b.key}`} api={b.cartApi} initial={b.carts} /></Light>
    </div>
  );
}
