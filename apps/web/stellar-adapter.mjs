import { createRequire } from "node:module";
import { dirname, join } from "node:path";

// 0.3.0's index also imports a Wallets Kit plugin with an undeclared
// dependency. Load only the published standalone adapter in both bundles.
const require = createRequire(import.meta.url);
export const stellarAdapter = join(
  dirname(require.resolve("@metamask/connect-stellar/package.json")),
  "dist/adapter.mjs",
);
