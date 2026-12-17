import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, chmodSync } from "node:fs";
execFileSync("node_modules/.bin/tsc", [], { stdio: "inherit" });
const out = "dist/package";
mkdirSync(out, { recursive: true });
copyFileSync("dist/runtime/bundle/index.js", out + "/index.js");
for (const file of ["package.json", "cordis.patch.yml"])
  copyFileSync("packages/bundle/" + file, out + "/" + file);
copyFileSync("packages/web/client.js", out + "/client.js");
execFileSync("tar", ["-czf", "dist/dsh-pitstop.tgz", "-C", "dist", "package"]);
mkdirSync("dist/bin", { recursive: true });
copyFileSync("dist/runtime/cli/index.js", "dist/bin/dsh-pitstop");
chmodSync("dist/bin/dsh-pitstop", 0o755);
