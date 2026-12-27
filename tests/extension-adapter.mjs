import { stellarAdapter } from "../apps/web/stellar-adapter.mjs";
import { createRequire } from "node:module";
// Use the bundler shipped with the workspace's tsx dependency. Exercise
// exactly the same connect and sign functions the production picker calls.
const require = createRequire(import.meta.url);
const { buildSync } = createRequire(require.resolve("tsx"))("esbuild");
export const adapter = buildSync({
  entryPoints: ["apps/web/app/wallet.ts"],
  bundle: true,
  alias: { "@metamask/connect-stellar": stellarAdapter },
  platform: "browser",
  format: "iife",
  globalName: "fuse",
  write: false,
}).outputFiles[0].text;
