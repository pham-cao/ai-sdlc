import { build, context } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";

const production = process.argv.includes("--production");
const watch = process.argv.includes("--watch");

// The extension reads agent definitions from the plugin, so ship a copy.
rmSync("agents", { recursive: true, force: true });
mkdirSync("agents", { recursive: true });
cpSync("../agents", "agents", { recursive: true });

const options = {
  entryPoints: ["src/extension.ts"],
  bundle: true,
  outfile: "dist/extension.js",
  platform: "node",
  format: "cjs",
  target: "node20",
  external: ["vscode"],
  sourcemap: !production,
  minify: production,
};

if (watch) {
  await (await context(options)).watch();
} else {
  await build(options);
}
