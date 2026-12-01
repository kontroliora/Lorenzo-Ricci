// Test helper (npm run test:carts): lets Node run the app's .ts files directly. The app imports its own modules without an extension
// ("./payments"), which Next resolves; plain Node ESM does not. This hook retries such a relative import with ".ts". Tests only.
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (e) {
      if (/^\.{1,2}\//.test(specifier) && !/\.[cm]?[jt]sx?$/.test(specifier)) return next(`${specifier}.ts`, context);
      throw e;
    }
  },
});
