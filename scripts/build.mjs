import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, chmodSync } from "node:fs";
execFileSync("node_modules/.bin/tsc", [], { stdio: "inherit" });
import { build } from "esbuild";
const compile = (entry, outfile) =>
  build({
    entryPoints: [entry],
    outfile,
    platform: "node",
    bundle: true,
    format: "esm",
    external: ["@deepseek-ai/*"],
    banner: {
      js: "import {createRequire as createPitStopRequire} from 'node:module';const require=createPitStopRequire(import.meta.url);",
    },
  });
const out = "dist/package";
mkdirSync(out, { recursive: true });
await compile("packages/bundle/index.ts", out + "/index.js");
for (const file of ["package.json", "cordis.patch.yml"])
  copyFileSync("packages/bundle/" + file, out + "/" + file);
copyFileSync("packages/web/client.js", out + "/client.js");

mkdirSync("dist/bin", { recursive: true });
await compile("packages/cli/index.ts", "dist/bin/dsh-pitstop");
chmodSync("dist/bin/dsh-pitstop", 0o755);

copyFileSync("dist/bin/dsh-pitstop", out + "/cli.mjs");
chmodSync(out + "/cli.mjs", 0o755);
execFileSync(
  "tar",
  [
    "-czf",
    "dist/dsh-pitstop.tgz",
    "-C",
    "dist",
    ...[
      "package.json",
      "index.js",
      "client.js",
      "cli.mjs",
      "cordis.patch.yml",
    ].map((name) => "package/" + name),
  ],
  { env: { ...process.env, COPYFILE_DISABLE: "1" } },
);
