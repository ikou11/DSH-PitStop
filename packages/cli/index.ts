#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
const desktop =
  "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh";
export function discoverHost() {
  const binary = process.env.DSH_BIN || (existsSync(desktop) ? desktop : "dsh");
  const version = execFileSync(binary, ["--version"], {
    timeout: 8000,
    encoding: "utf8",
  }).trim();
  return { binary, version, supported: version === "0.3.0-rc.2" };
}
if (process.argv[2] === "host") {
  console.log(JSON.stringify(discoverHost()));
} else {
  console.error("Usage: dsh-pitstop host");
  process.exitCode = 3;
}
