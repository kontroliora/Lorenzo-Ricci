import { BUILD_ID, STALE_BUILD_MESSAGE } from "./build-version";

// The build production serves RIGHT NOW. Asked from the public URL WITHOUT any deployment pin, so an old deployment that still
// answers an old tab learns that it is old. Production only: dev / preview compare with themselves.
export async function latestBuild(): Promise<string | null> {
  if (process.env.VERCEL_ENV !== "production") return BUILD_ID;
  const host = (process.env.SITE_VERSION_HOST || "www.lorenzo-ricci.com").replace(/^https?:\/\//, "").replace(/\/+$/, "");
  try {
    const r = await fetch(`https://${host}/api/version?t=${Date.now()}`, { cache: "no-store", signal: AbortSignal.timeout(6_000) });
    if (!r.ok) return null;
    const d = (await r.json().catch(() => null)) as { build?: unknown } | null;
    return typeof d?.build === "string" && d.build ? d.build : null;
  } catch { return null; }
}

/** null = this build is the newest one (and the browser's build, when given, is this one); else the message for the person. */
export async function staleBuildBlock(clientBuild?: string | null): Promise<string | null> {
  if (clientBuild != null && clientBuild !== BUILD_ID) return STALE_BUILD_MESSAGE;
  const latest = await latestBuild();
  if (latest == null) return "Не мога да проверя версията на панела. Опитай пак след минута.";
  return latest === BUILD_ID ? null : STALE_BUILD_MESSAGE;
}
