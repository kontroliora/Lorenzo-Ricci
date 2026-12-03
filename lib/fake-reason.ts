// "Маркирай като фалшива / тестова" (owner, 03.12.2026): ONLY the owner may mark, and only with a reason that the history shows.
// Pure (no server imports): the card, the server action, the history and the tests all use it.
//
// The database trigger keeps writing its own row "маркиране -> фалшива/тестова" (the audit log is never edited). The server action
// adds a second row with the reason, "маркиране -> фалшива/тестова · причина: …", and the history shows that one only
// (collapseFakeTwin drops the trigger's plain twin written in the same moment).

export const FAKE_REASONS = [
  { key: "duplicate", label: "Дубликат" },
  { key: "test", label: "Тест" },
  { key: "wrong_phone", label: "Грешен телефон" },
  { key: "other", label: "Друга" },
] as const;
export type FakeReason = (typeof FAKE_REASONS)[number]["key"];

export const FAKE_MARK = "фалшива/тестова";
const REASON_SEP = " · причина: ";

/** The reason as the history writes it, or an error to show. "Друга" needs a few words; the others may add a note. */
export function fakeReasonText(reason: unknown, note: unknown): { ok: true; text: string } | { ok: false; error: string } {
  const r = FAKE_REASONS.find((x) => x.key === reason);
  if (!r) return { ok: false, error: "Изберете причина." };
  const n = String(note ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (r.key === "other" && n.length < 3) return { ok: false, error: "Напишете причината." };
  return { ok: true, text: r.key === "other" ? n : n ? `${r.label} (${n})` : r.label };
}

/** The new_status of the reason row. */
export const fakeLogStatus = (reasonText: string) => `${FAKE_MARK}${REASON_SEP}${reasonText}`;

type Row = { old_status: string | null; new_status: string | null; changed_at: string };
/** A "marked fake" history row: the trigger's plain one or the reason row. */
export const isFakeMarkRow = (r: Pick<Row, "old_status" | "new_status">) =>
  r.old_status === "маркиране" && (r.new_status === FAKE_MARK || String(r.new_status ?? "").startsWith(FAKE_MARK + REASON_SEP));
/** The reason of a fake-mark row, or null (marks from before 03.12.2026 have none). */
export const fakeReasonOf = (r: Pick<Row, "new_status">): string | null => {
  const s = String(r.new_status ?? "");
  return s.startsWith(FAKE_MARK + REASON_SEP) ? s.slice((FAKE_MARK + REASON_SEP).length) : null;
};

/** History: when a reason row exists, drop the trigger's plain "фалшива/тестова" row written within 15 s of it. */
export function collapseFakeTwin<T extends Row>(rows: T[]): T[] {
  const at = rows.filter((r) => isFakeMarkRow(r) && fakeReasonOf(r) !== null).map((r) => Date.parse(r.changed_at));
  if (!at.length) return rows;
  return rows.filter((r) => !(r.old_status === "маркиране" && r.new_status === FAKE_MARK
    && at.some((t) => Math.abs(t - Date.parse(r.changed_at)) < 15_000)));
}
