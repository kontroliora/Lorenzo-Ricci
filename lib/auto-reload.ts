// When may the panel reload ITSELF for a new build (components/admin/VersionWatch.tsx)? Client-safe, pure (scripts/test-cancel-sticky.mjs).
//
// Bug 03-04.12.2026 (owner): Деивид pressed "✕ Отказва", and the next day the order was still in "За обаждане". The refusal is three
// taps (Отказва -> Отказа по телефон -> reason) with no text field, and every tap asked /api/version; when a new build had gone live
// (12:55 and 13:21 on 03.12, while he was calling) the page reloaded at once - between the taps, or while the cancel was being sent -
// and the refusal never reached the server. Nothing in the database ever moved a refused order back: it was never refused.
// Rule now: a tap only CHECKS. The reload waits until nothing is open on any card (data-form-open: an action picker, a running action,
// a half-typed note...) and nobody has touched the screen for QUIET_MS.
export const QUIET_MS = 30_000;

export function mayAutoReload(s: { formOpen: boolean; lastInputMs: number; nowMs: number }): boolean {
  return !s.formOpen && s.nowMs - s.lastInputMs >= QUIET_MS;
}
