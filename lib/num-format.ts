// Numbers on the owner's panel (owner, 02.12.2026): a space between the thousands ALWAYS ("1 600", "51 130"), never a dot.
// toLocaleString cannot be trusted for this: "bg-BG" leaves 4-digit numbers ungrouped ("1600") and "ro-RO" groups with a dot
// ("1.600"). Decimals keep the Bulgarian comma ("109,30"). The separator is a no-break space, so "€1 600" never wraps.
const NBSP = " ";

export function fmtNum(n: number, decimals = 0): string {
  const v = Number(n ?? 0);
  const fixed = Math.abs(Number.isFinite(v) ? v : 0).toFixed(decimals);
  const [int, frac] = fixed.split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  const sign = v < 0 && Number(fixed) !== 0 ? "-" : "";
  return sign + grouped + (frac ? "," + frac : "");
}

export const fmtEur0 = (n: number) => "€" + fmtNum(Math.round(Number(n ?? 0)));
export const fmtEur2 = (n: number) => "€" + fmtNum(n, 2);
export const fmtLei0 = (n: number) => fmtNum(Math.round(Number(n ?? 0))) + " lei";
