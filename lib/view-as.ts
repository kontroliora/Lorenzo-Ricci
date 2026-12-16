// "Виж като Коко / Деивид" (owner, 10.12.2026): the owner opens the panel exactly as Коко or Деивид sees it - same tabs, same
// orders, same cards - to check their screens. A cookie only the owner can set (app/lr-panel-v8m3q/view-as/route.ts).
// PREVIEW ONLY: while it is on, every button that changes something is refused (lib/supabase/admin-db.ts: getAdminSession() answers
// "not signed in" inside a server action, and the database client drops every write). Reading actions (load older orders, the
// search, the tasks, the bell, the office list) still work through getAdminSessionForRead().
// Edge-safe: the middleware imports it.

export const VIEW_AS_COOKIE = "lr_view_as";
export const VIEW_AS_PATH = "/lr-panel-v8m3q/view-as";
export const VIEW_AS_MAX_AGE = 8 * 3600;

export type ViewAsGroup = "koko" | "womens_jewelry";

/** The cookie value -> whose panel, or null (no / unknown value). */
export function viewAsGroup(raw: string | null | undefined): ViewAsGroup | null {
  return raw === "koko" ? "koko" : raw === "womens_jewelry" ? "womens_jewelry" : null;
}

/** The ?as= of the switch link: "koko" | "deivid" | "off". */
export function viewAsFromParam(raw: string | null | undefined): ViewAsGroup | null {
  return raw === "koko" ? "koko" : raw === "deivid" ? "womens_jewelry" : null;
}

export const VIEW_AS_NAME: Record<ViewAsGroup, string> = { koko: "Коко", womens_jewelry: "Деивид" };

/** Their own panel e-mail (lib/admin-names.ts): the bell and anything keyed by e-mail shows THEIR rows while previewing. */
export const VIEW_AS_EMAIL: Record<ViewAsGroup, string> = { koko: "protatatos@gmail.com", womens_jewelry: "dejvidvisev99@gmail.com" };
