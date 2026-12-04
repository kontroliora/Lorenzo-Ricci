// Test helper (npm run test:carts): lets Node run the app's .ts files directly. The app imports its own modules without an extension
// ("./payments") and through the "@/" alias, which Next resolves; plain Node ESM does neither. This hook maps "@/x" to the project
// root, retries an extensionless import with ".ts" / ".tsx" / "/index.ts", and loads JSON imports. Tests only.
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";

const ROOT = pathToFileURL(path.resolve(import.meta.dirname, "..") + "/").href;

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@/")) specifier = new URL(specifier.slice(2), ROOT).href;
    try {
      return next(specifier, context);
    } catch (e) {
      const local = /^(\.{1,2}\/|file:)/.test(specifier);
      // a package subpath without "exports" (next/cache): Node ESM wants the file name
      if (!local && !/\.[cm]?js$/.test(specifier) && specifier.includes("/")) { try { return next(specifier + ".js", context); } catch { /* fall through */ } }
      if (!local || /\.[cm]?[jt]sx?$|\.json$/.test(specifier)) throw e;
      for (const ext of [".ts", ".tsx", "/index.ts"]) { try { return next(specifier + ext, context); } catch { /* next one */ } }
      throw e;
    }
  },
  // The app imports JSON without "with { type: 'json' }" (the bundler allows it); plain Node needs the attribute.
  load(url, context, next) {
    return url.endsWith(".json") ? next(url, { ...context, importAttributes: { ...context.importAttributes, type: "json" } }) : next(url, context);
  },
});
