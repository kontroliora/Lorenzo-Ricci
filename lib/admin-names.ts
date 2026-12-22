// Who did it, as the team says it (owner, 27.11.2026): "Отказва – Давид, 27.11 14:32". Client-safe (no server imports).
// order_status_log.changed_by_email holds the admin's e-mail, or a word the system writes itself ("система", "клиентът ...").

const NAMES: Record<string, string> = {
  "sodolos3@gmail.com": "Давид",
  "protatatos@gmail.com": "Коко",
  "dejvidvisev99@gmail.com": "Деивид",
};

export const PARTNER_NAME = "Деивид";

export function whoName(email: string | null | undefined): string {
  const e = String(email ?? "").trim();
  if (!e) return "автоматично";
  const known = NAMES[e.toLowerCase()];
  if (known) return known;
  if (!e.includes("@")) return e;            // "система", "клиентът (линк в имейла)"
  return e.split("@")[0];
}

/** "27.11 14:32" in Sofia time. */
export function shortWhen(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = new Intl.DateTimeFormat("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
    .formatToParts(d).reduce<Record<string, string>>((m, x) => (m[x.type] = x.value, m), {});
  return `${p.day}.${p.month} ${p.hour}:${p.minute}`;
}

// The log's raw values -> what a person reads.
const STATUS_WORD: Record<string, string> = {
  new: "Нова", confirmed: "Потвърдена", shipped: "Изпратена", completed: "Доставена", cancelled: "Отказва",
  returning: "Връща се", restocked: "Върната в склада", returned: "Върната", pending_payment: "Чака плащане",
};
export type LogLike = { old_status: string | null; new_status: string | null; changed_by_email: string | null; changed_at: string };

/** One history row as a short line, e.g. "Отказва", "Не вдига (опит #2)", "Товарителница: създадена № 105…". */
export function actionText(r: LogLike): string {
  const o = r.old_status ?? "";
  const n = r.new_status ?? "";
  if (isEmailConfirm(r)) return EMAIL_CONFIRM_TEXT;
  if (o === "не вдига") return `Не вдига (${n})`;
  if (o === "коментар") return `Коментар: ${n}`.slice(0, 120);
  if (o === "тракинг №") return `Тракинг № ${n}`;
  if (o === "товарителница") return `Товарителница: ${n}`;
  if (o === "маркиране") return `Маркирана: ${n}`;
  if (o === "изчерпан") return `Добавен изчерпан продукт: ${n}`;
  if (o === "върната стока") return `Върната стока: ${n}`;
  if (o === "печат") return `Печат: ${n}`;
  if (o === "отказ") return `Отказ, ${n}`;   // the reason row of "✕ Анулирай поръчката" (lib/ship-today.ts logShipCancel)
  if (o === "партньор") return `(партньор) ${n}`;
  if (o === "некоректен") return `Некоректен клиент: ${n}`.slice(0, 160);
  if (o === "nekorekten") return "Докладван в Nekorekten.com";
  if (o === "авто-потвърждение") return `Авто-потвърждение: ${n}`.slice(0, 200);
  if (o.startsWith("редакция · ")) return `Редакция ${o.slice("редакция · ".length)}: ${n}`.slice(0, 300);
  return STATUS_WORD[n] ?? n;
}

// The customer's click on the button in the "Потвърдете поръчката си" e-mail (lib/confirm-by-email.ts). The database writes TWO rows
// for it in the same instant: the trigger's own "new → confirmed" (no admin) and "имейл → потвърдена (имейл)". The owner (02.12.2026)
// wants ONE line, "28.11 14:54 · Потвърдена от клиента по имейл", like every other row but with no "who" - collapseEmailConfirm drops the twin row.
export const EMAIL_CONFIRM_TEXT = "Потвърдена от клиента по имейл";
export const isEmailConfirm = (r: Pick<LogLike, "old_status" | "new_status">) => r.old_status === "имейл" && r.new_status === "потвърдена (имейл)";
export function collapseEmailConfirm<T extends LogLike>(rows: T[]): T[] {
  // the automatic confirmation (lib/auto-confirm.ts) writes its own "авто-потвърждение" row: its twin trigger row goes the same way
  const at = rows.filter((r) => isEmailConfirm(r) || (r.old_status === "авто-потвърждение" && /^потвърдена автоматично/.test(r.new_status ?? ""))).map((r) => Date.parse(r.changed_at));
  if (!at.length) return rows;
  return rows.filter((r) => !(r.old_status === "new" && r.new_status === "confirmed" && !r.changed_by_email
    && at.some((t) => Math.abs(t - Date.parse(r.changed_at)) < 60_000)));
}

/** "Отказва – Давид, 27.11 14:32"; the e-mail confirmation: "Потвърдена от клиента по имейл, 28.11 14:54" (no "who"). */
export const actionLine = (r: LogLike): string => isEmailConfirm(r)
  ? `${EMAIL_CONFIRM_TEXT}, ${shortWhen(r.changed_at)}`
  : `${actionText(r)} – ${whoName(r.changed_by_email)}, ${shortWhen(r.changed_at)}`;

/** "08.12 14:32:07" in Sofia time (owner only, 08.12.2026: the exact second of every "Не вдига"). */
export function secWhen(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = new Intl.DateTimeFormat("bg-BG", { timeZone: "Europe/Sofia", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })
    .formatToParts(d).reduce<Record<string, string>>((m, x) => (m[x.type] = x.value, m), {});
  return `${p.day}.${p.month} ${p.hour}:${p.minute}:${p.second}`;
}

/**
 * Owner's history (08.12.2026): every "Не вдига" press with its exact second and who pressed it, "Не вдига · Коко · 08.12 14:32:07".
 * The time is the press itself (orders.call_attempt_times); the presser is the audit row ("не вдига", changed_by_email) written in the
 * same instant - the nearest one within a minute. A press without such a row (very old orders) shows "—" for the name.
 */
export function noAnswerOwnerLines(times: (string | null | undefined)[], log: LogLike[] | null | undefined): string[] {
  const rows = (log ?? []).filter((r) => r.old_status === "не вдига").map((r) => ({ at: Date.parse(r.changed_at), who: whoName(r.changed_by_email) }))
    .filter((r) => Number.isFinite(r.at));
  const used = new Set<number>();
  return (times ?? []).map((t) => Date.parse(String(t ?? ""))).filter(Number.isFinite).sort((a, b) => a - b).map((ms) => {
    let best = -1;
    rows.forEach((r, i) => { if (!used.has(i) && Math.abs(r.at - ms) <= 60_000 && (best < 0 || Math.abs(r.at - ms) < Math.abs(rows[best].at - ms))) best = i; });
    if (best >= 0) used.add(best);
    return `Не вдига · ${best >= 0 ? rows[best].who : "—"} · ${secWhen(new Date(ms).toISOString())}`;
  });
}
