// The saved light/dark choice. Safari (blocked cookies, Lockdown mode, some in-app browsers) throws "SecurityError: The
// operation is insecure." on any localStorage access; uncaught in the root layout's effect that broke product pages
// (client error 12180c710335, 14.12.2026). So every access goes through here and a blocked storage simply means "light".
export type Theme = "light" | "dark";
const KEY = "theme";

export function readTheme(): Theme | null {
  try {
    const v = globalThis.localStorage?.getItem(KEY);
    return v === "dark" || v === "light" ? v : null;
  } catch { return null; }
}

export function writeTheme(t: Theme): void {
  try { globalThis.localStorage?.setItem(KEY, t); } catch { /* blocked storage: the choice lasts this page only */ }
}
