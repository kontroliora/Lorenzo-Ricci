// Авто срещу ръчно потвърдени, last 30 days (owner 07.12.2026). Server component; data from lib/auto-confirm-report.ts.
import type { AutoReport, AutoReportRow } from "@/lib/auto-confirm-report";

const pct = (n: number, of: number) => (of > 0 ? `${Math.round((n / of) * 1000) / 10}%` : "—");

function Row({ label, r }: { label: string; r: AutoReportRow }) {
  const td = { padding: "8px 10px", borderTop: "0.5px solid rgba(255,255,255,0.08)", textAlign: "right" as const };
  return (
    <tr>
      <td style={{ ...td, textAlign: "left", color: "#fff" }}>{label}</td>
      <td style={td}>{r.count}</td>
      <td style={{ ...td, color: "rgba(255,255,255,0.5)" }}>{r.inTransit}</td>
      <td style={{ ...td, color: "#97C459" }}>{pct(r.received, r.finished)}</td>
      <td style={{ ...td, color: "#F0997B" }}>{pct(r.uncollected, r.finished)}</td>
      <td style={{ ...td, color: "#F09595" }}>{pct(r.refused, r.finished)}</td>
    </tr>
  );
}

export function AutoConfirmReport({ data }: { data: AutoReport | null }) {
  return (
    <section data-testid="auto-report" style={{ background: "rgba(255,255,255,0.03)", border: "0.5px solid rgba(255,255,255,0.1)", borderRadius: 12, padding: "16px 18px", marginTop: 16 }}>
      <h2 style={{ fontSize: 14, color: "#fff", margin: 0 }}>Авто срещу ръчно потвърдени · последните 30 дни</h2>
      <p style={{ color: "rgba(255,255,255,0.45)", fontSize: 12, margin: "6px 0 10px" }}>
        Наложен платеж, България. % са от приключилите пратки (получени + върнати); „в път“ са още неприключили.
      </p>
      {!data ? <p style={{ color: "#F09595", fontSize: 12 }}>Отчетът не може да се зареди.</p> : !data.columns ? (
        <p style={{ color: "#FAC775", fontSize: 12 }}>Липсват колоните за авто-потвърждение: пусни supabase/auto_confirm.sql.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, color: "rgba(255,255,255,0.8)", minWidth: 460 }}>
            <thead><tr style={{ color: "rgba(255,255,255,0.45)", fontSize: 11 }}>
              <th style={{ textAlign: "left", padding: "6px 10px" }}></th><th style={{ textAlign: "right", padding: "6px 10px" }}>Брой</th>
              <th style={{ textAlign: "right", padding: "6px 10px" }}>В път</th><th style={{ textAlign: "right", padding: "6px 10px" }}>Получени</th>
              <th style={{ textAlign: "right", padding: "6px 10px" }}>Неполучени</th><th style={{ textAlign: "right", padding: "6px 10px" }}>Отказани</th>
            </tr></thead>
            <tbody><Row label="Авто-потвърдени" r={data.auto} /><Row label="Ръчно потвърдени" r={data.manual} /></tbody>
          </table>
        </div>
      )}
    </section>
  );
}
