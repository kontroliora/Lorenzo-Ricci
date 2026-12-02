// The version of THIS build (owner, 02.12.2026). next.config.ts inlines NEXT_PUBLIC_BUILD_ID into the server AND the browser bundle,
// so a page knows which build it was loaded from and a server action knows which build runs it.
// Why: Vercel keeps serving an open page (and its server actions) from the deployment it was loaded with. On 02.12 Деивид's tab,
// never reloaded, kept making Econt labels with the code from BEFORE 54521ea (we paid the delivery). See lib/latest-build.ts.
export const BUILD_ID: string = process.env.NEXT_PUBLIC_BUILD_ID || "dev";

export const STALE_BUILD_MESSAGE = "Има нова версия на панела. Презареди страницата (↻) и опитай пак.";
